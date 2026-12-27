/** 读取工程 manifest 与定位构建产物；publish/editpackage/install 共用。 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface ProjectManifest {
    schema_version?: number;
    api_version?: string;
    toolpkg_id: string;
    version: string;
    author?: string | string[];
    main?: string;
    display_name?: unknown;
    description?: unknown;
    [key: string]: unknown;
}

export function localizedText(value: unknown, fallback: string = ''): string {
    if (typeof value === 'string') return value;
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return fallback;
    const record = value as Record<string, unknown>;
    for (const key of ['default', 'zh', 'en', 'zh-CN', 'en-US']) {
        if (typeof record[key] === 'string' && (record[key] as string).trim() !== '') return record[key] as string;
    }
    for (const key of Object.keys(record)) {
        if (typeof record[key] === 'string') return record[key] as string;
    }
    return fallback;
}

export function manifestAuthor(value: unknown): string {
    if (typeof value === 'string') return value.trim();
    if (Array.isArray(value)) {
        for (const item of value) if (typeof item === 'string' && item.trim() !== '') return item.trim();
    }
    return '';
}

export function manifestApiVersion(manifest: ProjectManifest): string {
    return typeof manifest.api_version === 'string' && manifest.api_version.trim() !== '' ? manifest.api_version.trim() : '1.0.0';
}

export function readProjectManifest(projectDir: string): ProjectManifest {
    const dir = resolve(projectDir);
    const file = join(dir, 'manifest.json');
    if (!existsSync(file)) throw new Error('manifest.json not found in ' + dir);
    let parsed: unknown;
    try { parsed = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Error('manifest.json is not valid JSON: ' + (e instanceof Error ? e.message : String(e))); }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('manifest.json must be an object');
    const manifest = parsed as ProjectManifest;
    if (typeof manifest.toolpkg_id !== 'string' || manifest.toolpkg_id.trim() === '') throw new Error('manifest.toolpkg_id is required');
    if (typeof manifest.version !== 'string' || manifest.version.trim() === '') throw new Error('manifest.version is required');
    return manifest;
}

export function artifactPath(projectDir: string, manifest: ProjectManifest): string {
    return join(resolve(projectDir), 'opmbuild', manifest.toolpkg_id + '.' + manifest.version + '.toolpkg');
}
