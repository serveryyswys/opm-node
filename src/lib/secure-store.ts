/**
 * 本地凭据保险箱。
 *
 * 凭据 JSON 使用 AES-256-GCM 加密后写入 $OPM_HOME/credentials.enc.json，文件权限 0600。
 * 主密钥交给系统保管：Windows DPAPI（当前用户）、macOS Keychain、Linux secret-tool；
 * Linux 没有 secret-tool 时主密钥单独写入 0600 的 master.key。
 * 明文令牌不落盘；OPM_MASTER_KEY 仅供测试或受控的 CI 使用。
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureOpmHome, opmHome } from './store';
import type { AuthCredentials } from './account-types';

const SERVICE = '@serveryyswys/opm.credentials';
const AAD = Buffer.from('opm-credentials-v1', 'utf8');

export function credentialsFile(): string {
    return join(opmHome(), 'credentials.enc.json');
}

function parseMasterKey(text: string): Buffer {
    const trimmed = text.trim();
    const bytes = /^[0-9a-fA-F]{64}$/.test(trimmed) ? Buffer.from(trimmed, 'hex') : Buffer.from(trimmed, 'base64');
    if (bytes.length !== 32) throw new Error('OPM_MASTER_KEY must encode exactly 32 bytes');
    return bytes;
}

function runPowerShell(script: string, input: string): string {
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        input: input,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 20000
    });
    if (result.error !== undefined) throw new Error('cannot start powershell.exe for DPAPI: ' + result.error.message);
    if (result.status !== 0) throw new Error('DPAPI request failed: ' + String(result.stderr || result.stdout).trim());
    return String(result.stdout).trim();
}

function dpapiKeyPath(): string {
    return join(opmHome(), 'master.key.dpapi');
}

const DPAPI_PROTECT = [
    'Add-Type -AssemblyName System.Security',
    '$in=[Console]::In.ReadToEnd().Trim()',
    '$bytes=[Convert]::FromBase64String($in)',
    '$out=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($out))'
].join('; ');

const DPAPI_UNPROTECT = [
    'Add-Type -AssemblyName System.Security',
    '$in=[Console]::In.ReadToEnd().Trim()',
    '$bytes=[Convert]::FromBase64String($in)',
    '$out=[Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($out))'
].join('; ');

function getMasterKey(): Buffer {
    const fromEnv = process.env.OPM_MASTER_KEY;
    if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return parseMasterKey(fromEnv);
    ensureOpmHome();
    if (process.platform === 'win32') {
        const file = dpapiKeyPath();
        if (existsSync(file)) {
            const protectedKey = readFileSync(file, 'utf8').trim();
            return Buffer.from(runPowerShell(DPAPI_UNPROTECT, protectedKey), 'base64');
        }
        const key = randomBytes(32);
        const protectedKey = runPowerShell(DPAPI_PROTECT, key.toString('base64'));
        writeFileSync(file, protectedKey + '\n', { encoding: 'utf8', mode: 0o600 });
        return key;
    }
    const account = process.env.USER || process.env.USERNAME || 'opm';
    if (process.platform === 'darwin') {
        const found = spawnSync('security', ['find-generic-password', '-s', SERVICE, '-a', account, '-w'], { encoding: 'utf8' });
        if (found.status === 0) return parseMasterKey(found.stdout);
        const key = randomBytes(32);
        const stored = spawnSync('security', ['add-generic-password', '-s', SERVICE, '-a', account, '-w', key.toString('base64'), '-U'], { encoding: 'utf8' });
        if (stored.error !== undefined || stored.status !== 0) throw new Error('cannot store the master key in macOS Keychain');
        return key;
    }
    const found = spawnSync('secret-tool', ['lookup', 'service', 'opm', 'account', account], { encoding: 'utf8' });
    if (found.status === 0 && found.stdout.trim() !== '') return parseMasterKey(found.stdout);
    const key = randomBytes(32);
    if (found.error === undefined) {
        const stored = spawnSync('secret-tool', ['store', '--label=opm credentials', 'service', 'opm', 'account', account], { input: key.toString('base64'), encoding: 'utf8' });
        if (stored.error === undefined && stored.status === 0) return key;
    }
    const file = join(opmHome(), 'master.key');
    if (existsSync(file)) return parseMasterKey(readFileSync(file, 'utf8'));
    writeFileSync(file, key.toString('base64') + '\n', { encoding: 'utf8', mode: 0o600 });
    chmodSync(file, 0o600);
    return key;
}

export function encryptCredentialsText(plaintext: string, key: Buffer): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(AAD);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return JSON.stringify({ version: 1, algorithm: 'aes-256-gcm', iv: iv.toString('base64'), tag: tag.toString('base64'), data: encrypted.toString('base64') }, null, 2) + '\n';
}

export function decryptCredentialsText(text: string, key: Buffer): string {
    const envelope = JSON.parse(text) as { version?: unknown; algorithm?: unknown; iv?: unknown; tag?: unknown; data?: unknown };
    if (envelope.version !== 1 || envelope.algorithm !== 'aes-256-gcm' || typeof envelope.iv !== 'string' || typeof envelope.tag !== 'string' || typeof envelope.data !== 'string') {
        throw new Error('credentials file has an unsupported format');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
    decipher.setAAD(AAD);
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]).toString('utf8');
}

export function loadCredentials(): AuthCredentials | null {
    const file = credentialsFile();
    if (!existsSync(file)) return null;
    const text = decryptCredentialsText(readFileSync(file, 'utf8'), getMasterKey());
    const parsed = JSON.parse(text) as AuthCredentials;
    if (parsed === null || typeof parsed !== 'object' || parsed.github === undefined || typeof parsed.github.accessToken !== 'string') {
        throw new Error('credentials file is missing the GitHub token');
    }
    return parsed;
}

export function saveCredentials(credentials: AuthCredentials): void {
    ensureOpmHome();
    const encrypted = encryptCredentialsText(JSON.stringify(credentials), getMasterKey());
    const file = credentialsFile();
    writeFileSync(file, encrypted, { encoding: 'utf8', mode: 0o600 });
    if (process.platform !== 'win32') chmodSync(file, 0o600);
}

export function clearCredentials(): void {
    const file = credentialsFile();
    if (existsSync(file)) rmSync(file, { force: true });
}
