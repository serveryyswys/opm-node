/**
 * opm init：从内置的 hello 模板生成一个可构建的 Operit ToolPkg 工程。
 *
 * 模板文件原样随 @serveryyswys/opm 发布，位于包根的 templates/hello/；
 * 复制时替换这几类词：
 *   - com.serveryyswys.hello_toolpkg -> 生成的 toolpkg_id
 *   - operit-plugin-example          -> npm 包名
 *   - Hello ToolPkg / Hello Example / Hello 示例 -> 显示名
 * manifest.json 用 JSON 解析后改字段（显示名可以带引号），TS 源码里的显示名做字符串转义。
 *
 * 目标目录里已存在的文件默认保留（只补缺失的）；--overwrite 才用模板覆盖。
 * 复制完会补 scripts 和 devDependencies，并按 install 选项决定是否跑 npm install。
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { NODE_OPERIT_PACKAGE } from './contract';
import { installDependencies } from './dependencies';

export const OPM_PACKAGE = '@serveryyswys/opm';
export const INIT_TEMPLATE = 'hello';

export interface InitValues {
    packageName: string;
    toolpkgId: string;
    displayName: string;
    /** manifest.description 的单一文本（写入 zh/en/default 三个键） */
    description: string;
    /** manifest.version 与 package.json 的 version */
    version: string;
    author: string;
    /** 模板只支持 ToolPkg API 1.0.0 / 1.0.1（v100+ 类型） */
    apiVersion: string;
    /** resources[].key；留空表示不写 manifest.logo */
    logo: string;
    /** 其余 manifest 顶层字段（subpackages/resources/wasm_modules/workflow_templates/workspace_templates/requires/public_api） */
    manifestExtras: Record<string, unknown>;
}

export interface InitOptions {
    projectDir: string;
    /** 是否跑 npm install（默认 true） */
    install?: boolean;
    /** 用模板覆盖已存在的文件，并覆盖 package.json 的脚本/依赖字段（默认 false） */
    overwrite?: boolean;
    /** 以下字段不传时取 defaultInitValues() 的默认值 */
    packageName?: string;
    toolpkgId?: string;
    displayName?: string;
    description?: string;
    version?: string;
    author?: string;
    apiVersion?: string;
    logo?: string;
    manifestExtras?: Record<string, unknown>;
}

export interface InitResult {
    ok: boolean;
    created: string[];
    updated: string[];
    unchanged: string[];
    notes: string[];
    errors: string[];
    /** 建议使用者接着执行的命令 */
    nextSteps: string[];
    /** 实际用于替换的名称（校验通过时才有） */
    values?: InitValues;
    template?: string;
}

function readJson(path: string): Record<string, unknown> | null {
    if (!existsSync(path)) {
        return null;
    }
    try {
        return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    } catch (e) {
        return null;
    }
}

function writeJson(path: string, value: unknown): void {
    writeFileSync(path, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

export function validatePackageName(value: string): string | null {
    if (!/^[a-z0-9][a-z0-9._-]{0,213}$/.test(value)) {
        return 'package name must start with a lowercase letter or digit and contain only lowercase letters, digits, ".", "_" or "-" (max 214 characters)';
    }
    return null;
}

export function validateToolpkgId(value: string): string | null {
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(value)) {
        return 'toolpkg id must contain only letters, digits, ".", "_" or "-", and must start with a letter, digit or "_"';
    }
    return null;
}

export function validateDisplayName(value: string): string | null {
    if (value.trim() === '') return 'display name must not be empty';
    if (/[\r\n]/.test(value)) return 'display name must be a single line';
    return null;
}

export function validateAuthor(value: string): string | null {
    if (/[\r\n]/.test(value)) return 'author must be a single line';
    return null;
}

export function validateDescription(value: string): string | null {
    if (/[\r\n]/.test(value)) return 'description must be a single line';
    return null;
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function validateVersion(value: string): string | null {
    if (!SEMVER.test(value)) return 'version must be a semantic version such as 0.1.0';
    return null;
}

export function validateApiVersion(value: string): string | null {
    if (value !== '1.0.0' && value !== '1.0.1') return 'api version must be 1.0.0 or 1.0.1 for the hello template';
    return null;
}

export function validateLogo(value: string): string | null {
    if (/[\r\n]/.test(value)) return 'logo must be a single line';
    return null;
}

/** manifest 中除 init 单独询问的标量字段外，允许通过 manifestExtras 覆盖的字段。 */
export const MANIFEST_EXTRA_KEYS = ['subpackages', 'resources', 'wasm_modules', 'workflow_templates', 'workspace_templates', 'requires', 'public_api'] as const;

export function validateManifestExtras(extras: Record<string, unknown>): string[] {
    const errors: string[] = [];
    if (extras === null || typeof extras !== 'object' || Array.isArray(extras)) {
        return ['extra manifest fields must be a JSON object'];
    }
    for (const key of Object.keys(extras)) {
        if ((MANIFEST_EXTRA_KEYS as readonly string[]).indexOf(key) < 0) {
            errors.push('unsupported extra manifest field: ' + key + ' (supported: ' + MANIFEST_EXTRA_KEYS.join(', ') + ')');
            continue;
        }
        if (key === 'public_api') {
            if (typeof extras[key] !== 'string' || (extras[key] as string).trim() === '') {
                errors.push('manifest field public_api must be a non-empty string');
            }
        } else if (!Array.isArray(extras[key])) {
            errors.push('manifest field ' + key + ' must be an array');
        }
    }
    return errors;
}

export type ParsedManifestExtras =
    | { ok: true; value: Record<string, unknown> }
    | { ok: false; error: string };

/** 交互式 prompt/TUI 编辑的是 JSON 文本，提交前用它解析并校验。 */
export function parseManifestExtras(text: string): ParsedManifestExtras {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch (e) {
        return { ok: false, error: 'extra manifest fields are not valid JSON: ' + (e instanceof Error ? e.message : String(e)) };
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, error: 'extra manifest fields must be a JSON object' };
    }
    const errors = validateManifestExtras(parsed as Record<string, unknown>);
    if (errors.length > 0) return { ok: false, error: errors[0] };
    return { ok: true, value: parsed as Record<string, unknown> };
}

export function validateInitValues(values: InitValues): string[] {
    const errors: string[] = [];
    const checks = [
        validatePackageName(values.packageName),
        validateToolpkgId(values.toolpkgId),
        validateDisplayName(values.displayName),
        validateDescription(values.description),
        validateVersion(values.version),
        validateAuthor(values.author),
        validateApiVersion(values.apiVersion),
        validateLogo(values.logo)
    ];
    for (const item of checks) {
        if (item !== null) errors.push(item);
    }
    const extrasErrors = validateManifestExtras(values.manifestExtras);
    for (const item of extrasErrors) errors.push(item);
    if (extrasErrors.length === 0 && values.logo.trim() !== '') {
        const resources = values.manifestExtras.resources;
        let found = false;
        if (Array.isArray(resources)) {
            for (const item of resources) {
                if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
                    const key = (item as Record<string, unknown>).key;
                    if (typeof key === 'string' && key.toLowerCase() === values.logo.trim().toLowerCase()) found = true;
                }
            }
        }
        if (!found) errors.push('logo must reference a resources[].key: ' + values.logo);
    }
    return errors;
}

function sanitizePackageName(projectName: string): string {
    let name = projectName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[._-]+/, '').replace(/[._-]+$/, '');
    if (name === '') name = 'operit-plugin';
    if (name.length > 214) name = name.slice(0, 214).replace(/[._-]+$/, '');
    return name;
}

function localizedText(value: unknown): string | null {
    if (typeof value === 'string' && value.trim() !== '') return value;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        const rec = value as Record<string, unknown>;
        for (const key of ['default', 'zh', 'en']) {
            const value = rec[key];
            if (typeof value === 'string' && value.trim() !== '') return value;
        }
    }
    return null;
}

function existingDisplayName(manifest: Record<string, unknown> | null): string | null {
    return manifest === null ? null : localizedText(manifest.display_name);
}

function collectManifestExtras(manifest: Record<string, unknown> | null): Record<string, unknown> {
    const extras: Record<string, unknown> = {};
    if (manifest === null) return extras;
    for (const key of MANIFEST_EXTRA_KEYS) {
        if (manifest[key] !== undefined) extras[key] = manifest[key];
    }
    return extras;
}

/** 现有工程（manifest/package.json）的当前值优先，否则按目录名生成一套合法默认值。 */
export function defaultInitValues(projectDir: string): InitValues {
    const abs = resolve(projectDir);
    const projectName = basename(abs) || 'operit-plugin';
    const existingPackage = readJson(join(abs, 'package.json'));
    const existingManifest = readJson(join(abs, 'manifest.json'));
    const templateManifest = readJson(join(templateRoot(), 'manifest.json'));

    let packageName = sanitizePackageName(projectName);
    if (existingPackage !== null && typeof existingPackage.name === 'string' && validatePackageName(existingPackage.name) === null) {
        packageName = existingPackage.name;
    }

    let toolpkgId = 'com.example.' + packageName.replace(/[^A-Za-z0-9_.-]/g, '-');
    if (existingManifest !== null && typeof existingManifest.toolpkg_id === 'string' && validateToolpkgId(existingManifest.toolpkg_id) === null) {
        toolpkgId = existingManifest.toolpkg_id;
    }

    const displayName = existingDisplayName(existingManifest) || projectName;

    let author = '';
    if (existingManifest !== null) {
        if (typeof existingManifest.author === 'string') author = existingManifest.author;
        else if (Array.isArray(existingManifest.author) && typeof existingManifest.author[0] === 'string') author = existingManifest.author[0];
    }

    let description = existingManifest === null ? null : localizedText(existingManifest.description);
    if (description === null && templateManifest !== null) description = localizedText(templateManifest.description);

    let version = '0.1.0';
    const versionCandidates = [
        existingManifest === null ? undefined : existingManifest.version,
        existingPackage === null ? undefined : existingPackage.version,
        templateManifest === null ? undefined : templateManifest.version
    ];
    for (const candidate of versionCandidates) {
        if (typeof candidate === 'string' && validateVersion(candidate) === null) { version = candidate; break; }
    }

    let apiVersion = '1.0.0';
    const apiCandidates = [
        existingManifest === null ? undefined : existingManifest.api_version,
        templateManifest === null ? undefined : templateManifest.api_version
    ];
    for (const candidate of apiCandidates) {
        if (typeof candidate === 'string' && validateApiVersion(candidate) === null) { apiVersion = candidate; break; }
    }

    let logo = '';
    if (existingManifest !== null && typeof existingManifest.logo === 'string') logo = existingManifest.logo;

    return {
        packageName: packageName,
        toolpkgId: toolpkgId,
        displayName: displayName,
        description: description === null ? '' : description,
        version: version,
        author: author,
        apiVersion: apiVersion,
        logo: logo,
        manifestExtras: collectManifestExtras(existingManifest)
    };
}

function templateRoot(): string {
    // 编译后在 <包根>/dist/lib/init.js，模板在 <包根>/templates/hello
    return join(__dirname, '..', '..', 'templates', INIT_TEMPLATE);
}

function listFiles(root: string, rel: string, out: string[]): void {
    const entries = readdirSync(rel === '' ? root : join(root, rel), { withFileTypes: true })
        .sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
    for (const entry of entries) {
        const child = rel === '' ? entry.name : rel + '/' + entry.name;
        if (entry.isDirectory()) listFiles(root, child, out);
        else if (entry.isFile()) out.push(child);
    }
}

function escapeForJsString(value: string): string {
    return value
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\r/g, '\\r')
        .replace(/\n/g, '\\n')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

/** 一次扫描替换全部词，替换值里的内容不会被二次替换。 */
function replaceTemplateWords(text: string, values: InitValues, forSource: boolean): string {
    const displayTokens = ['Hello Example Plugin', 'Hello 示例插件', 'Hello ToolPkg', 'Hello Example', 'Hello 示例'];
    const escapeRegex = function (value: string): string {
        return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    };
    // TS 源码里显示名既出现在注释里也出现在双引号字符串里。注释要原样，字符串里的引号/反斜杠要转义。
    // 先把带双引号的显示词换成占位符，做统一替换后再写回转义后的值；普通注释直接写原值。
    const sentinel = '\u0000opm_display_name\u0000';
    let work = text;
    if (forSource) {
        const quoted = new RegExp('"(' + displayTokens.map(escapeRegex).join('|') + ')"', 'g');
        work = work.replace(quoted, function () { return '"' + sentinel + '"'; });
    }
    const shown = values.displayName;
    const pairs: Array<[string, string]> = [
        ['com.serveryyswys.hello_toolpkg', values.toolpkgId],
        ['operit-plugin-example', values.packageName],
        ['Hello Example Plugin', shown],
        ['Hello 示例插件', shown],
        ['Hello ToolPkg', shown],
        ['Hello Example', shown],
        ['Hello 示例', shown]
    ];
    pairs.sort(function (a, b) { return b[0].length - a[0].length; });
    const lookup = new Map<string, string>(pairs);
    const pattern = pairs.map(function (pair) { return escapeRegex(pair[0]); }).join('|');
    work = work.replace(new RegExp(pattern, 'g'), function (match) {
        const replacement = lookup.get(match);
        return replacement === undefined ? match : replacement;
    });
    if (forSource) work = work.split(sentinel).join(escapeForJsString(values.displayName));
    return work;
}

function buildTemplateManifest(templateText: string, values: InitValues): string {
    const manifest = JSON.parse(templateText) as Record<string, unknown>;
    manifest.toolpkg_id = values.toolpkgId;
    manifest.display_name = { zh: values.displayName, en: values.displayName, default: values.displayName };
    if (values.description.trim() === '') delete manifest.description;
    else manifest.description = { zh: values.description, en: values.description, default: values.description };
    manifest.version = values.version;
    manifest.api_version = values.apiVersion;
    if (values.author.trim() === '') delete manifest.author;
    else manifest.author = [values.author];
    if (values.logo.trim() === '') delete manifest.logo;
    else manifest.logo = values.logo;
    for (const key of Object.keys(values.manifestExtras)) {
        manifest[key] = values.manifestExtras[key];
    }
    return JSON.stringify(manifest, null, 2) + '\n';
}

function buildTemplatePackageJson(templateText: string, values: InitValues, projectDir: string): string {
    const pkg = JSON.parse(templateText) as Record<string, unknown>;
    pkg.name = values.packageName;
    pkg.version = values.version;
    if (values.description.trim() === '') delete pkg.description;
    else pkg.description = values.description;
    const scripts = pkg.scripts !== null && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts)
        ? pkg.scripts as Record<string, unknown> : {} as Record<string, unknown>;
    // opm 默认用目录名做产物名；npm 包名和目录名不同时用 --out 对齐 README 里的产物路径。
    scripts.build = values.packageName === basename(projectDir)
        ? 'opm build'
        : 'opm build --out ' + values.packageName;
    pkg.scripts = scripts;
    return JSON.stringify(pkg, null, 2) + '\n';
}

interface TemplateFile { rel: string; content: Buffer | string; }

function renderTemplate(values: InitValues, projectDir: string): TemplateFile[] {
    const root = templateRoot();
    if (!existsSync(root)) {
        throw new Error('built-in template not found: ' + root);
    }
    const rels: string[] = [];
    listFiles(root, '', rels);
    const rendered: TemplateFile[] = [];
    for (const rel of rels) {
        const raw = readFileSync(join(root, rel));
        if (rel === 'manifest.json') {
            rendered.push({ rel: rel, content: buildTemplateManifest(raw.toString('utf8'), values) });
            continue;
        }
        if (raw.includes(0)) {
            rendered.push({ rel: rel, content: raw });
            continue;
        }
        const text = raw.toString('utf8');
        if (rel === 'package.json') {
            rendered.push({ rel: rel, content: buildTemplatePackageJson(text, values, projectDir) });
            continue;
        }
        rendered.push({ rel: rel, content: replaceTemplateWords(text, values, /\.ts$/.test(rel)) });
    }
    return rendered;
}

/** 现有 package.json 不覆盖时沿用旧 init 的补齐行为：只补缺失的字段。 */
function mergeExistingPackage(packagePath: string, values: InitValues): 'updated' | 'unchanged' | 'invalid' {
    const pkg = readJson(packagePath);
    if (pkg === null) return 'invalid';
    let changed = false;
    const scripts = pkg.scripts !== null && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts)
        ? pkg.scripts as Record<string, unknown> : {} as Record<string, unknown>;
    const wantedScripts: Record<string, string> = { build: 'opm build', verify: 'opm verify', typecheck: 'tsc --noEmit' };
    for (const key of Object.keys(wantedScripts)) {
        if (typeof scripts[key] !== 'string') {
            scripts[key] = wantedScripts[key];
            changed = true;
        }
    }
    pkg.scripts = scripts;
    const devDependencies = pkg.devDependencies !== null && typeof pkg.devDependencies === 'object' && !Array.isArray(pkg.devDependencies)
        ? pkg.devDependencies as Record<string, unknown> : {} as Record<string, unknown>;
    for (const name of [OPM_PACKAGE, NODE_OPERIT_PACKAGE, 'typescript']) {
        if (devDependencies[name] === undefined) {
            // latest 由源上的最新决定，不在生成物里钉死一个会过期的号
            devDependencies[name] = 'latest';
            changed = true;
        }
    }
    pkg.devDependencies = devDependencies;
    if (pkg.name === undefined) { pkg.name = values.packageName; changed = true; }
    if (pkg.private === undefined) { pkg.private = true; changed = true; }
    if (changed) {
        writeJson(packagePath, pkg);
        return 'updated';
    }
    return 'unchanged';
}

export function initProject(options: InitOptions): InitResult {
    const projectDir = resolve(options.projectDir);
    const install = options.install !== false;
    const overwrite = options.overwrite === true;
    const created: string[] = [];
    const updated: string[] = [];
    const unchanged: string[] = [];
    const notes: string[] = [];
    const errors: string[] = [];
    const nextSteps: string[] = [];

    const defaults = defaultInitValues(projectDir);
    const values: InitValues = {
        packageName: options.packageName !== undefined ? options.packageName : defaults.packageName,
        toolpkgId: options.toolpkgId !== undefined ? options.toolpkgId : defaults.toolpkgId,
        displayName: options.displayName !== undefined ? options.displayName : defaults.displayName,
        description: options.description !== undefined ? options.description : defaults.description,
        version: options.version !== undefined ? options.version : defaults.version,
        author: options.author !== undefined ? options.author : defaults.author,
        apiVersion: options.apiVersion !== undefined ? options.apiVersion : defaults.apiVersion,
        logo: options.logo !== undefined ? options.logo : defaults.logo,
        manifestExtras: options.manifestExtras !== undefined ? options.manifestExtras : defaults.manifestExtras
    };
    const invalid = validateInitValues(values);
    if (invalid.length > 0) {
        return { ok: false, created: created, updated: updated, unchanged: unchanged, notes: notes, errors: invalid, nextSteps: nextSteps, values: values, template: INIT_TEMPLATE };
    }

    let rendered: TemplateFile[];
    try {
        rendered = renderTemplate(values, projectDir);
    } catch (e) {
        errors.push('cannot read the built-in template: ' + (e instanceof Error ? e.message : String(e)));
        return { ok: false, created: created, updated: updated, unchanged: unchanged, notes: notes, errors: errors, nextSteps: nextSteps, values: values, template: INIT_TEMPLATE };
    }

    if (!existsSync(projectDir)) {
        mkdirSync(projectDir, { recursive: true });
        created.push(projectDir + '/');
    }

    const packagePath = join(projectDir, 'package.json');
    const packageExisted = existsSync(packagePath);
    let packageHandled = false;

    for (const file of rendered) {
        const dest = join(projectDir, file.rel);
        const existed = existsSync(dest);
        if (file.rel === 'package.json' && existed && !overwrite) {
            packageHandled = true;
            continue;
        }
        if (existed && !overwrite) {
            unchanged.push(file.rel);
            continue;
        }
        const dir = join(dest, '..');
        if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
        if (typeof file.content === 'string') writeFileSync(dest, file.content, 'utf8');
        else writeFileSync(dest, file.content);
        if (existed) updated.push(file.rel);
        else created.push(file.rel);
    }

    if (packageExisted && !overwrite) {
        const merged = mergeExistingPackage(packagePath, values);
        if (merged === 'updated') updated.push('package.json');
        else if (merged === 'unchanged') unchanged.push('package.json');
        else errors.push('package.json is not valid JSON; left unchanged');
        packageHandled = true;
    }
    if (packageHandled) notes.push('package.json already existed; only missing scripts and dependencies were added (use --overwrite to replace it)');

    notes.push('scaffolded from the built-in template "' + INIT_TEMPLATE + '"');
    notes.push('package name: ' + values.packageName + '; toolpkg id: ' + values.toolpkgId + '; display name: ' + values.displayName);

    let installOutput = '';
    if (install) {
        const installed = installDependencies(projectDir);
        installOutput = installed.output;
        if (!installed.ok) {
            errors.push('npm install failed:\n' + installOutput.trim());
        } else {
            notes.push('ran npm install');
        }
    } else {
        nextSteps.push('npm install');
    }

    nextSteps.push('npm run build');
    return { ok: errors.length === 0, created: created, updated: updated, unchanged: unchanged, notes: notes, errors: errors, nextSteps: nextSteps, values: values, template: INIT_TEMPLATE };
}
