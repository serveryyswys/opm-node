/**
 * 从 manifest 声明里收集需要原样放进归档的资源文件。
 *
 * 覆盖的字段（依据 Operit ToolPkg 格式指南）：
 *   - resources[].path：文件，或目录（目录下所有文件按原相对路径收进归档，保留 .operit 等点目录）；
 *   - wasm_modules[].path；
 *   - public_api：顶层 TS 文件；
 *   - workflow_templates[].resource_key / workspace_templates[].resource_key：引用 resources[].key；
 *   - logo：引用 resources[].key，必须是 SVG/PNG/JPEG/WebP 文件资源。
 *
 * 这里只做定位与引用完整性检查；内容与签名由宿主加载时再校验。
 * 返回的是归档内相对路径（/ 分隔）；读文件与写入 files 由 build.ts 统一做。
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isExcluded, normalizePath } from './extrafiles';

export interface ManifestResourceResult {
    /** 要收进归档的相对路径（已去重、排序） */
    files: string[];
    /** manifest 声明有误或路径不存在时的错误 */
    errors: string[];
}

interface ResourceRecord {
    key: string;
    path: string;
    directory: boolean;
    mime: string;
}

const LOGO_MIMES = new Set(['image/svg+xml', 'image/png', 'image/jpeg', 'image/webp']);
const LOGO_EXTENSION = /\.(svg|png|jpe?g|webp)$/i;

/** 校验一个 manifest 里的路径：必须是相对归档根、不能含 ..、不能是绝对路径。 */
function safeArchivePath(raw: unknown, label: string, errors: string[]): string | null {
    if (typeof raw !== 'string' || raw.trim() === '') {
        errors.push(label + ' must be a non-empty string');
        return null;
    }
    const text = raw.replace(/\\/g, '/');
    if (text.indexOf('\0') !== -1 || text.startsWith('/') || text.startsWith('//') || /^[A-Za-z]:/.test(text)) {
        errors.push(label + ' must be a path relative to the archive root: ' + raw);
        return null;
    }
    if (text.split('/').some(function (segment) { return segment === '..'; })) {
        errors.push(label + ' must not contain "..": ' + raw);
        return null;
    }
    const rel = normalizePath(text);
    if (rel === '') {
        errors.push(label + ' must name a file or directory: ' + raw);
        return null;
    }
    return rel;
}

function kindOf(abs: string): 'file' | 'dir' | 'none' | 'other' {
    try {
        if (!existsSync(abs)) return 'none';
        const stat = statSync(abs);
        if (stat.isFile()) return 'file';
        if (stat.isDirectory()) return 'dir';
        return 'other';
    } catch (e) {
        return 'none';
    }
}

/**
 * 递归展开目录资源。这里**不能**复用 extra_files 的展开器：它会跳过所有点目录，
 * 而 workspace_templates 的目录资源必须带上 .operit/config.json。
 * 只跳过构建垃圾（.git、node_modules、.opm_* 与 excludePrefixes 里的前缀）。
 */
function walkResourceDirectory(
    projectDir: string,
    rootRel: string,
    excludePrefixes: string[],
    out: string[],
    errors: string[]
): void {
    function walk(dirRel: string, depth: number): void {
        if (depth > 32) {
            errors.push('resource directory is nested too deeply: ' + dirRel);
            return;
        }
        let entries;
        try {
            entries = readdirSync(join(projectDir, dirRel), { withFileTypes: true });
        } catch (e) {
            errors.push('cannot read resource directory ' + dirRel + ': ' + String(e));
            return;
        }
        entries.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
        for (const entry of entries) {
            const name = entry.name;
            const childRel = normalizePath(dirRel + '/' + name);
            if (isExcluded(childRel, excludePrefixes)) continue;
            if (name === '.git' || name === 'node_modules' || name.startsWith('.opm_')) continue;
            if (entry.isSymbolicLink()) {
                errors.push('symbolic links are not supported in resource directories: ' + childRel);
                continue;
            }
            if (entry.isDirectory()) {
                walk(childRel, depth + 1);
            } else if (entry.isFile()) {
                out.push(childRel);
            } else {
                errors.push('unsupported entry in resource directory: ' + childRel);
            }
        }
    }
    walk(rootRel, 0);
}

export function collectManifestResources(
    projectDir: string,
    manifest: Record<string, unknown>,
    excludePrefixes: string[]
): ManifestResourceResult {
    const errors: string[] = [];
    const files = new Set<string>();
    const resourcesByKey = new Map<string, ResourceRecord>();
    const resourcesByLowerKey = new Map<string, ResourceRecord>();

    const rawResources = manifest.resources;
    if (rawResources !== undefined) {
        if (!Array.isArray(rawResources)) {
            errors.push('manifest.resources must be an array');
        } else {
            rawResources.forEach(function (raw, index) {
                const label = 'resources[' + index + ']';
                if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
                    errors.push(label + ' must be an object');
                    return;
                }
                const rec = raw as Record<string, unknown>;
                const key = rec.key;
                if (typeof key !== 'string' || key.trim() === '') {
                    errors.push(label + '.key must be a non-empty string');
                    return;
                }
                if (resourcesByKey.has(key)) {
                    errors.push('duplicate resource key: ' + key);
                    return;
                }
                let mime = '';
                if (rec.mime !== undefined) {
                    if (typeof rec.mime !== 'string') {
                        errors.push(label + '.mime must be a string');
                    } else {
                        mime = rec.mime.trim().toLowerCase();
                    }
                }
                const rel = safeArchivePath(rec.path, label + '.path', errors);
                if (rel === null) return;
                const kind = kindOf(join(projectDir, rel));
                if (kind === 'none') {
                    errors.push('resource "' + key + '" path not found: ' + rel);
                    return;
                }
                if (kind === 'other') {
                    errors.push('resource "' + key + '" path is not a file or directory: ' + rel);
                    return;
                }
                const record: ResourceRecord = { key: key, path: rel, directory: kind === 'dir', mime: mime };
                resourcesByKey.set(key, record);
                if (!resourcesByLowerKey.has(key.toLowerCase())) {
                    resourcesByLowerKey.set(key.toLowerCase(), record);
                }
                if (!record.directory) {
                    files.add(rel);
                    return;
                }
                const expanded: string[] = [];
                walkResourceDirectory(projectDir, rel, excludePrefixes, expanded, errors);
                if (expanded.length === 0) {
                    errors.push('resource "' + key + '" directory contains no files: ' + rel);
                }
                for (const item of expanded) files.add(item);
            });
        }
    }

    // ---- wasm_modules[].path
    const rawWasm = manifest.wasm_modules;
    if (rawWasm !== undefined) {
        if (!Array.isArray(rawWasm)) {
            errors.push('manifest.wasm_modules must be an array');
        } else {
            rawWasm.forEach(function (raw, index) {
                const label = 'wasm_modules[' + index + ']';
                if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
                    errors.push(label + ' must be an object');
                    return;
                }
                const rec = raw as Record<string, unknown>;
                const rel = safeArchivePath(rec.path, label + '.path', errors);
                if (rel === null) return;
                if (!/\.wasm$/i.test(rel)) {
                    errors.push(label + '.path must end with .wasm: ' + rel);
                }
                const kind = kindOf(join(projectDir, rel));
                if (kind === 'none') errors.push(label + '.path not found: ' + rel);
                else if (kind !== 'file') errors.push(label + '.path is not a file: ' + rel);
                else files.add(rel);
            });
        }
    }

    // ---- public_api（顶层字段，自包含 TS 客户端）
    const rawPublicApi = manifest.public_api;
    if (rawPublicApi !== undefined) {
        const rel = safeArchivePath(rawPublicApi, 'public_api', errors);
        if (rel !== null) {
            const kind = kindOf(join(projectDir, rel));
            if (kind === 'none') errors.push('public_api not found: ' + rel);
            else if (kind !== 'file') errors.push('public_api is not a file: ' + rel);
            else files.add(rel);
        }
    }

    // ---- workflow_templates / workspace_templates 的 resource_key
    function checkTemplates(field: 'workflow_templates' | 'workspace_templates', wantDirectory: boolean): void {
        const raw = manifest[field];
        if (raw === undefined) return;
        if (!Array.isArray(raw)) {
            errors.push('manifest.' + field + ' must be an array');
            return;
        }
        raw.forEach(function (item, index) {
            const label = field + '[' + index + ']';
            if (item === null || typeof item !== 'object' || Array.isArray(item)) {
                errors.push(label + ' must be an object');
                return;
            }
            const rec = item as Record<string, unknown>;
            if (typeof rec.id !== 'string' || rec.id.trim() === '') {
                errors.push(label + '.id must be a non-empty string');
            }
            const key = rec.resource_key;
            if (typeof key !== 'string' || key.trim() === '') {
                errors.push(label + '.resource_key must be a non-empty string');
                return;
            }
            const resource = resourcesByKey.get(key);
            if (resource === undefined) {
                errors.push(label + '.resource_key "' + key + '" does not match any resources[].key');
                return;
            }
            if (wantDirectory && !resource.directory) {
                errors.push(label + '.resource_key "' + key + '" must reference a directory resource');
                return;
            }
            if (!wantDirectory && resource.directory) {
                errors.push(label + '.resource_key "' + key + '" must reference a file resource');
                return;
            }
            if (wantDirectory) {
                const configRel = normalizePath(resource.path + '/.operit/config.json');
                if (!existsSync(join(projectDir, configRel))) {
                    errors.push('workspace template resource "' + key + '" must contain .operit/config.json');
                }
                return;
            }
            // 文档要求 workflow 模板是可反序列化的 JSON。
            try {
                JSON.parse(readFileSync(join(projectDir, resource.path), 'utf8'));
            } catch (e) {
                errors.push(label + ' resource "' + key + '" is not valid JSON: ' + String(e));
            }
        });
    }
    checkTemplates('workflow_templates', false);
    checkTemplates('workspace_templates', true);

    // ---- logo（按 key 不区分大小写匹配）
    const rawLogo = manifest.logo;
    if (rawLogo !== undefined) {
        if (typeof rawLogo !== 'string' || rawLogo.trim() === '') {
            errors.push('manifest.logo must be a non-empty resource key');
        } else {
            const record = resourcesByLowerKey.get(rawLogo.toLowerCase());
            if (record === undefined) {
                errors.push('manifest.logo "' + rawLogo + '" does not match any resources[].key');
            } else if (record.directory) {
                errors.push('manifest.logo "' + rawLogo + '" must reference a file resource');
            } else {
                const mime = record.mime.split(';')[0].trim();
                if (!LOGO_MIMES.has(mime) && !LOGO_EXTENSION.test(record.path)) {
                    errors.push('manifest.logo "' + rawLogo + '" must be an SVG, PNG, JPEG or WebP file');
                }
            }
        }
    }

    return { files: Array.from(files).sort(), errors: errors };
}
