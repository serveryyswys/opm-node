#!/usr/bin/env node
'use strict';

/**
 * opm 命令行入口。
 *
 * 两种用法等价：
 *   opm build            —— 直接调
 *   npm run build        —— 工程的 package.json 里写 "build": "opm build"
 *                           （npm 会把 node_modules/.bin/opm 放进 PATH）
 *
 * 输出约定：全英文、无 emoji；颜色走 lib/ui.ts，非 tty 自动退化为纯文本。
 * 失败一律走 process.exitCode，不调 process.exit()：后者会和 stdout 刷新竞态，
 * 把最后的报错截掉（node.operit 上踩过这个坑）。
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runBuild, BuildReport } from './commands/build';
import { simulateRegistration, simulateSubpackageMeta } from './commands/simulate';
import { auditDependencies, installDependencies } from './lib/dependencies';
import { describeVersions } from './lib/version';
import { initProject } from './lib/init';
import { style, errorLabel, warnLabel, noteLabel, indent } from './lib/ui';

const NAME = '@serveryyswys/opm';
const NODE_OPERIT = '@serveryyswys/node.operit';

function ownVersion(): string {
    try {
        const manifest = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { version?: unknown };
        return typeof manifest.version === 'string' ? manifest.version : '0.0.0';
    } catch {
        return '0.0.0';
    }
}

function usage(): string {
    const head = style.bold(NAME + ' ' + ownVersion()) + ' ' + style.dim('pack an Operit plugin project into a .toolpkg');
    const cmd = (text: string): string => '  ' + style.cyan(text);
    const body = [
        style.bold('Usage'),
        cmd('opm init [dir] [--no-install] [--overwrite]'),
        '      Make a project buildable: add scripts.build and dependency declarations,',
        '      generate a manifest.json skeleton, and add tsconfig.json for TypeScript',
        '      projects. Installs dependencies unless --no-install.',
        '',
        cmd('opm build [dir] [--out <name>] [--out-dir <dir>] [--skip-compile] [--no-install]'),
        '      Collect reachable modules, rewrite bare specifiers, reject unsupported',
        '      dependencies, then write <dir>/opmbuild/<name>.toolpkg.',
        '',
        cmd('opm verify [dir] [--skip-compile] [--no-install]'),
        '      Dry run of build: manifest fields, entries, dependencies, bare specifier',
        '      targets, assets and a static load simulation. Writes nothing, so it can',
        '      gate CI.',
        '',
        cmd('opm version [dir]'),
        '      Print versions of opm, the project, node.operit and the toolpkg manifest.',
        '',
        cmd('opm help | --version'),
        '',
        style.dim('dir defaults to the current directory. Building requires'),
        style.dim(NODE_OPERIT + ' in the project: its BUILTINS.json is'),
        style.dim('the single source of truth for the rewrite rules.')
    ].join('\n');
    return head + '\n\n' + body;
}

function parseArgs(argv: string[]): { positional: string[]; flags: Map<string, string> } {
    const positional: string[] = [];
    const flags = new Map<string, string>();
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (arg.startsWith('--')) {
            const name = arg.slice(2);
            const next = argv[index + 1];
            if (next !== undefined && !next.startsWith('--')) {
                flags.set(name, next);
                index += 1;
            } else {
                flags.set(name, 'true');
            }
        } else {
            positional.push(arg);
        }
    }
    return { positional, flags };
}

function formatBytes(bytes: number): string {
    if (bytes < 1024) {
        return bytes + ' B';
    }
    if (bytes < 1024 * 1024) {
        return (bytes / 1024).toFixed(1) + ' KB';
    }
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function readBuildConfig(projectDir: string): Record<string, unknown> | null {
    const configPath = resolve(projectDir, 'manifest.opmbuild.json');
    if (!existsSync(configPath)) {
        return {};
    }
    try {
        const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
        return parsed !== null && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
    } catch {
        return null;
    }
}

/** 一条失败：error 行 + 悬停的细节行 */
function printFailure(report: BuildReport): void {
    const lines = [errorLabel() + ' ' + report.message];
    if (report.violations !== undefined) {
        for (const item of report.violations) {
            lines.push('  ' + style.cyan(item.from) + style.gray(' -> ') + style.cyan(item.name) + ': ' + item.reason);
        }
    }
    if (report.missing !== undefined) {
        for (const item of report.missing) {
            const from = item.from === '' ? '-' : item.from;
            lines.push('  ' + style.cyan(from) + style.gray(' -> ') + style.cyan(item.name) + ': ' + item.reason);
        }
    }
    console.error(lines.join('\n'));
}

/** 动词标签：先补齐宽度再上色，避免转义序列参与对齐 */
function tag(verb: string, paint: (text: string) => string): string {
    return paint(verb.padEnd(7));
}

async function main(argv: string[]): Promise<number> {
    const command = argv[0];
    const { positional, flags } = parseArgs(argv.slice(1));

    if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
        console.log(usage());
        return 0;
    }
    if (command === '--version' || command === '-v') {
        console.log(ownVersion());
        return 0;
    }

    if (command === 'init') {
        const projectDir = resolve(positional[0] === undefined ? process.cwd() : positional[0]);
        const result = initProject({
            projectDir,
            install: !flags.has('no-install'),
            overwrite: flags.has('overwrite')
        });

        for (const item of result.created) {
            console.log(tag('create', style.green) + item);
        }
        for (const item of result.updated) {
            console.log(tag('update', style.yellow) + item);
        }
        for (const item of result.unchanged) {
            console.log(tag('skip', style.dim) + style.dim(item + ' (already present, left unchanged)'));
        }
        if (flags.has('verbose')) {
            for (const note of result.notes) {
                console.log('  ' + noteLabel() + ' ' + note);
            }
        }
        if (!result.ok) {
            console.error('');
            console.error(errorLabel() + ' init did not complete');
            for (const error of result.errors) {
                console.error(indent(error, '  '));
            }
            return 1;
        }
        if (result.nextSteps.length > 0) {
            console.log('');
            console.log(style.bold('Next'));
            for (const step of result.nextSteps) {
                console.log('  ' + step);
            }
        }
        return 0;
    }

    if (command === 'build') {
        const projectDir = resolve(positional[0] === undefined ? process.cwd() : positional[0]);

        // 依赖补齐是 opm-node 在 OPM 之外加的一步：OPM 不装依赖，直接 fail。
        // 保留它，但只作为前置步骤，构建本身完全走 OPM 的 runBuild。
        const audit = auditDependencies(projectDir);
        if (audit.missing.length > 0) {
            if (flags.has('no-install')) {
                for (const name of audit.missing) {
                    console.error(errorLabel() + ' missing dependency: ' + style.cyan(name));
                }
                return 1;
            }
            const installed = installDependencies(projectDir);
            if (!installed.ok) {
                console.error(errorLabel() + ' npm install failed');
                console.error(indent(installed.output.trim(), '  '));
                return 1;
            }
        }

        const config = readBuildConfig(projectDir);
        if (config === null) {
            console.error(errorLabel() + ' manifest.opmbuild.json is not valid JSON');
            return 1;
        }

        const report = await runBuild({
            projectDir,
            skipCompile: flags.has('skip-compile') || config.skip_compile === true,
            outName: flags.get('out') !== undefined ? flags.get('out') : (typeof config.out_name === 'string' ? config.out_name : undefined),
            outDir: flags.get('out-dir') !== undefined ? flags.get('out-dir') : (typeof config.out_dir === 'string' ? config.out_dir : undefined),
            extraFiles: Array.isArray(config.extra_files) ? config.extra_files as string[] : [],
            packinfo: (config.PACKINFO !== undefined ? config.PACKINFO : config.packinfo) as never,
            useChangelog: (config.USECHANGELOG !== undefined ? config.USECHANGELOG : config.useChangelog) as never
        });

        if (!report.ok || report.toolpkgPath === undefined) {
            printFailure(report);
            return 1;
        }
        let size = '';
        try {
            size = ' (' + formatBytes(statSync(report.toolpkgPath).size) + ')';
        } catch {
            size = '';
        }
        const count = report.fileCount === undefined ? 0 : report.fileCount;
        console.log(style.green(style.bold('Packed')) + ' ' + count + ' files' + size + style.gray(' -> ') + style.cyan(report.toolpkgPath));
        // build 的 message 里可能带 ", note: ..."（例如 PACKINFO 因版本号不是语义化版本而跳过 CHANGELOG 简述）
        const noteAt = report.message.lastIndexOf(', note: ');
        if (noteAt >= 0) {
            console.log('  ' + noteLabel() + ' ' + report.message.slice(noteAt + ', note: '.length));
        }
        return 0;
    }

    if (command === 'verify') {
        const projectDir = resolve(positional[0] === undefined ? process.cwd() : positional[0]);
        const config = readBuildConfig(projectDir);
        if (config === null) {
            console.error(errorLabel() + ' manifest.opmbuild.json is not valid JSON');
            return 1;
        }
        // verify = build 的前半段：走完全部检查与收集，不落盘。
        const report = await runBuild({
            projectDir,
            dryRun: true,
            skipCompile: flags.has('skip-compile') || config.skip_compile === true,
            outName: flags.get('out') !== undefined ? flags.get('out') : (typeof config.out_name === 'string' ? config.out_name : undefined),
            outDir: flags.get('out-dir') !== undefined ? flags.get('out-dir') : (typeof config.out_dir === 'string' ? config.out_dir : undefined),
            extraFiles: Array.isArray(config.extra_files) ? config.extra_files as string[] : [],
            packinfo: (config.PACKINFO !== undefined ? config.PACKINFO : config.packinfo) as never,
            useChangelog: (config.USECHANGELOG !== undefined ? config.USECHANGELOG : config.useChangelog) as never
        });
        if (!report.ok) {
            printFailure(report);
            return 1;
        }
        // 模拟加载：复刻 Operit 加载期的静态检查（不执行脚本、不落盘）。
        // 依据 PackageManager.extractMetadataFromJs / ToolPkgMainRegistrationScriptParser。
        const manifestPath = join(projectDir, 'manifest.json');
        if (existsSync(manifestPath)) {
            let manifest: Record<string, unknown> = {};
            try {
                manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
            } catch {
                console.error(errorLabel() + ' manifest.json is not valid JSON');
                return 1;
            }
            const mainRel = typeof manifest.main === 'string' && manifest.main !== '' ? manifest.main : 'main.js';
            const mainPath = join(projectDir, mainRel);
            if (existsSync(mainPath)) {
                const reg = simulateRegistration(readFileSync(mainPath, 'utf8'));
                if (!reg.hasRegisterFn) {
                    console.log(warnLabel() + ' ' + style.cyan(mainRel) + ' has no registerToolPkg definition (static scan; it may be built dynamically)');
                }
                for (const issue of reg.issues) {
                    console.log(warnLabel() + ' ' + style.cyan(mainRel) + ': ' + issue);
                }
            }
            const subs = Array.isArray(manifest.subpackages) ? manifest.subpackages : [];
            for (const sub of subs) {
                const entry = sub !== null && typeof sub === 'object' && typeof (sub as Record<string, unknown>).entry === 'string'
                    ? String((sub as Record<string, unknown>).entry) : '';
                if (entry === '') {
                    continue;
                }
                const entryPath = join(projectDir, entry);
                if (!existsSync(entryPath)) {
                    console.error(errorLabel() + ' subpackage entry not found: ' + style.cyan(entry));
                    return 1;
                }
                const meta = simulateSubpackageMeta(entry, readFileSync(entryPath, 'utf8'));
                if (!meta.hasMeta) {
                    console.log(warnLabel() + ' ' + style.cyan(entry) + ' has no METADATA block');
                } else if (!meta.parsed) {
                    console.error(errorLabel() + ' cannot parse METADATA in ' + style.cyan(entry));
                    return 1;
                }
                for (const issue of meta.issues) {
                    console.log(warnLabel() + ' ' + style.cyan(entry) + ': ' + style.bold(issue.tool) + ' - ' + issue.reason);
                }
            }
        }
        const checked = report.fileCount === undefined ? 0 : report.fileCount;
        console.log(style.green(style.bold('Checked')) + ' ' + checked + ' files, nothing written');
        const verifyNoteAt = report.message.lastIndexOf(', note: ');
        if (verifyNoteAt >= 0) {
            console.log('  ' + noteLabel() + ' ' + report.message.slice(verifyNoteAt + ', note: '.length));
        }
        return 0;
    }

    if (command === 'version') {
        const report = describeVersions(positional[0], ownVersion());
        for (const line of report.lines) {
            console.log(line);
        }
        for (const error of report.errors) {
            console.error('  ' + warnLabel() + ' ' + error);
        }
        return report.errors.length > 0 ? 1 : 0;
    }

    console.error(errorLabel() + ' unknown command "' + command + '"');
    console.error('');
    console.error(usage());
    return 1;
}

main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
}).catch((error) => {
    console.error(errorLabel() + ' ' + (error && error.message ? error.message : String(error)));
    process.exitCode = 1;
});
