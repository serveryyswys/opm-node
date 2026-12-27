'use strict';

/**
 * opm 新功能测试：产物命名、locale、加密凭据、TUI 表单、市场安装/发布流程。
 * 由 test/build.test.js 的 run() 调用，复用它的 ok/equal 计数器和 TMP 目录。
 */

module.exports = async function (ctx) {
    var lib = ctx.lib;
    var TMP = ctx.TMP;
    var ok = ctx.ok;
    var equal = ctx.equal;
    var makeTuiPair = ctx.makeTuiPair;
    var withTimeout = ctx.withTimeout;
    var cliPath = ctx.cliPath;
    var childProcess = ctx.childProcess;
    var fs = ctx.fs;
    var path = ctx.path;
    var http = ctx.http;
    var PassThrough = require('stream').PassThrough;
    var createRequire = require('module').createRequire;
    var ESC = String.fromCharCode(27);

    function delay(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
    function messageOf(error) { return error && error.message ? error.message : String(error); }
    function envText(key) { return process.env[key] === undefined ? '' : String(process.env[key]); }

    // 所有新功能都用隔离的 OPM_HOME 与测试主密钥，不碰用户真实的 ~/.opm。
    var envKeys = ['OPM_HOME', 'OPM_MASTER_KEY', 'OPM_MARKET_URL', 'OPM_STATIC_URL', 'OPM_GITHUB_API_URL', 'OPM_GITHUB_UPLOAD_URL', 'OPERIT_API_VERSION', 'LC_ALL', 'LC_MESSAGES', 'LANG'];
    var savedEnv = {};
    envKeys.forEach(function (key) { savedEnv[key] = process.env[key]; delete process.env[key]; });
    var homeDir = path.join(TMP, 'opm-home');
    process.env.OPM_HOME = homeDir;
    process.env.OPM_MASTER_KEY = '0123456789abcdef'.repeat(4);
    var server = null;

    try {
        // 23. 打包产物默认名：<toolpkg_id>.<version>.toolpkg
        equal(lib.defaultArtifactName(JSON.stringify({ toolpkg_id: 'com.example.hello', version: '1.2.3' }), 'dir'), 'com.example.hello.1.2.3', 'defaultArtifactName 使用 toolpkg_id 和 version');
        equal(lib.defaultArtifactName(JSON.stringify({ toolpkg_id: '  com.trim.me  ', version: ' 0.1.0 ' }), 'dir'), 'com.trim.me.0.1.0', 'defaultArtifactName 去掉首尾空白');
        equal(lib.defaultArtifactName(JSON.stringify({ toolpkg_id: '', version: '1.0.0' }), 'C:/tmp/my-dir'), 'my-dir', 'defaultArtifactName 缺少 toolpkg_id 时用目录名');
        equal(lib.defaultArtifactName(JSON.stringify({ toolpkg_id: 'com.ok', version: '' }), 'my-dir'), 'my-dir', 'defaultArtifactName 缺少 version 时用目录名');
        equal(lib.defaultArtifactName('{bad json', 'my-dir'), 'my-dir', 'defaultArtifactName 遇到非法 JSON 时用目录名');
        equal(lib.defaultArtifactName('null', 'my-dir'), 'my-dir', 'defaultArtifactName 遇到非对象 JSON 时用目录名');
        // 24. 语义化版本比较
        ok(lib.compareVersions('1.2.0', '1.10.0') < 0, 'compareVersions 按数值比较 minor');
        ok(lib.compareVersions('2.0.0-beta.1', '2.0.0') < 0, 'compareVersions 预发布低于正式版');
        ok(lib.compareVersions('2.0.0-beta.10', '2.0.0-beta.2') > 0, 'compareVersions 预发布数字按数值比较');
        ok(lib.parseVersion('v1.2.3-rc.1+build.5') !== null, 'parseVersion 接受 v 前缀、预发布和构建元数据');
        equal(lib.parseVersion('nope'), null, 'parseVersion 拒绝非法版本');
        ok(lib.isApiVersionCompatible('1.2.0', '1.10.0'), '宿主 API 1.10.0 满足 1.2.0');
        ok(!lib.isApiVersionCompatible('2.0.0', '1.2.0'), '宿主 API 1.2.0 不满足 2.0.0');
        var semverError = '';
        try { lib.compareVersions('x', '1.0.0'); } catch (e) { semverError = messageOf(e); }
        equal(semverError, 'invalid semantic version: x', 'compareVersions 对非法版本抛出明确错误');
        // 25. locale：语言键、FollowSystem/auto、CLI 读写
        equal(lib.normalizeLocaleSetting('auto'), 'auto', 'normalizeLocaleSetting auto');
        equal(lib.normalizeLocaleSetting('FollowSystem'), 'auto', 'normalizeLocaleSetting FollowSystem 别名');
        equal(lib.normalizeLocaleSetting('system'), 'auto', 'normalizeLocaleSetting system 别名');
        equal(lib.normalizeLocaleSetting('zh'), 'zh-CN', 'normalizeLocaleSetting zh -> zh-CN');
        equal(lib.normalizeLocaleSetting('zh_CN'), 'zh-CN', 'normalizeLocaleSetting zh_CN -> zh-CN');
        equal(lib.normalizeLocaleSetting('zh-Hans'), 'zh-CN', 'normalizeLocaleSetting zh-Hans -> zh-CN');
        equal(lib.normalizeLocaleSetting('en-US'), 'en', 'normalizeLocaleSetting en-US -> en');
        equal(lib.normalizeLocaleSetting('EN'), 'en', 'normalizeLocaleSetting 大小写不敏感');
        equal(lib.normalizeLocaleSetting('fr'), null, 'normalizeLocaleSetting 拒绝未知语言');
        equal(lib.localeSetting(), 'auto', '未设置时 localeSetting 是 auto');
        process.env.LANG = 'zh_CN.UTF-8';
        equal(lib.resolveLocale('auto'), 'zh-CN', 'auto 跟随 zh 系统语言');
        process.env.LANG = 'en_US.UTF-8';
        equal(lib.resolveLocale('auto'), 'en', 'auto 跟随 en 系统语言');
        equal(lib.resolveLocale('zh-CN'), 'zh-CN', '显式 zh-CN 不受系统语言影响');
        equal(lib.setLocaleSetting('zh'), 'zh-CN', 'setLocaleSetting 归一化 zh');
        equal(lib.readConfig().locale, 'zh-CN', 'setLocaleSetting 写入 config.json');
        ok(lib.t('locale.current', { setting: 'zh-CN', locale: 'zh-CN' }).indexOf('当前语言：zh-CN') === 0, '中文语言键生效');
        ok(lib.t('common.notLoggedIn').indexOf('尚未登录') >= 0, '中文未登录文案生效');
        var localeErr = '';
        try { lib.setLocaleSetting('xx'); } catch (e) { localeErr = messageOf(e); }
        ok(localeErr.indexOf('不支持的语言') >= 0, 'setLocaleSetting 拒绝未知语言', localeErr);
        var cliZh = childProcess.spawnSync(process.execPath, [cliPath, 'locale', 'set', 'zh'], { encoding: 'utf8' });
        equal(cliZh.status, 0, 'CLI locale set zh 成功', (cliZh.stderr || '') + (cliZh.stdout || ''));
        ok((cliZh.stdout || '').indexOf('语言已设为 zh-CN') >= 0, 'CLI locale set zh 输出中文', cliZh.stdout);
        var cliZhGet = childProcess.spawnSync(process.execPath, [cliPath, 'locale'], { encoding: 'utf8' });
        equal(cliZhGet.status, 0, 'CLI locale 查询成功');
        ok((cliZhGet.stdout || '').indexOf('当前语言：zh-CN') >= 0, 'CLI locale 查询显示中文', cliZhGet.stdout);
        var cliAuto = childProcess.spawnSync(process.execPath, [cliPath, 'locale', 'set', 'FollowSystem'], { encoding: 'utf8' });
        equal(cliAuto.status, 0, 'CLI locale set FollowSystem 成功');
        ok((cliAuto.stdout || '').indexOf('auto') >= 0 && (cliAuto.stdout || '').indexOf('en') >= 0, 'FollowSystem 存储为 auto 并按系统语言解析', cliAuto.stdout);
        var cliEn = childProcess.spawnSync(process.execPath, [cliPath, 'locale', 'set', 'en'], { encoding: 'utf8' });
        equal(cliEn.status, 0, 'CLI locale set en 成功');
        ok((cliEn.stdout || '').indexOf('Locale set to en') >= 0, 'CLI locale set en 输出英文', cliEn.stdout);
        equal(lib.localeSetting(), 'en', 'CLI 写入的 locale 对库可见');
        var cliBadLocale = childProcess.spawnSync(process.execPath, [cliPath, 'locale', 'set', 'xx'], { encoding: 'utf8' });
        equal(cliBadLocale.status, 1, 'CLI locale set 未知语言退出 1');
        ok((cliBadLocale.stderr || '').indexOf('Unsupported locale') >= 0, 'CLI locale 错误文案', cliBadLocale.stderr);
        equal(lib.setLocaleSetting('en'), 'en', '后续测试固定英文');
        // 26. 加密凭据：AES-256-GCM、随机 IV、错误密钥/篡改检测、过期检查
        equal(lib.credentialsFile(), path.join(homeDir, 'credentials.enc.json'), 'credentialsFile 位于 OPM_HOME');
        equal(lib.loadCredentials(), null, '尚无凭据时 loadCredentials 返回 null');
        var notLoggedIn = '';
        try { lib.requireCredentials(); } catch (e) { notLoggedIn = messageOf(e); }
        equal(notLoggedIn, 'Not logged in. Run \`opm login\` first.', 'requireCredentials 给出明确未登录错误');
        var rawKey = Buffer.from(process.env.OPM_MASTER_KEY, 'hex');
        var encA = lib.encryptCredentialsText('{"token":"abc"}', rawKey);
        var encB = lib.encryptCredentialsText('{"token":"abc"}', rawKey);
        ok(encA !== encB, '相同明文两次加密使用不同 IV');
        equal(lib.decryptCredentialsText(encA, rawKey), '{"token":"abc"}', 'decryptCredentialsText 还原明文');
        var wrongKeyFailed = false;
        try { lib.decryptCredentialsText(encA, Buffer.alloc(32, 1)); } catch (e) { wrongKeyFailed = true; }
        ok(wrongKeyFailed, '错误主密钥无法解密凭据');
        var envelope = JSON.parse(encA);
        equal(envelope.version, 1, '密文 envelope version 为 1');
        equal(envelope.algorithm, 'aes-256-gcm', '密文 envelope algorithm 为 aes-256-gcm');
        envelope.data = Buffer.from('tampered').toString('base64');
        var tamperFailed = false;
        try { lib.decryptCredentialsText(JSON.stringify(envelope), rawKey); } catch (e) { tamperFailed = true; }
        ok(tamperFailed, '篡改密文后 GCM 校验失败');
        function makeCredentials(expiresIn) {
            var now = new Date().toISOString();
            return {
                github: { accessToken: 'gho_secret_token_value', tokenType: 'Bearer', scope: 'public_repo', expiresIn: expiresIn, refreshToken: 'ghr_secret_refresh', user: { login: 'alice', id: 123 }, obtainedAt: now },
                market: { session: 'market-session-secret', githubId: '123', login: 'alice', avatarUrl: '', obtainedAt: now }
            };
        }
        var sample = makeCredentials(3600);
        lib.saveCredentials(sample);
        var rawCredentials = fs.readFileSync(lib.credentialsFile(), 'utf8');
        ok(rawCredentials.indexOf('gho_secret_token_value') < 0, '磁盘凭据不含 GitHub access token 明文');
        ok(rawCredentials.indexOf('market-session-secret') < 0, '磁盘凭据不含市场 session 明文');
        ok(rawCredentials.indexOf('ghr_secret_refresh') < 0, '磁盘凭据不含 refresh token 明文');
        ok(rawCredentials.indexOf('alice') < 0, '磁盘凭据不含登录名明文');
        var rawEnvelope = JSON.parse(rawCredentials);
        equal(rawEnvelope.version, 1, '磁盘凭据 envelope version 1');
        equal(rawEnvelope.algorithm, 'aes-256-gcm', '磁盘凭据 envelope algorithm aes-256-gcm');
        ok(typeof rawEnvelope.iv === 'string' && rawEnvelope.iv.length > 0, '磁盘凭据有 IV');
        ok(typeof rawEnvelope.tag === 'string' && rawEnvelope.tag.length > 0, '磁盘凭据有 GCM tag');
        var loaded = lib.loadCredentials();
        equal(JSON.stringify(loaded), JSON.stringify(sample), 'loadCredentials 完整还原凭据');
        equal(lib.githubCredentials().accessToken, 'gho_secret_token_value', 'githubCredentials 返回访问令牌');
        var cachedSession = await lib.ensureMarketSession();
        equal(cachedSession.session, 'market-session-secret', 'ensureMarketSession 优先使用已缓存 session');
        lib.saveCredentials(makeCredentials(1));
        var expired = makeCredentials(1);
        expired.github.obtainedAt = new Date(Date.now() - 60000).toISOString();
        lib.saveCredentials(expired);
        var expiredError = '';
        try { lib.githubCredentials(); } catch (e) { expiredError = messageOf(e); }
        equal(expiredError, 'GitHub session expired. Run \`opm login\` again.', '过期 GitHub 令牌被拒绝并要求重新登录');
        lib.clearCredentials();
        equal(lib.loadCredentials(), null, 'clearCredentials 删除本地凭据');
        // 27. 通用 TUI 表单：校验失败停留、修正后提交、Ctrl+C 取消、非 TTY 拒绝
        var formFields = [
            { key: 'title', label: 'Title', hint: 'required', validate: function (value) { return value.trim() === '' ? 'title is required' : null; } },
            { key: 'description', label: 'Description', hint: 'short summary', validate: function () { return null; } }
        ];
        var pairForm = makeTuiPair();
        var pendingForm = lib.runFormTui('opm publish: package information', formFields, { title: '', description: 'desc' }, pairForm.input, pairForm.output);
        pairForm.input.write('\r');
        await delay(40);
        ok(pairForm.input.isRaw === true, '表单校验失败后保持 raw mode 继续编辑');
        ok(pairForm.text.indexOf('error: title is required') >= 0, 'TUI 表单显示校验错误', pairForm.text.slice(-300));
        pairForm.input.write('hello');
        pairForm.input.write('\r');
        var formResult = await withTimeout(pendingForm, 3000);
        ok(formResult !== null, 'TUI 表单校验通过后返回结果');
        if (formResult !== null) {
            equal(formResult.title, 'hello', 'TUI 表单返回修正后的 title');
            equal(formResult.description, 'desc', 'TUI 表单保留未改动的 description');
        }
        equal(pairForm.input.isRaw, false, 'TUI 表单提交后恢复 raw mode');
        ok(pairForm.text.indexOf(ESC + '[?1049h') >= 0 && pairForm.text.indexOf(ESC + '[?1049l') >= 0, 'TUI 表单进入并退出全屏');
        ok(pairForm.text.indexOf(ESC + '[?25h') >= 0, 'TUI 表单恢复光标');

        var pairCancel = makeTuiPair();
        var pendingCancel = lib.runFormTui('cancel', formFields, { title: 'x', description: 'y' }, pairCancel.input, pairCancel.output);
        pairCancel.input.write('\x03');
        var cancelResult = await withTimeout(pendingCancel, 3000);
        equal(cancelResult, null, 'TUI 表单 Ctrl+C 返回 null');
        equal(pairCancel.input.isRaw, false, 'TUI 表单取消后恢复 raw mode');
        ok(pairCancel.text.indexOf(ESC + '[?25h') >= 0, 'TUI 表单取消后恢复光标');

        var nonTtyInput = new PassThrough();
        var nonTtyOutput = new PassThrough();
        var nonTtyError = '';
        try { await lib.runFormTui('no tty', formFields, { title: 'x', description: 'y' }, nonTtyInput, nonTtyOutput); } catch (e) { nonTtyError = messageOf(e); }
        equal(nonTtyError, '--tui requires an interactive terminal', 'runFormTui 在非 TTY 上抛出明确错误');
        // promptForm 的行式交互：空输入触发校验失败，再输入有效值完成
        var pIn = new PassThrough();
        var pOut = new PassThrough();
        var pText = '';
        pOut.on('data', function (chunk) { pText += chunk.toString(); });
        var pendingPrompt = lib.promptForm('opm publish: package information', formFields, { title: '', description: 'desc' }, pIn, pOut);
        await delay(30);
        pIn.write('\n');
        await delay(40);
        ok(pText.indexOf('error: title is required') >= 0, 'promptForm 空输入触发校验失败', pText);
        pIn.write('from prompt\n');
        await delay(40);
        pIn.write('\n');
        var promptResult = await withTimeout(pendingPrompt, 3000);
        ok(promptResult !== null, 'promptForm 有效输入后返回结果');
        if (promptResult !== null) {
            equal(promptResult.title, 'from prompt', 'promptForm 返回输入值');
            equal(promptResult.description, 'desc', 'promptForm 保留默认值');
        }
        // 27b. 长文本转义与外部编辑器（vim -> nano -> notepad，找不到时内联转义编辑）
        var escapeSample = '第一行\n第二行\t"引号"\\反斜杠\r\n结束\x01';
        equal(lib.encodeInlineText(escapeSample), '第一行\\n第二行\\t"引号"\\\\反斜杠\\r\\n结束\\u0001', 'encodeInlineText 编码换行、制表符、反斜杠与控制字符');
        var decodedSample = lib.decodeInlineText(lib.encodeInlineText(escapeSample));
        ok(decodedSample.ok === true && decodedSample.value === escapeSample, 'decodeInlineText 与 encodeInlineText 互为逆操作');
        var decodedEscapes = lib.decodeInlineText('a\\nb\\tc\\rd\\\\e\\"f\\\'g\\u4f60');
        ok(decodedEscapes.ok === true && decodedEscapes.value === 'a\nb\tc\rd\\e"f\'g你', 'decodeInlineText 识别常用转义和 Unicode 码点');
        var badEscape = lib.decodeInlineText('bad\\x');
        ok(badEscape.ok === false && badEscape.error.indexOf('invalid escape sequence') >= 0, 'decodeInlineText 拒绝未知转义', badEscape.ok ? '' : badEscape.error);
        var badUnicode = lib.decodeInlineText('bad\\u12');
        ok(badUnicode.ok === false && badUnicode.error.indexOf('\\u') >= 0, 'decodeInlineText 拒绝不完整 Unicode 转义');
        var incompleteEscape = lib.decodeInlineText('bad\\');
        ok(incompleteEscape.ok === false, 'decodeInlineText 拒绝末尾不完整转义');

        if (process.platform === 'win32') {
            var editorDir = path.join(TMP, 'editor-detect');
            var vimDir = path.join(TMP, 'editor-vim');
            var emptyDir = path.join(TMP, 'editor-empty');
            fs.mkdirSync(editorDir, { recursive: true });
            fs.mkdirSync(vimDir, { recursive: true });
            fs.mkdirSync(emptyDir, { recursive: true });
            fs.writeFileSync(path.join(editorDir, 'nano.EXE'), '');
            fs.writeFileSync(path.join(editorDir, 'notepad.EXE'), '');
            fs.writeFileSync(path.join(vimDir, 'vim.CMD'), '');
            fs.writeFileSync(path.join(vimDir, 'nano.EXE'), '');
            var foundEditor = lib.detectExternalEditor({ platform: 'win32', pathEnv: editorDir, pathExt: '.EXE' });
            ok(foundEditor !== null && foundEditor.name === 'nano', 'detectExternalEditor 跳过不存在的 vim，选择 nano');
            equal(lib.detectExternalEditors({ platform: 'win32', pathEnv: editorDir, pathExt: '.EXE' }).map(function (editor) { return editor.name; }).join(','), 'nano,notepad', 'detectExternalEditors 列出 PATH 中所有可用编辑器');
            var vimEditor = lib.detectExternalEditor({ platform: 'win32', pathEnv: vimDir, pathExt: '.CMD;.EXE' });
            ok(vimEditor !== null && vimEditor.name === 'vim', 'detectExternalEditor 优先选择 vim');
            equal(lib.detectExternalEditors({ platform: 'win32', pathEnv: vimDir, pathExt: '.CMD;.EXE' }).map(function (editor) { return editor.name; }).join(','), 'vim,nano', 'detectExternalEditors 保留 vim → nano → notepad 顺序');
            equal(lib.detectExternalEditor({ platform: 'win32', pathEnv: emptyDir, pathExt: '.EXE' }), null, 'detectExternalEditor 无候选时返回 null');

            var editOkScript = path.join(TMP, 'fake-editor-ok.cmd');
            fs.writeFileSync(editOkScript, '@echo off\r\necho edited>>"%~1"\r\n');
            var editOk = lib.editTextInExternalEditor({ name: 'nano', path: editOkScript }, 'hello');
            ok(editOk.ok === true && editOk.text.indexOf('hello') >= 0 && editOk.text.indexOf('edited') >= 0, 'editTextInExternalEditor 读取编辑器保存的临时文件', editOk.error || editOk.text);
            var editFailScript = path.join(TMP, 'fake-editor-fail.cmd');
            fs.writeFileSync(editFailScript, '@echo off\r\nexit /b 3\r\n');
            var editFail = lib.editTextInExternalEditor({ name: 'nano', path: editFailScript }, 'hello');
            ok(editFail.ok === false && editFail.text === 'hello' && (editFail.error || '').indexOf('3') >= 0, 'editTextInExternalEditor 在编辑器非零退出时保留原文并报错', editFail.error);
        }

        var multiFields = [{ key: 'detail', label: 'Detail', hint: 'full description', multiline: true }];
        var pairEdit = makeTuiPair();
        var editCalls = [];
        var pendingEdit = lib.runFormTui('opm publish: package information', multiFields, { detail: 'old\nline' }, pairEdit.input, pairEdit.output, {
            detect: function () { return { name: 'nano', path: 'C:/fake/nano' }; },
            edit: function (editor, text) { editCalls.push({ name: editor.name, text: text }); return { ok: true, text: 'new line 1\nnew line 2\tend' }; }
        });
        await delay(40);
        ok(pairEdit.text.indexOf('Ctrl+E: edit in nano') >= 0, 'TUI 多行字段显示 Ctrl+E 外部编辑器提示', pairEdit.text.slice(-300));
        pairEdit.input.write('\x05');
        await delay(60);
        equal(editCalls.length, 1, 'Ctrl+E 调用外部编辑器');
        equal(editCalls[0].text, 'old\nline', '外部编辑器收到解码后的多行原文');
        ok(pairEdit.input.isRaw === true, '外部编辑器返回后恢复 raw mode');
        pairEdit.input.write('\r');
        var editFormResult = await withTimeout(pendingEdit, 3000);
        equal(editFormResult.detail, 'new line 1\nnew line 2\tend', '外部编辑器的多行结果写回字段');

        var pairNoEditor = makeTuiPair();
        var pendingNoEditor = lib.runFormTui('inline multiline', multiFields, { detail: '' }, pairNoEditor.input, pairNoEditor.output, { detect: function () { return null; } });
        await delay(30);
        pairNoEditor.input.write('\x05');
        await delay(40);
        ok(pairNoEditor.text.indexOf('No vim, nano or notepad found') >= 0, '无外部编辑器时提示内联转义编辑', pairNoEditor.text.slice(-300));
        pairNoEditor.input.write('bad\\x');
        pairNoEditor.input.write('\r');
        await delay(40);
        ok(pairNoEditor.text.indexOf('invalid escape sequence') >= 0 && pairNoEditor.input.isRaw === true, '内联编辑输入非法转义时停留在 TUI 并显示错误', pairNoEditor.text.slice(-300));
        pairNoEditor.input.write('\x03');
        equal(await withTimeout(pendingNoEditor, 3000), null, '内联编辑非法转义后可以取消');

        var pairInline = makeTuiPair();
        var pendingInline = lib.runFormTui('inline multiline', multiFields, { detail: '' }, pairInline.input, pairInline.output, { detect: function () { return null; } });
        await delay(30);
        pairInline.input.write('line1\\nline2\\tend');
        pairInline.input.write('\r');
        var inlineResult = await withTimeout(pendingInline, 3000);
        equal(inlineResult.detail, 'line1\nline2\tend', '无外部编辑器时内联 \\n、\\t 转义被解码');

        // 27c2. 多个可用编辑器时 Ctrl+E 弹出选择器，由用户选择而不是总用第一个
        var pairPick = makeTuiPair();
        var pickCalls = [];
        var pendingPick = lib.runFormTui('pick editor', multiFields, { detail: 'old' }, pairPick.input, pairPick.output, {
            list: function () { return [{ name: 'vim', path: 'C:/fake/vim' }, { name: 'nano', path: 'C:/fake/nano' }]; },
            edit: function (editor) { pickCalls.push(editor.name); return { ok: true, text: 'picked by ' + editor.name }; }
        });
        await delay(40);
        ok(pairPick.text.indexOf('Ctrl+E: choose an editor (vim, nano)') >= 0, 'TUI 有多个编辑器时提示 Ctrl+E 可选择', pairPick.text.slice(-300));
        pairPick.input.write('\x05');
        await delay(40);
        equal(pickCalls.length, 0, 'Ctrl+E 在多个编辑器时不直接调用第一个');
        ok(pairPick.text.indexOf('Choose an editor') >= 0 && pairPick.text.indexOf('C:/fake/vim') >= 0 && pairPick.text.indexOf('C:/fake/nano') >= 0, 'Ctrl+E 打开编辑器选择器并列出候选', pairPick.text.slice(-500));
        pairPick.input.write('\x1b[B');
        await delay(40);
        pairPick.input.write('\r');
        await delay(60);
        equal(pickCalls.length, 1, '在编辑器选择器按 Enter 调用选中的编辑器');
        equal(pickCalls[0], 'nano', '下移后选择第二个编辑器 nano');
        ok(pairPick.input.isRaw === true, '编辑器选择器关闭后恢复 raw mode');
        pairPick.input.write('\r');
        var pickResult = await withTimeout(pendingPick, 3000);
        equal(pickResult.detail, 'picked by nano', '选中的外部编辑器结果写回字段');

        var pairPickEsc = makeTuiPair();
        var pickEscCalls = [];
        var pendingPickEsc = lib.runFormTui('pick editor cancel', multiFields, { detail: 'keep' }, pairPickEsc.input, pairPickEsc.output, {
            list: function () { return [{ name: 'vim', path: 'C:/fake/vim' }, { name: 'nano', path: 'C:/fake/nano' }]; },
            edit: function (editor) { pickEscCalls.push(editor.name); return { ok: true, text: 'unused' }; }
        });
        await delay(40);
        pairPickEsc.input.write('\x05');
        await delay(40);
        pairPickEsc.input.write('\x1b');
        // Lone Esc is buffered until the keypress parser's escape timeout; wait for it to be emitted as an escape key.
        await delay(650);
        equal(pickEscCalls.length, 0, '选择器按 Esc 不调用编辑器');
        ok(pairPickEsc.input.isRaw === true, '选择器按 Esc 只关闭选择器，仍停留在表单');
        pairPickEsc.input.write('\r');
        var pickEscResult = await withTimeout(pendingPickEsc, 3000);
        equal(pickEscResult.detail, 'keep', '关闭选择器后表单仍可正常提交');

        // 27d. TUI 输入行横向滚动：长文本不折行，视口跟随光标
        function lastTuiFrame(text) {
            var frames = text.split(ESC + '[2J' + ESC + '[H');
            return frames[frames.length - 1].replace(new RegExp(ESC + '\\[[0-9;?]*[A-Za-z]', 'g'), '');
        }
        function tuiLinesFit(text, columns) {
            return lastTuiFrame(text).split('\n').every(function (line) { return lib.displayWidth(line) <= columns; });
        }
        equal(lib.displayWidth('ab中文'), 6, 'displayWidth 按终端列宽计算中文为 2 列');
        equal(lib.truncateDisplay('abcdefgh', 5), 'abcd…', 'truncateDisplay 超宽时截断并加省略号');
        equal(lib.windowAroundCursor('0123456789', 10, 5).start, 6, 'windowAroundCursor 光标在末尾时保留尾部窗口');

        var longDetail = 'START-' + 'x'.repeat(300) + '-END';
        var pairScroll = makeTuiPair();
        var pendingScroll = lib.runFormTui('horizontal scroll', multiFields, { detail: longDetail }, pairScroll.input, pairScroll.output, { detect: function () { return null; } });
        await delay(40);
        var frameTail = lastTuiFrame(pairScroll.text);
        ok(frameTail.indexOf('-END') >= 0 && frameTail.indexOf('START-') < 0, 'TUI 长字段初始光标在末尾，只显示尾部窗口', frameTail.slice(0, 200));
        ok(tuiLinesFit(pairScroll.text, 120), 'TUI 长字段单行不超出终端宽度、不折行', frameTail.slice(0, 200));
        ok(frameTail.indexOf('‹') >= 0, 'TUI 长字段左侧被截断时显示滚动指示', frameTail.slice(0, 200));
        pairScroll.input.write('\x01');
        await delay(40);
        var frameHome = lastTuiFrame(pairScroll.text);
        ok(frameHome.indexOf('START-') >= 0 && frameHome.indexOf('-END') < 0, 'TUI 长字段 Home 后视口滚到开头', frameHome.slice(0, 200));
        ok(frameHome.indexOf('›') >= 0, 'TUI 长字段右侧被截断时显示滚动指示', frameHome.slice(0, 200));
        pairScroll.input.write('NEW-');
        await delay(40);
        var frameAfterInput = lastTuiFrame(pairScroll.text);
        ok(frameAfterInput.indexOf('NEW-') >= 0 && frameAfterInput.indexOf('START-') >= 0 && frameAfterInput.indexOf('-END') < 0, 'TUI 长字段在开头输入后视口仍跟随光标', frameAfterInput.slice(0, 200));
        pairScroll.input.write('\x1b[F');
        await delay(40);
        var frameEnd = lastTuiFrame(pairScroll.text);
        ok(frameEnd.indexOf('-END') >= 0 && frameEnd.indexOf('NEW-START-') < 0, 'TUI 长字段 End 后视口滚到末尾', frameEnd.slice(0, 200));
        pairScroll.input.write('\r');
        var scrollResult = await withTimeout(pendingScroll, 3000);
        equal(scrollResult.detail, 'NEW-' + longDetail, 'TUI 横向滚动不改变完整字段值');

        var cjkDetail = '开头' + '中'.repeat(120) + '结尾';
        var pairCjk = makeTuiPair();
        var pendingCjk = lib.runFormTui('horizontal cjk', multiFields, { detail: cjkDetail }, pairCjk.input, pairCjk.output, { detect: function () { return null; } });
        await delay(40);
        ok(lastTuiFrame(pairCjk.text).indexOf('结尾') >= 0 && lastTuiFrame(pairCjk.text).indexOf('开头') < 0, '中文长字段初始只显示尾部窗口', lastTuiFrame(pairCjk.text).slice(0, 200));
        ok(tuiLinesFit(pairCjk.text, 120), '中文长字段按双列宽度截取不折行', lastTuiFrame(pairCjk.text).slice(0, 200));
        pairCjk.input.write('\x01');
        await delay(40);
        ok(lastTuiFrame(pairCjk.text).indexOf('开头') >= 0 && lastTuiFrame(pairCjk.text).indexOf('结尾') < 0, '中文长字段 Home 后视口滚到开头', lastTuiFrame(pairCjk.text).slice(0, 200));
        pairCjk.input.write('\x03');
        equal(await withTimeout(pendingCjk, 3000), null, '横向滚动 TUI 仍可 Ctrl+C 取消');

        var tuiMod = require('../dist/lib/init-tui.js');
        var initScrollPair = makeTuiPair();
        var initExtras = { resources: [{ key: 'notes', path: 'docs/' + 'segment-'.repeat(30) + 'notes.txt', mime: 'text/plain' }] };
        var initScrollDefaults = { packageName: 'demo-pkg', toolpkgId: 'com.demo.x', displayName: 'Demo', author: '', license: '', description: '', version: '1.0.0', apiVersion: '1.0.0', logo: '', manifestExtras: initExtras };
        var pendingInitScroll = tuiMod.runInitTui(initScrollDefaults, initScrollPair.input, initScrollPair.output);
        await delay(40);
        initScrollPair.input.write('\t'.repeat(9));
        await delay(50);
        var initTail = lastTuiFrame(initScrollPair.text);
        ok(initTail.indexOf('notes.txt') >= 0 && initTail.indexOf('"resources"') < 0, 'init TUI 的长 manifestExtras 默认只显示尾部窗口', initTail.slice(0, 200));
        var initInputLine = initTail.split('\n').filter(function (line) { return line.indexOf('Extra manifest fields') >= 0; })[0] || '';
        ok(lib.displayWidth(initInputLine) <= 120, 'init TUI 长字段行不超出终端宽度', initInputLine);
        initScrollPair.input.write('\x01');
        await delay(40);
        ok(lastTuiFrame(initScrollPair.text).indexOf('"resources"') >= 0, 'init TUI Home 后视口滚到开头', lastTuiFrame(initScrollPair.text).slice(0, 200));
        initScrollPair.input.write('\x1b');
        equal(await withTimeout(pendingInitScroll, 3000), null, 'init TUI 横向滚动后 Esc 仍可取消');

        var mpIn = new PassThrough();
        var mpOut = new PassThrough();
        var mpText = '';
        mpOut.on('data', function (chunk) { mpText += chunk.toString(); });
        var pendingMultiline = lib.promptForm('multiline', multiFields, { detail: 'a\nb' }, mpIn, mpOut);
        await delay(30);
        ok(mpText.indexOf('a\\nb') >= 0, 'promptForm 多行字段显示转义文本', mpText);
        mpIn.write('bad\\x\n');
        await delay(40);
        ok(mpText.indexOf('invalid escape sequence') >= 0, 'promptForm 拒绝非法转义并重问', mpText);
        mpIn.write('ok\\nline\n');
        var multilinePromptResult = await withTimeout(pendingMultiline, 3000);
        equal(multilinePromptResult.detail, 'ok\nline', 'promptForm 解码多行输入');

        // 27c. zh-CN 下表单与发布字段/校验使用语言键
        lib.setLocaleSetting('zh-CN');
        equal(lib.t('publish.field.description'), '简介', 'zh-CN 发布字段标签为中文');
        var zhErrors = lib.validatePackageFields({ title: '', description: '', detail: '', categoryId: 'other', allowPublicUpdates: true, changelog: '', minAppVer: '2.0.0', maxAppVer: '2.0.1' }, [{ id: 'other', name: '其他' }]);
        ok(zhErrors.indexOf('标题不能为空') >= 0 && zhErrors.indexOf('简介不能为空') >= 0, 'zh-CN 发布校验错误为中文', zhErrors.join('; '));
        var zhPair = makeTuiPair();
        var pendingZh = lib.runFormTui('opm 发布：包信息', [
            { key: 'title', label: lib.t('publish.field.title'), hint: lib.t('publish.field.titleHint'), validate: function (value) { return value.trim() === '' ? lib.t('publish.error.titleRequired') : null; } },
            { key: 'description', label: lib.t('publish.field.description'), hint: lib.t('publish.field.descriptionHint'), multiline: true }
        ], { title: '', description: '' }, zhPair.input, zhPair.output, { detect: function () { return { name: 'nano', path: 'C:/fake/nano' }; } });
        await delay(30);
        ok(zhPair.text.indexOf('Tab/上/下：切换字段') >= 0, 'zh-CN 下 TUI 底栏为中文', zhPair.text.slice(-300));
        zhPair.input.write('\r');
        await delay(40);
        ok(zhPair.text.indexOf('错误：标题不能为空') >= 0, 'zh-CN 下 TUI 校验错误为中文', zhPair.text.slice(-300));
        zhPair.input.write('\t');
        await delay(40);
        ok(zhPair.text.indexOf('Ctrl+E：用 nano 编辑') >= 0, 'zh-CN 下多行字段编辑器提示为中文', zhPair.text.slice(-400));
        zhPair.input.write('\x1b');
        equal(await withTimeout(pendingZh, 3000), null, 'zh-CN TUI Esc 取消');
        lib.setLocaleSetting('en');

        // httpRequest 连接失败时包含 URL 与底层 cause 摘要
        var requestFailed = '';
        try { await lib.httpRequest('http://127.0.0.1:1/'); } catch (e) { requestFailed = messageOf(e); }
        ok(requestFailed.indexOf('request to http://127.0.0.1:1/ failed:') === 0, 'httpRequest 失败信息包含请求 URL 与底层原因', requestFailed);

        // 28. 本地 mock：OAuth broker、Operit 市场、GitHub Forge 与静态资产
        var mock = {
            requests: [], files: {}, uploadAssets: {}, uploads: [], releases: [], deletedAssets: [],
            myEntries: [], myDetails: {}, publishRequests: [], versionRequests: [], patchRequests: [], deletes: [],
            downloads: [], authRequests: [], claimRequests: [], oauthStart: null, oauthTx: '', nextId: 1,
            forge: null, staticEntries: []
        };
        function sendJson(res, status, obj) {
            var text = JSON.stringify(obj);
            res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) });
            res.end(text);
        }
        function parseBody(buf) { return JSON.parse(buf.toString('utf8') || '{}'); }
        function findSummary(id) { return mock.myEntries.find(function (item) { return item.id === id; }); }
        function routeMock(req, res, buf) {
            var url = new URL(req.url, 'http://127.0.0.1');
            var pathname = url.pathname;
            var method = req.method || 'GET';
            mock.requests.push({ method: method, pathname: pathname, headers: req.headers, body: buf });

            if (pathname === '/static/market/v2/manifest.json' && method === 'GET') {
                sendJson(res, 200, { ok: true, categories: [{ id: 'other' }, { id: 'dev_code' }, { id: 'automation_workflow' }] });
                return;
            }
            var listMatch = /^\/static\/market\/v2\/lists\/type\/package\/updated\/page-(\d+)\.json$/.exec(pathname);
            if (listMatch !== null && method === 'GET') {
                var page = Number(listMatch[1]);
                sendJson(res, 200, { ok: true, items: page === 1 ? mock.staticEntries : [], total: mock.staticEntries.length, page: page, pageSize: 100 });
                return;
            }
            var shardMatch = /^\/static\/market\/v2\/entries\/([0-9a-f]{2})\.json$/.exec(pathname);
            if (shardMatch !== null && method === 'GET') {
                var entriesById = {};
                mock.staticEntries.forEach(function (entry) {
                    if (lib.fnv1a32Hex(entry.id).slice(0, 2) === shardMatch[1]) entriesById[entry.id] = entry;
                });
                sendJson(res, 200, { entriesById: entriesById });
                return;
            }
            if (method === 'GET' && pathname.indexOf('/files/') === 0) {
                var fileName = decodeURIComponent(pathname.slice('/files/'.length));
                mock.downloads.push(fileName);
                var fileBytes = mock.files[fileName];
                if (fileBytes === undefined) { res.writeHead(404); res.end('not found'); return; }
                res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': fileBytes.length });
                res.end(fileBytes);
                return;
            }
            if (method === 'GET' && pathname.indexOf('/assets/') === 0) {
                var uploadedName = decodeURIComponent(pathname.slice('/assets/'.length));
                var uploadedBytes = mock.uploadAssets[uploadedName];
                if (uploadedBytes === undefined) { res.writeHead(404); res.end('not found'); return; }
                res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': uploadedBytes.length });
                res.end(uploadedBytes);
                return;
            }
            if (pathname === '/api/oauth/github/start' && method === 'POST') {
                var startBody = parseBody(buf);
                mock.oauthStart = startBody;
                mock.oauthTx = 'tx-' + (mock.nextId++);
                sendJson(res, 200, {
                    ok: true, transactionId: mock.oauthTx, deliveryCredential: 'delivery-' + mock.oauthTx,
                    authorizationUrl: base + '/authorize?transactionId=' + mock.oauthTx + '&scope=read%3Auser&redirect_uri=' + encodeURIComponent(startBody.completionRedirectUri),
                    completionRedirectUri: startBody.completionRedirectUri, expiresAt: Date.now() + 600000
                });
                return;
            }
            if (pathname === '/api/oauth/github/claim' && method === 'POST') {
                var claimBody = parseBody(buf);
                mock.claimRequests.push(claimBody);
                if (claimBody.transactionId !== mock.oauthTx || claimBody.deliveryCredential !== 'delivery-' + mock.oauthTx) {
                    sendJson(res, 400, { ok: false, error: 'invalid claim' });
                    return;
                }
                sendJson(res, 200, { ok: true, status: 'complete', accessToken: 'gho_secret_token_value', tokenType: 'Bearer', scope: 'public_repo user:email', expiresIn: 3600, user: { login: 'alice', id: 123 } });
                return;
            }
            if (pathname === '/api/market/v2/auth/github' && method === 'POST') {
                mock.authRequests.push(req.headers.authorization || '');
                if (req.headers.authorization !== 'Bearer gho_secret_token_value') { sendJson(res, 401, { ok: false }); return; }
                sendJson(res, 200, { ok: true, session: 'market-session-secret', githubId: '123', login: 'alice', avatarUrl: '' });
                return;
            }
            if (pathname === '/gh/repos/alice/OperitForge' && method === 'GET') {
                if (mock.forge === null) { sendJson(res, 404, { message: 'Not Found' }); return; }
                sendJson(res, 200, { id: mock.forge.id, name: 'OperitForge', size: mock.forge.size });
                return;
            }
            if (pathname === '/gh/user/repos' && method === 'POST') {
                var repoBody = parseBody(buf);
                mock.forge = { id: mock.nextId++, name: repoBody.name, size: 1 };
                sendJson(res, 201, { id: mock.forge.id, name: mock.forge.name, private: false });
                return;
            }
            if (pathname === '/gh/repos/alice/OperitForge/contents/README.md' && method === 'PUT') {
                if (mock.forge !== null) mock.forge.size = 1;
                sendJson(res, 201, { content: { path: 'README.md' } });
                return;
            }
            var tagMatch = /^\/gh\/repos\/alice\/OperitForge\/releases\/tags\/(.+)$/.exec(pathname);
            if (tagMatch !== null && method === 'GET') {
                var wantedTag = decodeURIComponent(tagMatch[1]);
                var foundRelease = mock.releases.find(function (item) { return item.tag_name === wantedTag; });
                if (foundRelease === undefined) { sendJson(res, 404, { message: 'Not Found' }); return; }
                sendJson(res, 200, foundRelease);
                return;
            }
            if (pathname === '/gh/repos/alice/OperitForge/releases' && method === 'POST') {
                var newRelease = parseBody(buf);
                var release = { id: mock.nextId++, tag_name: newRelease.tag_name, name: newRelease.name, body: newRelease.body, assets: [] };
                mock.releases.push(release);
                sendJson(res, 201, release);
                return;
            }
            var releaseIdMatch = /^\/gh\/repos\/alice\/OperitForge\/releases\/(\d+)$/.exec(pathname);
            if (releaseIdMatch !== null && method === 'PATCH') {
                var releaseId = Number(releaseIdMatch[1]);
                var releaseToPatch = mock.releases.find(function (item) { return item.id === releaseId; });
                if (releaseToPatch === undefined) { sendJson(res, 404, { message: 'Not Found' }); return; }
                var releasePatch = parseBody(buf);
                if (typeof releasePatch.name === 'string') releaseToPatch.name = releasePatch.name;
                if (typeof releasePatch.body === 'string') releaseToPatch.body = releasePatch.body;
                sendJson(res, 200, releaseToPatch);
                return;
            }
            var deleteAssetMatch = /^\/gh\/repos\/alice\/OperitForge\/releases\/assets\/(\d+)$/.exec(pathname);
            if (deleteAssetMatch !== null && method === 'DELETE') {
                var deletedId = Number(deleteAssetMatch[1]);
                mock.releases.forEach(function (item) {
                    var index = item.assets.findIndex(function (asset) { return asset.id === deletedId; });
                    if (index >= 0) item.assets.splice(index, 1);
                });
                mock.deletedAssets.push(deletedId);
                res.writeHead(204);
                res.end();
                return;
            }
            var uploadMatch = /^\/upload\/repos\/alice\/OperitForge\/releases\/(\d+)\/assets$/.exec(pathname);
            if (uploadMatch !== null && method === 'POST') {
                var uploadReleaseId = Number(uploadMatch[1]);
                var uploadRelease = mock.releases.find(function (item) { return item.id === uploadReleaseId; });
                if (uploadRelease === undefined) { sendJson(res, 404, { message: 'Not Found' }); return; }
                var uploadName = url.searchParams.get('name') || '';
                var asset = { id: mock.nextId++, name: uploadName, browser_download_url: base + '/assets/' + encodeURIComponent(uploadName), size: buf.length };
                uploadRelease.assets.push(asset);
                mock.uploadAssets[uploadName] = buf;
                mock.uploads.push({ releaseId: uploadReleaseId, name: uploadName, bytes: buf, headers: req.headers });
                sendJson(res, 201, asset);
                return;
            }
            if (pathname === '/api/market/v2/my/entries' && method === 'GET') {
                sendJson(res, 200, { ok: true, entries: { ok: true, entries: mock.myEntries } });
                return;
            }
            var myDetailMatch = /^\/api\/market\/v2\/my\/entries\/([^/]+)\/detail$/.exec(pathname);
            if (myDetailMatch !== null && method === 'GET') {
                var detailId = decodeURIComponent(myDetailMatch[1]);
                sendJson(res, 200, { ok: true, item: mock.myDetails[detailId] });
                return;
            }
            if (pathname === '/api/market/v2/publish' && method === 'POST') {
                var pub = parseBody(buf);
                mock.publishRequests.push(pub);
                var entryId = 'entry-' + (mock.nextId++);
                var versionId = 'version-' + (mock.nextId++);
                var version = Object.assign({ id: versionId, stateCode: 'approved' }, pub.version);
                var pubAsset = Object.assign({ id: 'asset-' + versionId, versionId: versionId }, pub.asset);
                var entry = {
                    type: 'package', id: entryId, title: pub.title, description: pub.description, detail: pub.detail,
                    categoryId: pub.categoryId, allowPublicUpdates: pub.allowPublicUpdates, stateCode: 'approved',
                    publisher: { login: 'alice' }, author: { login: 'alice' },
                    artifact: { projectId: pub.version.projectId, runtimePkg: pub.version.runtimePackageId },
                    latestVersion: version, versions: [version], assets: [pubAsset]
                };
                mock.myDetails[entryId] = entry;
                mock.myEntries.push({ id: entryId, title: entry.title, type: 'package', stateCode: 'approved' });
                sendJson(res, 200, { ok: true, entryId: entryId, versionId: versionId, item: entry });
                return;
            }
            var versionsMatch = /^\/api\/market\/v2\/entries\/([^/]+)\/versions$/.exec(pathname);
            if (versionsMatch !== null && method === 'POST') {
                var versionsId = decodeURIComponent(versionsMatch[1]);
                var verBody = parseBody(buf);
                mock.versionRequests.push({ id: versionsId, body: verBody });
                var versionEntry = mock.myDetails[versionsId];
                if (versionEntry === undefined) { sendJson(res, 404, { ok: false }); return; }
                if (verBody.entry !== undefined) {
                    Object.assign(versionEntry, verBody.entry);
                    var summaryForVersion = findSummary(versionsId);
                    if (summaryForVersion !== undefined && verBody.entry.title !== undefined) summaryForVersion.title = verBody.entry.title;
                }
                var nextVersionId = 'version-' + (mock.nextId++);
                var nextVersion = Object.assign({ id: nextVersionId, stateCode: 'approved' }, verBody.version);
                var nextAsset = Object.assign({ id: 'asset-' + nextVersionId, versionId: nextVersionId }, verBody.asset);
                versionEntry.versions.push(nextVersion);
                versionEntry.latestVersion = nextVersion;
                versionEntry.assets.push(nextAsset);
                sendJson(res, 200, { ok: true, entryId: versionsId, versionId: nextVersionId });
                return;
            }
            var entryMatch = /^\/api\/market\/v2\/entries\/([^/]+)$/.exec(pathname);
            if (entryMatch !== null && (method === 'PATCH' || method === 'DELETE')) {
                var targetId = decodeURIComponent(entryMatch[1]);
                var targetEntry = mock.myDetails[targetId];
                if (targetEntry === undefined) { sendJson(res, 404, { ok: false }); return; }
                if (method === 'PATCH') {
                    var entryPatch = parseBody(buf);
                    mock.patchRequests.push({ id: targetId, body: entryPatch });
                    Object.assign(targetEntry, entryPatch);
                    var summaryForPatch = findSummary(targetId);
                    if (summaryForPatch !== undefined && entryPatch.title !== undefined) summaryForPatch.title = entryPatch.title;
                    sendJson(res, 200, { ok: true, entryId: targetId, item: targetEntry });
                    return;
                }
                mock.deletes.push({ id: targetId });
                targetEntry.stateCode = 'withdrawn';
                var summaryForDelete = findSummary(targetId);
                if (summaryForDelete !== undefined) summaryForDelete.stateCode = 'withdrawn';
                sendJson(res, 200, { ok: true });
                return;
            }
            sendJson(res, 404, { ok: false, error: 'mock route not found: ' + method + ' ' + pathname });
        }
        server = http.createServer(function (req, res) {
            var chunks = [];
            req.on('data', function (chunk) { chunks.push(chunk); });
            req.on('end', function () {
                try { routeMock(req, res, Buffer.concat(chunks)); }
                catch (error) { sendJson(res, 500, { ok: false, error: messageOf(error) }); }
            });
        });
        await new Promise(function (resolve, reject) {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
        var base = 'http://127.0.0.1:' + server.address().port;
        process.env.OPM_MARKET_URL = base + '/api';
        process.env.OPM_STATIC_URL = base + '/static';
        process.env.OPM_GITHUB_API_URL = base + '/gh';
        process.env.OPM_GITHUB_UPLOAD_URL = base + '/upload';

        function zipOf(manifestObj, files) {
            var entries = [{ path: 'manifest.json', content: Buffer.from(JSON.stringify(manifestObj, null, 2)) }];
            Object.keys(files).forEach(function (rel) { entries.push({ path: rel, content: Buffer.from(files[rel]) }); });
            return lib.createZip(entries);
        }
        var zip100 = zipOf(
            { schema_version: 1, api_version: '1.0.0', toolpkg_id: 'com.example.hello', version: '1.0.0', author: 'DevAuthor', main: 'main.js', display_name: 'Hello Market', description: 'Market hello' },
            { 'main.js': "module.exports = { version: '1.0.0' };\n", 'old.txt': 'legacy\n' }
        );
        var zip120 = zipOf(
            { schema_version: 1, api_version: '1.2.0', toolpkg_id: 'com.example.hello', version: '1.2.0', author: ['DevAuthor', 'Second'], main: 'dist/main.js', display_name: 'Hello Market', description: 'Market hello 1.2' },
            { 'dist/main.js': "module.exports = { version: '1.2.0' };\n", 'dist/ui/hello.ui.js': 'exports.default = function () { return null; };\n', 'package.json': '{"name":"evil","private":false}\n' }
        );
        var zip201 = zipOf(
            { schema_version: 1, api_version: '2.0.1', toolpkg_id: 'com.example.hello', version: '2.0.1', author: ['DevAuthor'], main: 'dist/main.js', display_name: 'Hello Market', description: 'Market hello 2' },
            { 'dist/main.js': "module.exports = { version: '2.0.1' };\n", 'dist/ui/hello.ui.js': 'exports.default = function () { return null; };\n' }
        );
        mock.files['hello-1.0.0.toolpkg'] = zip100;
        mock.files['hello-1.2.0.toolpkg'] = zip120;
        mock.files['hello-2.0.1.toolpkg'] = zip201;
        mock.staticEntries.push({
            type: 'package', id: 'hello', title: 'Hello Market', description: 'Hello from market', detail: 'detail',
            publisher: { login: 'marketowner' }, author: { login: 'marketowner' }, stateCode: 'approved',
            artifact: { projectId: 'hello', runtimePkg: 'com.example.hello' },
            versions: [
                { id: 'hello-v-9', version: '9.0.0', apiVersion: '9.0.0', stateCode: 'approved' },
                { id: 'hello-v-2', version: '2.0.1', apiVersion: '2.0.1', stateCode: 'approved' },
                { id: 'hello-v-1.2', version: '1.2.0', apiVersion: '1.2.0', stateCode: 'approved' },
                { id: 'hello-v-1', version: '1.0.0', apiVersion: '1.0.0', stateCode: 'approved' },
                { id: 'hello-v-bad', version: 'not-a-version', apiVersion: '1.0.0', stateCode: 'approved' },
                { id: 'hello-v-pending', version: '3.0.0', apiVersion: '1.0.0', stateCode: 'pending' }
            ],
            assets: [
                { id: 'hello-a-1', versionId: 'hello-v-1', kind: 'github_release_asset', url: base + '/files/hello-1.0.0.toolpkg', sha256: lib.sha256Hex(zip100) },
                { id: 'hello-a-1.2', versionId: 'hello-v-1.2', kind: 'github_release_asset', url: base + '/files/hello-1.2.0.toolpkg', sha256: lib.sha256Hex(zip120) },
                { id: 'hello-a-2', versionId: 'hello-v-2', kind: 'github_release_asset', url: base + '/files/hello-2.0.1.toolpkg', sha256: lib.sha256Hex(zip201) }
            ]
        });
        var zipMismatch = zipOf(
            { schema_version: 1, api_version: '1.2.0', toolpkg_id: 'com.test.mismatch', version: '1.0.0', author: 'DevAuthor', main: 'main.js' },
            { 'main.js': 'module.exports = {};\n' }
        );
        mock.files['mismatch.toolpkg'] = zipMismatch;
        mock.staticEntries.push({
            type: 'package', id: 'mismatch', title: 'Mismatch', publisher: { login: 'marketowner' }, stateCode: 'approved',
            artifact: { projectId: 'mismatch', runtimePkg: 'com.test.mismatch' },
            versions: [{ id: 'mismatch-v1', version: '1.0.0', apiVersion: '1.0.0', stateCode: 'approved' }],
            assets: [{ id: 'mismatch-a1', versionId: 'mismatch-v1', kind: 'github_release_asset', url: base + '/files/mismatch.toolpkg', sha256: lib.sha256Hex(zipMismatch) }]
        });
        var zipBadhash = zipOf(
            { schema_version: 1, api_version: '1.0.0', toolpkg_id: 'com.test.badhash', version: '1.0.0', author: 'DevAuthor', main: 'main.js' },
            { 'main.js': 'module.exports = {};\n' }
        );
        mock.files['badhash.toolpkg'] = zipBadhash;
        mock.staticEntries.push({
            type: 'package', id: 'badhash', title: 'Badhash', publisher: { login: 'marketowner' }, stateCode: 'approved',
            artifact: { projectId: 'badhash', runtimePkg: 'com.test.badhash' },
            versions: [{ id: 'badhash-v1', version: '1.0.0', apiVersion: '1.0.0', stateCode: 'approved' }],
            assets: [{ id: 'badhash-a1', versionId: 'badhash-v1', kind: 'github_release_asset', url: base + '/files/badhash.toolpkg', sha256: '0'.repeat(64) }]
        });
        // 29. OAuth broker：state 不匹配被忽略、成功换取市场会话、denied 与 timeout
        lib.clearCredentials();
        var authUrlWithQuery = 'https://github.com/login/oauth/authorize?client_id=abc&redirect_uri=' + encodeURIComponent('http://127.0.0.1:1234/oauth/github/complete') + '&state=xyz&scope=read%3Auser';
        var winLaunch = lib.browserCommand(authUrlWithQuery, 'win32');
        equal(winLaunch.command, 'explorer.exe', 'Windows 打开授权页直接调用 explorer.exe，不经 cmd');
        equal(winLaunch.args.length, 1, 'Windows 打开授权页只传 URL 一个参数');
        equal(winLaunch.args[0], authUrlWithQuery, 'Windows 启动参数保留含 & 的完整授权 URL');
        ok(winLaunch.args[0].indexOf('&state=xyz') >= 0, 'Windows 授权 URL 的 & 查询参数不被截断');
        var macLaunch = lib.browserCommand(authUrlWithQuery, 'darwin');
        equal(macLaunch.command, 'open', 'macOS 打开授权页使用 open');
        equal(macLaunch.args[0], authUrlWithQuery, 'macOS 保留完整授权 URL');
        var linuxLaunch = lib.browserCommand(authUrlWithQuery, 'linux');
        equal(linuxLaunch.command, 'xdg-open', 'Linux 打开授权页使用 xdg-open');
        equal(linuxLaunch.args[0], authUrlWithQuery, 'Linux 保留完整授权 URL');
        var openedUrls = [];
        var wrongTxStatus = 0;
        var goodCallbackConnection = '';
        var loginStartedAt = Date.now();
        var loginResult = await withTimeout(lib.loginOperitDeveloper({
            brokerBaseUrl: base + '/api',
            timeoutMs: 4000,
            openUrl: function (authUrl) {
                openedUrls.push(authUrl);
                var completion = new URL(mock.oauthStart.completionRedirectUri);
                var wrong = new URL(completion.toString());
                wrong.searchParams.set('transactionId', 'wrong-tx');
                wrong.searchParams.set('status', 'complete');
                http.get(wrong.toString(), function (response) { wrongTxStatus = response.statusCode || 0; response.resume(); }).on('error', function () {});
                setTimeout(function () {
                    var good = new URL(completion.toString());
                    good.searchParams.set('transactionId', mock.oauthTx);
                    good.searchParams.set('status', 'complete');
                    http.get(good.toString(), function (response) { goodCallbackConnection = String(response.headers.connection || ''); response.resume(); }).on('error', function () {});
                }, 60);
            }
        }), 6000);
        ok(Date.now() - loginStartedAt < 4000, 'login 完成后立即关闭本地 OAuth 服务器，不等待 keep-alive 超时', String(Date.now() - loginStartedAt));
        equal(goodCallbackConnection, 'close', 'OAuth 回调响应要求浏览器关闭连接');
        equal(openedUrls.length, 1, 'login 打开一次授权 URL');
        equal(openedUrls[0], base + '/authorize?transactionId=' + mock.oauthTx + '&scope=read%3Auser&redirect_uri=' + encodeURIComponent(mock.oauthStart.completionRedirectUri), 'login 打开 broker 返回的完整 authorizationUrl（含 & 查询串）');
        ok(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/github\/complete$/.test(mock.oauthStart.completionRedirectUri), 'login 注册本机 loopback 回调', mock.oauthStart.completionRedirectUri);
        equal(wrongTxStatus, 404, '回调 transactionId 不匹配时返回 404 并继续等待');
        equal(loginResult.github.accessToken, 'gho_secret_token_value', 'login 换取 GitHub access token');
        equal(loginResult.github.user.login, 'alice', 'login 记录 GitHub 登录名');
        equal(loginResult.github.refreshToken, undefined, 'login 不虚构 refresh token');
        equal(loginResult.market.session, 'market-session-secret', 'login 换取市场 session');
        equal(mock.claimRequests.length, 1, 'login 只 claim 一次');
        equal(mock.claimRequests[0].transactionId, mock.oauthTx, 'claim 使用 start 的 transactionId');
        equal(mock.claimRequests[0].deliveryCredential, 'delivery-' + mock.oauthTx, 'claim 使用 start 的 deliveryCredential');
        equal(mock.authRequests.length, 1, 'login 用 GitHub token 换市场 session 一次');
        equal(mock.authRequests[0], 'Bearer gho_secret_token_value', '市场会话请求带 GitHub Bearer');
        var afterLoginRaw = fs.readFileSync(lib.credentialsFile(), 'utf8');
        ok(afterLoginRaw.indexOf('gho_secret_token_value') < 0 && afterLoginRaw.indexOf('market-session-secret') < 0, 'login 写入磁盘的凭据仍为密文');
        equal(lib.loadCredentials().github.user.login, 'alice', 'login 后 loadCredentials 可还原');
        var whoamiLoggedIn = childProcess.spawnSync(process.execPath, [cliPath, 'whoami'], { cwd: TMP, env: process.env, encoding: 'utf8' });
        equal(whoamiLoggedIn.status, 0, 'CLI opm whoami 登录后退出 0', whoamiLoggedIn.stderr);
        equal(String(whoamiLoggedIn.stdout).trim(), 'alice', 'CLI opm whoami 输出当前 GitHub 登录名');
        var sessionReuseCount = mock.authRequests.length;
        var reused = await lib.ensureMarketSession();
        equal(reused.session, 'market-session-secret', 'ensureMarketSession 复用已缓存 session');
        equal(mock.authRequests.length, sessionReuseCount, '已缓存市场 session 不重复请求 auth');
        lib.clearCredentials();
        var whoamiLoggedOut = childProcess.spawnSync(process.execPath, [cliPath, 'whoami'], { cwd: TMP, env: process.env, encoding: 'utf8' });
        equal(whoamiLoggedOut.status, 1, 'CLI opm whoami 未登录时退出 1');
        ok(String(whoamiLoggedOut.stderr).indexOf('Not logged in') >= 0, 'CLI opm whoami 未登录时提示先登录', whoamiLoggedOut.stderr);

        mock.oauthTx = '';
        var deniedError = '';
        try {
            await withTimeout(lib.loginOperitDeveloper({
                brokerBaseUrl: base + '/api', timeoutMs: 2000,
                openUrl: function () {
                    var denied = new URL(mock.oauthStart.completionRedirectUri);
                    denied.searchParams.set('transactionId', mock.oauthTx);
                    denied.searchParams.set('status', 'denied');
                    denied.searchParams.set('error', 'access_denied');
                    http.get(denied.toString(), function (response) { response.resume(); }).on('error', function () {});
                }
            }), 4000);
        } catch (error) { deniedError = messageOf(error); }
        equal(deniedError, 'GitHub authorization was cancelled.', 'denied 回调抛出取消错误');
        equal(lib.loadCredentials(), null, 'denied 后不保存凭据');
        var claimsAfterDenied = mock.claimRequests.length;
        var timeoutError = '';
        try {
            await withTimeout(lib.loginOperitDeveloper({ brokerBaseUrl: base + '/api', timeoutMs: 80, openUrl: function () {} }), 3000);
        } catch (error) { timeoutError = messageOf(error); }
        equal(timeoutError, 'GitHub authorization timed out.', '未收到回调时按 timeoutMs 超时');
        equal(lib.loadCredentials(), null, 'timeout 后不保存凭据');
        equal(mock.claimRequests.length, claimsAfterDenied, 'timeout 不调用 claim');
        // 30. 市场静态列表、分片、解析与 API 版本兼容选择
        var marketManifest = await lib.fetchMarketManifest();
        ok(Array.isArray(marketManifest.categories) && marketManifest.categories.some(function (c) { return c.id === 'dev_code'; }), 'fetchMarketManifest 返回分类');
        var listed = await lib.listMarketPackages();
        equal(listed.length, mock.staticEntries.length, 'listMarketPackages 合并列表');
        equal(lib.fnv1a32Hex(''), '811c9dc5', 'fnv1a32Hex 空串为 offset basis');
        equal(lib.normalizeMarketArtifactId(' Com.Example  Hello!! '), 'com-example-hello', 'normalizeMarketArtifactId 归一化');
        equal(lib.normalizeMarketArtifactId('!!!'), 'artifact', 'normalizeMarketArtifactId 空结果使用 artifact');
        var fetchedEntry = await lib.getMarketEntry('hello');
        ok(fetchedEntry !== null && fetchedEntry.title === 'Hello Market', 'getMarketEntry 从分片取到条目');
        equal(await lib.getMarketEntry('no-such-entry'), null, 'getMarketEntry 找不到返回 null');
        var resolvedHello = await lib.resolveMarketPackage('marketowner', 'hello');
        equal(resolvedHello.id, 'hello', 'resolveMarketPackage 按包名匹配条目');
        var resolveMissing = '';
        try { await lib.resolveMarketPackage('marketowner', 'missing'); } catch (error) { resolveMissing = messageOf(error); }
        ok(resolveMissing.indexOf('package not found in the Operit market: @marketowner/missing') >= 0, 'resolveMarketPackage 找不到时给出明确错误', resolveMissing);
        var pick201 = lib.selectCompatibleVersion(resolvedHello, '2.0.1');
        ok(pick201 !== null && pick201.version === '2.0.1', 'host 2.0.1 选择 2.0.1');
        var pick120 = lib.selectCompatibleVersion(resolvedHello, '1.2.0');
        ok(pick120 !== null && pick120.version === '1.2.0', 'host 1.2.0 选择 1.2.0');
        var pick101 = lib.selectCompatibleVersion(resolvedHello, '1.0.1');
        ok(pick101 !== null && pick101.version === '1.0.0', 'host 1.0.1 跳过 1.2.0 选择 1.0.0');
        var pick200 = lib.selectCompatibleVersion(resolvedHello, '2.0.0');
        ok(pick200 !== null && pick200.version === '1.2.0', 'host 2.0.0 不选要求 2.0.1 的版本，选择 1.2.0');
        equal(lib.selectCompatibleVersion(resolvedHello, '0.9.0'), null, 'host 0.9.0 无兼容版本');
        ok(pick101 !== null && pick101.id === 'hello-v-1', '非法版本与 pending 版本被过滤');
        var assetFor201 = lib.marketAssetForVersion(resolvedHello, pick201);
        ok(assetFor201 !== null && assetFor201.sha256 === lib.sha256Hex(zip201), 'marketAssetForVersion 按 versionId 找到对应资产');
        var zipService = zipOf(
            { schema_version: 1, api_version: '1.0.0', toolpkg_id: 'com.operit.servicecard', version: '1.4.1', author: ['yyswys-yjyj'], main: 'main.js', display_name: '服务卡片' },
            { 'main.js': 'module.exports = {};\n' }
        );
        mock.files['servicecard-1.4.1.toolpkg'] = zipService;
        mock.staticEntries.push({
            type: 'package', id: 'package-com-operit-servicecard-artifact-1-0-0', title: '服务卡片', description: '展示服务卡片的简介', detail: '服务卡片详情',
            publisher: { login: 'yyswys-yjyj' }, author: { login: 'yyswys-yjyj' }, stateCode: 'approved',
            artifact: { projectId: 'com-operit-servicecard', runtimePkg: 'com.operit.servicecard' },
            latestVersion: { id: 'sc-v-1.4.1', version: '1.4.1', apiVersion: '1.0.0', stateCode: 'approved', runtimePackageId: 'com.operit.servicecard' },
            versions: [{ id: 'sc-v-1.4.1', version: '1.4.1', apiVersion: '1.0.0', stateCode: 'approved', runtimePackageId: 'com.operit.servicecard' }],
            assets: [{ id: 'sc-a-1', versionId: 'sc-v-1.4.1', kind: 'github_release_asset', url: base + '/files/servicecard-1.4.1.toolpkg', sha256: lib.sha256Hex(zipService) }]
        });
        mock.staticEntries.push({
            type: 'package', id: 'title-alpha', title: '重复标题插件', description: '第一个 alpha 描述', detail: 'alpha detail widgets',
            publisher: { login: 'alice' }, stateCode: 'approved',
            artifact: { projectId: 'com-example-title-alpha', runtimePkg: 'com.example.title.alpha' },
            versions: [{ id: 'title-alpha-v1', version: '1.0.0', apiVersion: '1.0.0', stateCode: 'approved' }]
        });
        mock.staticEntries.push({
            type: 'package', id: 'title-beta', title: '重复标题插件', description: '第二个 beta 描述', detail: 'beta detail',
            publisher: { login: 'bob' }, stateCode: 'approved',
            artifact: { projectId: 'com-example-title-beta', runtimePkg: 'com.example.title.beta' },
            versions: [{ id: 'title-beta-v1', version: '1.0.0', apiVersion: '1.0.0', stateCode: 'approved' }]
        });
        mock.staticEntries.push({
            type: 'package', id: 'search-unique', title: 'Search Unique 独特插件', description: '包含 独特描述', detail: '这里是详情介绍，可搜索的独特词条 zebra',
            publisher: { login: 'carol' }, author: { login: 'carol' }, stateCode: 'approved',
            artifact: { projectId: 'com-example-search-unique', runtimePkg: 'com.example.search.unique' },
            latestVersion: { id: 'su-v1', version: '2.3.4', apiVersion: '2.0.1', stateCode: 'approved' },
            versions: [{ id: 'su-v1', version: '2.3.4', apiVersion: '2.0.1', stateCode: 'approved' }]
        });
        mock.staticEntries.push({
            type: 'package', id: 'pending-hidden', title: 'Hidden Pending', description: 'needle hidden', detail: 'needle pending',
            publisher: { login: 'mallory' }, stateCode: 'pending',
            artifact: { projectId: 'pending-hidden', runtimePkg: 'com.example.hidden' },
            versions: [{ id: 'hidden-v1', version: '1.0.0', apiVersion: '1.0.0', stateCode: 'pending' }]
        });
        var resolvedDotted = await lib.resolveMarketPackage('yyswys-yjyj', 'com.operit.servicecard');
        equal(resolvedDotted.id, 'package-com-operit-servicecard-artifact-1-0-0', '按运行时包 id 的点写法解析市场条目');
        var resolvedHyphen = await lib.resolveMarketPackage('yyswys-yjyj', 'com-operit-servicecard');
        equal(resolvedHyphen.id, resolvedDotted.id, '连字符项目 id 与点写法解析到同一个市场条目');
        var resolvedChinese = await lib.resolveMarketPackage('yyswys-yjyj', '服务卡片');
        equal(resolvedChinese.id, resolvedDotted.id, '带作者时可以用中文标题解析');
        var resolvedBareTitle = await lib.resolveMarketPackage(null, '服务卡片');
        equal(resolvedBareTitle.id, resolvedDotted.id, '不带作者时唯一中文标题可以解析');
        var resolvedBareDotted = await lib.resolveMarketPackage(null, 'com.operit.servicecard');
        equal(resolvedBareDotted.id, resolvedDotted.id, '不带作者时点写法 id 可以解析');
        var resolvedBareHyphen = await lib.resolveMarketPackage(null, 'com-operit-servicecard');
        equal(resolvedBareHyphen.id, resolvedDotted.id, '不带作者时连字符 id 可以解析');
        var resolvedBareEntryId = await lib.resolveMarketPackage(null, 'package-com-operit-servicecard-artifact-1-0-0');
        equal(resolvedBareEntryId.id, resolvedDotted.id, '不带作者时完整市场条目 id 可以解析');
        var ambiguousError = '';
        try { await lib.resolveMarketPackage(null, '重复标题插件'); } catch (error) { ambiguousError = messageOf(error); }
        ok(ambiguousError.indexOf('multiple packages match') >= 0 && ambiguousError.indexOf('@alice') >= 0 && ambiguousError.indexOf('@bob') >= 0, '无作者查询命中多个同名标题时拒绝安装并列出候选', ambiguousError);
        var resolvedByAuthorTitle = await lib.resolveMarketPackage('alice', '重复标题插件');
        equal(resolvedByAuthorTitle.id, 'title-alpha', '带作者时同名标题按作者唯一解析');
        var missingBare = '';
        try { await lib.resolveMarketPackage(null, '不存在的包'); } catch (error) { missingBare = messageOf(error); }
        ok(missingBare.indexOf('package not found in the Operit market: 不存在的包') >= 0, '不带作者查询不到时给出包含包名的错误', missingBare);
        var searchByTitle = await lib.searchMarket('Search Unique');
        equal(searchByTitle.length, 1, 'search 按标题搜索');
        equal(searchByTitle[0].id, 'search-unique', 'search 按标题命中的条目正确');
        var searchByDescription = await lib.searchMarket('独特描述');
        equal(searchByDescription.length, 1, 'search 按描述搜索');
        equal(searchByDescription[0].id, 'search-unique', 'search 描述命中的条目正确');
        var searchByDetail = await lib.searchMarket('zebra');
        equal(searchByDetail.length, 1, 'search 按详情介绍搜索');
        equal(searchByDetail[0].id, 'search-unique', 'search 详情命中的条目正确');
        var searchByAuthor = await lib.searchMarket('carol');
        equal(searchByAuthor.length, 1, 'search 按作者搜索');
        equal(searchByAuthor[0].id, 'search-unique', 'search 作者命中的条目正确');
        var searchByChineseTitle = await lib.searchMarket('独特插件');
        equal(searchByChineseTitle.length, 1, 'search 支持中文包标题的部分匹配');
        var searchByIdentifier = await lib.searchMarket('com.example.search.unique');
        equal(searchByIdentifier.length, 1, 'search 支持点写法包标识');
        var searchByMarketAuthor = await lib.searchMarket('yyswys-yjyj');
        equal(searchByMarketAuthor.length, 1, 'search 按市场作者 login 搜索');
        equal(searchByMarketAuthor[0].title, '服务卡片', 'search 按作者命中的中文包正确');
        var searchMultiWord = await lib.searchMarket('Search zebra');
        equal(searchMultiWord.length, 1, 'search 多个词要求全部命中（可跨标题与详情）');
        var searchMultiChinese = await lib.searchMarket('重复 标题');
        equal(searchMultiChinese.length, 2, 'search 多个中文词要求全部命中');
        var searchPending = await lib.searchMarket('needle');
        equal(searchPending.length, 0, 'search 不返回未批准（pending）条目');
        var searchNone = await lib.searchMarket('nothing-matches-xyz');
        equal(searchNone.length, 0, 'search 无结果返回空数组');
        var searchLimited = await lib.searchMarket('重复标题插件', { limit: 1 });
        equal(searchLimited.length, 1, 'searchMarket 支持 limit');
        var searchAllDuplicates = await lib.searchMarket('重复标题插件');
        equal(searchAllDuplicates.length, 2, 'search 同名标题返回所有匹配条目');
        // 31. publish：新建条目、上传 GitHub Forge、更新版本、替换同名资产与 patch
        var pubProj = path.join(TMP, 'publish-project');
        fs.mkdirSync(path.join(pubProj, 'opmbuild'), { recursive: true });
        var pubManifest = {
            schema_version: 1, api_version: '2.0.1', toolpkg_id: 'com.serveryyswys.cli_demo', version: '0.2.0',
            author: ['alice'], main: 'dist/main.js', display_name: { zh: 'CLI 演示', en: 'CLI Demo', default: 'CLI Demo' },
            description: { zh: '中文简介', en: 'CLI demo description', default: 'CLI demo description' }
        };
        function writePubManifest() { fs.writeFileSync(path.join(pubProj, 'manifest.json'), JSON.stringify(pubManifest, null, 2)); }
        writePubManifest();
        var artifactA = zipOf(pubManifest, { 'dist/main.js': "module.exports = { version: '0.2.0' };\n" });
        fs.writeFileSync(lib.artifactPath(pubProj, pubManifest), artifactA);
        lib.saveCredentials(makeCredentials(3600));
        var uploadsBefore = mock.uploads.length;
        var publishBefore = mock.publishRequests.length;
        var pub1 = await lib.publishProject({
            projectDir: pubProj, interactive: false,
            overrides: {
                title: 'CLI Demo', description: 'CLI demo description', detail: 'Full detail', categoryId: 'dev_code',
                allowPublicUpdates: false, changelog: 'First release', minAppVer: '2.0.0', maxAppVer: '2.99.99'
            }
        });
        ok(pub1.ok && typeof pub1.entryId === 'string' && pub1.entryId.length > 0, 'publish 首次发布成功并返回 entryId', JSON.stringify(pub1));
        equal(pub1.version, '0.2.0', 'publish 从 manifest 读取 version');
        ok(mock.forge !== null && mock.forge.name === 'OperitForge', 'publish 首次需要时创建 OperitForge 公开仓库');
        equal(mock.uploads.length, uploadsBefore + 1, 'publish 上传一次资产');
        var up1 = mock.uploads[mock.uploads.length - 1];
        equal(up1.name, 'com-serveryyswys-cli-demo-v0.2.0.toolpkg', '上传资产名为 normalized-runtime-v版本.toolpkg');
        ok(up1.bytes.equals(artifactA), '上传字节与 opmbuild 产物一致');
        equal(up1.headers.authorization, 'Bearer gho_secret_token_value', '上传带 GitHub Bearer');
        equal(up1.headers['content-type'], 'application/zip/octet-stream', '上传 Content-Type 为 zip octet-stream');
        equal(mock.releases.length, 1, '首次发布新建一个 Release');
        var rel1 = mock.releases[0];
        equal(rel1.tag_name, 'package-com-serveryyswys-cli-demo-v0.2.0', 'Release tag 符合 OperitForge 约定');
        equal(rel1.name, 'CLI Demo v0.2.0', 'Release 标题含名称与版本');
        ok(rel1.body.indexOf('Runtime package ID: com.serveryyswys.cli_demo') >= 0, 'Release 正文含 runtime package id');
        ok(rel1.body.indexOf('ToolPkg API version: 2.0.1') >= 0, 'Release 正文含 ToolPkg API 版本');
        equal(rel1.assets.length, 1, 'Release 含一个资产');
        equal(rel1.assets[0].name, up1.name, 'Release 资产名正确');
        equal(mock.publishRequests.length, publishBefore + 1, '首次发布调用一次市场 publish');
        var pr1 = mock.publishRequests[mock.publishRequests.length - 1];
        equal(pr1.type, 'package', '市场请求 type=package');
        equal(pr1.title, 'CLI Demo', '市场请求 title');
        equal(pr1.description, 'CLI demo description', '市场请求 description');
        equal(pr1.detail, 'Full detail', '市场请求 detail');
        equal(pr1.categoryId, 'dev_code', '市场请求 categoryId');
        equal(pr1.allowPublicUpdates, false, '市场请求 allowPublicUpdates');
        equal(pr1.version.version, '0.2.0', '市场请求 version');
        equal(pr1.version.apiVersion, '2.0.1', '市场请求 apiVersion');
        equal(pr1.version.formatVer, 'toolpkg_v2', '市场请求 formatVer');
        equal(pr1.version.minAppVer, '2.0.0', '市场请求 minAppVer');
        equal(pr1.version.maxAppVer, '2.99.99', '市场请求 maxAppVer');
        equal(pr1.version.changelog, 'First release', '市场请求 changelog');
        equal(pr1.version.projectId, 'com-serveryyswys-cli-demo', '市场请求 projectId 归一化');
        equal(pr1.version.runtimePackageId, 'com.serveryyswys.cli_demo', '市场请求 runtimePackageId 为 toolpkg_id');
        equal(pr1.asset.kind, 'github_release_asset', '市场请求 asset.kind');
        equal(pr1.asset.url, base + '/assets/' + encodeURIComponent(up1.name), '市场请求 asset.url 为上传返回的下载地址');
        equal(pr1.asset.ghOwner, 'alice', '市场请求 asset.ghOwner');
        equal(pr1.asset.ghRepo, 'OperitForge', '市场请求 asset.ghRepo');
        equal(pr1.asset.ghReleaseTag, rel1.tag_name, '市场请求 asset.ghReleaseTag');
        equal(pr1.asset.assetName, up1.name, '市场请求 asset.assetName');
        equal(pr1.asset.sha256, lib.sha256Hex(artifactA), '市场请求 asset.sha256 与上传字节一致');
        var state1 = lib.readLocalState(pubProj);
        equal(state1.entryId, pub1.entryId, '本地 state 记录 entryId');
        ok(state1.lastPublished !== undefined && state1.lastPublished.title === 'CLI Demo' && state1.lastPublished.version === '0.2.0', '本地 state 记录上次发行版快照');
        equal(state1.lastPublished.versionId, pub1.versionId, '上次发行版快照含 versionId');
        equal(state1.lastPublished.allowPublicUpdates, false, '上次发行版快照含 allowPublicUpdates');
        equal(state1.draft, undefined, '成功发布后清掉本地草稿');
        ok(fs.existsSync(path.join(pubProj, '.opm', 'state.json')), '本地状态位于 .opm/state.json');
        equal(mock.myDetails[pub1.entryId].versions.length, 1, 'mock 市场条目有一个版本');

        pubManifest.version = '0.3.0';
        writePubManifest();
        var artifactB = zipOf(pubManifest, { 'dist/main.js': "module.exports = { version: '0.3.0' };\n" });
        fs.writeFileSync(lib.artifactPath(pubProj, pubManifest), artifactB);
        var versionsBefore = mock.versionRequests.length;
        var pub2 = await lib.publishProject({ projectDir: pubProj, interactive: false, overrides: { changelog: 'Second release' } });
        ok(pub2.ok && pub2.entryId === pub1.entryId, 'publish 新版本复用已有 entryId');
        equal(pub2.version, '0.3.0', 'publish 新版本使用新 manifest.version');
        equal(mock.versionRequests.length, versionsBefore + 1, '已有条目发布新版本调用 versions 接口');
        var vr1 = mock.versionRequests[mock.versionRequests.length - 1];
        equal(vr1.id, pub1.entryId, 'versions 请求发往已有条目');
        equal(vr1.body.version.version, '0.3.0', 'versions 请求 version.version');
        equal(vr1.body.version.changelog, 'Second release', 'versions 请求 changelog');
        equal(vr1.body.asset.assetName, 'com-serveryyswys-cli-demo-v0.3.0.toolpkg', '新版本资产名');
        equal(vr1.body.entry, undefined, '元数据未变化时不发 entry patch');
        equal(mock.releases.length, 2, '新版本新建 Release');
        equal(mock.releases[1].tag_name, 'package-com-serveryyswys-cli-demo-v0.3.0', '新版本 Release tag');
        equal(mock.myDetails[pub1.entryId].versions.length, 2, 'mock 市场条目有两个版本');
        var state2 = lib.readLocalState(pubProj);
        equal(state2.lastPublished.version, '0.3.0', '本地快照更新到新版本');
        equal(state2.lastPublished.title, 'CLI Demo', '新版本未改 title 时沿用上次快照');

        var artifactB2 = zipOf(pubManifest, { 'dist/main.js': "module.exports = { version: '0.3.0', rebuilt: true };\n" });
        fs.writeFileSync(lib.artifactPath(pubProj, pubManifest), artifactB2);
        var deletedBefore = mock.deletedAssets.length;
        var uploadsBefore2 = mock.uploads.length;
        var versionsBefore2 = mock.versionRequests.length;
        var pub3 = await lib.publishProject({ projectDir: pubProj, interactive: false, overrides: { title: 'CLI Demo Renamed', changelog: 'Rebuild' } });
        ok(pub3.ok, '同一版本重建后再次 publish 成功');
        equal(mock.deletedAssets.length, deletedBefore + 1, '同一 Release 已有同名资产时先 DELETE');
        equal(mock.uploads.length, uploadsBefore2 + 1, '替换资产时重新上传一次');
        ok(mock.uploads[mock.uploads.length - 1].bytes.equals(artifactB2), '替换后的上传字节是新产物');
        equal(mock.releases[1].assets.length, 1, 'Release 只保留一个同名资产');
        equal(mock.releases[1].name, 'CLI Demo Renamed v0.3.0', '重建时 PATCH Release 名称');
        equal(mock.versionRequests.length, versionsBefore2 + 1, '同一版本重建也发布一次市场版本');
        var vr2 = mock.versionRequests[mock.versionRequests.length - 1];
        ok(vr2.body.entry !== undefined && vr2.body.entry.title === 'CLI Demo Renamed', '元数据变化时 versions 请求带 entry patch');
        equal(vr2.body.entry.description, undefined, '未变化的元数据不进 patch');
        equal(mock.myDetails[pub1.entryId].title, 'CLI Demo Renamed', 'mock 市场条目已应用 patch');
        equal(lib.readLocalState(pubProj).lastPublished.title, 'CLI Demo Renamed', '本地快照更新修改后的标题');
        // 32. publish --local 草稿：不登录、不联网上传，下一次发布使用草稿作为默认值
        var uploadsBeforeLocal = mock.uploads.length;
        var versionsBeforeLocal = mock.versionRequests.length;
        lib.clearCredentials();
        var localOutcome = await lib.publishProject({
            projectDir: pubProj, local: true, interactive: false,
            overrides: {
                title: 'CLI Demo Draft', description: 'Draft description', detail: 'Draft detail', categoryId: 'automation_workflow',
                allowPublicUpdates: true, changelog: 'Draft change', minAppVer: '2.0.0', maxAppVer: '2.99.99'
            }
        });
        ok(localOutcome.ok && localOutcome.savedDraft === true, 'publish --local 保存草稿并返回 savedDraft');
        equal(mock.uploads.length, uploadsBeforeLocal, 'publish --local 不上传资产');
        equal(mock.versionRequests.length, versionsBeforeLocal, 'publish --local 不发布市场版本');
        var stateDraft = lib.readLocalState(pubProj);
        ok(stateDraft.draft !== undefined && stateDraft.draft.title === 'CLI Demo Draft', 'state.draft 保存草稿标题');
        equal(stateDraft.draft.categoryId, 'automation_workflow', '草稿保存分类');
        equal(stateDraft.draft.changelog, 'Draft change', '草稿保存 changelog');
        ok(typeof stateDraft.draft.savedAt === 'string' && stateDraft.draft.savedAt.length > 0, '草稿带 savedAt');
        equal(stateDraft.lastPublished.title, 'CLI Demo Renamed', '保存草稿不覆盖上次发行版快照');
        equal(stateDraft.lastPublished.version, '0.3.0', '保存草稿不改上次发行版本');

        lib.saveCredentials(makeCredentials(3600));
        pubManifest.version = '0.4.0';
        writePubManifest();
        var artifactC = zipOf(pubManifest, { 'dist/main.js': "module.exports = { version: '0.4.0' };\n" });
        fs.writeFileSync(lib.artifactPath(pubProj, pubManifest), artifactC);
        var versionsBeforeDraftPublish = mock.versionRequests.length;
        var pub4 = await lib.publishProject({ projectDir: pubProj, interactive: false });
        ok(pub4.ok, '草稿存在时下一次 publish 成功');
        equal(pub4.fields.title, 'CLI Demo Draft', '下一次 publish 用本地草稿 title 作为默认值');
        equal(pub4.fields.description, 'Draft description', '下一次 publish 用本地草稿 description');
        equal(pub4.fields.categoryId, 'automation_workflow', '下一次 publish 用本地草稿 categoryId');
        equal(pub4.fields.allowPublicUpdates, true, '下一次 publish 用本地草稿 allowPublicUpdates');
        equal(mock.versionRequests.length, versionsBeforeDraftPublish + 1, '草稿发布调用一次市场 versions');
        var vr3 = mock.versionRequests[mock.versionRequests.length - 1];
        equal(vr3.body.version.version, '0.4.0', '草稿发布使用当前 manifest.version');
        equal(vr3.body.version.changelog, 'Draft change', '草稿发布使用草稿 changelog');
        ok(vr3.body.entry !== undefined && vr3.body.entry.title === 'CLI Demo Draft' && vr3.body.entry.categoryId === 'automation_workflow' && vr3.body.entry.allowPublicUpdates === true, '草稿相对已发布元数据的差异进入 patch');
        var state4 = lib.readLocalState(pubProj);
        equal(state4.draft, undefined, '草稿发布成功后清除 draft');
        equal(state4.lastPublished.version, '0.4.0', '快照更新为草稿发布后的版本');
        equal(state4.lastPublished.title, 'CLI Demo Draft', '快照记录草稿发布后的标题');
        var lastVersionId = state4.lastPublished.versionId;
        var lastAssetName = state4.lastPublished.assetName;
        // 33. editpackage：在线 PATCH 只改元数据，不改变已发布版本与资产；--local 存草稿
        var patchesBeforeEdit = mock.patchRequests.length;
        var editOutcome = await lib.editPackage({
            projectDir: pubProj, interactive: false,
            overrides: { title: 'Edited Online', description: 'Edited desc', detail: 'Edited detail', categoryId: 'other', allowPublicUpdates: false }
        });
        ok(editOutcome.ok && editOutcome.entryId === pub1.entryId, 'editpackage 在线修改成功');
        equal(mock.patchRequests.length, patchesBeforeEdit + 1, 'editpackage 在线调用一次 PATCH');
        var ep1 = mock.patchRequests[mock.patchRequests.length - 1];
        equal(ep1.id, pub1.entryId, 'PATCH 发往本包条目');
        equal(ep1.body.title, 'Edited Online', 'PATCH title');
        equal(ep1.body.description, 'Edited desc', 'PATCH description');
        equal(ep1.body.detail, 'Edited detail', 'PATCH detail');
        equal(ep1.body.categoryId, 'other', 'PATCH categoryId');
        equal(ep1.body.allowPublicUpdates, false, 'PATCH allowPublicUpdates');
        equal(Object.keys(ep1.body).length, 5, 'PATCH 只包含 5 个可编辑字段');
        var state5 = lib.readLocalState(pubProj);
        equal(state5.lastPublished.title, 'Edited Online', '在线编辑更新本地快照标题');
        equal(state5.lastPublished.version, '0.4.0', '在线编辑不改已发布版本');
        equal(state5.lastPublished.versionId, lastVersionId, '在线编辑不改 versionId');
        equal(state5.lastPublished.assetName, lastAssetName, '在线编辑不改资产名');
        equal(state5.draft, undefined, '在线编辑成功后无草稿');
        equal(mock.myDetails[pub1.entryId].versions.length, 4, '在线编辑不产生市场新版本');

        var patchesBeforeLocalEdit = mock.patchRequests.length;
        lib.clearCredentials();
        var editLocal = await lib.editPackage({
            projectDir: pubProj, local: true, interactive: false,
            overrides: { title: 'Edited Local', description: 'Local desc', detail: 'Local detail', categoryId: 'dev_code', allowPublicUpdates: true }
        });
        ok(editLocal.ok && editLocal.savedDraft === true, 'editpackage --local 未登录也能保存草稿');
        equal(mock.patchRequests.length, patchesBeforeLocalEdit, 'editpackage --local 不发 PATCH');
        var state6 = lib.readLocalState(pubProj);
        ok(state6.draft !== undefined && state6.draft.title === 'Edited Local' && state6.draft.categoryId === 'dev_code', 'editpackage --local 把元数据写入 state.draft');
        equal(state6.draft.version, undefined, 'editpackage 草稿不写不可编辑的 version');
        equal(state6.draft.changelog, undefined, 'editpackage 草稿不写 publish 专属字段');
        equal(state6.lastPublished.title, 'Edited Online', 'editpackage --local 不覆盖上次发行版');
        lib.saveCredentials(makeCredentials(3600));
        // 33b. publish.md / description.md 作为市场介绍，优先级高于 manifest 与本地草稿，低于命令行 overrides
        var introProj = path.join(TMP, 'intro-project');
        fs.mkdirSync(path.join(introProj, 'opmbuild'), { recursive: true });
        var introManifest = { schema_version: 1, api_version: '2.0.1', toolpkg_id: 'com.example.intro', version: '1.0.0', author: ['alice'], main: 'main.js', display_name: 'Intro Package', description: 'Manifest description' };
        fs.writeFileSync(path.join(introProj, 'manifest.json'), JSON.stringify(introManifest, null, 2));
        fs.writeFileSync(lib.artifactPath(introProj, introManifest), 'placeholder');
        fs.writeFileSync(path.join(introProj, 'description.md'), '  Description from description.md\nsecond line  \n');
        fs.writeFileSync(path.join(introProj, 'publish.md'), '# Publish intro\n\nFull market detail from publish.md.\n');
        var introFiles = lib.readMarketIntroFiles(introProj);
        equal(introFiles.description, 'Description from description.md\nsecond line', 'readMarketIntroFiles 读取 description.md 并 trim');
        equal(introFiles.detail, '# Publish intro\n\nFull market detail from publish.md.', 'readMarketIntroFiles 读取 publish.md 并 trim');
        var intro1 = await lib.publishProject({ projectDir: introProj, local: true, interactive: false });
        ok(intro1.ok && intro1.savedDraft === true, 'publish --local 在有介绍文件时可保存草稿');
        equal(intro1.fields.description, introFiles.description, 'publish 优先使用 description.md 作为简介');
        equal(intro1.fields.detail, introFiles.detail, 'publish 优先使用 publish.md 作为详细介绍');
        var introState = lib.readLocalState(introProj);
        introState.draft.description = 'stale draft description';
        introState.draft.detail = 'stale draft detail';
        lib.writeLocalState(introProj, introState);
        var intro2 = await lib.publishProject({ projectDir: introProj, local: true, interactive: false });
        equal(intro2.fields.description, introFiles.description, 'publish.md/description.md 覆盖 .opm 草稿中的旧简介');
        equal(intro2.fields.detail, introFiles.detail, 'publish.md/description.md 覆盖 .opm 草稿中的旧详情');
        var intro3 = await lib.publishProject({ projectDir: introProj, local: true, interactive: false, overrides: { description: 'CLI description', detail: 'CLI detail' } });
        equal(intro3.fields.description, 'CLI description', 'publish 命令行 overrides 仍高于介绍文件');
        equal(intro3.fields.detail, 'CLI detail', 'publish 命令行 overrides detail 仍高于介绍文件');
        var introEdit = await lib.editPackage({ projectDir: introProj, local: true, interactive: false });
        ok(introEdit.ok && introEdit.savedDraft === true, 'editpackage --local 在有介绍文件时可保存草稿');
        equal(introEdit.fields.description, introFiles.description, 'editpackage 优先使用 description.md 作为简介');
        equal(introEdit.fields.detail, introFiles.detail, 'editpackage 优先使用 publish.md 作为详细介绍');
        fs.rmSync(introProj, { recursive: true, force: true });

        // 34. unpublish：缺少 --yes 拒绝；--yes 下架并记录 withdrawn；之后 edit 找不到
        var deletesBefore = mock.deletes.length;
        var unpubRefused = '';
        try { await lib.unpublishProject({ projectDir: pubProj, interactive: false }); }
        catch (error) { unpubRefused = messageOf(error); }
        ok(unpubRefused.indexOf('refusing to unpublish without --yes or an interactive terminal') >= 0, 'unpublish 非交互且无 --yes 时拒绝', unpubRefused);
        equal(mock.deletes.length, deletesBefore, '被拒绝的 unpublish 不发 DELETE');
        equal(lib.readLocalState(pubProj).lastPublished.withdrawn, false, '被拒绝的 unpublish 不改状态');
        var unpub = await lib.unpublishProject({ projectDir: pubProj, yes: true });
        ok(unpub.ok && unpub.entryId === pub1.entryId, 'unpublish --yes 成功');
        equal(mock.deletes.length, deletesBefore + 1, 'unpublish 调用一次 DELETE');
        equal(mock.deletes[mock.deletes.length - 1].id, pub1.entryId, 'DELETE 发往本包条目');
        equal(mock.myDetails[pub1.entryId].stateCode, 'withdrawn', 'mock 市场条目变为 withdrawn');
        var state7 = lib.readLocalState(pubProj);
        equal(state7.lastPublished.withdrawn, true, '本地快照记录已下架');
        equal(state7.entryId, pub1.entryId, '下架后仍保留 entryId');
        var afterWithdrawEdit = '';
        try { await lib.editPackage({ projectDir: pubProj, interactive: false }); }
        catch (error) { afterWithdrawEdit = messageOf(error); }
        ok(afterWithdrawEdit.length > 0, '下架后 editpackage 报找不到条目', afterWithdrawEdit);
        lib.clearCredentials();
        // 35. install/i：按市场作者解析、manifest.author 优先、API 兼容版本、更新与 operit-package.json
        var installProj = path.join(TMP, 'install-project');
        fs.mkdirSync(installProj, { recursive: true });
        var downloadsBefore = mock.downloads.length;
        var inst1 = await lib.installMarketPackage(installProj, '@marketowner/hello', { hostApiVersion: '1.0.1', silent: true });
        equal(inst1.status, 'installed', '首次 install 状态 installed');
        equal(inst1.name, '@devauthor/com.example.hello', '安装名取 manifest.author 优先于市场作者');
        equal(inst1.version, '1.0.0', 'host API 1.0.1 选择 1.0.0');
        equal(inst1.apiVersion, '1.0.0', '安装结果记录 ToolPkg API 版本');
        equal(inst1.path, path.join(installProj, 'node_modules', '@devauthor', 'com.example.hello'), '安装目录为 node_modules/@作者/包id');
        equal(mock.downloads.length, downloadsBefore + 1, 'install 下载一次资产');
        equal(mock.downloads[mock.downloads.length - 1], 'hello-1.0.0.toolpkg', '下载兼容版本对应的资产');
        ok(fs.existsSync(path.join(inst1.path, 'manifest.json')) && fs.existsSync(path.join(inst1.path, 'main.js')) && fs.existsSync(path.join(inst1.path, 'old.txt')), 'install 解包归档文件');
        var genPkg1 = JSON.parse(fs.readFileSync(path.join(inst1.path, 'package.json'), 'utf8'));
        equal(genPkg1.name, '@devauthor/com.example.hello', '生成 package.json 的 name');
        equal(genPkg1.version, '1.0.0', '生成 package.json 的 version');
        equal(genPkg1.private, true, '生成 package.json 为 private');
        equal(genPkg1.main, 'index.js', '生成 package.json 的 main 指向生成的 index.js');
        equal(genPkg1.operit.manifestMain, 'main.js', 'package.json.operit.manifestMain 记录 manifest.main');
        var generatedIndex1 = fs.readFileSync(path.join(inst1.path, 'index.js'), 'utf8');
        ok(generatedIndex1.indexOf("require('./manifest.json')") >= 0 && generatedIndex1.indexOf('manifest.main') >= 0, 'install 生成从 manifest.json 读取 main 的 index.js', generatedIndex1);
        var installRequire = createRequire(path.join(installProj, 'package.json'));
        equal(installRequire('@devauthor/com.example.hello').version, '1.0.0', '外部可裸名引用已安装包并拿到 manifest.main 的导出');
        equal(genPkg1.operit.toolpkgId, 'com.example.hello', 'package.json.operit.toolpkgId');
        equal(genPkg1.operit.apiVersion, '1.0.0', 'package.json.operit.apiVersion');
        equal(genPkg1.operit.marketEntryId, 'hello', 'package.json.operit.marketEntryId');
        equal(genPkg1.operit.marketVersionId, 'hello-v-1', 'package.json.operit.marketVersionId');
        equal(genPkg1.operit.author, 'devauthor', 'package.json.operit.author 为归一化作者 scope');
        ok(!fs.existsSync(path.join(installProj, 'package-lock.json')), 'install 不写 package-lock.json');
        ok(fs.existsSync(lib.operitPackageFilePath(installProj)), 'install 写 operit-package.json');
        var file1 = lib.readOperitPackageFile(installProj);
        equal(file1.schemaVersion, 1, 'operit-package.json schemaVersion=1');
        equal(Object.keys(file1.packages).length, 1, 'operit-package.json 记录一个包');
        var rec1 = file1.packages[inst1.name];
        ok(rec1 !== undefined, 'operit-package.json 以 @作者/包id 为键');
        equal(rec1.author, 'devauthor', '记录归一化作者');
        equal(rec1.marketAuthor, 'marketowner', '记录市场作者');
        equal(rec1.entryId, 'hello', '记录市场 entryId');
        equal(rec1.versionId, 'hello-v-1', '记录市场 versionId');
        equal(rec1.version, '1.0.0', '记录安装版本');
        equal(rec1.apiVersion, '1.0.0', '记录安装 API 版本');
        equal(rec1.assetUrl, base + '/files/hello-1.0.0.toolpkg', '记录资产 URL');
        equal(rec1.sha256, lib.sha256Hex(zip100), '记录资产 SHA-256');

        var downloadsBeforeUpToDate = mock.downloads.length;
        var inst2 = await lib.installMarketPackage(installProj, '@marketowner/hello', { hostApiVersion: '1.0.1', silent: true });
        equal(inst2.status, 'up-to-date', '同版本重复 install 为 up-to-date');
        equal(mock.downloads.length, downloadsBeforeUpToDate, 'up-to-date 不重新下载');

        var inst3 = await lib.installMarketPackage(installProj, '@marketowner/hello', { hostApiVersion: '1.2.0', silent: true });
        equal(inst3.status, 'updated', '云端有更新版本时状态 updated');
        equal(inst3.version, '1.2.0', 'host API 1.2.0 选择 1.2.0');
        equal(inst3.apiVersion, '1.2.0', '更新到 1.2.0 的 API 版本');
        equal(inst3.previousVersion, '1.0.0', 'updated 记录 previousVersion');
        ok(!fs.existsSync(path.join(inst3.path, 'old.txt')), '更新时旧版本多余文件被清掉');
        ok(fs.existsSync(path.join(inst3.path, 'dist', 'main.js')) && fs.existsSync(path.join(inst3.path, 'dist', 'ui', 'hello.ui.js')), '更新解包新版本 dist 文件');
        var genPkg2 = JSON.parse(fs.readFileSync(path.join(inst3.path, 'package.json'), 'utf8'));
        equal(genPkg2.name, '@devauthor/com.example.hello', '归档自带 package.json 不会覆盖生成的 name');
        equal(genPkg2.version, '1.2.0', '生成的 package.json 更新到 1.2.0');
        equal(genPkg2.main, 'index.js', '生成 package.json 的 main 仍指向 index.js');
        equal(genPkg2.operit.manifestMain, 'dist/main.js', 'package.json.operit.manifestMain 随新版本 manifest.main 更新');
        Object.keys(installRequire.cache).forEach(function (key) {
            if (key.indexOf(inst3.path) === 0) delete installRequire.cache[key];
        });
        equal(installRequire('@devauthor/com.example.hello').version, '1.2.0', '更新后裸名引用跟随新 manifest.main');
        equal(genPkg2.operit.apiVersion, '1.2.0', 'package.json.operit.apiVersion 更新');
        equal(genPkg2.operit.marketVersionId, 'hello-v-1.2', 'package.json.operit.marketVersionId 更新');
        equal(Object.keys(lib.readOperitPackageFile(installProj).packages).length, 1, '更新不产生重复包记录');
        equal(lib.readOperitPackageFile(installProj).packages[inst3.name].version, '1.2.0', 'operit-package.json 记录更新版本');
        equal(mock.downloads[mock.downloads.length - 1], 'hello-1.2.0.toolpkg', '更新下载 1.2.0 资产');

        var inst4 = await lib.installMarketPackage(installProj, '@marketowner/hello', { hostApiVersion: '2.0.1', silent: true });
        equal(inst4.status, 'updated', 'host API 2.0.1 时更新到 2.0.1');
        equal(inst4.version, '2.0.1', '2.0.1 版本');
        equal(inst4.apiVersion, '2.0.1', '2.0.1 API 版本');
        equal(inst4.previousVersion, '1.2.0', '2.0.1 更新 previousVersion 为 1.2.0');

        var inst5 = await lib.installMarketPackage(installProj, '@marketowner/hello', { hostApiVersion: '0.9.0', silent: true });
        equal(inst5.status, 'skipped', 'host API 0.9.0 无兼容版本时 skipped');
        ok(typeof inst5.message === 'string' && inst5.message.indexOf('0.9.0') >= 0, 'noCompatible 消息含当前 API 版本', inst5.message);
        equal(lib.readOperitPackageFile(installProj).packages[inst4.name].version, '2.0.1', 'skipped 不改已安装版本');

        var mismatchRes = await lib.installMarketPackage(installProj, '@marketowner/mismatch', { hostApiVersion: '1.0.0', silent: true });
        equal(mismatchRes.status, 'skipped', '市场元数据声明兼容但归档 manifest.api_version 要求更高时 skipped');
        equal(mismatchRes.apiVersion, '1.2.0', '下载后读取归档 manifest 的真实 api_version');
        ok(typeof mismatchRes.message === 'string' && mismatchRes.message.indexOf('1.2.0') >= 0 && mismatchRes.message.indexOf('1.0.0') >= 0, '下载后 API 不兼容消息含要求版本与宿主版本', mismatchRes.message);
        ok(!fs.existsSync(path.join(installProj, 'node_modules', '@devauthor', 'com-test-mismatch')), '下载后 API 不兼容不安装目录');
        ok(Object.values(lib.readOperitPackageFile(installProj).packages).every(function (item) { return item.toolpkgId !== 'com.test.mismatch'; }), '下载后 API 不兼容不写 operit-package.json');

        var checksumError = '';
        try { await lib.installMarketPackage(installProj, '@marketowner/badhash', { hostApiVersion: '2.0.1', silent: true }); }
        catch (error) { checksumError = messageOf(error); }
        ok(checksumError.indexOf('downloaded package checksum mismatch') >= 0, '资产 SHA-256 不匹配时报错', checksumError);
        ok(!fs.existsSync(path.join(installProj, 'node_modules', '@devauthor', 'com-test-badhash')), '校验和失败不安装目录');
        ok(Object.values(lib.readOperitPackageFile(installProj).packages).every(function (item) { return item.toolpkgId !== 'com.test.badhash'; }), '校验和失败不写 operit-package.json');

        var zipNoAuthor = zipOf(
            { schema_version: 1, api_version: '1.0.0', toolpkg_id: 'com.example.noauthor', version: '1.0.0', main: 'main.js', display_name: 'NoAuthor' },
            { 'main.js': 'module.exports = {};\n' }
        );
        mock.files['noauthor.toolpkg'] = zipNoAuthor;
        mock.staticEntries.push({
            type: 'package', id: 'noauthor', title: 'NoAuthor', publisher: { login: 'MarketOwner' }, author: { login: 'MarketOwner' }, stateCode: 'approved',
            artifact: { projectId: 'noauthor', runtimePkg: 'com.example.noauthor' },
            versions: [{ id: 'noauthor-v1', version: '1.0.0', apiVersion: '1.0.0', stateCode: 'approved' }],
            assets: [{ id: 'noauthor-a1', versionId: 'noauthor-v1', kind: 'github_release_asset', url: base + '/files/noauthor.toolpkg', sha256: lib.sha256Hex(zipNoAuthor) }]
        });
        var instNoAuthor = await lib.installMarketPackage(installProj, '@marketowner/noauthor', { hostApiVersion: '1.0.1', silent: true });
        equal(instNoAuthor.status, 'installed', 'manifest 无 author 时仍可安装');
        equal(instNoAuthor.name, '@marketowner/com.example.noauthor', 'manifest 无 author 时用市场作者名作 scope');
        var genPkgNoAuthor = JSON.parse(fs.readFileSync(path.join(instNoAuthor.path, 'package.json'), 'utf8'));
        equal(genPkgNoAuthor.operit.author, 'marketowner', 'fallback 作者归一化为小写');

        var allBefore = mock.downloads.length;
        var allRes = await lib.installAllMarketPackages(installProj, { hostApiVersion: '2.0.1', silent: true });
        equal(allRes.length, 2, 'opm i 无参数时检查 operit-package.json 中全部已安装包');
        ok(allRes.every(function (item) { return item.status === 'up-to-date'; }), 'opm i 逐包与云端比较后均为 up-to-date');
        equal(mock.downloads.length, allBefore, '全部 up-to-date 时不重新下载');

        var envProj = path.join(TMP, 'install-env-project');
        fs.mkdirSync(envProj, { recursive: true });
        process.env.OPERIT_API_VERSION = '1.0.1';
        var instEnv = await lib.installMarketPackage(envProj, '@marketowner/hello', { silent: true });
        delete process.env.OPERIT_API_VERSION;
        equal(instEnv.version, '1.0.0', '默认 host API 版本取 OPERIT_API_VERSION');
        equal(instEnv.apiVersion, '1.0.0', '环境变量 host API 1.0.1 选择 1.0.0');

        var bareSpec = lib.parseInstallSpec(' 服务卡片 ');
        equal(bareSpec.author, null, 'parseInstallSpec 接受不带作者的包名');
        equal(bareSpec.packageName, '服务卡片', '裸包名保留中文标题并去掉两端空白');
        var spacedSpec = lib.parseInstallSpec('ToolpkgDev IDE');
        equal(spacedSpec.packageName, 'ToolpkgDev IDE', '裸包名可以是带空格的标题');
        var qualifiedSpec = lib.parseInstallSpec('@marketowner/com.operit.servicecard');
        equal(qualifiedSpec.author, 'marketowner', 'parseInstallSpec 保留 @作者');
        equal(qualifiedSpec.packageName, 'com.operit.servicecard', 'parseInstallSpec 保留点写法包名');
        var badSpecError = '';
        try { lib.parseInstallSpec('@marketowner'); } catch (error) { badSpecError = messageOf(error); }
        ok(badSpecError.indexOf('package spec must look like @author/package or a package name: @marketowner') >= 0, 'parseInstallSpec 拒绝缺少包名的 @作者 写法', badSpecError);
        var pathSpecError = '';
        try { lib.parseInstallSpec('some/dir'); } catch (error) { pathSpecError = messageOf(error); }
        ok(pathSpecError.indexOf('package spec must look like') >= 0, 'parseInstallSpec 拒绝路径形式的裸包名', pathSpecError);
        // 36. uninstall 与 CLI install/i/uninstall 接线
        var uninst = lib.uninstallMarketPackage(installProj, '@devauthor/com.example.hello');
        ok(uninst.ok && uninst.removed && uninst.name === '@devauthor/com.example.hello', 'uninstall 移除已安装包');
        ok(!fs.existsSync(path.join(installProj, 'node_modules', '@devauthor', 'com.example.hello')), 'uninstall 删除 node_modules 目录');
        var afterUninstall = lib.readOperitPackageFile(installProj);
        ok(afterUninstall.packages['@devauthor/com.example.hello'] === undefined && Object.keys(afterUninstall.packages).length === 1, 'uninstall 只删除对应 operit-package.json 记录');
        var uninstMissing = lib.uninstallMarketPackage(installProj, '@devauthor/com.example.hello');
        equal(uninstMissing.ok, false, 'uninstall 未安装的包返回 ok=false');
        equal(uninstMissing.removed, false, 'uninstall 未安装的包 removed=false');

        function runCli(args, cwd) {
            return new Promise(function (resolve, reject) {
                var child = childProcess.spawn(process.execPath, [cliPath].concat(args), { cwd: cwd, env: cliEnv });
                var stdout = ''; var stderr = '';
                child.stdout.on('data', function (chunk) { stdout += chunk.toString(); });
                child.stderr.on('data', function (chunk) { stderr += chunk.toString(); });
                child.on('error', reject);
                child.on('close', function (code) { resolve({ status: code, stdout: stdout, stderr: stderr }); });
            });
        }
        var cliProj = path.join(TMP, 'install-cli-project');
        fs.mkdirSync(cliProj, { recursive: true });
        var cliEnv = Object.assign({}, process.env);
        var cliInstall = await runCli(['install', '@marketowner/hello', '--host-api-version', '1.0.1'], cliProj);
        ok(cliInstall.status === 0, 'CLI opm install 退出 0', cliInstall.stderr || cliInstall.stdout);
        ok(fs.existsSync(path.join(cliProj, 'node_modules', '@devauthor', 'com.example.hello', 'manifest.json')), 'CLI install 解包到 node_modules');
        ok(fs.existsSync(path.join(cliProj, 'operit-package.json')), 'CLI install 写 operit-package.json');
        equal(lib.readOperitPackageFile(cliProj).packages['@devauthor/com.example.hello'].version, '1.0.0', 'CLI install --host-api-version 选择 1.0.0');
        var cliAlias = await runCli(['i', '@marketowner/hello', '--host-api-version', '1.2.0'], cliProj);
        ok(cliAlias.status === 0, 'CLI opm i 别名退出 0', cliAlias.stderr || cliAlias.stdout);
        equal(lib.readOperitPackageFile(cliProj).packages['@devauthor/com.example.hello'].version, '1.2.0', 'CLI i 更新到 1.2.0');
        var cliUninstall = await runCli(['uninstall', '@devauthor/com.example.hello'], cliProj);
        ok(cliUninstall.status === 0, 'CLI opm uninstall 退出 0', cliUninstall.stderr || cliUninstall.stdout);
        ok(!fs.existsSync(path.join(cliProj, 'node_modules', '@devauthor', 'com.example.hello')), 'CLI uninstall 删除安装目录');
        equal(Object.keys(lib.readOperitPackageFile(cliProj).packages).length, 0, 'CLI uninstall 清空 operit-package.json 记录');

        var cliBare = await runCli(['i', '服务卡片', '--host-api-version', '1.0.0'], cliProj);
        ok(cliBare.status === 0, 'CLI opm i 支持不带作者的中文标题', cliBare.stderr || cliBare.stdout);
        ok(fs.existsSync(path.join(cliProj, 'node_modules', '@yyswys-yjyj', 'com.operit.servicecard', 'manifest.json')), 'CLI 裸标题安装到 node_modules/@作者/toolpkg_id');
        var scRec = lib.readOperitPackageFile(cliProj).packages['@yyswys-yjyj/com.operit.servicecard'];
        ok(scRec !== undefined, 'CLI 裸标题安装写入 operit-package.json');
        equal(scRec.version, '1.4.1', 'CLI 裸标题安装记录版本');
        equal(scRec.spec, '@yyswys-yjyj/com.operit.servicecard', '裸标题安装后记录稳定的市场作者/运行时 id');
        var cliBareDotted = await runCli(['i', 'com.operit.servicecard', '--host-api-version', '1.0.0'], cliProj);
        ok(cliBareDotted.status === 0 && cliBareDotted.stdout.indexOf('up to date') >= 0, 'CLI opm i 支持不带作者的点写法 id 并识别已是最新', cliBareDotted.stderr || cliBareDotted.stdout);
        var cliAmbiguous = await runCli(['i', '重复标题插件'], cliProj);
        equal(cliAmbiguous.status, 1, 'CLI 裸标题不唯一时拒绝安装');
        ok((cliAmbiguous.stderr || '').indexOf('multiple packages match') >= 0 && (cliAmbiguous.stderr || '').indexOf('@alice') >= 0 && (cliAmbiguous.stderr || '').indexOf('@bob') >= 0, 'CLI 裸标题歧义错误列出候选作者', cliAmbiguous.stderr);
        var cliSearch = await runCli(['search', 'zebra'], cliProj);
        ok(cliSearch.status === 0 && cliSearch.stdout.indexOf('Search Unique 独特插件') >= 0 && cliSearch.stdout.indexOf('@carol') >= 0 && cliSearch.stdout.indexOf('id: search-unique') >= 0, 'CLI opm search 从详情搜索并展示包信息', cliSearch.stdout + cliSearch.stderr);
        var cliSearchNone = await runCli(['search', 'needle'], cliProj);
        ok(cliSearchNone.status === 0 && cliSearchNone.stdout.indexOf('No packages matched') >= 0, 'CLI opm search 无结果时退出 0 并提示', cliSearchNone.stdout + cliSearchNone.stderr);
        var cliSearchLimit = await runCli(['search', '重复标题插件', '--limit', '1'], cliProj);
        ok(cliSearchLimit.status === 0 && cliSearchLimit.stdout.indexOf('Found 1 package(s)') >= 0 && cliSearchLimit.stdout.split('id: ').length === 2, 'CLI opm search --limit 限制结果数量', cliSearchLimit.stdout + cliSearchLimit.stderr);
        var cliSearchBadLimit = await runCli(['search', 'zebra', '--limit', '0'], cliProj);
        equal(cliSearchBadLimit.status, 1, 'CLI opm search --limit 0 退出 1');
        ok((cliSearchBadLimit.stderr || '').indexOf('positive integer') >= 0, 'CLI opm search --limit 非法时提示正整数', cliSearchBadLimit.stderr);
        var cliSearchNoQuery = await runCli(['search'], cliProj);
        equal(cliSearchNoQuery.status, 1, 'CLI opm search 缺少关键词时退出 1');
        ok((cliSearchNoQuery.stderr || '').indexOf('Usage: opm search') >= 0, 'CLI opm search 缺少关键词时显示用法', cliSearchNoQuery.stderr);
        var cliConflict = await runCli(['publish', pubProj, '--local', '--no-input'], pubProj);
        equal(cliConflict.status, 1, 'CLI publish --local --no-input 冲突退出 1');
        ok((cliConflict.stderr || '').indexOf('--local cannot be combined with --no-input') >= 0, 'CLI publish --local --no-input 报冲突原因', cliConflict.stderr);
        var cliHelp = await runCli(['--help'], cliProj);
        ok(cliHelp.status === 0 && ['login', 'whoami', 'locale', 'publish', 'editpackage', 'unpublish', 'install', 'uninstall', 'search'].every(function (name) { return cliHelp.stdout.indexOf(name) >= 0; }), 'CLI help 列出全部新命令', cliHelp.stdout.slice(0, 800));



    } finally {
        if (server !== null) {
            await new Promise(function (resolve) { server.close(function () { resolve(); }); });
        }
        envKeys.forEach(function (key) {
            if (savedEnv[key] === undefined) delete process.env[key];
            else process.env[key] = savedEnv[key];
        });
    }
};
