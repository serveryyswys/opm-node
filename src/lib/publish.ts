/**
 * publish / editpackage / unpublish 的业务流程。
 *
 * 交互字段与不可变字段分开：version、api_version、toolpkg_id、main 与构建产物每次从工程读取；
 * 标题、简介、详情、分类、允许公开更新、changelog 与应用版本范围由用户填写。
 * 本地修改版存放在 <project>/.opm/state.json；上次发行版快照也在这里，供下次表单展示默认值。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import readline from 'node:readline/promises';
import { t } from './locale';
import { requireCredentials, ensureMarketSession, githubCredentials } from './auth';
import { runFormTui, promptForm } from './form';
import type { FormField } from './form';
import { artifactPath, localizedText, manifestApiVersion, readProjectManifest } from './project';
import type { ProjectManifest } from './project';
import { compareVersions } from './semver';
import { uploadPackageToGitHubForge } from './github';
import {
    fetchMarketManifest, findOwnedEntry, normalizeMarketArtifactId, publishMarketEntry, publishMarketVersion,
    updateMarketEntry, withdrawMarketEntry
} from './market';
import type { MarketEntry, MarketEntryPatch, MarketManifestCategory, MarketPublishRequest } from './market';
import type { MarketSession } from './account-types';

export interface PackageFields {
    title: string;
    description: string;
    detail: string;
    categoryId: string;
    allowPublicUpdates: boolean;
    changelog: string;
    minAppVer: string;
    maxAppVer: string;
}
export type MetadataFields = Pick<PackageFields, 'title' | 'description' | 'detail' | 'categoryId' | 'allowPublicUpdates'>;

export interface PackageDraft extends Partial<PackageFields> { savedAt?: string }
export interface PublishedSnapshot extends PackageFields {
    entryId: string; version: string; versionId?: string; assetName?: string; publishedAt: string; withdrawn?: boolean;
}
export interface LocalPackageState { version: 1; entryId?: string; lastPublished?: PublishedSnapshot; draft?: PackageDraft }

export function localStatePath(projectDir: string): string { return join(resolve(projectDir), '.opm', 'state.json'); }

export function readLocalState(projectDir: string): LocalPackageState {
    const file = localStatePath(projectDir);
    if (!existsSync(file)) return { version: 1 };
    try {
        const parsed = JSON.parse(readFileSync(file, 'utf8')) as LocalPackageState;
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { version: 1 };
        return parsed;
    } catch (e) {
        throw new Error('local package state is not valid JSON: ' + file + ': ' + (e instanceof Error ? e.message : String(e)));
    }
}

export function writeLocalState(projectDir: string, state: LocalPackageState): void {
    const dir = join(resolve(projectDir), '.opm');
    mkdirSync(dir, { recursive: true });
    writeFileSync(localStatePath(projectDir), JSON.stringify(state, null, 2) + '\n', 'utf8');
}

/** 项目根的市场介绍文件：description.md 是简介，publish.md 是详细介绍。 */
export interface MarketIntroFiles { description?: string; detail?: string }

export function readMarketIntroFiles(projectDir: string): MarketIntroFiles {
    const root = resolve(projectDir);
    const files: MarketIntroFiles = {};
    const descriptionFile = join(root, 'description.md');
    if (existsSync(descriptionFile)) files.description = readFileSync(descriptionFile, 'utf8').trim();
    const publishFile = join(root, 'publish.md');
    if (existsSync(publishFile)) files.detail = readFileSync(publishFile, 'utf8').trim();
    return files;
}

function fieldsFromManifest(manifest: ProjectManifest, categories: MarketManifestCategory[]): PackageFields {
    const apiVersion = manifestApiVersion(manifest);
    const title = localizedText(manifest.display_name, manifest.toolpkg_id);
    const description = localizedText(manifest.description, '');
    const preferred = categories.find(category => category.id === 'other') || categories[0];
    const isV1 = apiVersion.split('.')[0] === '1';
    return {
        title: title, description: description, detail: description,
        categoryId: preferred === undefined ? '' : preferred.id, allowPublicUpdates: true, changelog: '',
        minAppVer: isV1 ? '1.0.0' : '2.0.0', maxAppVer: isV1 ? '1.99.99' : '2.99.99'
    };
}

function fieldsFromEntry(entry: MarketEntry): MetadataFields {
    return {
        title: entry.title || '', description: entry.description || '', detail: entry.detail || '',
        categoryId: entry.categoryId || '', allowPublicUpdates: entry.allowPublicUpdates !== false
    };
}

function mergeDefined(base: PackageFields, overlay: Partial<PackageFields> | undefined): PackageFields {
    if (overlay === undefined) return { ...base };
    const merged: PackageFields = { ...base };
    for (const key of Object.keys(base) as Array<keyof PackageFields>) {
        if (overlay[key] !== undefined) (merged as unknown as Record<string, unknown>)[key] = overlay[key];
    }
    return merged;
}

function semverError(value: string): string | null {
    try { compareVersions(value, '0.0.0'); return null; }
    catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        const invalid = /^invalid semantic version: (.*)$/.exec(message);
        return invalid === null ? message : t('publish.error.semver', { value: invalid[1] });
    }
}

export function validatePackageFields(fields: PackageFields, categories: MarketManifestCategory[]): string[] {
    const errors: string[] = [];
    if (fields.title.trim() === '') errors.push(t('publish.error.titleRequired'));
    if (fields.description.trim() === '') errors.push(t('publish.error.descriptionRequired'));
    if (fields.detail.trim() === '') errors.push(t('publish.error.detailRequired'));
    const categoryIds = categories.map(category => category.id);
    if (categoryIds.length > 0 && categoryIds.indexOf(fields.categoryId) < 0) errors.push(t('publish.error.unknownCategory', { categoryId: fields.categoryId, available: categoryIds.join(', ') }));
    const minError = semverError(fields.minAppVer);
    const maxError = semverError(fields.maxAppVer);
    if (minError !== null) errors.push(minError);
    else if (maxError !== null) errors.push(maxError);
    else if (compareVersions(fields.minAppVer, fields.maxAppVer) > 0) errors.push(t('publish.error.minGreaterMax'));
    return errors;
}

function fieldDefinitions(fields: PackageFields, categories: MarketManifestCategory[], mode: 'publish' | 'edit'): FormField[] {
    const categoryIds = categories.map(category => category.id);
    const definitions: FormField[] = [
        { key: 'title', label: t('publish.field.title'), hint: t('publish.field.titleHint'), validate: value => value.trim() === '' ? t('publish.error.titleRequired') : null },
        { key: 'description', label: t('publish.field.description'), hint: t('publish.field.descriptionHint'), multiline: true, validate: value => value.trim() === '' ? t('publish.error.descriptionRequired') : null },
        { key: 'detail', label: t('publish.field.detail'), hint: t('publish.field.detailHint'), multiline: true, validate: value => value.trim() === '' ? t('publish.error.detailRequired') : null },
        { key: 'categoryId', label: t('publish.field.categoryId'), hint: categoryIds.length > 0 ? t('publish.field.categoryHint', { ids: categoryIds.join(', ') }) : t('publish.field.categoryHintEmpty'), validate: value => categoryIds.length > 0 && categoryIds.indexOf(value.trim()) < 0 ? t('publish.error.unknownCategory', { categoryId: value, available: categoryIds.join(', ') }) : null },
        { key: 'allowPublicUpdates', label: t('publish.field.allowPublicUpdates'), hint: t('publish.field.allowPublicUpdatesHint'), validate: value => /^(true|false)$/i.test(value.trim()) ? null : t('publish.error.allowPublicUpdates') }
    ];
    if (mode === 'publish') {
        definitions.push(
            { key: 'changelog', label: t('publish.field.changelog'), hint: t('publish.field.changelogHint'), validate: () => null },
            { key: 'minAppVer', label: t('publish.field.minAppVer'), hint: t('publish.field.minAppVerHint'), validate: value => semverError(value) },
            { key: 'maxAppVer', label: t('publish.field.maxAppVer'), hint: t('publish.field.maxAppVerHint'), validate: value => semverError(value) }
        );
    }
    void fields;
    return definitions;
}

function formStrings(fields: PackageFields): Record<string, string> {
    return {
        title: fields.title, description: fields.description, detail: fields.detail, categoryId: fields.categoryId,
        allowPublicUpdates: fields.allowPublicUpdates ? 'true' : 'false', changelog: fields.changelog,
        minAppVer: fields.minAppVer, maxAppVer: fields.maxAppVer
    };
}

function fieldsFromStrings(values: Record<string, string>, fallback: PackageFields): PackageFields {
    return {
        title: values.title === undefined ? fallback.title : values.title,
        description: values.description === undefined ? fallback.description : values.description,
        detail: values.detail === undefined ? fallback.detail : values.detail,
        categoryId: values.categoryId === undefined ? fallback.categoryId : values.categoryId,
        allowPublicUpdates: values.allowPublicUpdates === undefined ? fallback.allowPublicUpdates : values.allowPublicUpdates.trim().toLowerCase() === 'true',
        changelog: values.changelog === undefined ? fallback.changelog : values.changelog,
        minAppVer: values.minAppVer === undefined ? fallback.minAppVer : values.minAppVer,
        maxAppVer: values.maxAppVer === undefined ? fallback.maxAppVer : values.maxAppVer
    };
}

function say(line: string): void { process.stdout.write(line + '\n'); }

async function fillForm(mode: 'publish' | 'edit', fields: PackageFields, categories: MarketManifestCategory[], options: { interactive?: boolean; tui?: boolean }): Promise<PackageFields | null> {
    if (options.interactive !== true && options.tui !== true) return fields;
    const definitions = fieldDefinitions(fields, categories, mode);
    const title = mode === 'publish' ? t('publish.title') : t('publish.editTitle');
    const values = options.tui === true
        ? await runFormTui(title, definitions, formStrings(fields))
        : await promptForm(title, definitions, formStrings(fields));
    if (values === null) return null;
    return fieldsFromStrings(values, fields);
}

export interface PublishOptions {
    projectDir: string; local?: boolean; interactive?: boolean; tui?: boolean; entryId?: string;
    overrides?: Partial<PackageFields>;
}
export interface PublishOutcome { ok: boolean; cancelled?: boolean; savedDraft?: boolean; entryId?: string; versionId?: string; version?: string; fields?: PackageFields }

export async function publishProject(options: PublishOptions): Promise<PublishOutcome> {
    const projectDir = resolve(options.projectDir);
    const manifest = readProjectManifest(projectDir);
    const version = manifest.version.trim();
    const apiVersion = manifestApiVersion(manifest);
    const artifact = artifactPath(projectDir, manifest);
    if (!existsSync(artifact)) throw new Error(t('publish.error.artifactMissing', { path: artifact }));
    const state = readLocalState(projectDir);
    const credentials = options.local === true ? null : requireCredentials();
    const session = options.local === true ? null : await ensureMarketSession();
    const marketManifest = await fetchMarketManifest();
    const categories = Array.isArray(marketManifest.categories) ? marketManifest.categories : [];
    const base = fieldsFromManifest(manifest, categories);
    let defaults: PackageFields = base;
    if (state.lastPublished !== undefined) {
        const previous: Partial<PackageFields> = state.lastPublished;
        defaults = mergeDefined(defaults, previous);
        say(t('publish.previous', { version: state.lastPublished.version, entryId: state.lastPublished.entryId, title: state.lastPublished.title, categoryId: state.lastPublished.categoryId }));
    }
    if (state.draft !== undefined) {
        defaults = mergeDefined(defaults, state.draft);
        say(t('publish.draft', { path: localStatePath(projectDir), fields: JSON.stringify(state.draft) }));
    }
    defaults = mergeDefined(defaults, readMarketIntroFiles(projectDir));
    defaults = mergeDefined(defaults, options.overrides);
    say(t('publish.package', { id: manifest.toolpkg_id, version: version, apiVersion: apiVersion, artifact: artifact }));
    const filled = await fillForm('publish', defaults, categories, options);
    if (filled === null) return { ok: false, cancelled: true };
    const fields: PackageFields = { ...filled, title: filled.title.trim(), description: filled.description.trim(), detail: filled.detail.trim(), categoryId: filled.categoryId.trim() };
    const errors = validatePackageFields(fields, categories);
    if (errors.length > 0) throw new Error(t('publish.error.invalid', { errors: errors.join('; ') }));
    if (options.local === true) {
        state.draft = { ...fields, savedAt: new Date().toISOString() };
        writeLocalState(projectDir, state);
        say(t('publish.savedDraft', { path: localStatePath(projectDir) }));
        return { ok: true, savedDraft: true, fields: fields };
    }
    if (credentials === null || session === null) throw new Error('not logged in');
    const github = githubCredentials();
    const tagName = 'package-' + normalizeMarketArtifactId(manifest.toolpkg_id) + '-v' + version;
    say(t('publish.uploading', { file: basename(artifact), tag: tagName }));
    const upload = await uploadPackageToGitHubForge(github, artifact, manifest.toolpkg_id, version, fields.title, apiVersion);
    const request: MarketPublishRequest = {
        type: 'package', title: fields.title, description: fields.description, detail: fields.detail || fields.description,
        categoryId: fields.categoryId, allowPublicUpdates: fields.allowPublicUpdates,
        version: { version: version, formatVer: 'toolpkg_v2', minAppVer: fields.minAppVer, apiVersion: apiVersion, maxAppVer: fields.maxAppVer, changelog: fields.changelog === '' ? undefined : fields.changelog, projectId: normalizeMarketArtifactId(manifest.toolpkg_id), runtimePackageId: manifest.toolpkg_id },
        asset: { kind: 'github_release_asset', url: upload.assetUrl, ghOwner: upload.owner, ghRepo: upload.repo, ghReleaseTag: upload.tagName, assetName: upload.assetName, sha256: upload.sha256 }
    };
    say(t('publish.publishing', { id: manifest.toolpkg_id, version: version }));
    const existing = await findOwnedEntry(session.session, manifest.toolpkg_id, options.entryId || state.entryId);
    let entryId: string;
    let versionId: string;
    if (existing === null) {
        const response = await publishMarketEntry(session.session, request);
        entryId = response.entryId || (response.item && response.item.id) || (response.entry && response.entry.id) || '';
        versionId = response.versionId || (response.entry && response.entry.latestVersion && response.entry.latestVersion.id) || (response.item && response.item.latestVersion && response.item.latestVersion.id) || '';
        if (entryId === '') throw new Error(t('publish.error.entryIdMissing'));
    } else {
        const patch: MarketEntryPatch = {};
        if (fields.title !== (existing.title || '')) patch.title = fields.title;
        if (fields.description !== (existing.description || '')) patch.description = fields.description;
        if (fields.detail !== (existing.detail || '')) patch.detail = fields.detail;
        if (fields.categoryId !== (existing.categoryId || '')) patch.categoryId = fields.categoryId;
        if (fields.allowPublicUpdates !== (existing.allowPublicUpdates !== false)) patch.allowPublicUpdates = fields.allowPublicUpdates;
        const response = await publishMarketVersion(session.session, existing.id, request, Object.keys(patch).length > 0 ? patch : undefined);
        entryId = response.entryId || existing.id;
        versionId = response.versionId || '';
    }
    state.entryId = entryId;
    state.lastPublished = { ...fields, entryId: entryId, version: version, versionId: versionId, assetName: upload.assetName, publishedAt: new Date().toISOString() };
    delete state.draft;
    writeLocalState(projectDir, state);
    say(t('publish.success', { title: fields.title, version: version, entryId: entryId, versionId: versionId }));
    return { ok: true, entryId: entryId, versionId: versionId, version: version, fields: fields };
}

export interface EditOptions {
    projectDir: string; local?: boolean; interactive?: boolean; tui?: boolean; entryId?: string;
    overrides?: Partial<MetadataFields>;
}
export interface EditOutcome { ok: boolean; cancelled?: boolean; savedDraft?: boolean; entryId?: string; fields?: MetadataFields }

export async function editPackage(options: EditOptions): Promise<EditOutcome> {
    const projectDir = resolve(options.projectDir);
    const manifest = readProjectManifest(projectDir);
    const state = readLocalState(projectDir);
    const local = options.local === true;
    let session: MarketSession | null = null;
    let existing: MarketEntry | null = null;
    if (!local) {
        await requireCredentials();
        session = await ensureMarketSession();
        existing = await findOwnedEntry(session.session, manifest.toolpkg_id, options.entryId || state.entryId);
        if (existing === null) throw new Error(t('edit.notFound'));
    }
    const marketManifest = await fetchMarketManifest();
    const categories = Array.isArray(marketManifest.categories) ? marketManifest.categories : [];
    const fromManifest = fieldsFromManifest(manifest, categories);
    let defaults: PackageFields = existing === null ? fromManifest : mergeDefined(fromManifest, fieldsFromEntry(existing));
    if (state.lastPublished !== undefined) defaults = mergeDefined(defaults, state.lastPublished);
    if (state.draft !== undefined) {
        defaults = mergeDefined(defaults, state.draft);
        say(t('publish.draft', { path: localStatePath(projectDir), fields: JSON.stringify(state.draft) }));
    }
    if (state.lastPublished !== undefined) say(t('publish.previous', { version: state.lastPublished.version, entryId: state.lastPublished.entryId, title: state.lastPublished.title, categoryId: state.lastPublished.categoryId }));
    defaults = mergeDefined(defaults, readMarketIntroFiles(projectDir));
    defaults = mergeDefined(defaults, options.overrides);
    const filled = await fillForm('edit', defaults, categories, options);
    if (filled === null) return { ok: false, cancelled: true };
    const metadata: MetadataFields = {
        title: filled.title.trim(), description: filled.description.trim(), detail: filled.detail.trim(),
        categoryId: filled.categoryId.trim(), allowPublicUpdates: filled.allowPublicUpdates
    };
    const errors = validatePackageFields({ ...filled, ...metadata }, categories);
    if (errors.length > 0) throw new Error(t('publish.error.invalid', { errors: errors.join('; ') }));
    if (local) {
        state.draft = { ...(state.draft || {}), ...metadata, savedAt: new Date().toISOString() };
        if (state.entryId === undefined && options.entryId !== undefined) state.entryId = options.entryId;
        writeLocalState(projectDir, state);
        say(t('edit.savedDraft', { path: localStatePath(projectDir) }));
        return { ok: true, savedDraft: true, entryId: state.entryId, fields: metadata };
    }
    if (existing === null || session === null) throw new Error(t('edit.notFound'));
    await updateMarketEntry(session.session, existing.id, { title: metadata.title, description: metadata.description, detail: metadata.detail, categoryId: metadata.categoryId, allowPublicUpdates: metadata.allowPublicUpdates });
    state.entryId = existing.id;
    const previousVersion = state.lastPublished && state.lastPublished.version ? state.lastPublished.version : ((existing.latestVersion && existing.latestVersion.version) || manifest.version);
    state.lastPublished = { ...defaults, ...metadata, entryId: existing.id, version: previousVersion, versionId: state.lastPublished && state.lastPublished.versionId, assetName: state.lastPublished && state.lastPublished.assetName, publishedAt: (state.lastPublished && state.lastPublished.publishedAt) || new Date().toISOString(), withdrawn: false };
    delete state.draft;
    writeLocalState(projectDir, state);
    say(t('edit.success', { entryId: existing.id }));
    return { ok: true, entryId: existing.id, fields: metadata };
}

export interface UnpublishOptions { projectDir: string; entryId?: string; yes?: boolean; interactive?: boolean }
export interface UnpublishOutcome { ok: boolean; cancelled?: boolean; entryId?: string }

export async function unpublishProject(options: UnpublishOptions): Promise<UnpublishOutcome> {
    const projectDir = resolve(options.projectDir);
    const manifest = readProjectManifest(projectDir);
    const state = readLocalState(projectDir);
    await requireCredentials();
    const session = await ensureMarketSession();
    const existing = await findOwnedEntry(session.session, manifest.toolpkg_id, options.entryId || state.entryId);
    if (existing === null) throw new Error(t('edit.notFound'));
    if (options.yes !== true) {
        if (options.interactive !== true) throw new Error(t('unpublish.error.noYes'));
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        let answer: string;
        try { answer = await rl.question(t('unpublish.confirm', { title: existing.title || existing.id, entryId: existing.id })); }
        finally { rl.close(); }
        if (!/^(y|yes)$/i.test(answer.trim())) { say(t('unpublish.cancelled')); return { ok: false, cancelled: true }; }
    }
    await withdrawMarketEntry(session.session, existing.id);
    state.entryId = existing.id;
    if (state.lastPublished !== undefined) state.lastPublished.withdrawn = true;
    writeLocalState(projectDir, state);
    say(t('unpublish.success', { entryId: existing.id }));
    return { ok: true, entryId: existing.id };
}
