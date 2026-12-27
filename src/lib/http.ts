/** 统一的 HTTP 请求、错误信息与 SHA-256 计算。 */
import { createHash } from 'node:crypto';
import * as tls from 'node:tls';

/**
 * Node 默认只信任内置根证书。系统证书库里的根证书（企业代理、系统更新或本地 TLS 代理）
 * 不会被 fetch 采用，Windows 上会表现为 `TypeError: fetch failed`（cause 为
 * UNABLE_TO_VERIFY_LEAF_SIGNATURE）。Node 22.15+/24 提供系统证书 API，启动时并入默认信任库；
 * 旧 Node 没有这些 API 时保持默认行为。
 */
function includeSystemCertificates(): void {
    if (typeof tls.getCACertificates !== 'function' || typeof tls.setDefaultCACertificates !== 'function') return;
    const current = tls.getCACertificates('default');
    const system = tls.getCACertificates('system');
    if (system.length === 0) return;
    const seen = new Set(current);
    const merged = current.slice();
    for (const certificate of system) {
        if (seen.has(certificate)) continue;
        seen.add(certificate);
        merged.push(certificate);
    }
    tls.setDefaultCACertificates(merged);
}

includeSystemCertificates();

export class HttpError extends Error {
    readonly status: number;
    readonly url: string;
    readonly body: string;
    constructor(status: number, url: string, body: string) {
        super('HTTP ' + status + ' from ' + url + (body === '' ? '' : ': ' + body.slice(0, 500)));
        this.name = 'HttpError';
        this.status = status;
        this.url = url;
        this.body = body;
    }
}

export interface HttpOptions {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Buffer;
    timeoutMs?: number;
}

export const USER_AGENT = '@serveryyswys/opm';

function fetchFailureDetail(error: unknown): string {
    if (!(error instanceof Error)) return String(error);
    const cause = (error as Error & { cause?: unknown }).cause;
    if (cause instanceof Error) {
        const code = (cause as Error & { code?: string }).code;
        return error.message + ' (' + (code ? code + ': ' : '') + cause.message + ')';
    }
    return error.message;
}

export async function httpRequest(url: string, options: HttpOptions = {}): Promise<Response> {
    const headers: Record<string, string> = { 'User-Agent': USER_AGENT, ...(options.headers || {}) };
    const init: RequestInit = {
        method: options.method || 'GET',
        headers: headers,
        signal: AbortSignal.timeout(options.timeoutMs === undefined ? 30000 : options.timeoutMs)
    };
    if (options.body !== undefined) init.body = options.body as unknown as RequestInit['body'];
    try {
        return await fetch(url, init);
    } catch (error) {
        const wrapped = new Error('request to ' + url + ' failed: ' + fetchFailureDetail(error));
        (wrapped as Error & { cause?: unknown }).cause = error;
        throw wrapped;
    }
}

export async function responseText(response: Response): Promise<string> {
    return await response.text();
}

export async function requestJson<T>(url: string, options: HttpOptions = {}): Promise<T> {
    const response = await httpRequest(url, options);
    const text = await responseText(response);
    if (!response.ok) throw new HttpError(response.status, url, text);
    // GitHub 的 DELETE 等接口以 204/空正文成功返回；这类响应没有 JSON 可解析。
    if (response.status === 204 || text.trim() === '') return undefined as unknown as T;
    try {
        return JSON.parse(text) as T;
    } catch (e) {
        throw new Error('invalid JSON from ' + url + ': ' + (e instanceof Error ? e.message : String(e)));
    }
}

export function sha256Hex(data: Buffer): string {
    return createHash('sha256').update(data).digest('hex');
}

export interface DownloadedBytes {
    bytes: Buffer;
    sha256: string;
    contentType: string;
    url: string;
}

export async function downloadBytes(url: string, options: { timeoutMs?: number; maxBytes?: number } = {}): Promise<DownloadedBytes> {
    const response = await httpRequest(url, { timeoutMs: options.timeoutMs === undefined ? 120000 : options.timeoutMs });
    if (!response.ok) throw new HttpError(response.status, url, (await response.text()).slice(0, 500));
    const contentLength = Number(response.headers.get('content-length') || '0');
    const maxBytes = options.maxBytes === undefined ? 256 * 1024 * 1024 : options.maxBytes;
    if (Number.isFinite(contentLength) && contentLength > maxBytes) throw new Error('download is too large: ' + contentLength + ' bytes');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > maxBytes) throw new Error('download is too large: ' + bytes.length + ' bytes');
    return { bytes: bytes, sha256: sha256Hex(bytes), contentType: response.headers.get('content-type') || '', url: response.url || url };
}
