/**
 * CLI 文案的语言键。
 *
 * 当前提供 English 与简体中文。设置值为 auto（别名 FollowSystem / followsystem / system）时，
 * 每次运行按环境变量和系统区域重新解析；其余设置固定为对应语言。
 */
import { readConfig, writeConfig } from './store';

export const LOCALES = ['en', 'zh-CN'] as const;
export type Locale = typeof LOCALES[number];
export type LocaleSetting = Locale | 'auto';

const MESSAGES = {
    en: {
        'locale.current': 'Locale: {setting} (active: {locale})',
        'locale.set': 'Locale set to {setting} (active: {locale})',
        'locale.unsupported': 'Unsupported locale "{value}". Supported: {supported}, or auto.',
        'locale.usage': 'Usage: opm locale [get] | opm locale set <en|zh-CN|auto>',
        'common.notLoggedIn': 'Not logged in. Run `opm login` first.',
        'login.opening': 'Open this URL in your browser to sign in with GitHub:\n{url}',
        'login.waiting': 'Waiting for GitHub authorization...',
        'login.success': 'Logged in as {login} (Operit developer).',
        'login.denied': 'GitHub authorization was cancelled.',
        'login.timeout': 'GitHub authorization timed out.',
        'publish.savedDraft': 'Saved local draft in {path}. Run `opm publish` or `opm editpackage` to review and submit it.',
        'publish.previous': 'Last published: {version} ({entryId}); title: {title}; category: {categoryId}',
        'publish.draft': 'Local draft loaded from {path}: {fields}',
        'publish.uploading': 'Uploading {file} to GitHub release {tag}...',
        'publish.publishing': 'Registering {id}@{version} in the Operit market...',
        'publish.success': 'Published {title} {version} -> entry {entryId}, version {versionId}',
        'edit.savedDraft': 'Saved local metadata draft in {path}. Run `opm editpackage` to review and submit it.',
        'edit.success': 'Updated package information for {entryId}.',
        'edit.immutable': 'These fields cannot be changed after publishing: {fields}',
        'edit.notFound': 'No published package owned by this account matches this project. Publish it first or pass --entry-id.',
        'unpublish.confirm': 'Unpublish {title} ({entryId})? [y/N] ',
        'unpublish.cancelled': 'Unpublish cancelled.',
        'unpublish.success': 'Unpublished {entryId}.',
        'install.resolving': 'Resolving {spec} from the Operit market...',
        'install.downloading': 'Downloading {file}...',
        'install.installed': 'Installed {name}@{version} -> {path}',
        'install.updated': 'Updated {name} {from} -> {to} -> {path}',
        'install.uptodate': '{name} is up to date ({version}).',
        'install.skipped': '{name} {version} requires ToolPkg API {required}; host API is {current}. Skipped.',
        'install.noCompatible': 'No version of {spec} supports ToolPkg API {current}.',
        'install.none': 'No packages are listed in operit-package.json.',
        'install.allDone': 'Checked {count} installed package(s).',
        'uninstall.notInstalled': 'Package is not installed: {spec}',
        'uninstall.success': 'Removed {name}.'
    },
    'zh-CN': {
        'locale.current': '当前语言：{setting}（生效：{locale}）',
        'locale.set': '语言已设为 {setting}（生效：{locale}）',
        'locale.unsupported': '不支持的语言“{value}”。可用值：{supported} 或 auto。',
        'locale.usage': '用法：opm locale [get] | opm locale set <en|zh-CN|auto>',
        'common.notLoggedIn': '尚未登录。请先运行 `opm login`。',
        'login.opening': '请在浏览器打开以下地址并用 GitHub 登录：\n{url}',
        'login.waiting': '正在等待 GitHub 授权...',
        'login.success': '已登录为 {login}（Operit 开发者）。',
        'login.denied': 'GitHub 授权已取消。',
        'login.timeout': 'GitHub 授权超时。',
        'publish.savedDraft': '本地修改版已暂存到 {path}。运行 `opm publish` 或 `opm editpackage` 查看并提交。',
        'publish.previous': '上次发行版：{version}（{entryId}）；标题：{title}；分类：{categoryId}',
        'publish.draft': '已载入本地修改版 {path}：{fields}',
        'publish.uploading': '正在上传 {file} 到 GitHub Release {tag}...',
        'publish.publishing': '正在将 {id}@{version} 登记到 Operit 插件市场...',
        'publish.success': '已发布 {title} {version} -> 条目 {entryId}，版本 {versionId}',
        'edit.savedDraft': '本地修改版已暂存到 {path}。运行 `opm editpackage` 查看并提交。',
        'edit.success': '已更新条目 {entryId} 的包信息。',
        'edit.immutable': '以下字段发布后不可修改：{fields}',
        'edit.notFound': '当前账号下没有与此工程匹配的已发布包。请先发布，或传 --entry-id。',
        'unpublish.confirm': '确认下架 {title}（{entryId}）？[y/N] ',
        'unpublish.cancelled': '已取消下架。',
        'unpublish.success': '已下架 {entryId}。',
        'install.resolving': '正在从 Operit 插件市场解析 {spec}...',
        'install.downloading': '正在下载 {file}...',
        'install.installed': '已安装 {name}@{version} -> {path}',
        'install.updated': '已更新 {name} {from} -> {to} -> {path}',
        'install.uptodate': '{name} 已是最新版本（{version}）。',
        'install.skipped': '{name} {version} 要求 ToolPkg API {required}，当前宿主 API 为 {current}，已跳过。',
        'install.noCompatible': '{spec} 没有兼容 ToolPkg API {current} 的版本。',
        'install.none': 'operit-package.json 中没有已安装的包。',
        'install.allDone': '已检查 {count} 个已安装的包。',
        'uninstall.notInstalled': '尚未安装：{spec}',
        'uninstall.success': '已移除 {name}。'
    }
} as const;

export type MessageKey = keyof typeof MESSAGES['en'];

export function normalizeLocaleSetting(value: string): LocaleSetting | null {
    const lower = value.trim().toLowerCase();
    if (lower === 'auto' || lower === 'followsystem' || lower === 'follow-system' || lower === 'follow_system' || lower === 'system') return 'auto';
    if (lower === 'zh' || lower === 'zh-cn' || lower === 'zh_cn' || lower === 'zh-hans' || lower === 'zh-hans-cn') return 'zh-CN';
    if (lower === 'en' || lower === 'en-us' || lower === 'en_us' || lower === 'en-gb') return 'en';
    return null;
}

function systemLocale(): Locale {
    const envLocale = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale || 'en';
    return envLocale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

export function localeSetting(): LocaleSetting {
    const stored = readConfig().locale;
    if (stored === undefined) return 'auto';
    return normalizeLocaleSetting(stored) || 'auto';
}

export function resolveLocale(setting: LocaleSetting = localeSetting()): Locale {
    return setting === 'auto' ? systemLocale() : setting;
}

export function setLocaleSetting(value: string): LocaleSetting {
    const normalized = normalizeLocaleSetting(value);
    if (normalized === null) throw new Error(t('locale.unsupported', { value: value, supported: LOCALES.join(', ') }));
    const config = readConfig();
    writeConfig({ ...config, locale: normalized });
    return normalized;
}

export function t(key: MessageKey, vars: Record<string, string | number> = {}): string {
    const template: string = MESSAGES[resolveLocale()][key];
    return template.replace(/\{([a-zA-Z]+)\}/g, (whole: string, name: string) => {
        const value = vars[name];
        return value === undefined ? whole : String(value);
    });
}
