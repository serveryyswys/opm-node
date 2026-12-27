/** 通用文本表单：逐行提问与全屏 TUI，供 publish/editpackage 复用。 */
import readline from 'node:readline/promises';
import { emitKeypressEvents } from 'node:readline';
import type { Key } from 'node:readline';
import { t } from './locale';
import { detectExternalEditors, editTextInExternalEditor } from './editor';
import type { EditorResult, ExternalEditor } from './editor';
import { displayWidth, nextCodePointIndex, previousCodePointIndex, truncateDisplay, windowAroundCursor } from './tui-line';

export interface FormField {
    key: string;
    label: string;
    hint?: string;
    validate?: (value: string) => string | null;
    /** 长文本：TUI 中按 Ctrl+E 打开外部编辑器；无编辑器时内联输入支持 \\n、\\t 等转义。 */
    multiline?: boolean;
}

export interface FormEditorHooks {
    /** 只返回一个编辑器时直接打开；测试或宿主想指定候选列表时用 list。 */
    detect?: () => ExternalEditor | null;
    /** 返回所有可用编辑器，TUI 会弹出选择器。 */
    list?: () => ExternalEditor[];
    edit?: (editor: ExternalEditor, initialText: string) => EditorResult;
}

export type InlineDecodeResult = { ok: true; value: string } | { ok: false; error: string };

/** 把多行文本编码成单行 TUI 里可编辑的转义形式；与 decodeInlineText 互为逆操作。 */
export function encodeInlineText(value: string): string {
    let out = '';
    for (let i = 0; i < value.length; i += 1) {
        const ch = value[i];
        if (ch === '\\') out += '\\\\';
        else if (ch === '\n') out += '\\n';
        else if (ch === '\r') out += '\\r';
        else if (ch === '\t') out += '\\t';
        else if (ch < ' ' || ch === '\x7f') out += '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0');
        else out += ch;
    }
    return out;
}

/** 解析内联输入的转义字符；非法转义返回错误而不改动原文。 */
export function decodeInlineText(text: string): InlineDecodeResult {
    let out = '';
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch !== '\\') { out += ch; continue; }
        if (i + 1 >= text.length) return { ok: false, error: t('form.escape.incomplete') };
        i += 1;
        const next = text[i];
        if (next === 'n') out += '\n';
        else if (next === 'r') out += '\r';
        else if (next === 't') out += '\t';
        else if (next === '\\') out += '\\';
        else if (next === '"') out += '"';
        else if (next === "'") out += "'";
        else if (next === 'u') {
            const hex = text.slice(i + 1, i + 5);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) return { ok: false, error: t('form.escape.unicode') };
            out += String.fromCharCode(parseInt(hex, 16));
            i += 4;
        } else return { ok: false, error: t('form.escape.invalid', { char: next }) };
    }
    return { ok: true, value: out };
}

export async function promptForm(title: string, fields: FormField[], initial: Record<string, string>, input: NodeJS.ReadStream = process.stdin, output: NodeJS.WriteStream = process.stdout): Promise<Record<string, string> | null> {
    const rl = readline.createInterface({ input: input, output: output, terminal: true });
    let cancelled = false;
    rl.on('SIGINT', () => { cancelled = true; rl.close(); });
    const values: Record<string, string> = {};
    try {
        output.write(title + '\n');
        for (const field of fields) {
            const current = initial[field.key] || '';
            for (;;) {
                if (cancelled) return null;
                let answer: string;
                const shown = field.multiline === true ? encodeInlineText(current) : current;
                try {
                    answer = await rl.question(field.label + ' [' + shown + ']: ');
                } catch {
                    return null;
                }
                let value: string;
                let decodeError: string | null = null;
                if (answer.trim() === '') value = current;
                else if (field.multiline === true) {
                    const decoded = decodeInlineText(answer.trim());
                    if (decoded.ok) value = decoded.value;
                    else { value = current; decodeError = decoded.error; }
                } else value = answer.trim();
                const error = decodeError === null ? (field.validate ? field.validate(value) : null) : decodeError;
                if (error === null) { values[field.key] = value; break; }
                output.write(t('form.errorLine', { message: error }) + '\n');
            }
        }
        return values;
    } finally {
        rl.close();
    }
}

const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const CYAN = '\x1b[36m';
const RED = '\x1b[31m';
const INVERSE = '\x1b[7m';

export async function runFormTui(title: string, fields: FormField[], initial: Record<string, string>, input: NodeJS.ReadStream = process.stdin, output: NodeJS.WriteStream = process.stdout, editorHooks: FormEditorHooks = {}): Promise<Record<string, string> | null> {
    if (!input.isTTY || !output.isTTY) throw new Error(t('form.noTty'));
    if (fields.length === 0) return {};
    const hasMultiline = fields.some(field => field.multiline === true);
    let availableEditors: ExternalEditor[] = [];
    if (hasMultiline) {
        try {
            if (editorHooks.list !== undefined) availableEditors = editorHooks.list();
            else if (editorHooks.detect !== undefined) {
                const only = editorHooks.detect();
                availableEditors = only === null ? [] : [only];
            } else availableEditors = detectExternalEditors();
        } catch { availableEditors = []; }
    }
    let externalEditor: ExternalEditor | null = availableEditors.length === 1 ? availableEditors[0] : null;
    let editorPickerIndex: number | null = null;
    const editWith = editorHooks.edit || editTextInExternalEditor;
    const texts: Record<string, string> = {};
    const cursors: Record<string, number> = {};
    for (const field of fields) {
        const value = initial[field.key] || '';
        texts[field.key] = field.multiline === true ? encodeInlineText(value) : value;
        cursors[field.key] = texts[field.key].length;
    }
    let active = 0;
    let error = '';
    const wasRaw = input.isRaw === true;
    emitKeypressEvents(input);
    input.setRawMode(true);
    input.resume();
    output.write('\x1b[?1049h\x1b[?25l');
    return await new Promise<Record<string, string> | null>(function (resolve) {
        let finished = false;
        function cleanup(): void {
            if (finished) return;
            finished = true;
            input.removeListener('keypress', onKeypress);
            output.removeListener('resize', render);
            try { input.setRawMode(wasRaw); } catch { /* 终端已关闭时没有可恢复的 raw 状态 */ }
            input.pause();
            output.write('\x1b[?25h\x1b[?1049l');
        }
        function finish(result: Record<string, string> | null): void { cleanup(); resolve(result); }
        function render(): void {
            const columns = typeof output.columns === 'number' && output.columns > 0 ? output.columns : 80;
            const lines: string[] = [];
            lines.push(BOLD + title + RESET);
            lines.push('');
            fields.forEach(function (field, index) {
                const value = texts[field.key];
                const editing = index === active;
                const cursor = Math.max(0, Math.min(cursors[field.key], value.length));
                const prefixWidth = displayWidth((editing ? '> ' : '  ') + field.label + ': ');
                let shown: string;
                if (editing) {
                    const view = windowAroundCursor(value, cursor, Math.max(1, columns - prefixWidth - 2));
                    const left = view.hasLeft ? '‹' : ' ';
                    const right = view.hasRight ? '›' : ' ';
                    shown = DIM + left + RESET + value.slice(view.start, cursor) + INVERSE + ' ' + RESET + value.slice(cursor, view.end) + DIM + right + RESET;
                } else {
                    shown = truncateDisplay(value, Math.max(1, columns - prefixWidth));
                }
                const marker = editing ? CYAN + '>' + RESET : ' ';
                lines.push(marker + ' ' + (editing ? BOLD : '') + field.label + RESET + ': ' + shown);
                if (editing) {
                    const hints: string[] = [];
                    if (field.hint) hints.push(field.hint);
                    if (field.multiline === true) {
                        if (availableEditors.length === 0) hints.push(t('form.editor.none'));
                        else if (externalEditor !== null) hints.push(t('form.editor.hint', { editor: externalEditor.name }));
                        else hints.push(t('form.editor.chooseHint', { editors: availableEditors.map(editor => editor.name).join(', ') }));
                    }
                    if (hints.length > 0) lines.push('    ' + DIM + hints.join(' · ') + RESET);
                }
            });
            if (editorPickerIndex !== null) {
                lines.push('');
                lines.push(BOLD + t('form.editor.pick') + RESET);
                availableEditors.forEach(function (editor, index) {
                    const selected = index === editorPickerIndex;
                    const text = (selected ? '> ' : '  ') + editor.name + '  ' + editor.path;
                    lines.push((selected ? CYAN : DIM) + truncateDisplay(text, Math.max(1, columns)) + RESET);
                });
                lines.push(DIM + t('form.editor.pickHint') + RESET);
            }
            lines.push('');
            if (error !== '') { lines.push(RED + t('form.errorLine', { message: error }) + RESET); lines.push(''); }
            lines.push(DIM + t('form.footer') + RESET);
            output.write('\x1b[2J\x1b[H' + lines.join('\n') + '\n');
        }
        function suspendForEditor(): void {
            input.removeListener('keypress', onKeypress);
            output.removeListener('resize', render);
            try { input.setRawMode(false); } catch { /* 终端可能已经关闭 */ }
            input.pause();
            output.write('\x1b[?25h\x1b[?1049l');
        }
        function resumeAfterEditor(): void {
            input.setRawMode(true);
            input.resume();
            output.write('\x1b[?1049h\x1b[?25l');
            input.on('keypress', onKeypress);
            output.on('resize', render);
        }
        function openExternalEditor(editor: ExternalEditor): void {
            externalEditor = editor;
            const field = fields[active];
            const encoded = texts[field.key];
            const decoded = decodeInlineText(encoded);
            const initialText = decoded.ok ? decoded.value : encoded;
            suspendForEditor();
            const edited = editWith(editor, initialText);
            resumeAfterEditor();
            if (!edited.ok) error = t('form.editor.failed', { message: edited.error || '' });
            else { texts[field.key] = encodeInlineText(edited.text); cursors[field.key] = texts[field.key].length; error = ''; }
            render();
        }
        function onKeypress(str: string | undefined, key: Key): void {
            if (key.ctrl && key.name === 'c') { finish(null); return; }
            if (editorPickerIndex !== null) {
                if (key.name === 'escape') { editorPickerIndex = null; error = ''; render(); return; }
                if (key.name === 'up' || key.name === 'tab') { editorPickerIndex = (editorPickerIndex + availableEditors.length - 1) % availableEditors.length; render(); return; }
                if (key.name === 'down') { editorPickerIndex = (editorPickerIndex + 1) % availableEditors.length; render(); return; }
                if (key.name === 'return' || key.name === 'enter') {
                    const chosen = availableEditors[editorPickerIndex];
                    editorPickerIndex = null;
                    openExternalEditor(chosen);
                }
                return;
            }
            if (key.name === 'escape') { finish(null); return; }
            if (key.name === 'tab') { active = key.shift ? (active + fields.length - 1) % fields.length : (active + 1) % fields.length; error = ''; render(); return; }
            if (key.name === 'up' || key.name === 'down') { active = key.name === 'up' ? (active + fields.length - 1) % fields.length : (active + 1) % fields.length; error = ''; render(); return; }
            const field = fields[active];
            if (key.ctrl && key.name === 'e' && field.multiline === true) {
                if (availableEditors.length === 0) { error = t('form.editor.none'); render(); return; }
                if (availableEditors.length === 1) { openExternalEditor(availableEditors[0]); return; }
                const selectedEditor = externalEditor;
                const current = selectedEditor === null ? 0 : availableEditors.findIndex(editor => editor.name === selectedEditor.name);
                editorPickerIndex = current < 0 ? 0 : current;
                error = '';
                render();
                return;
            }
            if (key.name === 'return' || key.name === 'enter') {
                const result: Record<string, string> = {};
                for (let i = 0; i < fields.length; i += 1) {
                    const item = fields[i];
                    let value = texts[item.key];
                    if (item.multiline === true) {
                        const decoded = decodeInlineText(value);
                        if (!decoded.ok) { error = decoded.error; active = i; render(); return; }
                        value = decoded.value;
                    }
                    result[item.key] = value;
                }
                for (let i = 0; i < fields.length; i += 1) {
                    const check = fields[i].validate;
                    const message = check ? check(result[fields[i].key]) : null;
                    if (message !== null) { error = message; active = i; render(); return; }
                }
                finish(result);
                return;
            }
            let value = texts[field.key];
            let cursor = cursors[field.key];
            if (key.name === 'left') cursor = previousCodePointIndex(value, cursor);
            else if (key.name === 'right') cursor = nextCodePointIndex(value, cursor);
            else if (key.name === 'home' || (key.ctrl && key.name === 'a')) cursor = 0;
            else if (key.name === 'end' || (key.ctrl && key.name === 'e')) cursor = value.length;
            else if (key.name === 'backspace') { if (cursor > 0) { const start = previousCodePointIndex(value, cursor); value = value.slice(0, start) + value.slice(cursor); cursor = start; error = ''; } }
            else if (key.name === 'delete') { if (cursor < value.length) { const end = nextCodePointIndex(value, cursor); value = value.slice(0, cursor) + value.slice(end); error = ''; } }
            else if (str !== undefined && !key.ctrl && !key.meta) {
                const printable = str.replace(/[\x00-\x1f\x7f]/g, '');
                if (printable !== '') { value = value.slice(0, cursor) + printable + value.slice(cursor); cursor += printable.length; error = ''; }
            }
            texts[field.key] = value;
            cursors[field.key] = cursor;
            render();
        }
        input.on('keypress', onKeypress);
        output.on('resize', render);
        render();
    });
}
