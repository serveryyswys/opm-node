'use strict';

/**
 * 生成 build/ 下的发布产物。源仓库里改完代码跑这一条即可：
 *
 *     npm run package
 *
 * 做四件事：编译 -> 组装 build/package/ -> npm pack -> 写 build/PUBLISH.md（含校验值）。
 *
 * 与 node.operit 的打包脚本同构，几条踩过的经验都保留了：
 *   - 子进程输出走 stdio: 'inherit' / 文件描述符，不用管道（受限环境不允许管道捕获）；
 *   - 清 build/ 只删内容不删目录（Windows 上目录可能被别的进程占用，rmdir 会 EBUSY）；
 *   - 发布版 manifest 从源**派生**并删掉不该发布的字段（白名单会静默丢字段）；
 *   - 打完包**校验条目清单**，少文件就报错退出，而不是发一个残包。
 *
 * 输出一律英文、不带 emoji：开源包的构建日志也会进 CI，双语混排没有好处。
 */

var fs = require('fs');
var path = require('path');
var zlib = require('zlib');
var crypto = require('crypto');
var childProcess = require('child_process');

var BT = String.fromCharCode(96);
var root = path.join(__dirname, '..');
var buildDir = path.join(root, 'build');
var pkgDir = path.join(buildDir, 'package');

function run(command, workdir) {
    var result = childProcess.spawnSync(command, { cwd: workdir, stdio: 'inherit', shell: true });
    if (result.status !== 0) {
        throw new Error('command failed (exit ' + result.status + '): ' + command);
    }
}

function copyInto(from, to, names) {
    for (var i = 0; i < names.length; i += 1) {
        var source = path.join(from, names[i]);
        var target = path.join(to, names[i]);
        if (fs.statSync(source).isDirectory()) {
            fs.cpSync(source, target, { recursive: true });
        } else {
            fs.copyFileSync(source, target);
        }
    }
}

/** 极简 tar 目录解析（只读文件名），用来核对产物条目。 */
function listTarEntries(buffer) {
    var names = [];
    var offset = 0;
    while (offset + 512 <= buffer.length) {
        var header = buffer.subarray(offset, offset + 512);
        var allZero = true;
        for (var i = 0; i < 512; i += 1) {
            if (header[i] !== 0) { allZero = false; break; }
        }
        if (allZero) { break; }
        var name = header.subarray(0, 100).toString('utf8').replace(/\u0000[\s\S]*$/, '');
        var prefix = header.subarray(345, 500).toString('utf8').replace(/\u0000[\s\S]*$/, '');
        if (prefix.length > 0) { name = prefix + '/' + name; }
        var sizeText = header.subarray(124, 136).toString('utf8').replace(/\u0000[\s\S]*$/, '').trim();
        var size = parseInt(sizeText, 8) || 0;
        var typeFlag = String.fromCharCode(header[156]);
        if (typeFlag === '0' || typeFlag === '\u0000') { names.push(name); }
        offset += 512 + Math.ceil(size / 512) * 512;
    }
    return names;
}

function countFiles(dir) {
    var total = 0;
    var entries = fs.readdirSync(dir, { withFileTypes: true });
    for (var i = 0; i < entries.length; i += 1) {
        total += entries[i].isDirectory() ? countFiles(path.join(dir, entries[i].name)) : 1;
    }
    return total;
}

/**
 * 版本已经发布就拒绝打包；**无法确认时同样拒绝**
 * （宁可什么都不产出，也不覆盖已发布版本）。
 *
 * 查询用文件描述符重定向而不是管道：受限环境下管道捕获子进程输出会失败，
 * 结果就是"查询输出为空 → 误判为可发布"。这个坑踩过一次。
 * 跳过检查：OPM_ALLOW_PUBLISHED=1
 */
function assertVersionUnpublished(name, version) {
    if (process.env.OPM_ALLOW_PUBLISHED === '1') {
        console.log('note: OPM_ALLOW_PUBLISHED=1, skipping the published-version check');
        return;
    }
    var logPath = path.join(root, '..', '.publish-check-' + process.pid + '.txt');
    var fd = fs.openSync(logPath, 'w');
    var result;
    try {
        result = childProcess.spawnSync(
            'npm view ' + name + '@' + version + ' version --cache "' + path.join(root, '..', '.npm-cache') + '"',
            { cwd: root, stdio: ['ignore', fd, fd], shell: true }
        );
    } finally {
        fs.closeSync(fd);
    }
    var out = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
    fs.rmSync(logPath, { force: true });

    var published = result.status === 0 && out.indexOf(version) >= 0;
    // npm 新版输出 "npm error 404"，旧版是 "E404" —— 两种都认
    var definitelyMissing = /E?404/.test(out);
    if (published) {
        throw new Error(name + '@' + version + ' is already on the registry. A published version number cannot be reused;\n' +
            'bump "version" in package.json and package again.');
    }
    if (!definitelyMissing) {
        throw new Error('cannot confirm that ' + name + '@' + version + ' is unpublished (the query did not return E404).\n' +
            'Refusing to package, so an already published version is never overwritten.\n' +
            'If you are sure it is unpublished, set OPM_ALLOW_PUBLISHED=1 to skip this check.\n' +
            'query output: ' + out.trim().split('\n').slice(-3).join(' | '));
    }
}

function main() {
    var sourcePkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

    console.log('== 1/4 compile ==');
    // tsc -p 不会清理 outDir：删掉模块后旧的 .js 会留在 dist 里继续被 require 到。
    fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
    run('npm run build', root);

    console.log('');
    console.log('== 2/4 stage ' + path.relative(root, pkgDir) + ' ==');
    // 只清内容不删目录：Windows 上 build/ 可能被别的进程占着句柄，rmdir 会 EBUSY
    if (fs.existsSync(buildDir)) {
        var stale = fs.readdirSync(buildDir);
        for (var i = 0; i < stale.length; i += 1) {
            fs.rmSync(path.join(buildDir, stale[i]), { recursive: true, force: true });
        }
    }
    fs.mkdirSync(pkgDir, { recursive: true });
    copyInto(root, pkgDir, ['dist', 'templates', 'types', 'README.md', 'LICENSE', 'NOTICE']);

    // 发布版 manifest：从源派生，删掉安装方不需要的字段。
    // 白名单挑选会在新增字段时静默丢失（author 就这么丢过一次）。
    var published = Object.assign({}, sourcePkg);
    delete published.scripts;
    delete published.devDependencies;
    delete published.private;
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify(published, null, 2) + '\n', 'utf8');

    console.log('');
    console.log('== 3/4 pack ==');
    assertVersionUnpublished('@serveryyswys/opm', sourcePkg.version);
    run('npm pack --cache "' + path.join(root, '..', '.npm-cache') + '"', pkgDir);
    var produced = fs.readdirSync(pkgDir).filter(function (name) { return name.slice(-4) === '.tgz'; });
    if (produced.length !== 1) {
        throw new Error('npm pack produced ' + produced.length + ' tgz files, expected 1');
    }
    var tgzName = produced[0];
    fs.renameSync(path.join(pkgDir, tgzName), path.join(buildDir, tgzName));
    var tgzPath = path.join(buildDir, tgzName);
    var size = fs.statSync(tgzPath).size;
    var buffer = fs.readFileSync(tgzPath);
    var sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    var sha1 = crypto.createHash('sha1').update(buffer).digest('hex');
    var integrity = 'sha512-' + crypto.createHash('sha512').update(buffer).digest('base64');
    var distFiles = countFiles(path.join(pkgDir, 'dist'));

    // 校验条目清单：少文件就当场炸，别发残包
    var entries = listTarEntries(zlib.gunzipSync(buffer));
    var required = [
        'package/package.json', 'package/README.md', 'package/LICENSE', 'package/NOTICE',
        'package/dist/cli.js', 'package/dist/index.js', 'package/dist/index.d.ts',
        'package/dist/commands/build.js', 'package/dist/build/packer.js',
        'package/dist/build/resources.js',
        'package/dist/lib/init.js', 'package/dist/lib/init-prompt.js', 'package/dist/lib/init-tui.js',
        'package/dist/lib/ui.js', 'package/dist/lib/zip.js',
        'package/templates/hello/manifest.json', 'package/templates/hello/package.json',
        'package/templates/hello/tsconfig.json', 'package/templates/hello/gitignore.template', 'package/templates/hello/src/main.ts',
        'package/templates/hello/src/ui/hello.ui.ts', 'package/templates/hello/README.md',
        'package/types/v100+/toolpkg.d.ts', 'package/types/v100+/compose-dsl.d.ts',
        'package/types/v200/toolpkg.d.ts', 'package/types/v201/toolpkg.d.ts'
    ];
    var missing = required.filter(function (name) { return entries.indexOf(name) < 0; });
    var leaked = entries.filter(function (name) {
        return name.indexOf('package/src/') === 0 || name.indexOf('package/test/') === 0 || name.indexOf('package/tools/') === 0;
    });
    if (missing.length > 0) {
        throw new Error('artifact is missing entries: ' + missing.join(', ') + '\nactual: ' + entries.slice(0, 12).join(', ') + ' ...');
    }
    if (leaked.length > 0) {
        throw new Error('artifact leaked directories that must not be published: ' + leaked.slice(0, 6).join(', '));
    }
    console.log('artifact verified: ' + entries.length + ' entries, no src/ test/ tools/');

    console.log('');
    console.log('== 4/4 write PUBLISH.md ==');
    var publish = [
        '# ' + published.name + ' ' + published.version,
        '',
        'This directory is the release artifact, ready to publish.',
        '',
        '| Path | How |',
        '| --- | --- |',
        '| ' + BT + 'package/' + BT + ' | directory: ' + BT + 'cd package && npm publish --access public' + BT + ' |',
        '| ' + BT + tgzName + BT + ' | tarball: ' + BT + 'npm publish <tgz> --access public' + BT + ' |',
        '',
        '## Checksums',
        '',
        '```',
        'file      ' + tgzName,
        'size      ' + size + ' bytes (' + (size / 1024).toFixed(1) + ' KB)',
        'entries   ' + entries.length,
        'SHA-1     ' + sha1,
        'SHA-256   ' + sha256,
        'integrity ' + integrity,
        'dist      ' + distFiles + ' files (.js and .d.ts in pairs)',
        '```',
        '',
        'After publishing, the registry entry should report ' + BT + 'fileCount' + BT + ' = **' + entries.length + '** and ' + BT + 'shasum' + BT + ' = **' + sha1 + '**.',
        '',
        '## Notes',
        '',
        'Public npm requires a 2FA one-time password (handled in the browser).',
        '',
        'The Chenchui source is not a standard npm registry: it uses the resource-center',
        'submission API (' + BT + 'resource_center' + BT + '), so ' + BT + 'npm publish --registry' + BT + ' does nothing for it.',
        '',
        '## What this package is',
        '',
        'A builder that turns an Operit plugin project into a ' + BT + '.toolpkg' + BT + '. One job:',
        'build, and the artifact is the result. It runs in plain Node, outside the Operit',
        'runtime; debugging a built package belongs to Operit debug tooling, not to this package.',
        '',
        'Both invocations are equivalent:',
        '',
        '```bash',
        'opm build                  # directly',
        'npm run build              # "build": "opm build" in the project package.json',
        '```',
        '',
        '## Deliberately absent from the artifact',
        '',
        BT + 'src/' + BT + ', ' + BT + 'test/' + BT + ' and ' + BT + 'tools/' + BT + ' are not shipped: consumers do not need them.',
        'There is no ' + BT + 'scripts' + BT + ' field either, so installing runs nothing. The only runtime',
        'dependency is ' + BT + 'typescript' + BT + ', which ' + BT + 'opm build' + BT + ' uses to compile TS projects.'
    ].join('\n') + '\n';
    fs.writeFileSync(path.join(buildDir, 'PUBLISH.md'), publish, 'utf8');

    console.log('');
    console.log('done:');
    console.log('  ' + path.relative(root, pkgDir) + '/  (' + (countFiles(pkgDir)) + ' files)');
    console.log('  ' + tgzName + '  ' + size + ' bytes, ' + entries.length + ' entries');
    console.log('  SHA-1   ' + sha1);
    console.log('  SHA-256 ' + sha256);
}

main();
