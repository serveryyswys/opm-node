/** 统一的 HTTP 请求、错误信息与 SHA-256 计算。 */
import { createHash } from 'node:crypto';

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

export async function httpRequest(url: string, options: HttpOptions = {}): Promise<Response> {
    const headers: Record<string, string> = { 'User-Agent': USER_AGENT, ...(options.headers || {}) };
    const init: RequestInit = {
        method: options.method || 'GET',
        headers: headers,
        signal: AbortSignal.timeout(options.timeoutMs === undefined ? 30000 : options.timeoutMs)
    };
    if (options.body !== undefined) init.body = options.body as unknown as RequestInit['body'];
    return fetch(url, init);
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
