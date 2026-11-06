'use strict';

/**
 * opm 的测试。针对**移植后**的构建管线（commands/build.ts → build/*）。
 * 旧测试建在已删除的 lib/build.ts 上，随实现一起弃用。
 */

var fs = require('fs');
var path = require('path');
var childProcess = require('child_process');
var lib = require('../dist/index.js');

var passed = 0;
var failed = 0;
var failures = [];

function ok(condition, label, detail) {
    if (condition) { passed += 1; return; }
    failed += 1;
    failures.push(label + (detail === undefined ? '' : '  [' + detail + ']'));
}
function equal(actual, expected, label) {
    ok(actual === expected, label, '实际 ' + JSON.stringify(actual) + ' / 期望 ' + JSON.stringify(expected));
}

// 固定放在仓库内的 test/.tmp：不依赖系统临时目录（有的环境 TMP 为空或被沙箱限制）
var TMP = path.join(__dirname, '.tmp');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

function makeProject(name, files) {
    var dir = path.join(TMP, name);
    var c = path.join(dir, 'node_modules/@serveryyswys/node.operit');
    fs.mkdirSync(path.join(c, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(c, 'package.json'), JSON.stringify({ name: '@serveryyswys/node.operit', version: '0.1.7', license: 'Apache-2.0', author: 'serveryyswys' }));
    fs.writeFileSync(path.join(c, 'BUILTINS.json'), JSON.stringify({
        schema_version: 1, package: '@serveryyswys/node.operit', distDir: 'dist',
        installDir: 'node_modules/@serveryyswys/node.operit',
        builtins: {
            path: { subpath: 'path', status: 'ready', note: 't' },
            fs: { subpath: 'fs', status: 'ready', note: 't' },
            process: { subpath: 'process', status: 'ready', note: 't' },
            buffer: { subpath: 'buffer', status: 'ready', note: 't' },
            vm: { subpath: 'vm', status: 'unsupported', note: 'QuickJS 没有独立上下文' }
        }
    }));
    ['path.js', 'fs.js', 'process.js', 'buffer.js'].forEach(function (s) {
        fs.writeFileSync(path.join(c, 'dist', s), 'module.exports = {};\n');
    });
    Object.keys(files || {}).forEach(function (rel) {
        var full = path.join(dir, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, files[rel]);
    });
    return dir;
}

function manifest(extra) {
    return JSON.stringify(Object.assign({ schema_version: 1, toolpkg_id: 'top.serveryyswys.t', version: '1.0.0', main: 'main.js' }, extra || {}), null, 2);
}
function archive(p) {
    var zip = lib.readZip(fs.readFileSync(p));
    var map = {};
    zip.forEach(function (e) { map[e.path] = e.content; });
    return { names: zip.map(function (e) { return e.path; }), map: map };
}

async function run() {
    // 1. 正常构建
    var d1 = makeProject('basic', { 'manifest.json': manifest(), 'main.js': "const p = require('path');\nexports.registerToolPkg = function () { return p.sep; };\n" });
    var r1 = await lib.runBuild({ projectDir: d1 });
    ok(r1.ok, '基本工程构建成功', r1.message);
    if (r1.ok) {
        var a1 = archive(r1.toolpkgPath);
        ok(a1.names.indexOf('node_modules/@serveryyswys/node.operit/dist/path.js') >= 0, 'path.js 进包');
        ok(!a1.names.some(function (n) { return n.indexOf('..') >= 0; }), '没有 .. 路径');
        equal(r1.toolpkgPath.replace(/\\/g, '/').indexOf(d1.replace(/\\/g, '/') + '/opmbuild') >= 0, true, '默认落到 <项目根>/opmbuild');
        equal(fs.readFileSync(r1.toolpkgPath).readUInt16LE(8), 0, '第一个条目的压缩方法是 stored');
        // 归档内的首条目名直接从本地头读（readZip 会按名排序，不能用它判断顺序）
        var rawBuf = fs.readFileSync(r1.toolpkgPath);
        equal(rawBuf.subarray(30, 30 + rawBuf.readUInt16LE(26)).toString(), 'manifest.json', '归档首条目是 manifest.json');
    }

    // 2. dryRun 不落盘
    var d2 = makeProject('dry', { 'manifest.json': manifest({ toolpkg_id: 'top.real.dry' }), 'main.js': 'module.exports = 1;\n' });
    var r2 = await lib.runBuild({ projectDir: d2, dryRun: true });
    ok(r2.ok, 'dryRun 成功', r2.message);
    ok(!fs.existsSync(path.join(d2, 'opmbuild')), 'dryRun 不写产物目录');

    // 3. unsupported 裸名
    var d3 = makeProject('blocked', { 'manifest.json': manifest({ toolpkg_id: 'top.real.b' }), 'main.js': "require('vm');\n" });
    var r3 = await lib.runBuild({ projectDir: d3 });
    ok(!r3.ok, 'unsupported 裸名让构建失败');
    equal(r3.stage, 'contract-check', '失败阶段是契约拦截');

    // 4. extra_files
    var d4 = makeProject('extra', { 'manifest.json': manifest({ toolpkg_id: 'top.real.e' }), 'main.js': 'module.exports = 1;\n', 'resources/logo.svg': '<svg/>\n' });
    var r4 = await lib.runBuild({ projectDir: d4, extraFiles: ['resources'] });
    ok(r4.ok, '带 extra_files 成功', r4.message);
    if (r4.ok) { ok(archive(r4.toolpkgPath).names.indexOf('resources/logo.svg') >= 0, 'extra_files 目录递归收起'); }

    // 5. PACKINFO 的 license 取自 package.json
    var d5 = makeProject('packinfo', {
        'manifest.json': manifest({ toolpkg_id: 'top.real.p', version: '2.0.0' }),
        'package.json': JSON.stringify({ name: 'x', version: '2.0.0', license: 'GPL-3.0-or-later', author: 'someone' }),
        'main.js': 'module.exports = 1;\n'
    });
    var r5 = await lib.runBuild({ projectDir: d5, packinfo: { enable: true } });
    ok(r5.ok, 'PACKINFO 成功', r5.message);
    if (r5.ok) {
        var a5 = archive(r5.toolpkgPath);
        var text = a5.map['PACKINFO'] === undefined ? '' : a5.map['PACKINFO'].toString();
        ok(a5.names.indexOf('PACKINFO') >= 0, 'PACKINFO 在归档根');
        ok(text.indexOf('license: GPL-3.0-or-later') >= 0, 'license 取自 package.json', text.slice(0, 120));
        ok(text.indexOf('author: someone') >= 0, 'author 取自 package.json');
    }

    // 6. 动态 require 的前缀目录
    var d6 = makeProject('dyn', {
        'manifest.json': manifest({ toolpkg_id: 'top.real.d' }),
        'main.js': "var n = 'en.js';\nrequire('./libs/' + n);\n",
        'libs/en.js': 'module.exports = 1;\n',
        'libs/zh.js': 'module.exports = 2;\n'
    });
    var r6 = await lib.runBuild({ projectDir: d6 });
    ok(r6.ok, '有静态前缀的动态 require 能构建', r6.message);
    if (r6.ok) {
        var a6 = archive(r6.toolpkgPath);
        ok(a6.names.indexOf('libs/en.js') >= 0 && a6.names.indexOf('libs/zh.js') >= 0, '前缀目录整目录进归档');
    }

    // 7. 全局注入按需
    var d7 = makeProject('noglobals', { 'manifest.json': manifest({ toolpkg_id: 'top.real.ng' }), 'main.js': "// process Buffer 只在注释\nvar s = 'process';\nmodule.exports = s;\n" });
    var r7 = await lib.runBuild({ projectDir: d7 });
    ok(r7.ok, '仅注释提到 process 时成功', r7.message);
    if (r7.ok) {
        var a7 = archive(r7.toolpkgPath);
        ok(a7.names.indexOf('node_modules/@serveryyswys/node.operit/dist/process.js') < 0, '不因注释误判而注入');
        ok(a7.map['main.js'].toString().indexOf('__g.process') < 0, '入口无注入语句');
    }

    // 7.5 同名方法与属性不得误判为全局引用
    var d75 = makeProject('methodname', {
        'manifest.json': manifest({ toolpkg_id: 'top.real.mn' }),
        'main.js': [
            'class P {',
            '  static process(item, all) { return item + all; }',
            '  constructor() { this.Buffer = 1; }',
            '  run() { return { process: 1 }; }',
            '}',
            'module.exports = P;'
        ].join('\n') + '\n'
    });
    var r75 = await lib.runBuild({ projectDir: d75 });
    ok(r75.ok, '同名方法工程构建成功', r75.message);
    if (r75.ok) {
        var a75 = archive(r75.toolpkgPath);
        ok(!a75.names.some(function (n) { return n.indexOf('node.operit') >= 0; }),
            'static process() 与 this.Buffer 不触发注入', a75.names.filter(function (n) { return n.indexOf('node.operit') >= 0; }).slice(0, 3).join(','));
        ok(a75.map['main.js'].toString().indexOf('__g.process') < 0, '入口无 process 注入');
    }

    // 9. TS 工程：有 tsconfig.json 就自己调 tsc（不依赖全局 tsc / shell）
    var d9 = makeProject('tsreal', {
        'manifest.json': manifest({ toolpkg_id: 'top.real.ts', main: 'dist/main.js' }),
        'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2020', module: 'commonjs', outDir: 'dist', rootDir: 'src', strict: true }, include: ['src/**/*.ts'] }, null, 2),
        'src/main.ts': 'export function registerToolPkg(): string { return \'hi\'; }\n'
    });
    var r9 = await lib.runBuild({ projectDir: d9 });
    ok(r9.ok, 'TS 工程自动编译', (r9.message || '') + ' ' + String(r9.compileStdout || '').slice(0, 300));
    if (r9.ok) {
        var a9 = archive(r9.toolpkgPath);
        ok(a9.names.indexOf('dist/main.js') >= 0, '编译产物 dist/main.js 进包');
        ok(!a9.names.some(function (n) { return /\.ts$/.test(n); }), '源码 .ts 不进包');
    }

    // 10. 项目自带的 typescript 优先于 opm 自带的那份
    var d10 = makeProject('tsown', {
        'manifest.json': manifest({ toolpkg_id: 'top.real.tso', main: 'dist/main.js' }),
        'tsconfig.json': JSON.stringify({ compilerOptions: { outDir: 'dist', rootDir: 'src' }, include: ['src/**/*.ts'] }),
        'src/main.ts': 'export const x: number = 1;\n',
        'node_modules/typescript/package.json': JSON.stringify({ name: 'typescript', version: '9.9.9', bin: { tsc: 'fake-tsc.js' } }),
        'node_modules/typescript/fake-tsc.js': "var fs = require('fs');\nvar path = require('path');\nvar out = path.join(process.cwd(), 'dist');\nfs.mkdirSync(out, { recursive: true });\nfs.writeFileSync(path.join(out, 'main.js'), \"exports.MARK = 'own-typescript';\\n\");\n"
    });
    var r10 = await lib.runBuild({ projectDir: d10 });
    ok(r10.ok, '项目自己的 typescript 能跑通', r10.message);
    if (r10.ok) {
        var a10 = archive(r10.toolpkgPath);
        var main10 = a10.map['dist/main.js'] === undefined ? '' : a10.map['dist/main.js'].toString();
        ok(main10.indexOf('own-typescript') >= 0, '用的是项目里的那份 typescript', main10.slice(0, 80));
    }

    // 11. 没有 tsconfig.json 但 src/ 下有 .ts：仍判为 TS 模式（与 OPM 一致），
    //     此时没有 tsconfig 可编，必须在 compile 阶段明确失败而不是悄悄按 JS 打包。
    var d11 = makeProject('jstsfiles', {
        'manifest.json': manifest({ toolpkg_id: 'top.real.jst' }),
        'main.js': 'module.exports = 1;\n',
        'src/helper.ts': 'export const y = 1;\n'
    });
    var r11 = await lib.runBuild({ projectDir: d11 });
    equal(r11.mode, 'ts', 'src 下有 .ts 即判为 TS 模式');
    ok(!r11.ok, '缺 tsconfig 时构建失败');
    equal(r11.stage, 'compile', '失败阶段是 compile');
    ok(String(r11.message).indexOf('tsconfig.json') >= 0, '报错点明缺 tsconfig.json', r11.message);

    // 11.5 只有 .js 的工程仍是 JS 模式
    var d115 = makeProject('jsonly', {
        'manifest.json': manifest({ toolpkg_id: 'top.real.jso' }),
        'main.js': 'module.exports = 1;\n',
        'src/helper.js': 'module.exports = 2;\n'
    });
    var r115 = await lib.runBuild({ projectDir: d115 });
    ok(r115.ok, '纯 JS 工程构建成功', r115.message);
    equal(r115.mode, 'js', '没有 tsconfig 也没有 .ts 就是 JS 模式');
    if (r115.ok) { ok(archive(r115.toolpkgPath).names.indexOf('src/helper.js') >= 0, 'JS 种子全部进包'); }

    // 13. USECHANGELOG：读项目根 CHANGELOG 进包 + 给 PACKINFO 提供该版本的简述
    var d13 = makeProject('changelog', {
        'manifest.json': manifest({ toolpkg_id: 'top.real.cl', version: '2.0.0' }),
        'package.json': JSON.stringify({ name: 'x', version: '2.0.0', license: 'MIT', author: 'a <a@b.c> (https://x)' }),
        'CHANGELOG': [
            '# Changelog',
            '',
            '## [Unreleased]',
            '- wip',
            '',
            '## [2.0.0] - 2026-11-07',
            '- Pack the changelog into the toolpkg',
            '- Fix the packer output directory',
            '### Details',
            '- internal note',
            '',
            '## [1.0.0] - 2026-01-01',
            '- first',
            ''
        ].join('\n'),
        'main.js': 'module.exports = 1;\n'
    });
    var r13 = await lib.runBuild({ projectDir: d13, packinfo: { enable: true }, useChangelog: { enable: true } });
    ok(r13.ok, 'USECHANGELOG 构建成功', r13.message);
    if (r13.ok) {
        var a13 = archive(r13.toolpkgPath);
        ok(a13.names.indexOf('CHANGELOG') >= 0, 'CHANGELOG 进包');
        var pi13 = a13.map['PACKINFO'] === undefined ? '' : a13.map['PACKINFO'].toString();
        ok(pi13.indexOf('author: a') >= 0, 'author 从 package.json 去掉邮箱与链接', pi13.slice(0, 200));
        ok(pi13.indexOf('CHANGELOG: "') >= 0, 'PACKINFO 有 CHANGELOG 行', pi13);
        ok(pi13.indexOf('Fix the packer output directory') >= 0, 'CHANGELOG 行只取该版本第一个 ### 之前的正文');
        ok(pi13.indexOf('internal note') < 0, '### 之后的内容不进简述');
        // 字段顺序：license 之后、dependencies 之前
        var iLic = pi13.indexOf('license:');
        var iClog = pi13.indexOf('CHANGELOG:');
        var iDep = pi13.indexOf('dependencies:');
        ok(iLic >= 0 && iClog > iLic, 'CHANGELOG 在 license 之后');
        ok(iDep < 0 || iClog < iDep, 'CHANGELOG 在 dependencies 之前');
    }

    // 13.5 关掉 USECHANGELOG：即使有 CHANGELOG 文件也不进包、也不写 PACKINFO 的 CHANGELOG 行
    var r135 = await lib.runBuild({ projectDir: d13, packinfo: { enable: true } });
    ok(r135.ok, '不开 USECHANGELOG 也能构建', r135.message);
    if (r135.ok) {
        var a135 = archive(r135.toolpkgPath);
        ok(a135.names.indexOf('CHANGELOG') < 0, '未开启时 CHANGELOG 不进包');
        var pi135 = a135.map['PACKINFO'] === undefined ? '' : a135.map['PACKINFO'].toString();
        ok(pi135.indexOf('CHANGELOG:') < 0, '未开启时 PACKINFO 没有 CHANGELOG 行', pi135);
    }

    // 13.6 manifest.version 不是语义化版本：跳过简述并在结果里留一条 note
    var d136 = makeProject('changelogbad', {
        'manifest.json': manifest({ toolpkg_id: 'top.real.clb', version: '2.0.0-Beta(2020)' }),
        'CHANGELOG': '## [2.0.0-Beta]\n- x\n',
        'main.js': 'module.exports = 1;\n'
    });
    var r136 = await lib.runBuild({ projectDir: d136, packinfo: { enable: true }, useChangelog: { enable: true } });
    ok(r136.ok, '非语义化版本不阻断构建', r136.message);
    if (r136.ok) {
        ok(String(r136.message).indexOf('note:') >= 0, '结果里带 note 提示', r136.message);
        var pi136 = archive(r136.toolpkgPath).map['PACKINFO'].toString();
        ok(pi136.indexOf('CHANGELOG:') < 0, '非语义化版本不写 CHANGELOG 行');
    }

    // 8. 模拟加载（simulate）
    var sim = require('../dist/commands/simulate.js');
    var mainWithReg = "exports.registerToolPkg = function () { return true; };\n";
    var reg = sim.simulateRegistration(mainWithReg);
    ok(reg.hasRegisterFn === true || reg.issues.length > 0, '模拟注册能识别 registerToolPkg（或给出原因）', JSON.stringify(reg.issues));
    var meta = [
        '/* METADATA',
        '{',
        '  "name": "demo",',
        '  "description": "示例",',
        '  "tools": [',
        '    { "name": "do_thing", "description": "做点事", "parameters": [] }',
        '  ]',
        '}',
        '*/',
        'function do_thing() { return 1; }'
    ].join('\n');
    var parsed = sim.simulateSubpackageMeta('packages/demo.js', meta);
    ok(parsed.hasMeta === true, '抽到 METADATA 块');
    ok(parsed.parsed === true, 'METADATA 能被 hjson 解析');
    equal(parsed.name, 'demo', 'METADATA 的 name');
    equal(parsed.toolCount, 1, 'METADATA 的 tool 数');
    var noMeta = sim.simulateSubpackageMeta('packages/x.js', 'module.exports = 1;\n');
    ok(noMeta.hasMeta === false, '没有 METADATA 时如实报告');

    // 12. 终端颜色：NO_COLOR 优先，其次 FORCE_COLOR，非 tty 一律关
    var uiPath = path.join(__dirname, '..', 'dist', 'lib', 'ui.js');
    function styleIn(env) {
        var probe = 'process.stdout.write(JSON.stringify(require(' + JSON.stringify(uiPath) + ').style.bold("x")))';
        var r = childProcess.spawnSync(process.execPath, ['-e', probe], { encoding: 'utf8', env: env });
        return r.stdout || '';
    }
    var ESCAPE = '\\u001b[';
    function envWith(overrides) {
        var env = Object.assign({}, process.env);
        delete env.NO_COLOR;
        delete env.FORCE_COLOR;
        delete env.TERM;
        Object.keys(overrides).forEach(function (k) { env[k] = overrides[k]; });
        return env;
    }
    ok(styleIn(envWith({ FORCE_COLOR: '1' })).indexOf(ESCAPE) >= 0, 'FORCE_COLOR=1 时输出 ANSI 序列');
    ok(styleIn(envWith({ NO_COLOR: '1', FORCE_COLOR: '1' })).indexOf(ESCAPE) < 0, 'NO_COLOR 优先于 FORCE_COLOR');
    ok(styleIn(envWith({})).indexOf(ESCAPE) < 0, '输出不是 tty 时不带转义序列');

    console.log('');
    if (failures.length > 0) {
        console.log('失败样例:');
        failures.slice(0, 20).forEach(function (f) { console.log('  - ' + f); });
    }
    console.log('passed: ' + passed + ', failed: ' + failed);
    fs.writeFileSync(path.join(__dirname, 'last-run.txt'), 'passed: ' + passed + ', failed: ' + failed + '\n');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exitCode = failed === 0 ? 0 : 1;
}

run().catch(function (e) { console.error(e); process.exitCode = 1; });
