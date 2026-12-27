/** 通用文本表单：逐行提问与全屏 TUI，供 publish/editpackage 复用。 */
import readline from 'node:readline/promises';
import { emitKeypressEvents } from 'node:readline';
import type { Key } from 'node:readline';

export interface FormField {
    key: string;
    label: string;
    hint?: string;
    validate?: (value: string) => string | null;
}

function acceptValue(field: FormField, raw: string, initial: Record<string, string>): string {
    const value = raw.trim() === '' ? (initial[field.key] || '') : raw.trim();
    return value;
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
                try {
                    answer = await rl.question(field.label + ' [' + current + ']: ');
                } catch {
                    return null;
                }
                const value = acceptValue(field, answer, initial);
                const error = field.validate ? field.validate(value) : null;
                if (error === null) { values[field.key] = value; break; }
                output.write('error: ' + error + '\n');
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

export async function runFormTui(title: string, fields: FormField[], initial: Record<string, string>, input: NodeJS.ReadStream = process.stdin, output: NodeJS.WriteStream = process.stdout): Promise<Record<string, string> | null> {
    if (!input.isTTY || !output.isTTY) throw new Error('--tui requires an interactive terminal');
    if (fields.length === 0) return {};
    const texts: Record<string, string> = {};
    const cursors: Record<string, number> = {};
    for (const field of fields) { texts[field.key] = initial[field.key] || ''; cursors[field.key] = texts[field.key].length; }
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
            const lines: string[] = [];
            lines.push(BOLD + title + RESET);
            lines.push('');
            fields.forEach(function (field, index) {
                const value = texts[field.key];
                const editing = index === active;
                const cursor = Math.max(0, Math.min(cursors[field.key], value.length));
                const shown = editing ? value.slice(0, cursor) + INVERSE + ' ' + RESET + value.slice(cursor) : value;
                const marker = editing ? CYAN + '>' + RESET : ' ';
                lines.push(marker + ' ' + (editing ? BOLD : '') + field.label + RESET + ': ' + shown);
                if (editing && field.hint) lines.push('    ' + DIM + field.hint + RESET);
            });
            lines.push('');
            if (error !== '') { lines.push(RED + 'error: ' + error + RESET); lines.push(''); }
            lines.push(DIM + 'Tab/Up/Down: move  Left/Right/Home/End: cursor  Enter: submit  Esc: cancel' + RESET);
            output.write('\x1b[2J\x1b[H' + lines.join('\n') + '\n');
        }
        function onKeypress(str: string | undefined, key: Key): void {
            if (key.ctrl && key.name === 'c') { finish(null); return; }
            if (key.name === 'escape') { finish(null); return; }
            if (key.name === 'tab') { active = key.shift ? (active + fields.length - 1) % fields.length : (active + 1) % fields.length; error = ''; render(); return; }
            if (key.name === 'up' || key.name === 'down') { active = key.name === 'up' ? (active + fields.length - 1) % fields.length : (active + 1) % fields.length; error = ''; render(); return; }
            if (key.name === 'return' || key.name === 'enter') {
                for (let i = 0; i < fields.length; i += 1) {
                    const check = fields[i].validate;
                    const message = check ? check(texts[fields[i].key]) : null;
                    if (message !== null) { error = message; active = i; render(); return; }
                }
                const result: Record<string, string> = {};
                for (const field of fields) result[field.key] = texts[field.key];
                finish(result);
                return;
            }
            const field = fields[active];
            let value = texts[field.key];
            let cursor = cursors[field.key];
            if (key.name === 'left') cursor = Math.max(0, cursor - 1);
            else if (key.name === 'right') cursor = Math.min(value.length, cursor + 1);
            else if (key.name === 'home' || (key.ctrl && key.name === 'a')) cursor = 0;
            else if (key.name === 'end' || (key.ctrl && key.name === 'e')) cursor = value.length;
            else if (key.name === 'backspace') { if (cursor > 0) { value = value.slice(0, cursor - 1) + value.slice(cursor); cursor -= 1; error = ''; } }
            else if (key.name === 'delete') { if (cursor < value.length) { value = value.slice(0, cursor) + value.slice(cursor + 1); error = ''; } }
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
