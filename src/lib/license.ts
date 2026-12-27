/**
 * opm init 的许可证辅助：从 SPDX 许可证清单下载正文，填入年份/作者占位符，生成源码版权头。
 *
 * 只访问 SPDX 的公开 JSON 数据（raw.githubusercontent.com），不依赖本机安装的 curl 或 git。
 * 网络失败由调用方处理：CLI 会给出 warning 并继续生成工程，不会把已下载或已有文件删掉。
 */

export const SPDX_LICENSE_DETAILS_URL = 'https://raw.githubusercontent.com/spdx/license-list-data/main/json/details/';
export const DEFAULT_LICENSE_TIMEOUT_MS = 15000;

export interface LicenseDownloadOptions {
    /** 末尾带斜杠的 details 目录 URL；测试用本地 HTTP 服务时传入。 */
    baseUrl?: string;
    timeoutMs?: number;
}

export interface LicenseDownload {
    /** SPDX 返回的规范 licenseId，写入 package.json 与 SPDX-License-Identifier。 */
    licenseId: string;
    licenseText: string;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * 下载 SPDX license-list-data 的 details JSON。
 * 404 或正文缺失都抛错，错误文案会带上 SPDX id，CLI 直接展示。
 */
export async function downloadLicense(licenseId: string, options: LicenseDownloadOptions = {}): Promise<LicenseDownload> {
    const id = licenseId.trim();
    if (id === '') {
        throw new Error('license id must not be empty');
    }
    const baseUrl = options.baseUrl === undefined ? SPDX_LICENSE_DETAILS_URL : options.baseUrl;
    const url = baseUrl.replace(/\/?$/, '/') + encodeURIComponent(id) + '.json';
    let response: Response;
    try {
        response = await fetch(url, {
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(options.timeoutMs === undefined ? DEFAULT_LICENSE_TIMEOUT_MS : options.timeoutMs)
        });
    } catch (e) {
        throw new Error('cannot download license ' + id + ': ' + errorMessage(e));
    }
    if (!response.ok) {
        throw new Error('cannot download license ' + id + ': SPDX returned HTTP ' + response.status);
    }
    let data: unknown;
    try {
        data = await response.json();
    } catch (e) {
        throw new Error('cannot download license ' + id + ': invalid SPDX JSON: ' + errorMessage(e));
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('cannot download license ' + id + ': invalid SPDX JSON');
    }
    const record = data as Record<string, unknown>;
    if (typeof record.licenseText !== 'string' || record.licenseText.trim() === '') {
        throw new Error('SPDX response for ' + id + ' has no licenseText');
    }
    const canonical = typeof record.licenseId === 'string' && record.licenseId.trim() !== '' ? record.licenseId : id;
    return { licenseId: canonical, licenseText: record.licenseText };
}

export interface LicenseTextValues {
    year: string;
    author: string;
    program: string;
}

/**
 * SPDX 的 licenseText 是模板：MIT/BSD/ISC/Apache/GPL 等带 <year>、<owner>、[yyyy] 这类占位符。
 * 只替换版权行里确实出现的占位符，其余正文原样保留；未知的尖括号内容不猜测。
 */
export function fillLicenseText(text: string, values: LicenseTextValues): string {
    const replacements: Array<[RegExp, string]> = [
        [/<year>/gi, values.year],
        [/\[yyyy\]/g, values.year],
        [/<copyright holders?>/gi, values.author],
        [/<copyright owners?>/gi, values.author],
        [/<name of (?:the )?copyright owner>/gi, values.author],
        [/<name of author>/gi, values.author],
        [/<owner>/gi, values.author],
        [/<program>/gi, values.program]
    ];
    let result = text;
    for (const pair of replacements) {
        result = result.replace(pair[0], function () { return pair[1]; });
    }
    return result;
}

/** 放在 src/main.ts 最前面的两行 SPDX 版权头，结尾空一行再接原文件内容。 */
export function buildCopyrightHeader(licenseId: string, author: string, year: string): string {
    return '// SPDX-FileCopyrightText: ' + year + ' ' + author + '\n'
        + '// SPDX-License-Identifier: ' + licenseId + '\n\n';
}
