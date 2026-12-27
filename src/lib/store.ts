/** opm 用户级配置目录与语言设置；不存放任何令牌。 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function opmHome(): string {
    const fromEnv = process.env.OPM_HOME;
    if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim();
    return join(homedir(), '.opm');
}

export function ensureOpmHome(): string {
    const dir = opmHome();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
}

export function configFile(): string {
    return join(opmHome(), 'config.json');
}

export interface OpmConfig {
    locale?: string;
}

export function readConfig(): OpmConfig {
    const file = configFile();
    if (!existsSync(file)) return {};
    try {
        const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        const record = parsed as Record<string, unknown>;
        return typeof record.locale === 'string' ? { locale: record.locale } : {};
    } catch {
        return {};
    }
}

export function writeConfig(config: OpmConfig): void {
    const dir = ensureOpmHome();
    writeFileSync(join(dir, 'config.json'), JSON.stringify(config, null, 2) + '\n', 'utf8');
}
