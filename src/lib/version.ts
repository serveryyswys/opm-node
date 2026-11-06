'use strict';

/** opm version：列出版本信息（自身 / node.operit / 目标工程）。 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface VersionReport {
    opm: string;
    lines: string[];
    errors: string[];
}

function readVersion(path: string): string | null {
    if (!existsSync(path)) return null;
    try {
        const manifest = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown; name?: unknown };
        return typeof manifest.version === 'string' ? manifest.version : null;
    } catch {
        return null;
    }
}

/** 名字列宽，保证四行对齐 */
const LABEL = 14;

function row(label: string, value: string): string {
    return label.padEnd(LABEL) + value;
}

export function describeVersions(projectDir: string | undefined, opmVersion: string): VersionReport {
    const lines: string[] = [];
    const errors: string[] = [];
    lines.push(row('opm', opmVersion));

    if (projectDir === undefined) {
        return { opm: opmVersion, lines, errors };
    }

    const dir = resolve(projectDir);
    if (!existsSync(dir)) {
        errors.push('directory not found: ' + dir);
        return { opm: opmVersion, lines, errors };
    }

    const projectVersion = readVersion(join(dir, 'package.json'));
    lines.push(row('project', projectVersion === null ? '(no package.json, or no version field)' : projectVersion));

    const nodeOperitVersion = readVersion(join(dir, 'node_modules/@serveryyswys/node.operit/package.json'));
    if (nodeOperitVersion === null) {
        errors.push('@serveryyswys/node.operit is not installed here (opm build needs its BUILTINS.json contract)');
    } else {
        lines.push(row('node.operit', nodeOperitVersion));
    }

    const toolpkgManifest = join(dir, 'manifest.json');
    if (existsSync(toolpkgManifest)) {
        try {
            const parsed = JSON.parse(readFileSync(toolpkgManifest, 'utf8')) as { toolpkg_id?: unknown; version?: unknown };
            const id = typeof parsed.toolpkg_id === 'string' ? parsed.toolpkg_id : '(no toolpkg_id field)';
            const version = typeof parsed.version === 'string' ? parsed.version : '(no version field)';
            lines.push(row('toolpkg', id + ' ' + version));
        } catch (error) {
            errors.push('manifest.json is not valid JSON: ' + String(error));
        }
    } else {
        lines.push(row('toolpkg', '(no manifest.json, so this is not an Operit tool package project)'));
    }

    return { opm: opmVersion, lines, errors };
}
