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
        equal(genPkg1.main, 'main.js', '生成 package.json 的 main 取 manifest.main');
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
        equal(genPkg2.main, 'dist/main.js', '生成 package.json 使用新版本 main');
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

        var badSpecError = '';
        try { lib.parseInstallSpec('hello'); } catch (error) { badSpecError = messageOf(error); }
        ok(badSpecError.indexOf('package spec must look like @author/package: hello') >= 0, 'parseInstallSpec 拒绝不符合 @作者/包 的 spec', badSpecError);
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

        var cliConflict = await runCli(['publish', pubProj, '--local', '--no-input'], pubProj);
        equal(cliConflict.status, 1, 'CLI publish --local --no-input 冲突退出 1');
        ok((cliConflict.stderr || '').indexOf('--local cannot be combined with --no-input') >= 0, 'CLI publish --local --no-input 报冲突原因', cliConflict.stderr);
        var cliHelp = await runCli(['--help'], cliProj);
        ok(cliHelp.status === 0 && ['login', 'whoami', 'locale', 'publish', 'editpackage', 'unpublish', 'install', 'uninstall'].every(function (name) { return cliHelp.stdout.indexOf(name) >= 0; }), 'CLI help 列出全部新命令', cliHelp.stdout.slice(0, 800));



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
