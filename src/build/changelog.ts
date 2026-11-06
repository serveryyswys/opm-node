'use strict';

/**
 * CHANGELOG 的读取侧：在项目根找 CHANGELOG 候选文件、归一化版本号、取某个版本的简述。
 *
 * 这是 OPM（OperitPackageManager）src/build/changelog.ts 的读取子集 —— 同名字段、
 * 同样的版本块切分与简述规则，只保留 build/verify 用得到的三件事：
 *   1. CHANGELOG_CANDIDATES：候选文件名与优先级（无扩展名优先）
 *   2. normalizeChangelogVersion：语义化版本或 unreleased（大小写不敏感）
 *   3. readChangelogSummary：取该版本条目里第一个 `###` 之前的正文
 *
 * 生成侧（renderChangelog / 分类列表 / Keep a Changelog 文件头）不在本库：opm-node 没有
 * `changelog` 命令，生成 CHANGELOG 请用 Operit 内那个 OPM 的 changelog 工具。
 * 报错文案按本库约定为英文，逻辑与 OPM 一致。
 */

// ============================================================================
// 候选文件名
// ============================================================================

/** CHANGELOG 在归档里的路径（项目根）。 */
export const CHANGELOG_FILE_NAME = 'CHANGELOG';

/** 兼容写法：有些项目习惯用 .md 扩展名。 */
export const CHANGELOG_FILE_NAME_MD = 'CHANGELOG.md';

/** 候选文件名（按优先级）。 */
export const CHANGELOG_CANDIDATES = [CHANGELOG_FILE_NAME, CHANGELOG_FILE_NAME_MD];

// ============================================================================
// 版本号
// ============================================================================

/** 语义化版本（允许 pre-release / build 后缀）。 */
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * 归一化版本：接受 semver 或 unreleased（任意大小写 -> `Unreleased`）。
 * 非法则抛错。
 */
export function normalizeChangelogVersion(raw: unknown): string {
    const s = String(raw === undefined || raw === null ? '' : raw).trim();
    if (!s) throw new Error('CHANGELOG version is required (a semantic version such as 1.2.3, or unreleased)');
    if (/^unreleased$/i.test(s)) return 'Unreleased';
    if (!SEMVER_RE.test(s)) {
        throw new Error(
            'CHANGELOG version must be a semantic version (e.g. 1.2.3 / 1.2.3-beta.1) or unreleased, got: ' + s
        );
    }
    return s;
}

// ============================================================================
// 已有文件解析：按版本切块
// ============================================================================

/** 文件头（标题 + 说明）与各版本块。 */
interface ParsedChangelog {
    /** 第一个 `## [` 之前的内容（含 `# Changelog` 标题）。可能为空。 */
    header: string;
    /** 版本块列表，按文件中出现顺序。 */
    blocks: Array<{ version: string; text: string }>;
}

/** 从 `## [1.2.3] - 2026-01-01` 里取出 `1.2.3`。 */
function versionOfHeading(line: string): string | null {
    const m = /^##\s*\[([^\]]+)\]/.exec(line.trim());
    return m ? m[1].trim() : null;
}

/**
 * 把已有 CHANGELOG 拆成「文件头 + 版本块」。
 * 以 `^## [` 作为版本块起点；块之间不保留多余空行（重新拼接时统一补一个空行）。
 */
function parseExisting(text: string): ParsedChangelog {
    const lines = text.split(/\r?\n/);
    const firstIdx = lines.findIndex((l) => versionOfHeading(l) !== null);
    if (firstIdx < 0) {
        // 没有任何版本块：整体当作文件头
        return { header: text.replace(/\s+$/, ''), blocks: [] };
    }
    const header = lines.slice(0, firstIdx).join('\n').replace(/\s+$/, '');
    const blocks: Array<{ version: string; text: string }> = [];
    let curVersion: string | null = null;
    let cur: string[] = [];
    for (let i = firstIdx; i < lines.length; i++) {
        const v = versionOfHeading(lines[i]);
        if (v !== null) {
            if (curVersion !== null) {
                blocks.push({ version: curVersion, text: cur.join('\n').replace(/\s+$/, '') });
            }
            curVersion = v;
            cur = [lines[i]];
        } else if (curVersion !== null) {
            cur.push(lines[i]);
        }
    }
    if (curVersion !== null) {
        blocks.push({ version: curVersion, text: cur.join('\n').replace(/\s+$/, '') });
    }
    return { header, blocks };
}

// ============================================================================
// 读取已有 CHANGELOG：定位版本条目并取出简述
// ============================================================================

/** 单个版本条目的正文：第一个 `###` 之前的部分（即简述/正文段）。 */
function summaryOfBlock(blockText: string): string {
    const lines = blockText.split(/\r?\n/);
    // 跳过标题行（## [...]）
    const body: string[] = [];
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (/^###\s/.test(line)) break;      // 遇到第一个分类标题就停
        body.push(line);
    }
    return body.join('\n').trim();
}

/**
 * 从已有 CHANGELOG 文本里，取出指定版本的简述。
 *
 * 版本匹配规则：大小写不敏感；`Unreleased` 与 `unreleased` 视为同一个。
 * 找不到该版本条目、或该条目没有正文 → 返回空字符串。
 */
export function readChangelogSummary(text: string | null, version: string): string {
    if (!text || !text.trim()) return '';
    const want = String(version || '').trim();
    if (!want) return '';
    const parsed = parseExisting(text);
    const hit = parsed.blocks.filter(
        (b) => b.version.toLowerCase() === want.toLowerCase()
    )[0];
    if (!hit) return '';
    return summaryOfBlock(hit.text);
}
