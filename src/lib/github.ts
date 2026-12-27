/** GitHub 发布侧：确保 OperitForge 仓库、创建/更新 Release、替换上传 .toolpkg 资产。 */
import { readFileSync } from 'node:fs';
import { HttpError, httpRequest, requestJson, sha256Hex } from './http';
import { normalizeMarketArtifactId } from './market';
import type { GithubCredentials } from './account-types';

export function githubApiBase(): string {
    return (process.env.OPM_GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
}
export function githubUploadBase(): string {
    return (process.env.OPM_GITHUB_UPLOAD_URL || 'https://uploads.github.com').replace(/\/+$/, '');
}

interface GitHubRepository { id: number; name: string; full_name?: string; size?: number }
interface GitHubReleaseAsset { id: number; name: string; browser_download_url: string; size?: number }
interface GitHubRelease { id: number; tag_name?: string; name?: string; assets?: GitHubReleaseAsset[] }

async function githubRequest<T>(token: string, method: string, pathOrUrl: string, body?: unknown, contentType?: string): Promise<T> {
    const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : githubApiBase() + pathOrUrl;
    const headers: Record<string, string> = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    let payload: string | Buffer | undefined;
    if (body !== undefined) {
        if (contentType === undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
        else { headers['Content-Type'] = contentType; payload = body as Buffer; }
    }
    return await requestJson<T>(url, { method: method, headers: headers, body: payload, timeoutMs: 120000 });
}

async function getOrNull<T>(token: string, path: string): Promise<T | null> {
    try { return await githubRequest<T>(token, 'GET', path); }
    catch (error) {
        if (error instanceof HttpError && error.status === 404) return null;
        throw error;
    }
}

export interface ForgeRepository { owner: string; repo: string }

export async function ensureForgeRepository(token: string, login: string): Promise<ForgeRepository> {
    const existing = await getOrNull<GitHubRepository>(token, '/repos/' + encodeURIComponent(login) + '/OperitForge');
    if (existing !== null) {
        if (existing.size === 0) {
            const readme = '# OperitForge\n\nThis repository stores release assets published from Operit.\n';
            await githubRequest(token, 'PUT', '/repos/' + encodeURIComponent(login) + '/' + encodeURIComponent(existing.name) + '/contents/README.md', {
                message: 'Initialize OperitForge repository', content: Buffer.from(readme, 'utf8').toString('base64')
            });
        }
        return { owner: login, repo: existing.name };
    }
    const created = await githubRequest<GitHubRepository>(token, 'POST', '/user/repos', {
        name: 'OperitForge', description: 'Operit publish-only artifact repository for release assets.', private: false, auto_init: true
    });
    return { owner: login, repo: created.name || 'OperitForge' };
}

async function ensureRelease(token: string, repo: ForgeRepository, tagName: string, name: string, body: string): Promise<GitHubRelease> {
    const prefix = '/repos/' + encodeURIComponent(repo.owner) + '/' + encodeURIComponent(repo.repo);
    const existing = await getOrNull<GitHubRelease>(token, prefix + '/releases/tags/' + encodeURIComponent(tagName));
    if (existing === null) {
        return await githubRequest<GitHubRelease>(token, 'POST', prefix + '/releases', { tag_name: tagName, name: name, body: body, draft: false, prerelease: false });
    }
    return await githubRequest<GitHubRelease>(token, 'PATCH', prefix + '/releases/' + existing.id, { name: name, body: body, draft: false, prerelease: false });
}

export interface UploadedPackage { owner: string; repo: string; tagName: string; releaseName: string; assetName: string; assetUrl: string; sha256: string; size: number; releaseId: number; assetId: number }

export async function uploadPackageToGitHubForge(credentials: GithubCredentials, artifactPath: string, runtimePkgId: string, version: string, displayName: string, apiVersion: string): Promise<UploadedPackage> {
    const token = credentials.accessToken;
    const login = credentials.user.login;
    const bytes = readFileSync(artifactPath);
    const sha256 = sha256Hex(bytes);
    const repo = await ensureForgeRepository(token, login);
    const normalized = normalizeMarketArtifactId(runtimePkgId);
    const tagName = 'package-' + normalized + '-v' + version;
    const releaseName = displayName + ' v' + version;
    const releaseBody = [
        'Package artifact published by OperitForge.', '',
        'Project ID: ' + normalized, 'Runtime package ID: ' + runtimePkgId, 'Display name: ' + displayName,
        'Version: ' + version, 'ToolPkg API version: ' + apiVersion
    ].join('\n');
    const release = await ensureRelease(token, repo, tagName, releaseName, releaseBody);
    const assetName = normalized + '-v' + version + '.toolpkg';
    const releasePrefix = '/repos/' + encodeURIComponent(repo.owner) + '/' + encodeURIComponent(repo.repo);
    for (const asset of release.assets || []) {
        if (asset.name.toLowerCase() === assetName.toLowerCase()) {
            await githubRequest(token, 'DELETE', releasePrefix + '/releases/assets/' + asset.id);
        }
    }
    const uploadUrl = githubUploadBase() + '/repos/' + encodeURIComponent(repo.owner) + '/' + encodeURIComponent(repo.repo) + '/releases/' + release.id + '/assets?name=' + encodeURIComponent(assetName);
    const response = await httpRequest(uploadUrl, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/zip/octet-stream' },
        body: bytes, timeoutMs: 180000
    });
    const text = await response.text();
    if (!response.ok) throw new HttpError(response.status, uploadUrl, text);
    let uploaded: GitHubReleaseAsset;
    try { uploaded = JSON.parse(text) as GitHubReleaseAsset; } catch (e) { throw new Error('invalid GitHub asset upload response: ' + (e instanceof Error ? e.message : String(e))); }
    if (typeof uploaded.browser_download_url !== 'string' || uploaded.browser_download_url === '') throw new Error('GitHub asset upload response has no browser_download_url');
    return { owner: repo.owner, repo: repo.repo, tagName: tagName, releaseName: releaseName, assetName: assetName, assetUrl: uploaded.browser_download_url, sha256: sha256, size: bytes.length, releaseId: release.id, assetId: uploaded.id };
}
