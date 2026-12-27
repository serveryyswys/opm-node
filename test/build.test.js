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

    // 11. 没有 tsconfig.json 就是 JS 工程：即使有 .ts 也不编译
    var d11 = makeProject('jstsfiles', {
        'manifest.json': manifest({ toolpkg_id: 'top.real.jst' }),
        'main.js': 'module.exports = 1;\n',
        'src/helper.ts': 'export const y = 1;\n'
    });
    var r11 = await lib.runBuild({ projectDir: d11 });
    ok(r11.ok, '没有 tsconfig 时按 JS 工程构建', r11.message);
    equal(r11.mode, 'js', '判据只看 tsconfig.json');
    if (r11.ok) { ok(archive(r11.toolpkgPath).names.indexOf('src/helper.ts') < 0, '.ts 源码不进包'); }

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

    // 13. manifest 声明的资源自动进包（resources / wasm / public_api / templates / logo）
    var d13 = makeProject('manifest-resources', {
        'manifest.json': manifest({
            toolpkg_id: 'top.real.res',
            resources: [
                { key: 'logo', path: 'resources/logo.svg', mime: 'image/svg+xml' },
                { key: 'data', path: 'resources/data.bin' },
                { key: 'notes', path: 'resources/notes.txt' },
                { key: 'flow', path: 'resources/flow.json', mime: 'application/json' },
                { key: 'ws', path: 'resources/workspace' }
            ],
            logo: 'LOGO',
            wasm_modules: [{ id: 'core', path: 'modules/core.wasm', exports: ['add'], source_language: 'assemblyscript', abi: 'scalar' }],
            workflow_templates: [{ id: 'wf', resource_key: 'flow' }],
            workspace_templates: [{ id: 'ws1', resource_key: 'ws' }],
            public_api: 'src/api.ts'
        }),
        'main.js': 'exports.registerToolPkg = function () { return true; };\n',
        'resources/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
        'resources/data.bin': Buffer.from([0, 1, 2, 255, 10]),
        'resources/notes.txt': 'notes\n',
        'resources/flow.json': JSON.stringify({ nodes: [] }),
        'resources/workspace/.operit/config.json': '{"name":"demo"}\n',
        'resources/workspace/notes/a.txt': 'inside\n',
        'modules/core.wasm': Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]),
        'src/api.ts': 'export function hello(): string { return "hi"; }\n'
    });
    var r13 = await lib.runBuild({ projectDir: d13 });
    ok(r13.ok, 'manifest 声明的资源自动进包', (r13.message || '') + ' ' + JSON.stringify(r13.resourceErrors || []));
    if (r13.ok) {
        var a13 = archive(r13.toolpkgPath);
        [
            'resources/logo.svg', 'resources/data.bin', 'resources/notes.txt', 'resources/flow.json',
            'resources/workspace/.operit/config.json', 'resources/workspace/notes/a.txt',
            'modules/core.wasm', 'src/api.ts'
        ].forEach(function (name) {
            ok(a13.names.indexOf(name) >= 0, '资源进归档: ' + name);
        });
        ok(Buffer.compare(a13.map['resources/data.bin'], Buffer.from([0, 1, 2, 255, 10])) === 0, '二进制资源字节不变');
        ok(a13.map['resources/workspace/.operit/config.json'].toString().indexOf('demo') >= 0, '目录资源保留 .operit/config.json 内容');
        ok(Array.isArray(r13.resourceFiles) && r13.resourceFiles.indexOf('resources/workspace/.operit/config.json') >= 0, 'BuildReport 列出资源文件');
    }

    // 14. 资源声明错误让构建失败并给出可读原因
    var d14 = makeProject('resources-missing', {
        'manifest.json': manifest({ resources: [{ key: 'nope', path: 'resources/nope.txt' }] }),
        'main.js': 'module.exports = 1;\n'
    });
    var r14 = await lib.runBuild({ projectDir: d14 });
    ok(!r14.ok, '缺失的 manifest 资源让构建失败');
    equal(r14.stage, 'resources', '资源错误阶段是 resources');
    ok(Array.isArray(r14.resourceErrors) && r14.resourceErrors.some(function (x) { return x.indexOf('not found') >= 0; }), '报告缺失资源');

    var d15 = makeProject('resources-ws-bad', {
        'manifest.json': manifest({
            resources: [{ key: 'ws', path: 'resources/ws' }],
            workspace_templates: [{ id: 'w', resource_key: 'ws' }]
        }),
        'main.js': 'module.exports = 1;\n',
        'resources/ws/readme.txt': 'x\n'
    });
    var r15 = await lib.runBuild({ projectDir: d15 });
    ok(!r15.ok, 'workspace 模板缺少 .operit/config.json 时失败');
    equal(r15.stage, 'resources', 'workspace 模板错误阶段是 resources');
    ok(Array.isArray(r15.resourceErrors) && r15.resourceErrors.some(function (x) { return x.indexOf('.operit/config.json') >= 0; }), '报告缺少 .operit/config.json');

    var d16 = makeProject('resources-bad-refs', {
        'manifest.json': manifest({
            resources: [
                { key: 'logo', path: 'resources/logo.txt' },
                { key: 'flow', path: 'resources/flow.json' }
            ],
            logo: 'logo',
            workflow_templates: [{ id: 'wf', resource_key: 'flow' }]
        }),
        'main.js': 'module.exports = 1;\n',
        'resources/logo.txt': 'not an image\n',
        'resources/flow.json': 'not json\n'
    });
    var r16 = await lib.runBuild({ projectDir: d16 });
    ok(!r16.ok, '非法 logo 与 workflow JSON 让构建失败');
    ok(Array.isArray(r16.resourceErrors) && r16.resourceErrors.some(function (x) { return x.indexOf('must be an SVG') >= 0; }), '报告非法 logo 格式');
    ok(Array.isArray(r16.resourceErrors) && r16.resourceErrors.some(function (x) { return x.indexOf('is not valid JSON') >= 0; }), '报告非法 workflow JSON');

    // 15. --tsc / tscPath：显式指定编译器，优先于项目自带 typescript
    var customTscDir = path.join(TMP, 'custom tsc');
    fs.mkdirSync(customTscDir, { recursive: true });
    var customTsc = path.join(customTscDir, 'fake tsc.js');
    fs.writeFileSync(customTsc, "var fs = require('fs');\nvar path = require('path');\nvar out = path.join(process.cwd(), 'dist');\nfs.mkdirSync(out, { recursive: true });\nfs.writeFileSync(path.join(out, 'main.js'), \"exports.MARK = 'explicit-tsc';\\n\");\n");
    var ownTscSource = "var fs = require('fs');\nvar path = require('path');\nvar out = path.join(process.cwd(), 'dist');\nfs.mkdirSync(out, { recursive: true });\nfs.writeFileSync(path.join(out, 'main.js'), \"exports.MARK = 'own-typescript';\\n\");\n";
    var d17 = makeProject('tsc-explicit', {
        'manifest.json': manifest({ toolpkg_id: 'top.real.tse', main: 'dist/main.js' }),
        'tsconfig.json': JSON.stringify({ compilerOptions: { outDir: 'dist', rootDir: 'src' }, include: ['src/**/*.ts'] }),
        'src/main.ts': 'export const x: number = 1;\n',
        'node_modules/typescript/package.json': JSON.stringify({ name: 'typescript', version: '9.9.9', bin: { tsc: 'own-tsc.js' } }),
        'node_modules/typescript/own-tsc.js': ownTscSource
    });
    var r17 = await lib.runBuild({ projectDir: d17, tscPath: customTsc });
    ok(r17.ok, '显式 tscPath 能编译', r17.message);
    if (r17.ok) {
        var main17 = archive(r17.toolpkgPath).map['dist/main.js'].toString();
        ok(main17.indexOf('explicit-tsc') >= 0, '显式 tsc 覆盖项目自带 typescript', main17.slice(0, 80));
    }
    var r17own = await lib.runBuild({ projectDir: d17 });
    ok(r17own.ok, '未指定 tscPath 时仍用项目自带 typescript', r17own.message);
    if (r17own.ok) {
        var main17own = archive(r17own.toolpkgPath).map['dist/main.js'].toString();
        ok(main17own.indexOf('own-typescript') >= 0, '默认查找顺序保持不变', main17own.slice(0, 80));
    }
    var r17missing = await lib.runBuild({ projectDir: d17, tscPath: path.join(TMP, 'no-such-tsc.js') });
    ok(!r17missing.ok, '不存在的 tscPath 让构建失败');
    equal(r17missing.stage, 'compile', 'tsc 缺失失败阶段是 compile');
    ok(String(r17missing.message || '').indexOf('tsc not found') >= 0, 'tsc 缺失消息包含 tsc not found', r17missing.message);

    var cliPath = path.join(__dirname, '..', 'dist', 'cli.js');
    var cli17 = childProcess.spawnSync(process.execPath, [cliPath, 'build', d17, '--tsc', customTsc, '--no-install'], { encoding: 'utf8' });
    ok(cli17.status === 0, 'CLI --tsc 带空格的路径能构建', (cli17.stderr || cli17.stdout || '').slice(-300));
    if (cli17.status === 0) {
        var out17 = path.join(d17, 'opmbuild', 'top.real.tse.1.0.0.toolpkg');
        ok(fs.existsSync(out17), 'CLI --tsc 输出默认产物');
        if (fs.existsSync(out17)) {
            ok(archive(out17).map['dist/main.js'].toString().indexOf('explicit-tsc') >= 0, 'CLI --tsc 用的是显式指定的编译器');
        }
    }
    fs.writeFileSync(path.join(d17, 'manifest.opmbuild.json'), JSON.stringify({ tsc: customTsc }, null, 2));
    var cli17cfg = childProcess.spawnSync(process.execPath, [cliPath, 'build', d17, '--no-install'], { encoding: 'utf8' });
    ok(cli17cfg.status === 0, 'manifest.opmbuild.json 的 tsc 键能构建', (cli17cfg.stderr || cli17cfg.stdout || '').slice(-300));

    // 16. init：内置 hello 模板、词替换、转义、author 省略、build 脚本
    var initA = path.join(TMP, 'init-template');
    var initRes = lib.initProject({ projectDir: initA, install: false, packageName: 'demo-plugin', toolpkgId: 'com.demo.plugin', displayName: 'Demo "Quoted" Plugin', author: 'Alice Example' });
    ok(initRes.ok, 'initProject 用内置模板生成工程', JSON.stringify(initRes.errors));
    equal(initRes.template, 'hello', 'init 记录模板名');
    ok(initRes.created.indexOf('manifest.json') >= 0 && initRes.created.indexOf('src/main.ts') >= 0, 'init 创建 manifest 与 TS 入口');
    ok(initRes.created.indexOf('types/v100+/toolpkg.d.ts') >= 0, 'init 复制 v100+ 类型');
    ok(initRes.created.indexOf('docs/README.zh-CN.md') >= 0, 'init 复制中英文 README');
    if (initRes.ok) {
        var im = JSON.parse(fs.readFileSync(path.join(initA, 'manifest.json'), 'utf8'));
        equal(im.toolpkg_id, 'com.demo.plugin', 'init 替换 toolpkg_id');
        equal(im.display_name.zh, 'Demo "Quoted" Plugin', 'init 替换中文显示名');
        equal(im.display_name.en, 'Demo "Quoted" Plugin', 'init 替换英文显示名');
        equal(im.display_name.default, 'Demo "Quoted" Plugin', 'init 替换默认显示名');
        equal(JSON.stringify(im.author), JSON.stringify(['Alice Example']), 'init 写入 author 数组');
        var ip = JSON.parse(fs.readFileSync(path.join(initA, 'package.json'), 'utf8'));
        equal(ip.name, 'demo-plugin', 'init 替换 package name');
        equal(ip.author, 'Alice Example', 'init 同步 package.json author');
        equal(ip.scripts.build, 'opm build', 'build 脚本不再需要 --out（产物按 toolpkg_id.version 命名）');
        ok(ip.devDependencies && ip.devDependencies['@serveryyswys/opm'] !== undefined, '模板 devDependencies 包含 opm');
        ok(ip.devDependencies && ip.devDependencies.typescript !== undefined, '模板 devDependencies 包含 typescript');
        var mainText = fs.readFileSync(path.join(initA, 'src/main.ts'), 'utf8');
        ok(mainText.indexOf('com.demo.plugin') >= 0, 'TS 源码替换 TOOLPKG_ID');
        ok(mainText.indexOf('com.serveryyswys.hello_toolpkg') < 0, 'TS 源码无旧 toolpkg_id');
        ok(mainText.indexOf('operit-plugin-example') < 0, 'TS 源码无旧包名');
        ok(mainText.indexOf('Hello ToolPkg') < 0, 'TS 源码无旧显示名');
        ok(mainText.indexOf('Demo \\"Quoted\\" Plugin') >= 0, '模板字符串里的显示名被转义');
        ok(mainText.indexOf('Demo "Quoted" Plugin') >= 0, '模板注释里的显示名保持原样');
        var lock = JSON.parse(fs.readFileSync(path.join(initA, 'package-lock.json'), 'utf8'));
        equal(lock.name, 'demo-plugin', 'package-lock 顶层 name 被替换');
        equal(lock.packages[''].name, 'demo-plugin', 'package-lock 根包 name 被替换');
        var readmeA = fs.readFileSync(path.join(initA, 'README.md'), 'utf8');
        ok(readmeA.indexOf('operit-plugin-example') < 0 && readmeA.indexOf('Hello Example Plugin') < 0, 'README 里的示例词被替换');
        ok(fs.existsSync(path.join(initA, 'types', 'v100+', 'toolpkg.d.ts')), '默认 api_version 复制 v100+ 类型');
        ok(!fs.existsSync(path.join(initA, 'types', 'v200')) && !fs.existsSync(path.join(initA, 'types', 'v201')), 'init 只复制所选 SDK');
        var tsA = JSON.parse(fs.readFileSync(path.join(initA, 'tsconfig.json'), 'utf8'));
        equal(tsA.include[1], 'types/v100+/**/*.d.ts', 'tsconfig 只包含所选 SDK 目录');
        ok(mainText.indexOf('../types/v100+/toolpkg') >= 0, 'main.ts 从所选 SDK 导入类型');
        ok(mainText.indexOf('{{TYPE_SDK}}') < 0 && readmeA.indexOf('{{API_VERSION}}') < 0, 'init 替换类型 SDK 与 API 版本占位符');
        ok(mainText.indexOf('screen: "dist/ui/hello.ui.js"') >= 0, '1.x 工程的 screen 是归档内路径字符串');
        ok(mainText.indexOf('import "./ui/hello.ui.js";') >= 0, '1.x 工程保留页面副作用 import');
        ok(mainText.indexOf('{{SCREEN_REF}}') < 0, 'init 替换 screen 占位符');
        ok(initRes.created.indexOf('.gitignore') >= 0, 'init 创建 .gitignore');
        var gitignoreA = fs.readFileSync(path.join(initA, '.gitignore'), 'utf8');
        ok(gitignoreA.indexOf('.opm/') >= 0 && gitignoreA.indexOf('node_modules/') >= 0, '.gitignore 忽略 .opm 与 node_modules');
        ok(!fs.existsSync(path.join(initA, 'gitignore.template')), '模板文件名不落到生成工程');
    }

    var initB = path.join(TMP, 'init-no-author');
    var resB = lib.initProject({ projectDir: initB, install: false, packageName: 'init-no-author', toolpkgId: 'com.demo.b', displayName: 'No Author', author: '' });
    ok(resB.ok, 'author 留空也能生成工程', JSON.stringify(resB.errors));
    if (resB.ok) {
        var mb = JSON.parse(fs.readFileSync(path.join(initB, 'manifest.json'), 'utf8'));
        ok(!Object.prototype.hasOwnProperty.call(mb, 'author'), 'author 留空时 manifest 不写 author');
        var pkgB = JSON.parse(fs.readFileSync(path.join(initB, 'package.json'), 'utf8'));
        ok(!Object.prototype.hasOwnProperty.call(pkgB, 'author'), 'author 留空时 package.json 不写 author');
        equal(pkgB.scripts.build, 'opm build', '包名与目录名相同时 build 脚本不带 --out');
    }

    // 17. init：已有 package.json 只补缺，--overwrite 才覆盖
    var initC = path.join(TMP, 'init-merge');
    fs.mkdirSync(initC, { recursive: true });
    fs.writeFileSync(path.join(initC, 'package.json'), JSON.stringify({ name: 'old-name', version: '1.0.0', scripts: { build: 'custom-build' }, devDependencies: { '@serveryyswys/opm': '0.1.8' } }, null, 2));
    var resC = lib.initProject({ projectDir: initC, install: false, packageName: 'new-name', toolpkgId: 'com.demo.c', displayName: 'Merge Demo', author: 'Bob' });
    ok(resC.ok, '已有 package.json 时 init 能合并', JSON.stringify(resC.errors));
    if (resC.ok) {
        var pc = JSON.parse(fs.readFileSync(path.join(initC, 'package.json'), 'utf8'));
        equal(pc.name, 'old-name', '合并时保留已有 name');
        equal(pc.author, 'Bob', '合并时补 package.json author');
        equal(pc.scripts.build, 'custom-build', '合并时保留已有 build 脚本');
        equal(pc.scripts.verify, 'opm verify', '合并时补 verify 脚本');
        equal(pc.scripts.typecheck, 'tsc --noEmit', '合并时补 typecheck 脚本');
        equal(pc.devDependencies['@serveryyswys/opm'], '0.1.8', '合并时保留已有 devDependency 版本');
        equal(pc.devDependencies['@serveryyswys/node.operit'], 'latest', '合并时补 node.operit');
        equal(pc.devDependencies.typescript, 'latest', '合并时补 typescript');
        ok(resC.updated.indexOf('package.json') >= 0, '合并后把 package.json 记为 updated');
        ok(resC.notes.some(function (n) { return n.indexOf('package.json already existed') >= 0; }), '合并时给出提示');
    }
    var resC2 = lib.initProject({ projectDir: initC, install: false, overwrite: true, packageName: 'new-name', toolpkgId: 'com.demo.c', displayName: 'Merge Demo', author: 'Bob' });
    ok(resC2.ok, '--overwrite 重新生成成功', JSON.stringify(resC2.errors));
    if (resC2.ok) {
        var pc2 = JSON.parse(fs.readFileSync(path.join(initC, 'package.json'), 'utf8'));
        equal(pc2.name, 'new-name', '--overwrite 替换 package name');
        equal(pc2.scripts.build, 'opm build', '--overwrite 写 build 脚本');
        ok(resC2.updated.indexOf('package.json') >= 0, '--overwrite 把 package.json 记为 updated');
    }

    // 18. init：非法值与 CLI 非 TTY 行为
    var invalidErrors = lib.validateInitValues({ packageName: 'Bad Name', toolpkgId: '', displayName: ' ', author: 'a\nb', license: '', description: '', version: '1.0.0', apiVersion: '1.0.0', logo: '', manifestExtras: {} });
    equal(invalidErrors.length, 4, 'validateInitValues 报告四个非法字段');
    var initD = path.join(TMP, 'init-invalid');
    var resD = lib.initProject({ projectDir: initD, install: false, packageName: 'Bad Name', toolpkgId: '', displayName: ' ', author: '' });
    ok(!resD.ok, '非法 init 值返回失败');
    ok(!fs.existsSync(initD), '非法 init 值不创建工程目录');

    var cliInit = path.join(TMP, 'init-cli-default');
    var cliInitRun = childProcess.spawnSync(process.execPath, [cliPath, 'init', cliInit, '--no-install'], { encoding: 'utf8' });
    equal(cliInitRun.status, 0, 'CLI init 非 TTY 用默认值退出 0');
    ok((cliInitRun.stdout || '').indexOf('stdin is not a terminal; using default values') >= 0, 'CLI init 非 TTY 给出说明');
    if (cliInitRun.status === 0) {
        var cliManifest = JSON.parse(fs.readFileSync(path.join(cliInit, 'manifest.json'), 'utf8'));
        equal(cliManifest.toolpkg_id, 'com.example.init-cli-default', 'CLI init 默认 toolpkg_id 取自目录名');
        equal(cliManifest.display_name.default, 'init-cli-default', 'CLI init 默认显示名取自目录名');
        var cliPkg = JSON.parse(fs.readFileSync(path.join(cliInit, 'package.json'), 'utf8'));
        equal(cliPkg.name, 'init-cli-default', 'CLI init 默认包名取自目录名');
    }

    var cliInit2 = path.join(TMP, 'init-cli-flags');
    var cliInitRun2 = childProcess.spawnSync(process.execPath, [cliPath, 'init', '--no-input', '--no-install', cliInit2, '--name', 'demo-cli', '--id', 'com.demo.cli', '--display-name', 'Demo CLI', '--author', 'Alice'], { encoding: 'utf8' });
    equal(cliInitRun2.status, 0, 'CLI init 的布尔开关不吞位置参数', (cliInitRun2.stderr || '').slice(-300));
    if (cliInitRun2.status === 0) {
        var flagManifest = JSON.parse(fs.readFileSync(path.join(cliInit2, 'manifest.json'), 'utf8'));
        equal(flagManifest.toolpkg_id, 'com.demo.cli', 'CLI --id 生效');
        equal(flagManifest.author[0], 'Alice', 'CLI --author 生效');
        var flagPkg = JSON.parse(fs.readFileSync(path.join(cliInit2, 'package.json'), 'utf8'));
        equal(flagPkg.scripts.build, 'opm build', 'CLI init 写 build 脚本');
    }

    var cliTuiDir = path.join(TMP, 'init-cli-tui');
    var cliTuiRun = childProcess.spawnSync(process.execPath, [cliPath, 'init', cliTuiDir, '--tui', '--no-install'], { encoding: 'utf8' });
    equal(cliTuiRun.status, 1, '--tui 在非 TTY 下报错退出 1');
    ok((cliTuiRun.stderr || '').indexOf('--tui requires an interactive terminal') >= 0, '--tui 非 TTY 报错文案');
    ok(!fs.existsSync(cliTuiDir), '--tui 非 TTY 不创建目录');

    // 19. TUI：假 TTY 流上的输入、取消、校验错误与终端恢复
    var PassThrough = require('stream').PassThrough;
    var tuiMod = require('../dist/lib/init-tui.js');
    function makeTuiPair() {
        var input = new PassThrough();
        input.isTTY = true;
        input.isRaw = false;
        input.setEncoding('utf8');
        input.setRawMode = function (v) { this.isRaw = v; return this; };
        var output = new PassThrough();
        output.isTTY = true;
        output.columns = 120;
        output.rows = 30;
        var box = { input: input, output: output, text: '' };
        output.on('data', function (d) { box.text += d.toString(); });
        return box;
    }
    function withTimeout(p, ms) {
        return new Promise(function (resolve, reject) {
            var timer = setTimeout(function () { reject(new Error('TUI test timed out')); }, ms);
            timer.unref();
            p.then(function (v) { clearTimeout(timer); resolve(v); }, function (e) { clearTimeout(timer); reject(e); });
        });
    }
    var pair1 = makeTuiPair();
    var defaults1 = { packageName: 'operit-plugin-example', toolpkgId: 'com.serveryyswys.hello_toolpkg', displayName: 'Hello ToolPkg', author: '', license: '', description: 'Hello description', version: '0.1.0', apiVersion: '1.0.0', logo: '', manifestExtras: {} };
    var pending1 = tuiMod.runInitTui(defaults1, pair1.input, pair1.output);
    var bs = '\x7f';
    pair1.input.write(bs.repeat(defaults1.packageName.length) + 'demo-pkg' + '\t' + bs.repeat(defaults1.toolpkgId.length) + 'com.demo.x' + '\t' + bs.repeat(defaults1.displayName.length) + 'Demo TUI' + '\t' + 'Alice' + '\r');
    var tuiRes = await withTimeout(pending1, 3000);
    ok(tuiRes !== null, 'TUI 输入后返回结果');
    if (tuiRes !== null) {
        equal(tuiRes.packageName, 'demo-pkg', 'TUI 改 packageName');
        equal(tuiRes.toolpkgId, 'com.demo.x', 'TUI 改 toolpkgId');
        equal(tuiRes.displayName, 'Demo TUI', 'TUI 改 displayName');
        equal(tuiRes.author, 'Alice', 'TUI 改 author');
    }
    ok(pair1.input.isRaw === false, 'TUI 结束后恢复 raw mode');
    ok(pair1.text.indexOf('\x1b[?1049h') >= 0 && pair1.text.indexOf('\x1b[?1049l') >= 0, 'TUI 进入并退出全屏');
    ok(pair1.text.indexOf('\x1b[?25h') >= 0, 'TUI 退出时恢复光标');

    var pair2 = makeTuiPair();
    var pending2 = tuiMod.runInitTui({ packageName: 'demo-pkg', toolpkgId: 'com.demo.x', displayName: 'Demo', author: '', license: '', description: '', version: '1.0.0', apiVersion: '1.0.0', logo: '', manifestExtras: {} }, pair2.input, pair2.output);
    pair2.input.write('\x1b');
    var tuiRes2 = await withTimeout(pending2, 3000);
    equal(tuiRes2, null, 'TUI 按 Esc 取消');
    ok(pair2.input.isRaw === false, 'TUI 取消后恢复 raw mode');
    ok(pair2.text.indexOf('\x1b[?1049l') >= 0, 'TUI 取消后退出全屏');

    var pair3 = makeTuiPair();
    var pending3 = tuiMod.runInitTui({ packageName: 'bad name', toolpkgId: 'com.demo.x', displayName: 'Demo', author: '', license: '', description: '', version: '1.0.0', apiVersion: '1.0.0', logo: '', manifestExtras: {} }, pair3.input, pair3.output);
    pair3.input.write('\r');
    await new Promise(function (resolve) { setTimeout(resolve, 30); });
    ok(pair3.input.isRaw === true, 'TUI 校验失败时保持交互');
    pair3.input.write(bs.repeat(8) + 'good-name' + '\r');
    var tuiRes3 = await withTimeout(pending3, 3000);
    ok(tuiRes3 !== null, 'TUI 修正校验错误后返回结果');
    if (tuiRes3 !== null) equal(tuiRes3.packageName, 'good-name', 'TUI 采用修正后的值');
    ok(pair3.text.indexOf('package name must start with') >= 0, 'TUI 显示校验错误原因');

    // 20. init：description/version/api_version/license/logo 与 manifestExtras
    var initE = path.join(TMP, 'init-fields');
    var fieldsLogoSource = path.join(TMP, 'fields-icon.svg');
    fs.writeFileSync(fieldsLogoSource, '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"></svg>');
    var extrasE = { resources: [{ key: 'notes', path: 'docs/notes.txt', mime: 'text/plain' }], subpackages: [{ id: 'extra', entry: 'dist/extra.js' }] };
    var resE = lib.initProject({ projectDir: initE, install: false, packageName: 'fields-demo', toolpkgId: 'com.demo.fields', displayName: 'Fields Demo', author: 'Alice', license: 'MIT', licenseText: 'MIT License\nCopyright (c) <year> <copyright holders>\n', description: 'A "described" plugin', version: '1.2.3', apiVersion: '2.0.1', logo: fieldsLogoSource, manifestExtras: extrasE });
    ok(resE.ok, 'init 接受 description/version/apiVersion/license/logo/manifestExtras', JSON.stringify(resE.errors));
    if (resE.ok) {
        var me = JSON.parse(fs.readFileSync(path.join(initE, 'manifest.json'), 'utf8'));
        equal(me.description.zh, 'A "described" plugin', 'init 写入 description.zh');
        equal(me.description.en, 'A "described" plugin', 'init 写入 description.en');
        equal(me.version, '1.2.3', 'init 写入 manifest version');
        equal(me.api_version, '2.0.1', 'init 接受内置 SDK 的 2.0.1 API 版本');
        equal(me.logo, 'logo', 'init 把 logo 路径登记为 resource key');
        equal(me.resources[0].key, 'notes', 'init 保留 manifestExtras.resources');
        var logoRes = me.resources.find(function (r) { return r.key === 'logo'; });
        ok(logoRes !== undefined, 'init 把 logo 文件加进 resources');
        if (logoRes) {
            equal(logoRes.path, 'assets/fields-icon.svg', 'logo 路径相对工程根');
            equal(logoRes.mime, 'image/svg+xml', 'logo mime 按扩展名写入');
            ok(fs.existsSync(path.join(initE, logoRes.path)), '工程外 logo 被复制进工程');
            equal(fs.readFileSync(path.join(initE, logoRes.path), 'utf8'), fs.readFileSync(fieldsLogoSource, 'utf8'), '复制的 logo 内容一致');
        }
        equal(JSON.stringify(me.subpackages), JSON.stringify(extrasE.subpackages), 'init 写入 manifestExtras.subpackages');
        ok(me.license === undefined, 'manifest 不写非规范的 license 字段');
        var pe = JSON.parse(fs.readFileSync(path.join(initE, 'package.json'), 'utf8'));
        equal(pe.version, '1.2.3', 'init 同步 package.json version');
        equal(pe.description, 'A "described" plugin', 'init 同步 package.json description');
        equal(pe.author, 'Alice', 'init 同步 package.json author');
        equal(pe.license, 'MIT', 'init 同步 package.json license');
        var yearE = String(new Date().getFullYear());
        var licE = fs.readFileSync(path.join(initE, 'LICENSE'), 'utf8');
        ok(licE.indexOf('Copyright (c) ' + yearE + ' Alice') >= 0, 'LICENSE 占位符填入年份与作者');
        var mainE = fs.readFileSync(path.join(initE, 'src/main.ts'), 'utf8');
        ok(mainE.indexOf('// SPDX-FileCopyrightText: ' + yearE + ' Alice\n// SPDX-License-Identifier: MIT\n\n') === 0, 'src/main.ts 顶部加 SPDX 版权头');
        ok(mainE.indexOf('Hello') >= 0, '版权头后保留模板源码');
        ok(fs.existsSync(path.join(initE, 'types', 'v201', 'toolpkg.d.ts')), 'api_version 2.0.1 复制 v201 类型');
        ok(!fs.existsSync(path.join(initE, 'types', 'v100+')), 'api_version 2.0.1 不复制 v100+ 类型');
        var tsE = JSON.parse(fs.readFileSync(path.join(initE, 'tsconfig.json'), 'utf8'));
        equal(tsE.include[1], 'types/v201/**/*.d.ts', '2.0.1 工程的 tsconfig 指向 v201');
        ok(mainE.indexOf('../types/v201/toolpkg') >= 0, '2.0.1 工程的 main.ts 从 v201 导入');
        ok(fs.readFileSync(path.join(initE, 'src', 'ui', 'hello.ui.ts'), 'utf8').indexOf('../../types/v201/compose-dsl') >= 0, '2.0.1 工程的 UI 从 v201 导入');
        ok(mainE.indexOf('import * as helloScreenModule from "./ui/hello.ui.js";') >= 0, '2.0.1 工程引入页面模块命名空间');
        ok(mainE.indexOf('import "./ui/hello.ui.js";') >= 0, '2.0.1 工程保留页面副作用 import');
        ok(mainE.indexOf('screen: helloScreenModule.default') >= 0, '2.0.1 工程的 screen 是 ComposeDslScreen 函数引用');
        ok(mainE.indexOf('screen: "dist/ui/hello.ui.js"') < 0 && mainE.indexOf('{{SCREEN_REF}}') < 0, '2.0.1 工程不生成路径字符串 screen 或残留占位符');
        var readmeE = fs.readFileSync(path.join(initE, 'README.md'), 'utf8');
        ok(readmeE.indexOf('types/v201') >= 0 && readmeE.indexOf('api_version: "2.0.1"') >= 0, '2.0.1 工程的 README 写入对应 SDK 与版本');
        ok(readmeE.indexOf('{{TYPE_SDK}}') < 0 && readmeE.indexOf('{{API_VERSION}}') < 0, 'README 占位符全部替换');
        var defaultsE = lib.defaultInitValues(initE);
        equal(defaultsE.license, 'MIT', 'defaultInitValues 读取已有 license');
        equal(defaultsE.logo, 'assets/fields-icon.svg', 'defaultInitValues 从 manifest.logo 反查 logo 路径');
        equal(defaultsE.apiVersion, '2.0.1', 'defaultInitValues 保留已有 api_version');
    }
    var initE2 = path.join(TMP, 'init-logo-reuse');
    fs.mkdirSync(path.join(initE2, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(initE2, 'assets/fields-icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    var extrasE2 = { resources: [{ key: 'icon', path: 'assets/fields-icon.svg', mime: 'image/svg+xml' }] };
    var resE2 = lib.initProject({ projectDir: initE2, install: false, packageName: 'logo-reuse', toolpkgId: 'com.demo.reuse', displayName: 'Reuse', author: 'Alice', logo: 'assets/fields-icon.svg', manifestExtras: extrasE2 });
    ok(resE2.ok, '工程内已有 logo 文件时 init 成功', JSON.stringify(resE2.errors));
    if (resE2.ok) {
        var me2 = JSON.parse(fs.readFileSync(path.join(initE2, 'manifest.json'), 'utf8'));
        equal(me2.logo, 'icon', '已有 resources 条目时复用它的 key');
        equal(me2.resources.length, 1, '复用已有 resources 条目不重复添加');
        equal(JSON.stringify(me2.resources), JSON.stringify(extrasE2.resources), '已有 resources 条目保持原样');
    }
    var initE3 = path.join(TMP, 'init-logo-missing');
    var resE3 = lib.initProject({ projectDir: initE3, install: false, packageName: 'logo-missing', toolpkgId: 'com.demo.missing', displayName: 'Missing', author: 'Alice', logo: 'missing.svg' });
    ok(!resE3.ok && resE3.errors.some(function (e) { return e.indexOf('logo file not found') >= 0; }), '缺失的 logo 文件被拒绝');
    ok(!fs.existsSync(initE3), 'logo 校验失败不创建目录');
    var baseValid = { packageName: 'demo', toolpkgId: 'com.demo.e', displayName: 'Demo', author: '', license: '', description: '', version: '1.0.0', apiVersion: '1.0.0', logo: '', manifestExtras: {} };
    ok(lib.validateInitValues(Object.assign({}, baseValid, { apiVersion: '2.0.1' })).length === 0, 'validateInitValues 接受任意语义化 api version');
    ok(lib.validateInitValues(Object.assign({}, baseValid, { apiVersion: 'v1' })).some(function (e) { return e.indexOf('api version must be') >= 0; }), '非法 api version 被拒绝');
    ['1.0.0', '1.0.1', '1.1.0', '1.2.0', '2.0.0', '2.0.1'].forEach(function (v) {
        ok(lib.validateInitValues(Object.assign({}, baseValid, { apiVersion: v })).length === 0, '内置 SDK 覆盖 api version ' + v);
    });
    equal(lib.findTypeSdk('1.0.0').directory, 'v100+', '1.0.0 选 v100+');
    equal(lib.findTypeSdk('1.2.0').directory, 'v100+', '1.2.0 共用 v100+ 合并声明');
    equal(lib.findTypeSdk('2.0.0').directory, 'v200', '2.0.0 选 v200');
    equal(lib.findTypeSdk('2.0.1').directory, 'v201', '2.0.1 选 v201');
    ok(lib.validateApiVersion('2.0.2').indexOf('no built-in types SDK') >= 0, '没有内置 SDK 的 api version 被拒绝并说明原因');
    ok(!fs.existsSync(path.join(__dirname, '..', 'templates', 'hello', 'types')), '类型 SDK 不再放在模板目录');
    ok(fs.existsSync(path.join(__dirname, '..', 'types', 'v100+', 'toolpkg.d.ts')) && fs.existsSync(path.join(__dirname, '..', 'types', 'v200', 'toolpkg.d.ts')) && fs.existsSync(path.join(__dirname, '..', 'types', 'v201', 'toolpkg.d.ts')), '包根 types/ 内置三套 SDK');
    var initV200 = path.join(TMP, 'init-api-200');
    var resV200 = lib.initProject({ projectDir: initV200, install: false, packageName: 'api-200', toolpkgId: 'com.demo.api200', displayName: 'API 200', apiVersion: '2.0.0' });
    ok(resV200.ok, 'init 支持 api_version 2.0.0', JSON.stringify(resV200.errors));
    if (resV200.ok) {
        ok(fs.existsSync(path.join(initV200, 'types', 'v200', 'toolpkg.d.ts')), 'api_version 2.0.0 复制 v200 类型');
        ok(!fs.existsSync(path.join(initV200, 'types', 'v201')) && !fs.existsSync(path.join(initV200, 'types', 'v100+')), '2.0.0 工程只带 v200');
        equal(JSON.parse(fs.readFileSync(path.join(initV200, 'tsconfig.json'), 'utf8')).include[1], 'types/v200/**/*.d.ts', '2.0.0 工程的 tsconfig 指向 v200');
        ok(fs.readFileSync(path.join(initV200, 'src', 'main.ts'), 'utf8').indexOf('screen: helloScreenModule.default') >= 0, '2.0.0 工程的 screen 是 ComposeDslScreen 函数引用');
    }
    var licenseNoAuthor = lib.validateInitValues(Object.assign({}, baseValid, { license: 'MIT' }));
    ok(licenseNoAuthor.some(function (e) { return e === 'author is required when a license is set'; }), '写 license 时 author 必填');
    ok(lib.validateInitValues(Object.assign({}, baseValid, { license: 'MIT', author: 'Alice' })).length === 0, '有 author 的 license 通过校验');
    ok(lib.validateInitValues(Object.assign({}, baseValid, { license: 'not valid' })).some(function (e) { return e.indexOf('license must be an SPDX identifier') >= 0; }), 'license 必须是合法 SPDX 标识');
    var noAuthorDir = path.join(TMP, 'init-license-no-author');
    var noAuthorRes = lib.initProject({ projectDir: noAuthorDir, install: false, packageName: 'license-no-author', toolpkgId: 'com.demo.la', displayName: 'No Author', author: '', license: 'MIT' });
    ok(!noAuthorRes.ok && noAuthorRes.errors.some(function (e) { return e === 'author is required when a license is set'; }), 'license 无 author 时 initProject 拒绝');
    ok(!fs.existsSync(noAuthorDir), 'license 无 author 不创建目录');
    ok(!lib.parseManifestExtras('{bad').ok, 'manifestExtras 拒绝非法 JSON');
    ok(!lib.parseManifestExtras('{"unknown":[]}').ok, 'manifestExtras 拒绝未知顶层字段');

    var cliInit3 = path.join(TMP, 'init-cli-fields');
    var fieldsPath = path.join(TMP, 'init-extra-fields.json');
    var cliLogoSource = path.join(TMP, 'cli-icon.svg');
    fs.writeFileSync(cliLogoSource, '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    fs.writeFileSync(fieldsPath, JSON.stringify({ resources: [{ key: 'notes', path: 'docs/notes.txt', mime: 'text/plain' }] }, null, 2));
    var cliInitRun3 = childProcess.spawnSync(process.execPath, [cliPath, 'init', cliInit3, '--no-input', '--no-install', '--name', 'fields-cli', '--id', 'com.demo.fieldscli', '--display-name', 'Fields CLI', '--author', 'Alice', '--description', 'CLI description', '--version', '2.0.0', '--api-version', '2.0.1', '--logo', cliLogoSource, '--manifest-fields', fieldsPath], { encoding: 'utf8' });
    equal(cliInitRun3.status, 0, 'CLI init 新字段 flags 成功', (cliInitRun3.stderr || '').slice(-300));
    if (cliInitRun3.status === 0) {
        var cliFieldsManifest = JSON.parse(fs.readFileSync(path.join(cliInit3, 'manifest.json'), 'utf8'));
        equal(cliFieldsManifest.description.zh, 'CLI description', 'CLI --description 生效');
        equal(cliFieldsManifest.version, '2.0.0', 'CLI --version 生效');
        equal(cliFieldsManifest.api_version, '2.0.1', 'CLI --api-version 生效');
        equal(cliFieldsManifest.logo, 'logo', 'CLI --logo 接受文件路径');
        equal(cliFieldsManifest.resources.length, 2, 'CLI 把 logo 加入 resources');
        equal(cliFieldsManifest.resources[0].key, 'notes', 'CLI --manifest-fields 写入 resources');
        equal(cliFieldsManifest.resources[1].path, 'assets/cli-icon.svg', 'CLI logo 复制到 assets');
        ok(fs.existsSync(path.join(cliInit3, 'assets/cli-icon.svg')), 'CLI 复制的 logo 文件存在');
        var cliFieldsPkg = JSON.parse(fs.readFileSync(path.join(cliInit3, 'package.json'), 'utf8'));
        equal(cliFieldsPkg.version, '2.0.0', 'CLI init 同步 package.json version');
        equal(cliFieldsPkg.description, 'CLI description', 'CLI init 同步 package.json description');
        ok(fs.existsSync(path.join(cliInit3, 'types', 'v201', 'toolpkg.d.ts')), 'CLI --api-version 2.0.1 复制 v201 类型');
        equal(JSON.parse(fs.readFileSync(path.join(cliInit3, 'tsconfig.json'), 'utf8')).include[1], 'types/v201/**/*.d.ts', 'CLI 生成的 tsconfig 指向 v201');
    }
    var cliLicenseNoAuthor = path.join(TMP, 'init-cli-license-no-author');
    var cliLicenseRun = childProcess.spawnSync(process.execPath, [cliPath, 'init', cliLicenseNoAuthor, '--no-input', '--no-install', '--name', 'license-no-author', '--license', 'MIT'], { encoding: 'utf8' });
    equal(cliLicenseRun.status, 1, 'CLI --license 无 author 退出 1');
    ok((cliLicenseRun.stderr || '').indexOf('author is required when a license is set') >= 0, 'CLI --license 无 author 报错');
    ok(!fs.existsSync(cliLicenseNoAuthor), 'CLI --license 无 author 不创建目录');

    // 21. TUI：manifestExtras JSON 校验与编辑
    var pair4 = makeTuiPair();
    var pending4 = tuiMod.runInitTui({ packageName: 'demo-pkg', toolpkgId: 'com.demo.x', displayName: 'Demo', author: '', license: '', description: '', version: '1.0.0', apiVersion: '1.0.0', logo: '', manifestExtras: {} }, pair4.input, pair4.output);
    pair4.input.write('\t'.repeat(9) + bs.repeat(2) + 'not-json' + '\r');
    await new Promise(function (resolve) { setTimeout(resolve, 30); });
    ok(pair4.input.isRaw === true, 'TUI 额外字段 JSON 非法时保持交互');
    ok(pair4.text.indexOf('extra manifest fields are not valid JSON') >= 0, 'TUI 显示额外字段 JSON 错误');
    pair4.input.write(bs.repeat(8) + '{"resources":[]}' + '\r');
    var tuiRes4 = await withTimeout(pending4, 3000);
    ok(tuiRes4 !== null, 'TUI 修正额外字段 JSON 后返回结果');
    if (tuiRes4 !== null) equal(JSON.stringify(tuiRes4.manifestExtras), JSON.stringify({ resources: [] }), 'TUI 返回编辑后的 manifestExtras');

    // 21b. TUI：license 需要 author 时跳到 author 字段
    var pair5 = makeTuiPair();
    var pending5 = tuiMod.runInitTui({ packageName: 'demo-pkg', toolpkgId: 'com.demo.x', displayName: 'Demo', author: '', license: '', description: '', version: '1.0.0', apiVersion: '1.0.0', logo: '', manifestExtras: {} }, pair5.input, pair5.output);
    pair5.input.write('\t'.repeat(4) + 'MIT' + '\r');
    await new Promise(function (resolve) { setTimeout(resolve, 30); });
    ok(pair5.input.isRaw === true, 'TUI license 缺 author 时保持交互');
    ok(pair5.text.indexOf('author is required when a license is set') >= 0, 'TUI 显示 license 需要 author');
    pair5.input.write('Alice' + '\r');
    var tuiRes5 = await withTimeout(pending5, 3000);
    ok(tuiRes5 !== null, 'TUI 补 author 后返回结果');
    if (tuiRes5 !== null) {
        equal(tuiRes5.license, 'MIT', 'TUI 保留 license');
        equal(tuiRes5.author, 'Alice', 'TUI 补 author');
    }

    // 22. license：内置目录/别名、权威文本下载（本地 HTTP）、占位符填充、版权头与错误
    var http = require('http');
    var licenseHits = [];
    var licenseServer = http.createServer(function (req, res) {
        licenseHits.push(req.url);
        if (req.url === '/MIT.txt') {
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            res.end('MIT License\n\nCopyright (c) <year> <copyright holders>\n');
        } else if (req.url === '/html/MIT.txt') {
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end('<html>not a license</html>');
        } else {
            res.writeHead(404);
            res.end('not found');
        }
    });
    await new Promise(function (resolve) { licenseServer.listen(0, '127.0.0.1', resolve); });
    try {
        var licenseBase = 'http://127.0.0.1:' + licenseServer.address().port + '/';
        var downloaded = await lib.downloadLicense('MIT', { baseUrl: licenseBase });
        equal(downloaded.licenseId, 'MIT', 'downloadLicense 返回规范 SPDX licenseId');
        equal(downloaded.sourceUrl, licenseBase + 'MIT.txt', 'downloadLicense 记录实际来源 URL');
        ok(downloaded.licenseText.indexOf('<year>') >= 0, 'downloadLicense 返回纯文本 licenseText');
        var aliased = await lib.downloadLicense('mit', { baseUrl: licenseBase });
        equal(aliased.licenseId, 'MIT', 'downloadLicense 把别名归一为规范 SPDX id');
        equal(licenseHits[licenseHits.length - 1], '/MIT.txt', '别名请求使用规范 id 的 URL');
        equal(lib.fillLicenseText(downloaded.licenseText, { year: '2026', author: 'Alice', program: 'demo' }), 'MIT License\n\nCopyright (c) 2026 Alice\n', 'fillLicenseText 填年份与作者');
        equal(lib.fillLicenseText('Copyright [yyyy] [name of copyright owner]', { year: '2026', author: 'Alice', program: 'demo' }), 'Copyright 2026 Alice', 'fillLicenseText 填 Apache 方括号占位符');
        equal(lib.buildCopyrightHeader('MIT', 'Alice', '2026'), '// SPDX-FileCopyrightText: 2026 Alice\n// SPDX-License-Identifier: MIT\n\n', 'buildCopyrightHeader 生成两行 SPDX 头');
        var unsupported = false;
        try { await lib.downloadLicense('NOPE', { baseUrl: licenseBase }); } catch (e) { unsupported = String(e).indexOf('unsupported license "NOPE"') >= 0; }
        ok(unsupported, 'downloadLicense 拒绝目录外的许可证并说明不支持');
        var notFound = false;
        try { await lib.downloadLicense('Apache-2.0', { baseUrl: licenseBase + 'missing/' }); } catch (e) { notFound = String(e).indexOf('HTTP 404') >= 0; }
        ok(notFound, 'downloadLicense 对 404 给出 HTTP 错误');
        var htmlRejected = false;
        try { await lib.downloadLicense('MIT', { baseUrl: licenseBase + 'html/' }); } catch (e) { htmlRejected = String(e).indexOf('unexpected HTML response') >= 0; }
        ok(htmlRejected, 'downloadLicense 拒绝 HTML 响应');
    } finally {
        await new Promise(function (resolve) { licenseServer.close(resolve); });
    }

    // 23. license：内置映射、别名校验与 init 规范化
    ok(lib.LICENSE_SOURCES.length >= 13, '内置许可证目录');
    ok(lib.SUPPORTED_LICENSES.indexOf('GPL-3.0-or-later') >= 0, '目录含 GPL-3.0-or-later');
    equal(lib.normalizeLicenseId('mit'), 'MIT', '别名 mit -> MIT');
    equal(lib.normalizeLicenseId('Apache 2.0'), 'Apache-2.0', '别名 Apache 2.0 -> Apache-2.0');
    equal(lib.normalizeLicenseId('gpl3+'), 'GPL-3.0-or-later', '别名 gpl3+ -> GPL-3.0-or-later');
    equal(lib.normalizeLicenseId('lgpl3'), 'LGPL-3.0-only', '别名 lgpl3 -> LGPL-3.0-only');
    equal(lib.normalizeLicenseId('bsd3'), 'BSD-3-Clause', '别名 bsd3 -> BSD-3-Clause');
    ok(lib.LICENSE_SOURCES.every(function (s) { return s.id === lib.normalizeLicenseId(s.id) && s.url.indexOf('https://') === 0; }), '目录每项有规范 id 与 https 来源');
    ok(lib.validateInitValues(Object.assign({}, baseValid, { license: 'mit', author: 'Alice' })).length === 0, 'validateInitValues 接受内置别名');
    ok(lib.validateInitValues(Object.assign({}, baseValid, { license: 'NOPE', author: 'Alice' })).some(function (e) { return e.indexOf('unsupported license') >= 0; }), 'validateInitValues 拒绝目录外的 SPDX 标识');
    var aliasDir = path.join(TMP, 'init-license-alias');
    var aliasRes = lib.initProject({ projectDir: aliasDir, install: false, packageName: 'license-alias', toolpkgId: 'com.demo.alias', displayName: 'Alias', author: 'Alice', license: 'mit', licenseText: 'Copyright (c) <year> <copyright holders>\n' });
    ok(aliasRes.ok, 'initProject 接受 license 别名', JSON.stringify(aliasRes.errors));
    if (aliasRes.ok) {
        equal(aliasRes.values.license, 'MIT', 'initProject 把别名归一为规范 SPDX id');
        var aliasPkg = JSON.parse(fs.readFileSync(path.join(aliasDir, 'package.json'), 'utf8'));
        equal(aliasPkg.license, 'MIT', 'package.json.license 写规范 id');
        equal(aliasPkg.author, 'Alice', 'package.json.author 同步 author');
        var aliasMain = fs.readFileSync(path.join(aliasDir, 'src/main.ts'), 'utf8');
        ok(aliasMain.indexOf('// SPDX-License-Identifier: MIT\n') >= 0, 'SPDX 头使用规范 id');
        var aliasManifest = JSON.parse(fs.readFileSync(path.join(aliasDir, 'manifest.json'), 'utf8'));
        equal(JSON.stringify(aliasManifest.author), JSON.stringify(['Alice']), 'manifest.author 仍是数组');
        ok(aliasManifest.license === undefined, 'manifest 不写 license');
    }

    await require('./features.test.js')({ lib, TMP, ok, equal, makeTuiPair, withTimeout, cliPath, childProcess, fs, path, http });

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
