/**
 * 编译器：用 **项目依赖里的那份 typescript** 编译 TS。
 *
 * 只用 node:child_process 直接跑 tsc 的 JS 入口（process.execPath + typescript/bin），
 * 不经过 shell。原因：OPM 原版走 Android 的 hiddenExec（有 /bin/sh），逐字移植过来后
 * 在 Windows 上 `rm -rf` / `mkdir -p` / `find` / `$(...)` / 单引号统统不存在，
 * 而且 tsc 还要 PATH 里有全局命令——结果就是「opm 根本不会自己编译 TS」。
 *
 * 产物判据：输出目录里确实生成了 .js 产物（tsc 有类型错误时也常产出 JS），
 * exitCode 只用于报错信息，不单独决定成败。
 */
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

export interface CompileResult {
    ok: boolean;
    outDir: string;
    /** 编译输出的相对项目根路径（若成功） */
    outputSummary: string;
    stdout: string;
    stderr: string;
    /** tsc 退出码 */
    exitCode: number;
}

export interface CompileOptions {
    /** 项目根目录（绝对路径） */
    projectDir: string;
    /** 兜底输出目录（相对项目根，默认 .opm_build）——仅当 tsconfig 未声明 outDir 时使用 */
    outDirRel?: string;
    /** 超时 */
    timeoutMs?: number;
}

/**
 * 宽松解析 tsconfig：手工剥掉块注释/行注释与尾逗号（不用正则，避开转义陷阱）。
 * 解析失败抛异常。
 */
function parseTsconfigLoose(raw: string): any {
    let out = '';
    const n = raw.length;
    let i = 0;
    let inStr = false;
    let strQ = '';
    while (i < n) {
        const c = raw[i];
        const c2 = raw[i + 1];
        if (inStr) {
            out += c;
            if (c === '\\') { out += (c2 || ''); i += 2; continue; }
            if (c === strQ) inStr = false;
            i += 1;
            continue;
        }
        if (c === '"' || c === "'") { inStr = true; strQ = c; out += c; i += 1; continue; }
        if (c === '/' && c2 === '*') {
            i += 2;
            while (i < n && !(raw[i] === '*' && raw[i + 1] === '/')) i += 1;
            i += 2;
            continue;
        }
        if (c === '/' && c2 === '/') {
            i += 2;
            while (i < n && raw[i] !== '\n') i += 1;
            continue;
        }
        out += c;
        i += 1;
    }
    out = out.replace(/,(\s*[}\]])/g, '$1');
    return JSON.parse(out);
}

/** 读取 tsconfig 的 compilerOptions.outDir（相对项目根）；没有则 null */
function readTsconfigOutDir(projectDir: string): string | null {
    try {
        const raw = readFileSync(join(projectDir, 'tsconfig.json'), 'utf8');
        const j = parseTsconfigLoose(raw);
        const co = (j && j.compilerOptions) || {};
        const v = co.outDir;
        if (typeof v !== 'string' || !v.trim()) return null;
        let t = v.trim().replace(/\\/g, '/');
        if (t.indexOf('./') === 0) t = t.slice(2);
        return t;
    } catch (e) {
        return null;
    }
}

/** 清掉上一次构建的中间产物（不碰 tsconfig 声明的真正产物目录以外的源码） */
function cleanStaleBuildArtifacts(projectDir: string): void {
    for (const rel of ['.opm_build', '.opm_stage', '.opm_verify']) {
        try { rmSync(join(projectDir, rel), { recursive: true, force: true }); } catch (e) { /* 删不掉不影响编译 */ }
    }
    removeTsbuildinfo(projectDir, 3);
}

function removeTsbuildinfo(dir: string, depth: number): void {
    if (depth < 0) return;
    let entries: any[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const it of entries) {
        const name = String(it.name || '');
        if (!name) continue;
        const full = join(dir, name);
        if (it.isDirectory()) {
            if (name === 'node_modules' || name === '.git' || name.startsWith('.')) continue;
            removeTsbuildinfo(full, depth - 1);
        } else if (name.endsWith('.tsbuildinfo')) {
            try { unlinkSync(full); } catch (e) { /* 忽略 */ }
        }
    }
}

interface TscEntry { entry: string; useNode: boolean }

/**
 * 找 tsc 的入口。优先级：**项目自己的 typescript** -> **opm 自带的那份**。
 *
 * 先解析 package.json 再按 bin 字段拼路径：typescript 的 exports 有白名单，
 * lib/tsc.js 这类内部路径不在白名单里，直接 require.resolve 会被拒绝（TS 7 如此）。
 */
function resolveTscEntry(projectDir: string): TscEntry | null {
    const bases = [projectDir, __dirname];
    for (const base of bases) {
        let manifestPath: string;
        try {
            manifestPath = require.resolve('typescript/package.json', { paths: [base] });
        } catch (e) {
            continue;
        }
        let relative: string | null = null;
        try {
            const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
            const bin = manifest.bin;
            if (typeof bin === 'string') relative = bin;
            else if (bin !== null && typeof bin === 'object' && typeof bin.tsc === 'string') relative = bin.tsc;
        } catch (e) {
            relative = null;
        }
        const candidates: string[] = relative === null ? [] : [relative];
        candidates.push('lib/tsc.js', 'bin/tsc');
        for (const candidate of candidates) {
            const absolute = join(dirname(manifestPath), candidate.replace(/^\.\//, ''));
            if (!existsSync(absolute)) continue;
            let head = '';
            try { head = readFileSync(absolute).subarray(0, 64).toString('utf8'); } catch (e) { head = ''; }
            return { entry: absolute, useNode: absolute.endsWith('.js') || head.startsWith('#!') };
        }
    }
    return null;
}

/**
 * 编译项目。没有 tsconfig.json 就不编译（JS 工程，模式判定在 commands/build.ts）。
 */
export async function compileProject(opts: CompileOptions): Promise<CompileResult> {
    const projectDir = resolve(opts.projectDir);
    const tsconfigPath = join(projectDir, 'tsconfig.json');
    const timeoutMs = opts.timeoutMs || 180000;

    if (!existsSync(tsconfigPath)) {
        return { ok: false, outDir: '', outputSummary: '0 js file(s)', stdout: '', stderr: 'the project has no tsconfig.json', exitCode: -1 };
    }

    cleanStaleBuildArtifacts(projectDir);

    const declaredOutDir = readTsconfigOutDir(projectDir);
    const effectiveOutDirRel = declaredOutDir || opts.outDirRel || '.opm_build';
    const absOut = join(projectDir, effectiveOutDirRel);
    try { rmSync(absOut, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
    mkdirSync(absOut, { recursive: true });

    const tsc = resolveTscEntry(projectDir);
    if (tsc === null) {
        return {
            ok: false,
            outDir: effectiveOutDirRel,
            outputSummary: '0 js file(s)',
            stdout: '',
            stderr: 'typescript not found. Run `npm i -D typescript` (opm ships its own copy, so a normal install should not get here).',
            exitCode: -1
        };
    }

    const args = tsc.useNode ? [tsc.entry, '-p', tsconfigPath] : ['-p', tsconfigPath];
    if (declaredOutDir === null) {
        // tsconfig 没声明 outDir：覆盖到兜底目录，避免污染源码目录
        args.push('--outDir', absOut);
    }

    // 输出重定向到**临时文件**而不是管道：受限环境里管道捕获子进程输出会失败（EPERM/空）
    const logPath = join(tmpdir(), 'opm-tsc-' + process.pid + '-' + Date.now() + '.log');
    const logFd = openSync(logPath, 'w');
    let result: any;
    try {
        result = spawnSync(tsc.useNode ? process.execPath : tsc.entry, args, {
            cwd: projectDir,
            stdio: ['ignore', logFd, logFd],
            timeout: timeoutMs
        });
    } finally {
        closeSync(logFd);
    }

    let output = '';
    try { output = readFileSync(logPath, 'utf8'); } catch (e) { output = ''; }
    try { unlinkSync(logPath); } catch (e) { /* 忽略 */ }

    const produced = countJsFiles(absOut);
    const exitCode = typeof result.status === 'number' ? result.status : (result.error ? 1 : 0);
    let stderr = '';
    if (result.error) stderr = 'cannot start tsc: ' + result.error.message;

    return {
        ok: produced > 0,
        outDir: effectiveOutDirRel,
        outputSummary: produced + ' js file(s)',
        stdout: output,
        stderr: stderr,
        exitCode: exitCode
    };
}

/** 递归统计目录下 .js/.mjs/.cjs 文件数 */
function countJsFiles(dir: string): number {
    let n = 0;
    let entries: any[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch (e) { return 0; }
    for (const it of entries) {
        const name = String(it.name || '');
        if (!name) continue;
        if (it.isDirectory()) n += countJsFiles(join(dir, name));
        else if (/\.(js|mjs|cjs)$/i.test(name)) n += 1;
    }
    return n;
}
