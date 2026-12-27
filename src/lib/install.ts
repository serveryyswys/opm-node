/**
 * 从 Operit 插件市场安装 toolpkg 到 node_modules/@作者/包id。
 *
 * 不写 package-lock.json：已安装包清单与来源记录在工程根的 operit-package.json。
 * 每次安装先按云端市场选择与当前宿主 ToolPkg API 版本兼容的最新版本，再与本地记录比较；
 * 只有云端版本更高才重新下载。解包前校验资产 SHA-256，解包时拒绝绝对路径和 .. 路径。
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { downloadMarketAsset, marketAssetForVersion, marketEntryLogin, marketEntryRuntimeId, resolveMarketPackage, selectCompatibleVersion } from './market';
import { compareVersions, isApiVersionCompatible } from './semver';
import { t } from './locale';
import { readZip } from './zip';
import { SUPPORTED_API_VERSIONS } from './type-sdk';
import { localizedText } from './project';

const requireFromHere = createRequire(__filename);
export const OPERIT_PACKAGE_FILE = 'operit-package.json';

export interface OperitPackageEntry {
    name: string; spec: string; author: string; toolpkgId: string; marketAuthor: string;
    entryId: string; versionId: string; version: string; apiVersion: string; assetUrl: string; sha256: string; installedAt: string;
}
export interface OperitPackageFile { schemaVersion: 1; packages: Record<string, OperitPackageEntry> }

export function operitPackageFilePath(projectDir: string): string { return join(resolve(projectDir), OPERIT_PACKAGE_FILE); }

export function readOperitPackageFile(projectDir: string): OperitPackageFile {
    const file = operitPackageFilePath(projectDir);
    if (!existsSync(file)) return { schemaVersion: 1, packages: {} };
    try {
        const parsed = JSON.parse(readFileSync(file, 'utf8')) as OperitPackageFile;
        if (parsed === null || typeof parsed !== 'object' || parsed.packages === null || typeof parsed.packages !== 'object' || Array.isArray(parsed.packages)) {
            throw new Error('expected an object with a packages map');
        }
        return { schemaVersion: 1, packages: parsed.packages };
    } catch (e) {
        throw new Error(OPERIT_PACKAGE_FILE + ' is not valid: ' + (e instanceof Error ? e.message : String(e)));
    }
}

export function writeOperitPackageFile(projectDir: string, file: OperitPackageFile): void {
    writeFileSync(operitPackageFilePath(projectDir), JSON.stringify({ schemaVersion: 1, packages: file.packages }, null, 2) + '\n', 'utf8');
}

export interface InstallOptions { hostApiVersion?: string; silent?: boolean }
export interface InstallResult { status: 'installed' | 'updated' | 'up-to-date' | 'skipped'; name: string; spec: string; version?: string; apiVersion?: string; path?: string; previousVersion?: string; message?: string }

export interface InstallSpec { author: string | null; packageName: string }

/**
 * `@author/name` 按市场作者解析；不带 @ 的单个词按包标识或标题解析（author 为 null）。
 * 标题可以包含空格和中文，CLI 需要把带空格的标题作为一个参数传入。
 */
export function parseInstallSpec(spec: string): InstallSpec {
    const trimmed = spec.trim();
    if (trimmed.startsWith('@')) {
        const match = /^@([^/\s]+)\/([^\s]+)$/.exec(trimmed);
        if (match === null) throw new Error('package spec must look like @author/package or a package name: ' + spec);
        return { author: match[1], packageName: match[2] };
    }
    if (trimmed === '' || trimmed.indexOf('/') >= 0 || trimmed.indexOf('\\') >= 0) {
        throw new Error('package spec must look like @author/package or a package name: ' + spec);
    }
    return { author: null, packageName: trimmed };
}

function defaultHostApiVersion(): string {
    const fromEnv = process.env.OPERIT_API_VERSION;
    if (fromEnv !== undefined && fromEnv.trim() !== '') return fromEnv.trim();
    return SUPPORTED_API_VERSIONS[SUPPORTED_API_VERSIONS.length - 1];
}

function npmScopePart(value: string): string {
    return value.trim().toLowerCase().replace(/[^a-z0-9._~-]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
}

function manifestAuthorLogin(manifest: Record<string, unknown>): string | null {
    const author = manifest.author;
    if (typeof author === 'string') return author;
    if (Array.isArray(author)) {
        const first = author.find(item => typeof item === 'string' && item.trim() !== '');
        return typeof first === 'string' ? first : null;
    }
    return null;
}

function safeArchivePath(path: string): boolean {
    if (path === '' || path.indexOf('\\') >= 0 || path.startsWith('/')) return false;
    return path.split('/').every(part => part !== '' && part !== '.' && part !== '..');
}

function readArchiveManifest(entries: Array<{ path: string; content: Buffer }>): Record<string, unknown> {
    const json = entries.find(entry => entry.path === 'manifest.json');
    const hjson = entries.find(entry => entry.path === 'manifest.hjson');
    let parsed: unknown;
    if (json !== undefined) parsed = JSON.parse(json.content.toString('utf8'));
    else if (hjson !== undefined) {
        const HJSON = requireFromHere('hjson') as { parse(text: string): unknown };
        parsed = HJSON.parse(hjson.content.toString('utf8'));
    } else throw new Error('downloaded toolpkg has no manifest.json or manifest.hjson');
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('downloaded toolpkg manifest is not an object');
    return parsed as Record<string, unknown>;
}

function removeIfExists(path: string): void {
    if (existsSync(path)) rmSync(path, { recursive: true, force: true });
}

/**
 * 生成根 index.js：运行时读取 manifest.json 的 main 并转发导出。
 * 外部项目 require/import 安装名（@作者/包id）时由 package.json main 落到这里，
 * 不依赖原 toolpkg 是否在根目录提供了 index.js。
 */
function generatedIndexSource(): string {
    return [
        "'use strict';",
        '',
        '// Generated by @serveryyswys/opm install: follow manifest.json main for bare imports.',
        "const manifest = require('./manifest.json');",
        "const main = typeof manifest.main === 'string' && manifest.main.trim() !== '' ? manifest.main.trim().replace(/\\\\/g, '/').replace(/^\\.\\//, '') : 'main.js';",
        "module.exports = require('./' + main);",
        ''
    ].join('\n');
}

export async function installMarketPackage(projectDir: string, spec: string, options: InstallOptions = {}): Promise<InstallResult> {
    const root = resolve(projectDir);
    const parsed = parseInstallSpec(spec);
    const requestedSpec = parsed.author === null ? parsed.packageName : '@' + parsed.author + '/' + parsed.packageName;
    const hostApiVersion = options.hostApiVersion === undefined ? defaultHostApiVersion() : options.hostApiVersion.trim();
    const say = (line: string): void => { if (options.silent !== true) process.stdout.write(line + '\n'); };
    say(t('install.resolving', { spec: requestedSpec }));
    const entry = await resolveMarketPackage(parsed.author, parsed.packageName);
    const chosen = selectCompatibleVersion(entry, hostApiVersion);
    const state = readOperitPackageFile(root);
    const marketAuthor = marketEntryLogin(entry);
    const runtimeId = marketEntryRuntimeId(entry);
    // 记录稳定的 @市场作者/运行时包id，裸标题或显示标题以后变化也能继续更新。
    const marketSpec = '@' + marketAuthor + '/' + (runtimeId.trim() === '' ? entry.id : runtimeId);
    if (chosen === null) {
        const message = t('install.noCompatible', { spec: requestedSpec, current: hostApiVersion });
        say(message);
        return { status: 'skipped', name: marketSpec, spec: marketSpec, message: message };
    }
    const asset = marketAssetForVersion(entry, chosen);
    if (asset === null) {
        const message = t('install.noCompatible', { spec: requestedSpec, current: hostApiVersion });
        say(message);
        return { status: 'skipped', name: marketSpec, spec: marketSpec, version: chosen.version, message: message };
    }
    const existingEntry = Object.values(state.packages).find(item => item.entryId === entry.id);
    const installedDir = existingEntry === undefined ? null : join(root, 'node_modules', existingEntry.name);
    if (existingEntry !== undefined && installedDir !== null && existsSync(installedDir)) {
        let cmp = 0;
        try { cmp = compareVersions(existingEntry.version, chosen.version); } catch (e) { cmp = 0; }
        if (cmp >= 0) {
            say(t('install.uptodate', { name: existingEntry.name, version: existingEntry.version }));
            return { status: 'up-to-date', name: existingEntry.name, spec: existingEntry.spec, version: existingEntry.version, apiVersion: existingEntry.apiVersion, path: installedDir };
        }
    }
    say(t('install.downloading', { file: marketSpec + '@' + chosen.version }));
    const download = await downloadMarketAsset(asset);
    const entries = readZip(download.bytes);
    for (const file of entries) {
        if (!safeArchivePath(file.path)) throw new Error('downloaded toolpkg contains an unsafe archive path: ' + file.path);
    }
    const manifest = readArchiveManifest(entries);
    const manifestMainRaw = typeof manifest.main === 'string' ? manifest.main.trim() : '';
    const manifestMain = (manifestMainRaw === '' ? 'main.js' : manifestMainRaw).replace(/\\/g, '/').replace(/^\.\//, '');
    if (!safeArchivePath(manifestMain)) throw new Error('downloaded toolpkg manifest has an invalid main entry: ' + String(manifest.main));
    const apiVersion = typeof manifest.api_version === 'string' && manifest.api_version.trim() !== '' ? manifest.api_version.trim() : '1.0.0';
    let compatible = false;
    try { compatible = isApiVersionCompatible(apiVersion, hostApiVersion); } catch (e) { compatible = false; }
    if (!compatible) {
        const message = t('install.skipped', { name: requestedSpec, version: chosen.version, required: apiVersion, current: hostApiVersion });
        say(message);
        return { status: 'skipped', name: marketSpec, spec: marketSpec, version: chosen.version, apiVersion: apiVersion, message: message };
    }
    const toolpkgId = typeof manifest.toolpkg_id === 'string' ? manifest.toolpkg_id : runtimeId;
    if (toolpkgId === undefined || toolpkgId.trim() === '') throw new Error('downloaded toolpkg manifest has no toolpkg_id');
    const manifestAuthorRaw = manifestAuthorLogin(manifest);
    const author = npmScopePart(manifestAuthorRaw === null ? marketAuthor : manifestAuthorRaw);
    const scope = author === '' ? npmScopePart(marketAuthor) : author;
    if (scope === '') throw new Error('cannot determine the npm author scope for ' + toolpkgId);
    const idPart = npmScopePart(toolpkgId);
    if (idPart === '') throw new Error('toolpkg_id cannot be used as a package name: ' + toolpkgId);
    const name = '@' + scope + '/' + idPart;
    const scopeDir = join(root, 'node_modules', '@' + scope);
    const targetDir = join(scopeDir, idPart);
    const stageDir = join(scopeDir, '.opm-stage-' + process.pid + '-' + Date.now());
    const backupDir = join(scopeDir, '.opm-backup-' + process.pid + '-' + Date.now());
    mkdirSync(stageDir, { recursive: true });
    try {
        for (const file of entries) {
            if (file.path === 'package.json') continue;
            const destination = join(stageDir, ...file.path.split('/'));
            mkdirSync(dirname(destination), { recursive: true });
            writeFileSync(destination, file.content);
        }
        if (!entries.some(file => file.path === 'manifest.json')) {
            writeFileSync(join(stageDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
        }
        if (manifestMain !== 'index.js') {
            writeFileSync(join(stageDir, 'index.js'), generatedIndexSource(), 'utf8');
        }
        const generated = {
            name: name, version: chosen.version, private: true,
            description: localizedText(manifest.description, ''),
            main: 'index.js',
            operit: { toolpkgId: toolpkgId, apiVersion: apiVersion, marketEntryId: entry.id, marketVersionId: chosen.id, author: scope, manifestMain: manifestMain }
        };
        writeFileSync(join(stageDir, 'package.json'), JSON.stringify(generated, null, 2) + '\n', 'utf8');
        const previousVersion = existingEntry === undefined ? undefined : existingEntry.version;
        const targetExisted = existsSync(targetDir);
        if (targetExisted) renameSync(targetDir, backupDir);
        try { renameSync(stageDir, targetDir); }
        catch (e) { if (targetExisted && existsSync(backupDir) && !existsSync(targetDir)) renameSync(backupDir, targetDir); throw e; }
        if (targetExisted) removeIfExists(backupDir);
        if (existingEntry !== undefined && existingEntry.name !== name) delete state.packages[existingEntry.name];
        state.packages[name] = {
            name: name, spec: marketSpec, author: scope, toolpkgId: toolpkgId, marketAuthor: marketAuthor,
            entryId: entry.id, versionId: chosen.id, version: chosen.version, apiVersion: apiVersion,
            assetUrl: asset.url || '', sha256: download.sha256, installedAt: new Date().toISOString()
        };
        writeOperitPackageFile(root, state);
        const status = previousVersion === undefined ? 'installed' : 'updated';
        if (previousVersion === undefined) say(t('install.installed', { name: name, version: chosen.version, path: targetDir }));
        else say(t('install.updated', { name: name, from: previousVersion, to: chosen.version, path: targetDir }));
        return { status: status, name: name, spec: marketSpec, version: chosen.version, apiVersion: apiVersion, path: targetDir, previousVersion: previousVersion };
    } catch (e) {
        removeIfExists(stageDir);
        throw e;
    }
}

export async function installAllMarketPackages(projectDir: string, options: InstallOptions = {}): Promise<InstallResult[]> {
    const state = readOperitPackageFile(projectDir);
    const entries = Object.values(state.packages);
    if (entries.length === 0) {
        if (options.silent !== true) process.stdout.write(t('install.none') + '\n');
        return [];
    }
    const results: InstallResult[] = [];
    for (const item of entries) {
        results.push(await installMarketPackage(projectDir, item.spec, options));
    }
    if (options.silent !== true) process.stdout.write(t('install.allDone', { count: results.length }) + '\n');
    return results;
}

export interface UninstallResult { ok: boolean; name: string; removed: boolean }

export function uninstallMarketPackage(projectDir: string, spec: string): UninstallResult {
    const root = resolve(projectDir);
    const parsed = parseInstallSpec(spec);
    if (parsed.author === null) throw new Error('uninstall requires @author/package: ' + spec);
    const wanted = '@' + parsed.author + '/' + parsed.packageName;
    const state = readOperitPackageFile(root);
    const key = Object.keys(state.packages).find(candidate => candidate.toLowerCase() === wanted.toLowerCase());
    if (key === undefined) {
        process.stdout.write(t('uninstall.notInstalled', { spec: wanted }) + '\n');
        return { ok: false, name: wanted, removed: false };
    }
    const entry = state.packages[key];
    const targetDir = join(root, 'node_modules', ...entry.name.split('/'));
    removeIfExists(targetDir);
    delete state.packages[key];
    writeOperitPackageFile(root, state);
    process.stdout.write(t('uninstall.success', { name: entry.name }) + '\n');
    return { ok: true, name: entry.name, removed: true };
}
