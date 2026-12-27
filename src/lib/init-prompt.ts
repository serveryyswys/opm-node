/**
 * opm init 的普通交互式提问（readline/promises）。
 *
 * 默认在 TTY 下使用：逐项提示，直接回车接受方括号里的默认值，校验失败会重问。
 * 非 TTY 或 --no-input 时 CLI 不调用这里；Ctrl+C 会取消并返回 null。
 */

import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import type { InitValues } from './init';
import {
    validatePackageName,
    validateToolpkgId,
    validateDisplayName,
    validateAuthor,
    validateLicense,
    validateDescription,
    validateVersion,
    validateApiVersion,
    validateLogo,
    validateInitValues,
    parseManifestExtras
} from './init';
import { style } from './ui';

interface PromptField {
    key: Exclude<keyof InitValues, 'manifestExtras'>;
    label: string;
    validate: (value: string) => string | null;
}

const FIELDS: PromptField[] = [
    { key: 'packageName', label: 'Package name', validate: validatePackageName },
    { key: 'toolpkgId', label: 'ToolPkg id', validate: validateToolpkgId },
    { key: 'displayName', label: 'Display name', validate: validateDisplayName },
    { key: 'author', label: 'Author', validate: validateAuthor },
    { key: 'license', label: 'License (SPDX id, optional)', validate: validateLicense },
    { key: 'description', label: 'Description', validate: validateDescription },
    { key: 'version', label: 'Version', validate: validateVersion },
    { key: 'apiVersion', label: 'API version', validate: validateApiVersion },
    { key: 'logo', label: 'Logo file path (optional)', validate: validateLogo }
];

export async function promptInitValues(defaults: InitValues): Promise<InitValues | null> {
    const rl = createInterface({ input: stdin, output: stdout, terminal: true });
    let cancelled = false;
    rl.on('SIGINT', function () {
        cancelled = true;
        rl.close();
    });
    try {
        console.log(style.bold('Create an Operit ToolPkg project'));
        console.log(style.dim('Press Enter to accept the default shown in brackets.'));
        const values: InitValues = {
            packageName: defaults.packageName,
            toolpkgId: defaults.toolpkgId,
            displayName: defaults.displayName,
            author: defaults.author,
            license: defaults.license,
            description: defaults.description,
            version: defaults.version,
            apiVersion: defaults.apiVersion,
            logo: defaults.logo,
            manifestExtras: defaults.manifestExtras
        };
        for (const field of FIELDS) {
            for (;;) {
                const shown = values[field.key] === '' ? '[none]' : '[' + values[field.key] + ']';
                const answer = await rl.question(field.label + ' ' + shown + ': ');
                const candidate = answer.trim() === '' ? values[field.key] : answer.trim();
                const error = field.validate(candidate);
                if (error === null) {
                    values[field.key] = candidate;
                    break;
                }
                console.log(style.red(error));
            }
        }
        let extrasText = JSON.stringify(defaults.manifestExtras);
        for (;;) {
            const answer = await rl.question('Extra manifest fields (JSON) [' + extrasText + ']: ');
            const candidate = answer.trim() === '' ? extrasText : answer.trim();
            const parsed = parseManifestExtras(candidate);
            if (parsed.ok) {
                values.manifestExtras = parsed.value;
                extrasText = JSON.stringify(parsed.value);
                break;
            }
            console.log(style.red(parsed.error));
        }
        // 唯一跨字段规则：设置 license 时 author 必填；提示完 author 后在这里补齐。
        while (values.license.trim() !== '' && values.author.trim() === '') {
            console.log(style.red('author is required when a license is set'));
            const answer = await rl.question('Author [none]: ');
            const candidate = answer.trim();
            const error = validateAuthor(candidate);
            if (error !== null) {
                console.log(style.red(error));
                continue;
            }
            if (candidate !== '') values.author = candidate;
        }
        console.log('');
        return values;
    } catch {
        return cancelled ? null : null;
    } finally {
        rl.close();
    }
}