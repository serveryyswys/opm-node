'use strict';

/**
 * 终端输出：ANSI 颜色 + 纯 ASCII 标签，不出现 emoji —— 目标终端不一定装了那些字形。
 *
 * 开关判定（与常见 CLI 一致）：
 *   NO_COLOR 有值      关闭
 *   FORCE_COLOR 非 '0' 打开
 *   stdout 不是 tty    关闭（重定向到文件时不留下转义序列）
 *   TERM=dumb          关闭
 * Windows 上 libuv 会为 tty 打开 VT 处理，SGR 序列可直接生效。
 */

const ESC = '\u001b[';

function detectColor(): boolean {
    const noColor = process.env.NO_COLOR;
    if (noColor !== undefined && noColor !== '') {
        return false;
    }
    const force = process.env.FORCE_COLOR;
    if (force !== undefined && force !== '' && force !== '0') {
        return true;
    }
    if (process.stdout.isTTY !== true) {
        return false;
    }
    if (process.env.TERM === 'dumb') {
        return false;
    }
    return true;
}

const enabled = detectColor();

function paint(open: string, close: string, text: string): string {
    return enabled ? ESC + open + 'm' + text + ESC + close + 'm' : text;
}

export const style = {
    bold: (text: string): string => paint('1', '22', text),
    dim: (text: string): string => paint('2', '22', text),
    red: (text: string): string => paint('31', '39', text),
    green: (text: string): string => paint('32', '39', text),
    yellow: (text: string): string => paint('33', '39', text),
    cyan: (text: string): string => paint('36', '39', text),
    gray: (text: string): string => paint('90', '39', text)
};

/** 状态前缀：小写标签 + 冒号，与 rustc / tsc 的写法一致 */
export function errorLabel(): string {
    return style.red(style.bold('error')) + ':';
}

export function warnLabel(): string {
    return style.yellow(style.bold('warning')) + ':';
}

export function noteLabel(): string {
    return style.cyan(style.bold('note')) + ':';
}

/** 缩进多行文本；空行保持为空 */
export function indent(text: string, prefix: string): string {
    return text.split(/\r?\n/).map(function (line) {
        return line === '' ? line : prefix + line;
    }).join('\n');
}

