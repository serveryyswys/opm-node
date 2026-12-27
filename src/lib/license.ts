/**
 * opm init 的许可证目录与下载辅助。
 *
 * LICENSE_SOURCES 是内置映射：规范 SPDX 标识符与常见别名 -> 权威许可证正文 URL。
 * 正文来自各许可证的维护方（GNU、Apache、Mozilla、Unlicense、Boost、Creative Commons）
 * 或 SPDX License List Data 的 text 端点；不依赖本机安装的 curl 或 git。
 * 下载后填入版权占位符并生成源码 SPDX 版权头；网络失败由调用方处理。
 */

export const LICENSE_USER_AGENT = '@serveryyswys/opm';
export const DEFAULT_LICENSE_TIMEOUT_MS = 15000;

export interface LicenseSource {
    /** 规范 SPDX licenseId，写入 package.json.license 与 SPDX-License-Identifier。 */
    id: string;
    /** 许可证名称，用于文档和报错。 */
    name: string;
    /** 许可证正文的权威来源 URL。 */
    url: string;
    /** 用户可输入的其他写法（大小写不敏感）。 */
    aliases: readonly string[];
}

export const LICENSE_SOURCES: readonly LicenseSource[] = [
    {
        id: 'MIT',
        name: 'MIT License',
        url: 'https://spdx.org/licenses/MIT.txt',
        aliases: ['mit license', 'expat']
    },
    {
        id: 'Apache-2.0',
        name: 'Apache License 2.0',
        url: 'https://www.apache.org/licenses/LICENSE-2.0.txt',
        aliases: ['apache', 'apache2', 'apache 2.0', 'apache-2', 'apache2.0', 'apache license 2.0']
    },
    {
        id: 'BSD-2-Clause',
        name: 'BSD 2-Clause "Simplified" License',
        url: 'https://spdx.org/licenses/BSD-2-Clause.txt',
        aliases: ['bsd2', 'bsd-2', 'bsd 2-clause', 'freebsd', 'simplified bsd']
    },
    {
        id: 'BSD-3-Clause',
        name: 'BSD 3-Clause "New" or "Revised" License',
        url: 'https://spdx.org/licenses/BSD-3-Clause.txt',
        aliases: ['bsd', 'bsd3', 'bsd-3', 'bsd 3-clause', 'new bsd', 'revised bsd']
    },
    {
        id: 'ISC',
        name: 'ISC License',
        url: 'https://spdx.org/licenses/ISC.txt',
        aliases: ['isc license']
    },
    {
        id: 'MPL-2.0',
        name: 'Mozilla Public License 2.0',
        url: 'https://www.mozilla.org/media/MPL/2.0/index.txt',
        aliases: ['mpl', 'mpl2', 'mpl 2.0', 'mozilla public license 2.0']
    },
    {
        id: 'Unlicense',
        name: 'The Unlicense',
        url: 'https://unlicense.org/UNLICENSE',
        aliases: ['the unlicense', 'public domain']
    },
    {
        id: 'GPL-2.0-only',
        name: 'GNU General Public License v2.0 only',
        url: 'https://www.gnu.org/licenses/gpl-2.0.txt',
        aliases: ['gpl2', 'gplv2', 'gpl-2.0', 'gpl 2.0']
    },
    {
        id: 'GPL-2.0-or-later',
        name: 'GNU General Public License v2.0 or later',
        url: 'https://www.gnu.org/licenses/gpl-2.0.txt',
        aliases: ['gpl2+', 'gplv2+', 'gpl-2.0+']
    },
    {
        id: 'GPL-3.0-only',
        name: 'GNU General Public License v3.0 only',
        url: 'https://www.gnu.org/licenses/gpl-3.0.txt',
        aliases: ['gpl3', 'gplv3', 'gpl-3.0', 'gpl 3.0']
    },
    {
        id: 'GPL-3.0-or-later',
        name: 'GNU General Public License v3.0 or later',
        url: 'https://www.gnu.org/licenses/gpl-3.0.txt',
        aliases: ['gpl3+', 'gplv3+', 'gpl-3.0+']
    },
    {
        id: 'LGPL-2.1-only',
        name: 'GNU Lesser General Public License v2.1 only',
        url: 'https://www.gnu.org/licenses/lgpl-2.1.txt',
        aliases: ['lgpl2.1', 'lgplv2.1', 'lgpl-2.1', 'lgpl 2.1']
    },
    {
        id: 'LGPL-2.1-or-later',
        name: 'GNU Lesser General Public License v2.1 or later',
        url: 'https://www.gnu.org/licenses/lgpl-2.1.txt',
        aliases: ['lgpl2.1+', 'lgplv2.1+', 'lgpl-2.1+']
    },
    {
        id: 'LGPL-3.0-only',
        name: 'GNU Lesser General Public License v3.0 only',
        url: 'https://www.gnu.org/licenses/lgpl-3.0.txt',
        aliases: ['lgpl3', 'lgplv3', 'lgpl-3.0', 'lgpl 3.0']
    },
    {
        id: 'LGPL-3.0-or-later',
        name: 'GNU Lesser General Public License v3.0 or later',
        url: 'https://www.gnu.org/licenses/lgpl-3.0.txt',
        aliases: ['lgpl3+', 'lgplv3+', 'lgpl-3.0+']
    },
    {
        id: 'AGPL-3.0-only',
        name: 'GNU Affero General Public License v3.0 only',
        url: 'https://www.gnu.org/licenses/agpl-3.0.txt',
        aliases: ['agpl3', 'agplv3', 'agpl-3.0', 'agpl 3.0']
    },
    {
        id: 'AGPL-3.0-or-later',
        name: 'GNU Affero General Public License v3.0 or later',
        url: 'https://www.gnu.org/licenses/agpl-3.0.txt',
        aliases: ['agpl3+', 'agplv3+', 'agpl-3.0+']
    },
    {
        id: 'BSL-1.0',
        name: 'Boost Software License 1.0',
        url: 'https://www.boost.org/LICENSE_1_0.txt',
        aliases: ['bsl', 'boost', 'boost 1.0', 'boost software license', 'boost software license 1.0']
    },
    {
        id: 'CC0-1.0',
        name: 'Creative Commons Zero v1.0 Universal',
        url: 'https://creativecommons.org/publicdomain/zero/1.0/legalcode.txt',
        aliases: ['cc0', 'cc0 1.0', 'cc0 universal']
    },
    {
        id: 'Zlib',
        name: 'zlib License',
        url: 'https://spdx.org/licenses/Zlib.txt',
        aliases: ['zlib license']
    }
];

export const SUPPORTED_LICENSES: readonly string[] = LICENSE_SOURCES.map(function (source) { return source.id; });

function aliasKey(value: string): string {
    return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

const LICENSE_BY_ID = new Map<string, LicenseSource>();
const LICENSE_ALIASES = new Map<string, string>();
for (const source of LICENSE_SOURCES) {
    LICENSE_BY_ID.set(aliasKey(source.id), source);
    LICENSE_ALIASES.set(aliasKey(source.id), source.id);
    for (const alias of source.aliases) {
        LICENSE_ALIASES.set(aliasKey(alias), source.id);
    }
}

/** 把 SPDX 标识符或常见别名归一成内置目录中的规范 licenseId；未知返回 undefined。 */
export function normalizeLicenseId(licenseId: string): string | undefined {
    return LICENSE_ALIASES.get(aliasKey(licenseId));
}

/** 按规范 licenseId 或别名取内置来源（含权威 URL）；未知返回 undefined。 */
export function licenseSourceFor(licenseId: string): LicenseSource | undefined {
    const canonical = normalizeLicenseId(licenseId);
    if (canonical === undefined) return undefined;
    return LICENSE_BY_ID.get(aliasKey(canonical));
}

export interface LicenseDownloadOptions {
    /** 测试用：覆盖下载目录，按 <规范 licenseId>.txt 取正文（末尾斜杠可省略）。 */
    baseUrl?: string;
    timeoutMs?: number;
}

export interface LicenseDownload {
    /** 规范 SPDX licenseId，写入 package.json 与 SPDX-License-Identifier。 */
    licenseId: string;
    licenseText: string;
    /** 实际请求的权威来源 URL。 */
    sourceUrl: string;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * 按内置 LICENSE_SOURCES 映射下载许可证正文。
 * 别名会先归一成规范 SPDX id；未知许可证直接报错，不发起请求。
 */
export async function downloadLicense(licenseId: string, options: LicenseDownloadOptions = {}): Promise<LicenseDownload> {
    const input = licenseId.trim();
    if (input === '') {
        throw new Error('license id must not be empty');
    }
    const canonical = normalizeLicenseId(input);
    const source = canonical === undefined ? undefined : LICENSE_BY_ID.get(aliasKey(canonical));
    if (canonical === undefined || source === undefined) {
        throw new Error('unsupported license "' + input + '"; supported: ' + SUPPORTED_LICENSES.join(', '));
    }
    const url = options.baseUrl === undefined
        ? source.url
        : options.baseUrl.replace(/\/?$/, '/') + encodeURIComponent(canonical) + '.txt';
    let response: Response;
    try {
        response = await fetch(url, {
            headers: { accept: 'text/plain, */*', 'user-agent': LICENSE_USER_AGENT },
            signal: AbortSignal.timeout(options.timeoutMs === undefined ? DEFAULT_LICENSE_TIMEOUT_MS : options.timeoutMs)
        });
    } catch (e) {
        throw new Error('cannot download license ' + canonical + ': ' + errorMessage(e));
    }
    if (!response.ok) {
        throw new Error('cannot download license ' + canonical + ': HTTP ' + response.status + ' from ' + url);
    }
    const contentType = response.headers.get('content-type');
    if (contentType !== null && contentType.toLowerCase().indexOf('text/html') >= 0) {
        throw new Error('cannot download license ' + canonical + ': unexpected HTML response from ' + url);
    }
    let licenseText: string;
    try {
        licenseText = await response.text();
    } catch (e) {
        throw new Error('cannot download license ' + canonical + ': ' + errorMessage(e));
    }
    licenseText = licenseText.replace(/\r\n?/g, '\n');
    if (licenseText.trim() === '') {
        throw new Error('license response for ' + canonical + ' is empty');
    }
    return { licenseId: canonical, licenseText: licenseText, sourceUrl: url };
}

export interface LicenseTextValues {
    year: string;
    author: string;
    program: string;
}

/**
 * SPDX/GNU/Apache 等的 licenseText 是模板：带 <year>、<owner>、[yyyy] 这类占位符。
 * 只替换版权行里确实出现的占位符，其余正文原样保留；未知的尖括号内容不猜测。
 */
export function fillLicenseText(text: string, values: LicenseTextValues): string {
    const replacements: Array<[RegExp, string]> = [
        [/<year>/gi, values.year],
        [/\[yyyy\]/g, values.year],
        [/<copyright holders?>/gi, values.author],
        [/<copyright owners?>/gi, values.author],
        [/<name of (?:the )?copyright owner>/gi, values.author],
        [/\[name of copyright owner\]/gi, values.author],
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
