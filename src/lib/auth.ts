/** Operit 开发者登录：GitHub OAuth broker + 本机回环回调 + 市场会话兑换。 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import { requestJson } from './http';
import { marketBase, exchangeMarketSession } from './market';
import { loadCredentials, saveCredentials } from './secure-store';
import type { AuthCredentials, GithubCredentials, MarketSession } from './account-types';
import { t } from './locale';

export interface LoginOptions {
    timeoutMs?: number;
    /** 测试注入；默认用系统命令打开浏览器。 */
    openUrl?: (url: string) => void;
    brokerBaseUrl?: string;
    onUrl?: (url: string) => void;
}

function brokerBase(options: LoginOptions): string {
    return (options.brokerBaseUrl || marketBase()).replace(/\/+$/, '');
}

export interface BrowserCommand {
    command: string;
    args: string[];
}

/** 生成打开授权页的命令；Windows 直接用 explorer.exe，避免 cmd 把 URL 查询串里的 & 当成命令分隔符。 */
export function browserCommand(url: string, platform: NodeJS.Platform = process.platform): BrowserCommand {
    if (platform === 'win32') return { command: 'explorer.exe', args: [url] };
    return { command: platform === 'darwin' ? 'open' : 'xdg-open', args: [url] };
}

export function openBrowser(url: string): void {
    const launch = browserCommand(url);
    const child = spawn(launch.command, launch.args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => { /* 用户仍可手动复制已打印的 URL */ });
    child.unref();
}

interface OAuthStartResponse {
    ok?: boolean; transactionId?: string; deliveryCredential?: string; authorizationUrl?: string;
    completionRedirectUri?: string; expiresAt?: number;
}
interface OAuthClaimResponse {
    ok?: boolean; status?: string; accessToken?: string; tokenType?: string; scope?: string; expiresIn?: number;
    refreshToken?: string; user?: { login?: string; id?: number; name?: string | null; avatar_url?: string | null; html_url?: string | null };
}

function escapeHtml(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function callbackPage(title: string, detail: string): string {
    return '<!doctype html><html><head><meta charset="utf-8"><title>' + escapeHtml(title) + '</title></head><body><h1>' + escapeHtml(title) + '</h1><p>' + escapeHtml(detail) + '</p></body></html>';
}

function waitForCallback(server: http.Server, transactionId: string, timeoutMs: number): Promise<'complete' | 'denied'> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            server.removeListener('request', onRequest);
            reject(new Error(t('login.timeout')));
        }, timeoutMs);
        const onRequest = (req: http.IncomingMessage, res: http.ServerResponse): void => {
            // 回环回调是一次性的：告知浏览器不要复用连接，登录返回后本地端口可以立即关闭。
            res.setHeader('Connection', 'close');
            const address = req.url || '/';
            const parsed = new URL(address, 'http://127.0.0.1');
            if (parsed.pathname !== '/oauth/github/complete') {
                res.statusCode = 404;
                res.end('Not found');
                return;
            }
            if (parsed.searchParams.get('transactionId') !== transactionId) {
                res.statusCode = 404;
                res.end('Unknown login transaction');
                return;
            }
            const status = parsed.searchParams.get('status') || '';
            if (status !== 'complete' && status !== 'denied' && status !== 'error') {
                res.statusCode = 400;
                res.end('Unknown login status');
                return;
            }
            clearTimeout(timer);
            server.removeListener('request', onRequest);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            if (status === 'complete') {
                res.end(callbackPage('opm login', 'GitHub authorization is complete. You can close this tab and return to the terminal.'));
                resolve('complete');
            } else {
                const reason = parsed.searchParams.get('error') || status;
                res.end(callbackPage('opm login', 'GitHub authorization did not complete: ' + reason));
                resolve('denied');
            }
        };
        server.on('request', onRequest);
    });
}

export async function loginOperitDeveloper(options: LoginOptions = {}): Promise<AuthCredentials> {
    const server = http.createServer();
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve());
    });
    try {
        const address = server.address();
        if (address === null || typeof address === 'string') throw new Error('cannot determine the OAuth callback port');
        const completionRedirectUri = 'http://127.0.0.1:' + address.port + '/oauth/github/complete';
        const started = await requestJson<OAuthStartResponse>(brokerBase(options) + '/oauth/github/start', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ completionRedirectUri: completionRedirectUri })
        });
        if (started.ok === false || !started.transactionId || !started.deliveryCredential || !started.authorizationUrl) {
            throw new Error('the Operit login broker returned an incomplete authorization request');
        }
        const defaultTimeout = 180000;
        const remaining = typeof started.expiresAt === 'number' && Number.isFinite(started.expiresAt) ? Math.max(1000, started.expiresAt - Date.now()) : defaultTimeout;
        const timeoutMs = options.timeoutMs === undefined ? Math.min(defaultTimeout, remaining) : options.timeoutMs;
        if (options.onUrl) options.onUrl(started.authorizationUrl);
        process.stdout.write(t('login.opening', { url: started.authorizationUrl }) + '\n');
        process.stdout.write(t('login.waiting') + '\n');
        const callback = waitForCallback(server, started.transactionId, timeoutMs);
        const opener = options.openUrl || openBrowser;
        opener(started.authorizationUrl);
        const result = await callback;
        if (result === 'denied') throw new Error(t('login.denied'));
        const claim = await requestJson<OAuthClaimResponse>(brokerBase(options) + '/oauth/github/claim', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ transactionId: started.transactionId, deliveryCredential: started.deliveryCredential })
        });
        if (claim.ok === false || claim.status !== 'complete' || !claim.accessToken || !claim.user || !claim.user.login) {
            throw new Error('the Operit login broker did not return a completed GitHub login');
        }
        const github: GithubCredentials = {
            accessToken: claim.accessToken,
            tokenType: claim.tokenType || 'Bearer',
            scope: claim.scope || '',
            expiresIn: claim.expiresIn,
            refreshToken: claim.refreshToken,
            user: { ...claim.user, login: claim.user.login },
            obtainedAt: new Date().toISOString()
        };
        const market = await exchangeMarketSession(github.accessToken);
        const session: MarketSession = {
            session: market.session || '',
            githubId: market.githubId,
            login: market.login || github.user.login,
            avatarUrl: market.avatarUrl,
            obtainedAt: new Date().toISOString()
        };
        const credentials: AuthCredentials = { github: github, market: session };
        saveCredentials(credentials);
        return credentials;
    } finally {
        // server.close() 只停止监听；浏览器/HTTP agent 的 keep-alive 连接会让进程继续存活。
        // 等关闭完成并主动断开剩余连接，登录命令返回后不留下本地回环服务器。
        await new Promise<void>((resolve) => {
            server.close(() => resolve());
            server.closeAllConnections();
        });
    }
}

export function requireCredentials(): AuthCredentials {
    const credentials = loadCredentials();
    if (credentials === null) throw new Error(t('common.notLoggedIn'));
    return credentials;
}

/** 取出 GitHub 令牌；过期则要求重新登录（broker 不提供 refresh）。 */
export function githubCredentials(): GithubCredentials {
    const credentials = requireCredentials();
    const github = credentials.github;
    if (typeof github.expiresIn === 'number' && github.expiresIn > 0) {
        const expiresAt = new Date(github.obtainedAt).getTime() + github.expiresIn * 1000;
        if (Number.isFinite(expiresAt) && Date.now() >= expiresAt) throw new Error('GitHub session expired. Run `opm login` again.');
    }
    return github;
}

export async function ensureMarketSession(): Promise<MarketSession> {
    const credentials = requireCredentials();
    if (credentials.market !== undefined && credentials.market.session !== '') return credentials.market;
    const exchange = await exchangeMarketSession(credentials.github.accessToken);
    const session: MarketSession = {
        session: exchange.session || '',
        githubId: exchange.githubId,
        login: exchange.login || credentials.github.user.login,
        avatarUrl: exchange.avatarUrl,
        obtainedAt: new Date().toISOString()
    };
    credentials.market = session;
    saveCredentials(credentials);
    return session;
}
