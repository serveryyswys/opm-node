/**
 * TUI 单行输入视口：按终端显示宽度截取，避免长文本在终端里折行。
 * 中文等全角字符按 2 列计算，组合字符按 0 列计算。
 */

export interface HorizontalWindow {
    start: number;
    end: number;
    hasLeft: boolean;
    hasRight: boolean;
}

export function codePointWidth(codePoint: number): number {
    if (codePoint === 0x09) return 4;
    if (codePoint < 0x20 || (codePoint >= 0x7f && codePoint < 0xa0)) return 0;
    if (codePoint >= 0x0300 && codePoint <= 0x036f) return 0;
    if (codePoint >= 0x1ab0 && codePoint <= 0x1aff) return 0;
    if (codePoint >= 0x1dc0 && codePoint <= 0x1dff) return 0;
    if (codePoint >= 0x20d0 && codePoint <= 0x20ff) return 0;
    if (codePoint >= 0xfe20 && codePoint <= 0xfe2f) return 0;
    if (
        (codePoint >= 0x1100 && codePoint <= 0x115f) ||
        (codePoint >= 0x2e80 && codePoint <= 0xa4cf && codePoint !== 0x303f) ||
        (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
        (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
        (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
        (codePoint >= 0xff00 && codePoint <= 0xff60) ||
        (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
        (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
        (codePoint >= 0x20000 && codePoint <= 0x3fffd)
    ) return 2;
    return 1;
}

export function displayWidth(text: string): number {
    let width = 0;
    for (const ch of text) width += codePointWidth(ch.codePointAt(0)!);
    return width;
}

export function nextCodePointIndex(text: string, index: number): number {
    if (index >= text.length) return text.length;
    const codePoint = text.codePointAt(index)!;
    return index + (codePoint > 0xffff ? 2 : 1);
}

export function previousCodePointIndex(text: string, index: number): number {
    if (index <= 0) return 0;
    const low = text.charCodeAt(index - 1);
    if (index >= 2 && low >= 0xdc00 && low <= 0xdfff) {
        const high = text.charCodeAt(index - 2);
        if (high >= 0xd800 && high <= 0xdbff) return index - 2;
    }
    return index - 1;
}

/** 截到指定显示宽度；放不下时末尾用省略号占 1 列。 */
export function truncateDisplay(text: string, width: number): string {
    if (width <= 0) return '';
    if (displayWidth(text) <= width) return text;
    if (width === 1) return '…';
    let out = '';
    let used = 0;
    for (const ch of text) {
        const w = codePointWidth(ch.codePointAt(0)!);
        if (used + w > width - 1) break;
        out += ch;
        used += w;
    }
    return out + '…';
}

/** 以光标为中心保留能放进 width 列的文本窗口；光标处额外占 1 列反显块。 */
export function windowAroundCursor(value: string, cursor: number, width: number): HorizontalWindow {
    const limit = Math.max(1, width);
    const cur = Math.max(0, Math.min(cursor, value.length));
    let beforeCursor = 0;
    for (let i = 0; i < cur;) {
        const codePoint = value.codePointAt(i)!;
        beforeCursor += codePointWidth(codePoint);
        i += codePoint > 0xffff ? 2 : 1;
    }
    let start = 0;
    let removed = 0;
    while (start < cur && beforeCursor - removed + 1 > limit) {
        const codePoint = value.codePointAt(start)!;
        removed += codePointWidth(codePoint);
        start += codePoint > 0xffff ? 2 : 1;
    }
    let used = 0;
    let end = start;
    let i = start;
    while (i < value.length) {
        if (i === cur) {
            if (used + 1 > limit) break;
            used += 1;
        }
        const codePoint = value.codePointAt(i)!;
        const w = codePointWidth(codePoint);
        if (used + w > limit) break;
        used += w;
        i += codePoint > 0xffff ? 2 : 1;
        end = i;
    }
    if (cur === value.length) {
        if (used + 1 <= limit) used += 1;
        end = value.length;
    }
    return { start, end, hasLeft: start > 0, hasRight: end < value.length };
}
