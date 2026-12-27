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
import { displayWidth, nextCodePointIndex, previousCodePointIndex, truncateDisplay, windowAroundCursor } from './tui-line';
import {
    validatePackageName,
    validateToolpkgId,
    validateDisplayName,
    validateAuthor,
    validateLicense,
    validateDescription,
    validateVersion,
    validateApiVersion,
    validateLogo,
    validateInitValues,
    parseManifestExtras
} from './init';

const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const CYAN = '\x1b[36m';
const RED = '\x1b[31m';
const INVERSE = '\x1b[7m';

type TuiKey = Exclude<keyof InitValues, 'manifestExtras'> | 'manifestExtras';

interface TuiField {
    key: TuiKey;
    label: string;
    hint: string;
    validate: (value: string) => string | null;
}

const FIELDS: TuiField[] = [
    { key: 'packageName', label: 'Package name', hint: 'npm package name: lowercase letters, digits, ".", "_" or "-"', validate: validatePackageName },
    { key: 'toolpkgId', label: 'ToolPkg id', hint: 'reverse-domain id, for example com.example.my_plugin', validate: validateToolpkgId },
    { key: 'displayName', label: 'Display name', hint: 'name shown in Operit; single line', validate: validateDisplayName },
    { key: 'author', label: 'Author', hint: 'optional; required when a license is set', validate: validateAuthor },
    { key: 'license', label: 'License', hint: 'optional SPDX id, for example MIT; requires an author', validate: validateLicense },
    { key: 'description', label: 'Description', hint: 'shown in the package list; optional, single line', validate: validateDescription },
    { key: 'version', label: 'Version', hint: 'semantic version of this plugin, for example 0.1.0', validate: validateVersion },
    { key: 'apiVersion', label: 'API version', hint: 'ToolPkg API version with a bundled types SDK: 1.0.0, 1.0.1, 1.1.0, 1.2.0, 2.0.0 or 2.0.1', validate: validateApiVersion },
    { key: 'logo', label: 'Logo file path', hint: 'optional; path to an SVG, PNG, JPEG or WebP file; registered in resources and referenced by manifest.logo', validate: validateLogo },
    { key: 'manifestExtras', label: 'Extra manifest fields', hint: 'JSON object for resources, subpackages, wasm_modules, workflow_templates, workspace_templates, requires, public_api; {} when unused', validate: function () { return null; } }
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
        author: defaults.author,
        license: defaults.license,
        description: defaults.description,
        version: defaults.version,
        apiVersion: defaults.apiVersion,
        logo: defaults.logo,
        manifestExtras: defaults.manifestExtras
    };
    const texts: Record<TuiKey, string> = {
        packageName: values.packageName,
        toolpkgId: values.toolpkgId,
        displayName: values.displayName,
        author: values.author,
        license: values.license,
        description: values.description,
        version: values.version,
        apiVersion: values.apiVersion,
        logo: values.logo,
        manifestExtras: JSON.stringify(defaults.manifestExtras)
    };
    const cursors: Record<TuiKey, number> = {
        packageName: texts.packageName.length,
        toolpkgId: texts.toolpkgId.length,
        displayName: texts.displayName.length,
        author: texts.author.length,
        license: texts.license.length,
        description: texts.description.length,
        version: texts.version.length,
        apiVersion: texts.apiVersion.length,
        logo: texts.logo.length,
        manifestExtras: texts.manifestExtras.length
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
            const columns = typeof output.columns === 'number' && output.columns > 0 ? output.columns : 80;
            const lines: string[] = [];
            lines.push(BOLD + 'opm init' + RESET + DIM + '  built-in hello template' + RESET);
            lines.push('');
            lines.push(DIM + 'Names replace the matching words in the template. Enter creates the project.' + RESET);
            lines.push('');
            FIELDS.forEach(function (field, index) {
                const value = texts[field.key];
                const editing = index === active;
                const cursor = Math.max(0, Math.min(cursors[field.key], value.length));
                const prefixWidth = displayWidth('  ' + field.label.padEnd(13) + ': ');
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
                const parsedExtras = parseManifestExtras(texts.manifestExtras);
                if (parsedExtras.ok) values.manifestExtras = parsedExtras.value;
                const errors = validateInitValues(values);
                if (errors.length > 0 || !parsedExtras.ok) {
                    error = !parsedExtras.ok ? parsedExtras.error : errors[0];
                    let bad = -1;
                    for (let i = 0; i < FIELDS.length; i += 1) {
                        if (FIELDS[i].validate(texts[FIELDS[i].key]) !== null) { bad = i; break; }
                    }
                    if (!parsedExtras.ok) bad = FIELDS.length - 1;
                    else if (bad < 0) bad = FIELDS.findIndex(function (field) { return field.key === 'author'; });
                    if (bad >= 0) active = bad;
                    render();
                    return;
                }
                finish({
                    packageName: values.packageName,
                    toolpkgId: values.toolpkgId,
                    displayName: values.displayName,
                    author: values.author,
                    license: values.license,
                    description: values.description,
                    version: values.version,
                    apiVersion: values.apiVersion,
                    logo: values.logo,
                    manifestExtras: values.manifestExtras
                });
                return;
            }

            const field = FIELDS[active];
            let value = texts[field.key];
            let cursor = cursors[field.key];
            if (key.name === 'left') { cursor = previousCodePointIndex(value, cursor); }
            else if (key.name === 'right') { cursor = nextCodePointIndex(value, cursor); }
            else if (key.name === 'home' || (key.ctrl && key.name === 'a')) { cursor = 0; }
            else if (key.name === 'end' || (key.ctrl && key.name === 'e')) { cursor = value.length; }
            else if (key.name === 'backspace') {
                if (cursor > 0) { const start = previousCodePointIndex(value, cursor); value = value.slice(0, start) + value.slice(cursor); cursor = start; error = ''; }
            } else if (key.name === 'delete') {
                if (cursor < value.length) { const end = nextCodePointIndex(value, cursor); value = value.slice(0, cursor) + value.slice(end); error = ''; }
            } else if (str !== undefined && !key.ctrl && !key.meta) {
                const printable = str.replace(/[\x00-\x1f\x7f]/g, '');
                if (printable !== '') {
                    value = value.slice(0, cursor) + printable + value.slice(cursor);
                    cursor += printable.length;
                    error = '';
                }
            }
            texts[field.key] = value;
            if (field.key !== 'manifestExtras') values[field.key] = value;
            cursors[field.key] = cursor;
            render();
        }

        input.on('keypress', onKeypress);
        output.on('resize', render);
        render();
    });
}
