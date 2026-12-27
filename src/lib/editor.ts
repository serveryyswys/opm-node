/**
 * 外部编辑器：TUI 长文本字段按 Ctrl+E 时，把内容写入临时文件并交给本机编辑器。
 *
 * 按 vim → nano → notepad 的顺序探测 PATH 中所有可用的编辑器。
 * 只有一个时直接打开；有多个时由 TUI 弹出选择器让用户决定。
 * 这里不读 VISUAL/EDITOR，避免测试或用户环境中的编辑器覆盖约定好的探测顺序。
 */
import { accessSync, constants, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export const EDITOR_CANDIDATES = ['vim', 'nano', 'notepad'] as const;
export type EditorName = typeof EDITOR_CANDIDATES[number];

export interface ExternalEditor { name: EditorName; path: string }

export interface DetectEditorOptions {
    /** 默认 process.platform；测试可以传入其他平台模拟查找规则。 */
    platform?: NodeJS.Platform;
    /** 默认 process.env.PATH。 */
    pathEnv?: string;
    /** Windows 的 PATHEXT；省略时用进程环境或 .COM;.EXE;.BAT;.CMD。 */
    pathExt?: string;
}

export interface EditorResult { ok: boolean; text: string; error?: string }

function isExecutableFile(file: string, platform: NodeJS.Platform): boolean {
    try {
        if (!statSync(file).isFile()) return false;
        if (platform !== 'win32') accessSync(file, constants.X_OK);
        return true;
    } catch {
        return false;
    }
}

/** 在 PATH 中按 vim → nano → notepad 的顺序列出所有可用的编辑器（每个名字取第一个命中）。 */
export function detectExternalEditors(options: DetectEditorOptions = {}): ExternalEditor[] {
    const platform = options.platform === undefined ? process.platform : options.platform;
    const pathEnv = options.pathEnv === undefined ? (process.env.PATH || '') : options.pathEnv;
    const rawDirs = pathEnv.split(platform === 'win32' ? ';' : ':').filter(part => part !== '');
    const dirs = rawDirs.map(part => part.replace(/^"+|"+$/g, ''));
    const rawExts = platform === 'win32'
        ? (options.pathExt === undefined ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD') : options.pathExt)
        : '';
    const exts = platform === 'win32' ? rawExts.split(';').filter(ext => ext !== '') : [''];
    const found: ExternalEditor[] = [];
    for (const name of EDITOR_CANDIDATES) {
        let editor: ExternalEditor | null = null;
        for (const dir of dirs) {
            for (const ext of exts) {
                const candidate = join(dir, name + ext);
                if (isExecutableFile(candidate, platform)) { editor = { name: name, path: candidate }; break; }
            }
            if (editor !== null) break;
        }
        if (editor !== null) found.push(editor);
    }
    return found;
}

/** 兼容旧调用：返回优先级最高的那个可用编辑器。 */
export function detectExternalEditor(options: DetectEditorOptions = {}): ExternalEditor | null {
    return detectExternalEditors(options)[0] || null;
}

function quoteCmdArg(value: string): string {
    if (value === '') return '""';
    const escaped = value.replace(/%/g, '%%');
    if (!/[\s"&<>^|()]/.test(escaped)) return escaped;
    return '"' + escaped.replace(/"/g, '""') + '"';
}

/**
 * 用指定编辑器打开临时文件并同步等待退出，返回编辑后的全文。
 * 编辑失败或编辑器退出码非 0 时保留原文并把错误交给调用方显示。
 */
export function editTextInExternalEditor(editor: ExternalEditor, initialText: string): EditorResult {
    let tempDir = '';
    try {
        tempDir = mkdtempSync(join(tmpdir(), 'opm-editor-'));
        const file = join(tempDir, 'content.txt');
        writeFileSync(file, initialText, 'utf8');
        let result;
        if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(editor.path)) {
            const commandLine = [editor.path, file].map(quoteCmdArg).join(' ');
            result = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"' + commandLine + '"'], {
                stdio: 'inherit', windowsVerbatimArguments: true
            });
        } else {
            result = spawnSync(editor.path, [file], { stdio: 'inherit' });
        }
        if (result.error) return { ok: false, text: initialText, error: result.error.message };
        if (result.status !== 0) {
            const status = result.status === null ? (result.signal === null ? 'unknown' : result.signal) : String(result.status);
            return { ok: false, text: initialText, error: 'editor exited with ' + status };
        }
        return { ok: true, text: readFileSync(file, 'utf8') };
    } catch (e) {
        return { ok: false, text: initialText, error: e instanceof Error ? e.message : String(e) };
    } finally {
        if (tempDir !== '') {
            try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* 临时目录清理失败不影响编辑结果 */ }
        }
    }
}
