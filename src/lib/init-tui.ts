/**
 * opm init --tui：全屏 raw-mode 表单。
 *
 * 只用 ANSI 转义和 node:readline 的按键解析，不依赖外部 TUI 库，Windows/Linux/macOS 终端一致。
 * 按键：Tab/Shift+Tab 或上下移动字段，左右/Home/End 移光标，Backspace/Delete 删字符，
 * Enter 校验并提交，Esc 或 Ctrl+C 取消。退出时一定恢复 raw mode、光标和主屏。
 * 非 TTY（重定向、CI）会抛错，由 CLI 转成可读的报错。
 */

import { emitKeypressEvents } from 'node:readline';
import type { Key } from 'node:readline';
import type { InitValues } from './init';
import { validatePackageName, validateToolpkgId, validateDisplayName, validateAuthor, validateInitValues } from './init';

const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const CYAN = '\x1b[36m';
const RED = '\x1b[31m';
const INVERSE = '\x1b[7m';

interface TuiField {
    key: keyof InitValues;
    label: string;
    hint: string;
    validate: (value: string) => string | null;
}

const FIELDS: TuiField[] = [
    { key: 'packageName', label: 'Package name', hint: 'npm package name: lowercase letters, digits, ".", "_" or "-"', validate: validatePackageName },
    { key: 'toolpkgId', label: 'ToolPkg id', hint: 'reverse-domain id, for example com.example.my_plugin', validate: validateToolpkgId },
    { key: 'displayName', label: 'Display name', hint: 'name shown in Operit; single line', validate: validateDisplayName },
    { key: 'author', label: 'Author', hint: 'optional; press Enter to leave empty', validate: validateAuthor }
];

export async function runInitTui(
    defaults: InitValues,
    input: NodeJS.ReadStream = process.stdin,
    output: NodeJS.WriteStream = process.stdout
): Promise<InitValues | null> {
    if (!input.isTTY || !output.isTTY) {
        throw new Error('--tui requires an interactive terminal');
    }

    const values: InitValues = {
        packageName: defaults.packageName,
        toolpkgId: defaults.toolpkgId,
        displayName: defaults.displayName,
        author: defaults.author
    };
    const cursors: Record<keyof InitValues, number> = {
        packageName: values.packageName.length,
        toolpkgId: values.toolpkgId.length,
        displayName: values.displayName.length,
        author: values.author.length
    };
    let active = 0;
    let error = '';
    const wasRaw = input.isRaw === true;

    emitKeypressEvents(input);
    input.setRawMode(true);
    input.resume();
    output.write('\x1b[?1049h\x1b[?25l');

    return await new Promise<InitValues | null>(function (resolve) {
        let finished = false;

        function cleanup(): void {
            if (finished) return;
            finished = true;
            input.removeListener('keypress', onKeypress);
            output.removeListener('resize', render);
            try {
                input.setRawMode(wasRaw);
            } catch {
                // 终端已经关闭时 setRawMode 会抛错；这里没有更多可恢复的状态。
            }
            input.pause();
            output.write('\x1b[?25h\x1b[?1049l');
        }

        function finish(result: InitValues | null): void {
            cleanup();
            resolve(result);
        }

        function render(): void {
            const lines: string[] = [];
            lines.push(BOLD + 'opm init' + RESET + DIM + '  built-in hello template' + RESET);
            lines.push('');
            lines.push(DIM + 'Names replace the matching words in the template. Enter creates the project.' + RESET);
            lines.push('');
            FIELDS.forEach(function (field, index) {
                const value = values[field.key];
                const editing = index === active;
                const cursor = Math.max(0, Math.min(cursors[field.key], value.length));
                const shown = editing
                    ? value.slice(0, cursor) + INVERSE + ' ' + RESET + value.slice(cursor)
                    : value;
                const marker = editing ? CYAN + '>' + RESET : ' ';
                lines.push(marker + ' ' + (editing ? BOLD : '') + field.label.padEnd(13) + RESET + ': ' + shown);
                if (editing) lines.push('    ' + DIM + field.hint + RESET);
            });
            lines.push('');
            if (error !== '') {
                lines.push(RED + 'error: ' + error + RESET);
                lines.push('');
            }
            lines.push(DIM + 'Tab/Up/Down: move  Left/Right/Home/End: cursor  Enter: create  Esc: cancel' + RESET);
            output.write('\x1b[2J\x1b[H' + lines.join('\n') + '\n');
        }

        function onKeypress(str: string | undefined, key: Key): void {
            if (key.ctrl && key.name === 'c') { finish(null); return; }
            if (key.name === 'escape') { finish(null); return; }
            if (key.name === 'tab') {
                active = key.shift ? (active + FIELDS.length - 1) % FIELDS.length : (active + 1) % FIELDS.length;
                error = '';
                render();
                return;
            }
            if (key.name === 'up' || key.name === 'down') {
                active = key.name === 'up' ? (active + FIELDS.length - 1) % FIELDS.length : (active + 1) % FIELDS.length;
                error = '';
                render();
                return;
            }
            if (key.name === 'return' || key.name === 'enter') {
                const errors = validateInitValues(values);
                if (errors.length > 0) {
                    error = errors[0];
                    for (let i = 0; i < FIELDS.length; i += 1) {
                        if (FIELDS[i].validate(values[FIELDS[i].key]) !== null) { active = i; break; }
                    }
                    render();
                    return;
                }
                finish({
                    packageName: values.packageName,
                    toolpkgId: values.toolpkgId,
                    displayName: values.displayName,
                    author: values.author
                });
                return;
            }

            const field = FIELDS[active];
            let value = values[field.key];
            let cursor = cursors[field.key];
            if (key.name === 'left') { cursor = Math.max(0, cursor - 1); }
            else if (key.name === 'right') { cursor = Math.min(value.length, cursor + 1); }
            else if (key.name === 'home' || (key.ctrl && key.name === 'a')) { cursor = 0; }
            else if (key.name === 'end' || (key.ctrl && key.name === 'e')) { cursor = value.length; }
            else if (key.name === 'backspace') {
                if (cursor > 0) { value = value.slice(0, cursor - 1) + value.slice(cursor); cursor -= 1; error = ''; }
            } else if (key.name === 'delete') {
                if (cursor < value.length) { value = value.slice(0, cursor) + value.slice(cursor + 1); error = ''; }
            } else if (str !== undefined && !key.ctrl && !key.meta) {
                const printable = str.replace(/[\x00-\x1f\x7f]/g, '');
                if (printable !== '') {
                    value = value.slice(0, cursor) + printable + value.slice(cursor);
                    cursor += printable.length;
                    error = '';
                }
            }
            values[field.key] = value;
            cursors[field.key] = cursor;
            render();
        }

        input.on('keypress', onKeypress);
        output.on('resize', render);
        render();
    });
}
