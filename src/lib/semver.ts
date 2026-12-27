/** 语义化版本比较；用于市场包更新判断和 ToolPkg API 兼容性判断。 */
export interface ParsedVersion { major: number; minor: number; patch: number; prerelease: string[] }

export function parseVersion(input: string): ParsedVersion | null {
    const match = /^[vV]?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(input.trim());
    if (match === null) return null;
    return {
        major: Number(match[1]),
        minor: Number(match[2]),
        patch: Number(match[3]),
        prerelease: match[4] === undefined ? [] : match[4].split('.')
    };
}

export function compareVersions(left: string, right: string): number {
    const a = parseVersion(left);
    const b = parseVersion(right);
    if (a === null || b === null) {
        throw new Error('invalid semantic version: ' + (a === null ? left : right));
    }
    if (a.major !== b.major) return a.major - b.major;
    if (a.minor !== b.minor) return a.minor - b.minor;
    if (a.patch !== b.patch) return a.patch - b.patch;
    if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
    if (a.prerelease.length === 0) return 1;
    if (b.prerelease.length === 0) return -1;
    const count = Math.max(a.prerelease.length, b.prerelease.length);
    for (let i = 0; i < count; i += 1) {
        const x = a.prerelease[i];
        const y = b.prerelease[i];
        if (x === undefined) return -1;
        if (y === undefined) return 1;
        if (x === y) continue;
        const xn = /^\d+$/.test(x);
        const yn = /^\d+$/.test(y);
        if (xn && yn) return Number(x) - Number(y);
        if (xn) return -1;
        if (yn) return 1;
        return x < y ? -1 : 1;
    }
    return 0;
}

/** 宿主当前 API 版本 >= 包声明的 api_version 才兼容。 */
export function isApiVersionCompatible(required: string, current: string): boolean {
    return compareVersions(current, required) >= 0;
}
