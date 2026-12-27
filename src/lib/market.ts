/** Operit 市场 v2 的公开模型、静态列表查询和需要开发者会话的发布接口。 */
import { HttpError, downloadBytes, requestJson } from './http';
import { compareVersions, isApiVersionCompatible, parseVersion } from './semver';
import { t } from './locale';

export function marketBase(): string {
    return (process.env.OPM_MARKET_URL || 'https://api.operit.app').replace(/\/+$/, '');
}
export function staticMarketBase(): string {
    return (process.env.OPM_STATIC_URL || 'https://static.operit.app').replace(/\/+$/, '');
}

export interface MarketAuthor { id?: string; githubId?: number; login?: string; avatarUrl?: string; status?: string }
export interface MarketAsset { id?: string; versionId?: string; kind?: string; url: string; sha256?: string; ghOwner?: string; ghRepo?: string; ghReleaseTag?: string; name?: string; assetName?: string }
export interface MarketVersion {
    id: string; version: string; formatVer?: string; apiVersion?: string | null; publisherId?: string; publisher?: MarketAuthor;
    minAppVer?: string | null; maxAppVer?: string | null; changelog?: string; installConfig?: string; stateCode?: string;
    publishedAt?: string | null; projectId?: string; runtimePackageId?: string;
}
export interface MarketEntry {
    type?: string; id: string; title?: string; description?: string; detail?: string; logoUrl?: string | null;
    authorId?: string; publisherId?: string; allowPublicUpdates?: boolean; categoryId?: string; stateCode?: string;
    artifact?: { projectId?: string; runtimePkg?: string | null };
    assets?: MarketAsset[]; versions?: MarketVersion[]; latestVersion?: MarketVersion | null;
    author?: MarketAuthor | null; publisher?: MarketAuthor | null; contributors?: MarketAuthor[];
}
export interface MarketManifestCategory { id: string; name?: string; description?: string }
export interface MarketManifest { ok?: boolean; categories?: MarketManifestCategory[] }
export interface MarketListResponse { ok?: boolean; items?: MarketEntry[]; total?: number; page?: number; pageSize?: number }
export interface MarketMyEntrySummary { id: string; title?: string; type?: string; relation?: string; stateCode?: string; categoryId?: string }

export interface MarketAuthResponse { ok?: boolean; session?: string; githubId?: string; login?: string; avatarUrl?: string }

export function fnv1a32Hex(value: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < value.length; i += 1) {
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

export function normalizeMarketArtifactId(raw: string): string {
    const normalized = raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
    return normalized === '' ? 'artifact' : normalized;
}

export function marketEntryLogin(entry: MarketEntry): string {
    return (entry.publisher && entry.publisher.login) || (entry.author && entry.author.login) || '';
}

export function marketEntryRuntimeId(entry: MarketEntry): string {
    return (entry.artifact && entry.artifact.runtimePkg) || (entry.latestVersion && entry.latestVersion.runtimePackageId) || '';
}

export function marketEntryVersion(entry: MarketEntry): MarketVersion | null {
    if (entry.latestVersion && typeof entry.latestVersion === 'object') return entry.latestVersion;
    if (Array.isArray(entry.versions) && entry.versions.length > 0) return entry.versions[0];
    return null;
}

export function marketAssetForVersion(entry: MarketEntry, version: MarketVersion): MarketAsset | null {
    const assets = Array.isArray(entry.assets) ? entry.assets : [];
    const byVersion = assets.find(asset => asset.versionId !== undefined && asset.versionId === version.id);
    if (byVersion !== undefined) return byVersion;
    const byName = assets.find(asset => typeof asset.assetName === 'string' && asset.assetName.indexOf('-v' + version.version + '.') >= 0);
    if (byName !== undefined) return byName;
    const releaseAsset = assets.find(asset => asset.kind === 'github_release_asset');
    return releaseAsset || assets[0] || null;
}

export async function fetchMarketManifest(): Promise<MarketManifest> {
    return await requestJson<MarketManifest>(staticMarketBase() + '/market/v2/manifest.json');
}

export async function listMarketPackages(): Promise<MarketEntry[]> {
    const all: MarketEntry[] = [];
    for (let page = 1; page <= 100; page += 1) {
        const url = staticMarketBase() + '/market/v2/lists/type/package/updated/page-' + page + '.json';
        const response = await requestJson<MarketListResponse>(url);
        const items = Array.isArray(response.items) ? response.items : [];
        all.push(...items);
        const total = typeof response.total === 'number' ? response.total : 0;
        if (items.length === 0 || (total > 0 && all.length >= total) || (total === 0 && items.length < 100)) break;
    }
    return all;
}

export async function getMarketEntry(id: string): Promise<MarketEntry | null> {
    const shard = fnv1a32Hex(id).slice(0, 2);
    const url = staticMarketBase() + '/market/v2/entries/' + shard + '.json';
    const response = await requestJson<{ entriesById?: Record<string, MarketEntry> }>(url);
    const entry = response.entriesById && response.entriesById[id];
    return entry === undefined ? null : entry;
}

function isApprovedEntry(entry: MarketEntry): boolean {
    const state = entry.stateCode;
    return state === undefined || state === '' || state === 'approved';
}

function comparableIdentifier(value: string): string {
    return value.trim().normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function comparableTitle(value: string): string {
    return value.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
}

function entryRawIdentifierKeys(entry: MarketEntry): string[] {
    const keys = [entry.id, entry.artifact && entry.artifact.projectId ? entry.artifact.projectId : '', marketEntryRuntimeId(entry)];
    if (Array.isArray(entry.versions)) {
        for (const version of entry.versions) {
            if (typeof version.runtimePackageId === 'string') keys.push(version.runtimePackageId);
        }
    }
    return keys.filter(key => key.trim() !== '');
}

function entryIdentifierKeys(entry: MarketEntry): string[] {
    return entryRawIdentifierKeys(entry).map(comparableIdentifier).filter(key => key !== '');
}

function entryAuthorLogins(entry: MarketEntry): string[] {
    const logins: string[] = [];
    if (entry.publisher && typeof entry.publisher.login === 'string') logins.push(entry.publisher.login);
    if (entry.author && typeof entry.author.login === 'string') logins.push(entry.author.login);
    if (Array.isArray(entry.contributors)) {
        for (const contributor of entry.contributors) {
            if (typeof contributor.login === 'string') logins.push(contributor.login);
        }
    }
    return logins.map(login => comparableTitle(login)).filter(login => login !== '');
}

function packageNameMatches(entry: MarketEntry, query: string): boolean {
    const identifier = comparableIdentifier(query);
    if (identifier !== '' && entryIdentifierKeys(entry).indexOf(identifier) >= 0) return true;
    const title = comparableTitle(query);
    return title !== '' && comparableTitle(entry.title || '') === title;
}

function packageSearchScore(entry: MarketEntry, queryText: string, terms: string[], identifier: string): number {
    const title = comparableTitle(entry.title || '');
    const description = comparableTitle(entry.description || '');
    const detail = comparableTitle(entry.detail || '');
    const identifiers = entryIdentifierKeys(entry);
    const rawIdentifiers = entryRawIdentifierKeys(entry).map(comparableTitle);
    const authors = entryAuthorLogins(entry);
    const haystack = [title, description, detail, identifiers.join(' '), rawIdentifiers.join(' '), authors.join(' ')].join('\n');
    if (!terms.every(term => haystack.indexOf(term) >= 0)) return 0;
    let score = 1;
    if (title === queryText) score += 1000;
    else if (title.startsWith(queryText)) score += 700;
    else if (title.indexOf(queryText) >= 0) score += 500;
    if (identifier !== '') {
        if (identifiers.indexOf(identifier) >= 0) score += 600;
        else if (identifiers.some(key => key.indexOf(identifier) >= 0)) score += 300;
    }
    if (authors.indexOf(queryText) >= 0) score += 400;
    else if (authors.some(author => author.indexOf(queryText) >= 0)) score += 200;
    if (description.indexOf(queryText) >= 0) score += 100;
    if (detail.indexOf(queryText) >= 0) score += 50;
    return score;
}

export interface MarketSearchOptions { limit?: number }

/** 在已下载的列表里搜索标题、简介、详情、作者和包标识；所有关键词都要命中。 */
export function searchMarketPackages(entries: MarketEntry[], query: string, options: MarketSearchOptions = {}): MarketEntry[] {
    const queryText = comparableTitle(query);
    if (queryText === '') return [];
    const terms = queryText.split(' ').filter(term => term !== '');
    const identifier = comparableIdentifier(query);
    const scored = entries
        .filter(isApprovedEntry)
        .map(entry => ({ entry: entry, score: packageSearchScore(entry, queryText, terms, identifier) }))
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score || comparableTitle(a.entry.title || a.entry.id).localeCompare(comparableTitle(b.entry.title || b.entry.id)))
        .map(item => item.entry);
    if (options.limit !== undefined) return scored.slice(0, options.limit);
    return scored;
}

export async function searchMarket(query: string, options: MarketSearchOptions = {}): Promise<MarketEntry[]> {
    return searchMarketPackages(await listMarketPackages(), query, options);
}

/**
 * 按市场作者和包名解析条目。包名可以是 toolpkg_id / runtimePackageId 的点写法、
 * 等价的连字符写法、市场条目 id、projectId 或本地化标题。作者传 null 时在全部
 * 已批准条目中查找；命中多个条目时拒绝猜测，要求调用方带上作者。
 */
export async function resolveMarketPackage(author: string | null, packageName: string): Promise<MarketEntry> {
    const entries = await listMarketPackages();
    const wantedAuthor = author === null ? null : author.trim().toLowerCase();
    const displaySpec = author === null ? packageName : '@' + author + '/' + packageName;
    const candidates = entries.filter(entry => {
        if (!isApprovedEntry(entry)) return false;
        return wantedAuthor === null || marketEntryLogin(entry).toLowerCase() === wantedAuthor;
    });
    const matches = candidates.filter(entry => packageNameMatches(entry, packageName));
    if (matches.length === 0) throw new Error(t('install.notFound', { spec: displaySpec }));
    if (matches.length > 1) {
        const choices = matches.map(entry => '@' + marketEntryLogin(entry) + '/' + (entry.title || entry.id));
        throw new Error(t('install.ambiguous', { spec: displaySpec, candidates: choices.join(', ') }));
    }
    return matches[0];
}

/** 返回满足宿主 API 版本的最高已批准版本；没有则返回 null。 */
export function selectCompatibleVersion(entry: MarketEntry, hostApiVersion: string): MarketVersion | null {
    const versions = Array.isArray(entry.versions) && entry.versions.length > 0
        ? entry.versions.slice()
        : (entry.latestVersion ? [entry.latestVersion] : []);
    const usable = versions.filter(version => {
        if (version.stateCode !== undefined && version.stateCode !== '' && version.stateCode !== 'approved') return false;
        if (parseVersion(version.version) === null) return false;
        const required = version.apiVersion || '1.0.0';
        if (parseVersion(required) === null || parseVersion(hostApiVersion) === null) return false;
        return isApiVersionCompatible(required, hostApiVersion);
    });
    usable.sort((a, b) => compareVersions(b.version, a.version));
    return usable[0] || null;
}

function bearer(session: string): Record<string, string> {
    return { Authorization: 'Bearer ' + session, 'Content-Type': 'application/json' };
}

export async function exchangeMarketSession(githubToken: string): Promise<MarketAuthResponse> {
    const response = await requestJson<MarketAuthResponse>(marketBase() + '/market/v2/auth/github', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + githubToken }
    });
    if (response.ok === false || typeof response.session !== 'string' || response.session === '') {
        throw new Error('the Operit market did not return a developer session');
    }
    return response;
}

export async function listMyEntries(session: string): Promise<MarketMyEntrySummary[]> {
    const response = await requestJson<{ ok?: boolean; entries?: { entries?: MarketMyEntrySummary[] } | MarketMyEntrySummary[] }>(marketBase() + '/market/v2/my/entries?type=package', {
        headers: bearer(session)
    });
    if (response.ok === false) throw new Error('the Operit market rejected the request for your packages');
    const container = response.entries;
    if (Array.isArray(container)) return container;
    if (container !== undefined && Array.isArray(container.entries)) return container.entries;
    return [];
}

export async function getMyEntryDetail(session: string, entryId: string): Promise<MarketEntry | null> {
    const response = await requestJson<{ ok?: boolean; item?: MarketEntry; entry?: MarketEntry }>(marketBase() + '/market/v2/my/entries/' + encodeURIComponent(entryId) + '/detail', {
        headers: bearer(session)
    });
    if (response.ok === false) throw new Error('the Operit market rejected the request for entry ' + entryId);
    return response.item || response.entry || null;
}

export async function findOwnedEntry(session: string, runtimePkgId: string, entryId?: string): Promise<MarketEntry | null> {
    if (entryId !== undefined && entryId.trim() !== '') {
        const detail = await getMyEntryDetail(session, entryId.trim());
        if (detail !== null && detail.stateCode !== 'withdrawn') return detail;
    }
    const summaries = await listMyEntries(session);
    for (const summary of summaries) {
        if (summary.type !== undefined && summary.type !== '' && summary.type !== 'package') continue;
        if (summary.stateCode === 'withdrawn') continue;
        const detail = await getMyEntryDetail(session, summary.id);
        if (detail === null) continue;
        if (detail.stateCode === 'withdrawn') continue;
        if (marketEntryRuntimeId(detail) === runtimePkgId) return detail;
    }
    return null;
}

export interface MarketPublishVersion {
    version: string; formatVer: string; minAppVer: string; apiVersion?: string; maxAppVer?: string;
    changelog?: string; projectId?: string; runtimePackageId?: string;
}
export interface MarketPublishAsset { kind: string; url: string; ghOwner: string; ghRepo: string; ghReleaseTag: string; assetName: string; sha256: string }
export interface MarketPublishRequest {
    type: string; title: string; description: string; detail: string; categoryId: string; allowPublicUpdates: boolean;
    version: MarketPublishVersion; asset: MarketPublishAsset;
}
export interface MarketPublishResponse { ok?: boolean; item?: MarketEntry; entry?: MarketEntry; entryId?: string; versionId?: string }
export interface MarketNewVersionResponse { ok?: boolean; entryId?: string; versionId?: string }
export interface MarketEntryPatch { title?: string; description?: string; detail?: string; categoryId?: string; allowPublicUpdates?: boolean }

export async function publishMarketEntry(session: string, request: MarketPublishRequest): Promise<MarketPublishResponse> {
    const response = await requestJson<MarketPublishResponse>(marketBase() + '/market/v2/publish', { method: 'POST', headers: bearer(session), body: JSON.stringify(request) });
    if (response.ok === false) throw new Error('the Operit market rejected the publish request');
    return response;
}

export async function publishMarketVersion(session: string, entryId: string, request: MarketPublishRequest, patch?: MarketEntryPatch): Promise<MarketNewVersionResponse> {
    const body = { entry: patch, version: request.version, asset: request.asset };
    const response = await requestJson<MarketNewVersionResponse>(marketBase() + '/market/v2/entries/' + encodeURIComponent(entryId) + '/versions', { method: 'POST', headers: bearer(session), body: JSON.stringify(body) });
    if (response.ok === false) throw new Error('the Operit market rejected the new version');
    return response;
}

export async function updateMarketEntry(session: string, entryId: string, request: Required<MarketEntryPatch>): Promise<MarketPublishResponse> {
    const response = await requestJson<MarketPublishResponse>(marketBase() + '/market/v2/entries/' + encodeURIComponent(entryId), { method: 'PATCH', headers: bearer(session), body: JSON.stringify(request) });
    if (response.ok === false) throw new Error('the Operit market rejected the package edit');
    return response;
}

export async function withdrawMarketEntry(session: string, entryId: string): Promise<void> {
    const response = await requestJson<{ ok?: boolean }>(marketBase() + '/market/v2/entries/' + encodeURIComponent(entryId), { method: 'DELETE', headers: bearer(session) });
    if (response.ok === false) throw new Error('the Operit market rejected the unpublish request');
}

export async function downloadMarketAsset(asset: MarketAsset): Promise<{ bytes: Buffer; sha256: string }> {
    if (typeof asset.url !== 'string' || asset.url.trim() === '') throw new Error('market asset has no download URL');
    const downloaded = await downloadBytes(asset.url);
    if (typeof asset.sha256 === 'string' && asset.sha256 !== '' && downloaded.sha256.toLowerCase() !== asset.sha256.toLowerCase()) {
        throw new Error('downloaded package checksum mismatch: expected ' + asset.sha256 + ', got ' + downloaded.sha256);
    }
    return { bytes: downloaded.bytes, sha256: downloaded.sha256 };
}

export { HttpError };
