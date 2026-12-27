# @serveryyswys/opm

把 Operit 插件工程打成 `.toolpkg` 的构建器，也提供 Operit 市场的登录、发布、编辑、下架与安装命令。**脱离 Operit 生态** —— 在普通的 Node 环境、
普通的编辑器里就能用，不依赖 Operit 运行时，也不依赖 AI 编程环境。

## 安装

```bash
npm i -D @serveryyswys/opm @serveryyswys/node.operit
```

两个都要装：`opm` 是构建器本身，`node.operit` 提供 `BUILTINS.json` 契约表 ——
重写规则的**唯一真源**，opm 不自带副本（副本一定会过期，而过期的契约会把构建带偏）。

## 用法

### 用内置模板起步：opm init

```bash
opm init                      # 在当前目录交互式提问（终端里）
opm init ./my-plugin          # 指定目录
opm init --tui                # 全屏 TUI 表单：方向键/Tab 切换，长输入横向滚动，Enter 提交，Esc 取消
opm init --no-input           # 不提问，用默认值（--yes 等价）
opm init --no-install         # 只写文件，不跑 npm install
opm init --name my-plugin --id com.example.my_plugin --display-name "My Plugin" --author "Alice"
opm init --description "My plugin" --version 0.2.0 --api-version 1.0.0 --logo ./assets/icon.svg --license MIT
opm init --manifest-fields extra-manifest.json
opm init --overwrite          # 用模板覆盖已存在的文件和 package.json
opm init --verbose            # 打印模板与替换值等 notes
```

`opm init` 从内置的 hello 示例模板生成一个可构建的 TypeScript ToolPkg 工程（`templates/hello`，随 npm 包一起发布）：
写入 `manifest.json`、`src/main.ts`、`src/ui/hello.ui.ts`、`tsconfig.json`、`types/<sdk>` 类型声明、`README.md` 等。

类型声明按 `api_version` 从包根 `types/` 复制，不随模板复制：

| `api_version` | 类型目录 | 说明 |
| --- | --- | --- |
| `1.0.0`、`1.0.1`、`1.1.0`、`1.2.0` | `v100+` | Operit 1 的单一合并手写声明（上游 `examples/types`，新增 API 用 `@since` 标注） |
| `2.0.0` | `v200` | Operit 2 的 ToolPkg API 2.0.0 声明快照 |
| `2.0.1` | `v201` | Operit 2 的 ToolPkg API 2.0.1 声明快照 |

这些目录只用于 `tsc` 类型检查，不是运行时依赖。`api_version` 必须命中上表，否则 init 报 `no built-in types SDK for ToolPkg API version ...`。`v100+` 不是 Operit 2 的 `plugins/types/v100` 兼容声明。
复制时替换：`com.serveryyswys.hello_toolpkg` → toolpkg_id，`operit-plugin-example` → 包名，
模板里的显示名 → 显示名。`manifest.json` / `package.json` 用 JSON 解析后改字段；TS 源码只对字符串字面量里的显示名转义。

默认交互式：在终端里依次询问包名、toolpkg_id、显示名、作者、license、description、version、api_version、logo，
最后问其余 manifest 字段的 JSON（回车接受方括号里的默认值）。`--tui` 打开全屏表单；
非 TTY（管道/CI）自动用默认值并给出提示。`--no-input` / `--yes` 跳过提问。

init 可写的 manifest 字段（`schema_version` 固定为 1，`main` 固定为模板的 `dist/main.js`）：

| 命令行 | manifest.json | package.json | 说明 |
| --- | --- | --- | --- |
| `--name <pkg>` | 不写 | `name` | 包名；不影响产物名（产物名由 manifest 的 `toolpkg_id` 和 `version` 决定） |
| `--id <toolpkg-id>` | `toolpkg_id` | 不写 | 必填；字母、数字、`_`、`.`、`-` |
| `--display-name <name>` | `display_name` | 不写 | 写入 `zh` / `en` / `default` |
| `--author <name>` | `author`（单元素数组） | `author`（字符串） | 留空则两处都不写；设置 license 时必填 |
| `--license <id 或 alias>` | 不写 | `license` | 可选；接受内置目录中的 SPDX 标识或别名，写规范 id；下载许可证正文写入 `LICENSE`，并在 `src/main.ts` 顶部加 SPDX 版权头 |
| `--description <text>` | `description` | `description` | 写入 `zh` / `en` / `default`；留空则两处都不写 |
| `--version <semver>` | `version` | `version` | 默认取模板的 0.1.0 |
| `--api-version <semver>` | `api_version` | 不写 | 必须是内置 types SDK 覆盖的版本：`1.0.0`、`1.0.1`、`1.1.0`、`1.2.0`、`2.0.0`、`2.0.1`；默认取模板的 1.0.0，并决定复制 `types/` 下哪个目录 |
| `--logo <file>` | `logo` | 不写 | 可选；接受 SVG/PNG/JPEG/WebP 文件路径；init 把文件登记进 `resources`（工程外的文件复制到 `assets/`），并把 `manifest.logo` 写成对应 resource key |
| `--manifest-fields <file>` | 其余顶层字段 | 不写 | JSON 对象文件，路径相对当前目录；交互模式下也可以直接编辑这段 JSON |

`--manifest-fields` 接受的键：`subpackages`、`resources`、`wasm_modules`、`workflow_templates`、
`workspace_templates`、`requires`、`public_api`（后两项在 manifest 顶层；`public_api` 是字符串，
其余是数组）。它们会原样写进 `manifest.json`，其他顶层键会被拒绝。
`resources` 的 `path` 指向的文件仍要在构建前放进工程，构建时 opm 会按 manifest 收集资源。

`--license` 的目录（`src/lib/license.ts` 的 `LICENSE_SOURCES`）内置了规范 SPDX id 与常见别名到权威正文来源的映射：

| SPDX id | 正文来源 |
| --- | --- |
| `MIT` | `https://spdx.org/licenses/MIT.txt` |
| `Apache-2.0` | `https://www.apache.org/licenses/LICENSE-2.0.txt` |
| `BSD-2-Clause`、`BSD-3-Clause`、`ISC`、`Zlib` | `https://spdx.org/licenses/<id>.txt` |
| `MPL-2.0` | `https://www.mozilla.org/media/MPL/2.0/index.txt` |
| `Unlicense` | `https://unlicense.org/UNLICENSE` |
| `GPL-2.0-only`、`GPL-2.0-or-later` | `https://www.gnu.org/licenses/gpl-2.0.txt` |
| `GPL-3.0-only`、`GPL-3.0-or-later` | `https://www.gnu.org/licenses/gpl-3.0.txt` |
| `LGPL-2.1-only`、`LGPL-2.1-or-later` | `https://www.gnu.org/licenses/lgpl-2.1.txt` |
| `LGPL-3.0-only`、`LGPL-3.0-or-later` | `https://www.gnu.org/licenses/lgpl-3.0.txt` |
| `AGPL-3.0-only`、`AGPL-3.0-or-later` | `https://www.gnu.org/licenses/agpl-3.0.txt` |
| `BSL-1.0` | `https://www.boost.org/LICENSE_1_0.txt` |
| `CC0-1.0` | `https://creativecommons.org/publicdomain/zero/1.0/legalcode.txt` |

常见别名（大小写不敏感）会先归一为规范 SPDX id，再用于下载、`package.json.license` 和源码头：例如 `mit` → `MIT`、`apache` / `apache2` → `Apache-2.0`、`gpl3` → `GPL-3.0-only`、`gpl3+` → `GPL-3.0-or-later`、`lgpl3` → `LGPL-3.0-only`、`agpl3` → `AGPL-3.0-only`、`bsd2` / `bsd3`、`mpl2`、`unlicense`、`boost`、`cc0`。目录外的许可证在校验阶段报 `unsupported license ...`。

CLI 下载的是权威来源的许可证纯文本（不是 JSON），把 `<year>`、`<copyright holders>`、`[yyyy]`、`[name of copyright owner]` 等占位符填成当前年份与 author 后写入 `LICENSE`；`src/main.ts` 顶部写入：

```ts
// SPDX-FileCopyrightText: <year> <author>
// SPDX-License-Identifier: <spdx-id>
```

license 非空时 author 必填（`author is required when a license is set`）。下载失败会打印 warning 并继续：`package.json.license` 与源码 SPDX 头仍会写入，但不会写 `LICENSE` 正文；`LICENSE` 已存在且没有 `--overwrite` 时保留原文件。

默认值优先取已有 `package.json` / `manifest.json` 的合法值，否则取目录名（toolpkg_id 为 `com.example.<包名>`），
其余字段取模板的值。

已有文件默认保留，只补缺失的；已有 `package.json` 只补缺失的 scripts 与 devDependencies
（`@serveryyswys/opm`、`@serveryyswys/node.operit`、`typescript`），以及缺失的 `name`、`version`、`description`、`author`、`private`、`license` 等元数据，已有值保留。`--overwrite` 才用模板覆盖。
`scripts.build` 固定写 `opm build`；产物名由 manifest 的 `toolpkg_id` 和 `version` 决定，与 npm 包名和目录名无关。
默认会跑一次 `npm install`；`--no-install` 跳过并在 Next 里提示先 `npm install`。

### 然后构建

两种完全等价：

```bash
opm build                      # 直接调
```

```json
// 工程的 package.json
"scripts": { "build": "opm build" }
```

```bash
npm run build                  # npm 会把 node_modules/.bin/opm 放进 PATH
```

其他命令：

```bash
opm build [项目目录] [--out <名字>] [--out-dir <目录>] [--tsc <路径>] [--skip-compile] [--no-install]
opm verify [项目目录] [--tsc <路径>] [--skip-compile] [--no-install]
opm version [项目目录]
opm help
```

输出是**全英文、单行的结果**：成功一行，失败是 `error:` 加逐条原因。颜色按终端能力自动开关
（`NO_COLOR` / `FORCE_COLOR` / 非 tty / `TERM=dumb`），重定向到文件时不会夹带转义序列。

```
$ opm build
Packed 26 files (208.3 KB) -> D:\pkg\opmbuild\com.example.my_plugin.0.1.0.toolpkg

$ opm verify
Checked 26 files, nothing written
```

失败时长这样（不动手改就一定会以同样的方式失败一次）：

```
$ opm build
error: refusing to pack: the contract marks some bare specifiers planned/unsupported
  main.js -> readline: "readline" is marked planned in the node.operit contract, so the build must fail.
  note: ...
```

`verify` 与 `build` 跑同一条流水线，区别是**完全不落盘**，所以适合放进 CI 当门禁。
它检查：manifest 字段（含 toolpkg_id 是否还是 `com.example.` 占位）、子包入口、
依赖与裸名归宿、资产齐全度，外加一次静态加载模拟（`registerToolPkg` 是否定义、子包 `METADATA`
能否解析、声明的 tool 是否都有对应实现）。模拟只做静态扫描、不执行脚本，所以动态拼出来的
`registerToolPkg` 只会得到一条 `warning:`，不会让 verify 失败。

项目目录默认为当前目录。产物默认落在 `<项目目录>/opmbuild/<toolpkg_id>.<version>.toolpkg`（例如 `com.example.hello_toolpkg.0.1.0.toolpkg`）；`--out <名字>` / `out_name` 可以覆盖这个文件名（不带 `.toolpkg`）。

## 市场命令

下面的发布与安装命令都在 `opmbuild/<toolpkg_id>.<version>.toolpkg` 找包。

### 语言与登录

```bash
opm locale                     # 显示当前语言
opm locale set zh-CN           # en / zh-CN / auto；auto（或 FollowSystem 等别名）跟随系统语言；zh_cn、zh-Hans 等写法会归一化
opm login                      # 通过浏览器完成 Operit 开发者 GitHub 登录
opm whoami                     # 输出当前登录的 GitHub 登录名；未登录时退出 1
```

配置在 `$OPM_HOME/config.json`（`OPM_HOME` 未设置时为 `~/.opm`）。`opm login` 走 Operit 的 GitHub OAuth broker，登录后再换取市场开发者会话。GitHub token 与市场会话一起用 AES-256-GCM 加密写入 `$OPM_HOME/credentials.enc.json`（权限 0600），明文不落盘；主密钥由系统保管：Windows DPAPI（当前用户）、macOS Keychain、Linux `secret-tool`（没有 `secret-tool` 时写 0600 的 `master.key`）。`OPM_MASTER_KEY` 只用于测试或受控 CI。

`publish` / `editpackage` 的交互提示、字段标签、校验错误和 TUI 底栏都会按 `opm locale` 选择的语言显示（当前内置 `en` 与 `zh-CN`）。在支持的 Node 版本上，HTTPS 请求会合并 Node 自带与操作系统的根证书；TLS 或连接失败时错误会带上请求 URL 与底层原因，例如 `request to https://... failed: fetch failed (UNABLE_TO_VERIFY_LEAF_SIGNATURE: ...)`。

### 发布与编辑

```bash
opm publish [目录]             # 交互式填写并发布/更新
opm publish --tui              # 全屏 TUI 表单
opm publish --local            # 只把修改暂存到 .opm/state.json（不上传、不需要登录）
opm editpackage [目录]         # 修改已发布条目的信息
opm editpackage --local
opm unpublish [目录] --yes     # 下架；不加 --yes 时在终端确认
```

- `publish` 读取 manifest 的 `version`，在 `opmbuild/<toolpkg_id>.<version>.toolpkg` 找构建产物；没构建会提示先 `opm build`。交互表单填写 title、description、detail、category、allowPublicUpdates、changelog、minAppVer、maxAppVer；这些字段也能用命令行参数（`--title`、`--description`、`--detail`、`--category`、`--allow-public-updates true|false`、`--changelog`、`--min-app-ver`、`--max-app-ver`）给出。`--no-input` 用默认值/已给参数，适合 CI。
- TUI 中 `description` 与 `detail` 是多行字段：按 `Ctrl+E` 用设备上的外部编辑器编辑当前文本。编辑器按 vim → nano → notepad 的顺序从 PATH 查找所有可用项；只有一个时直接打开，有多个时先弹出选择器（上/下或 Tab 选择，Enter 打开，Esc 只关闭选择器），选中后该编辑器的名字显示在提示里，后续 Ctrl+E 直接使用它。一个都没有时留在 TUI 内联编辑，输入按转义解析：`\n` 换行、`\t` 制表符、`\r` 回车、`\\` 反斜杠、`\"`、`\'`、`\uXXXX`；非法或不完整的转义会报错并要求修正。行式交互（非 `--tui`）的多行字段同样显示和解码这些转义。TUI 的输入行按终端宽度只显示光标附近的一个窗口，超长文本不折行，左右/Home/End 移动光标时横向滚动（两端的 `‹` / `›` 表示还有隐藏内容）；`init --tui` 的长 JSON 输入同样如此。
- 项目根有 `description.md` 时，它的内容（去掉首尾空白）作为市场简介 `description`；有 `publish.md` 时作为详细介绍 `detail`。这两个文件优先于 manifest 与 `.opm/state.json` 中上次发行版/草稿的默认值，但命令行参数（`--description`、`--detail`）仍然优先。`publish` 与 `editpackage` 都遵循这个顺序。
- 在线发布会把包上传成 GitHub `OperitForge` 仓库的 Release 资产（tag `package-<归一化 id>-v<version>`，资产 `<归一化 id>-v<version>.toolpkg`），再向 Operit 市场登记新条目或提交新版本；同一版本重建会替换 Release 里同名资产并提交一次新版本记录。成功后清掉本地草稿并记录 `lastPublished`。
- `.opm/state.json` 保存上次发行版（`lastPublished`）和本地草稿（`draft`）。`--local` 只写草稿；下一次 `publish` / `editpackage` 的交互表单或 TUI 会把上次发行版/草稿作为默认值展示，仍需走交互确认。`--local` 不能和 `--no-input` 一起用。
- `editpackage` 只改 title、description、detail、categoryId、allowPublicUpdates；`version`、`toolpkg_id`、`api_version`、产物等不可在这里改，要发新版本请改 manifest 版本后重新 `opm build && opm publish`。
- `unpublish` 调市场下架当前包；非交互环境必须显式 `--yes`。

### 安装与卸载

```bash
opm install [目录] @市场作者/包名     # 可简写 opm i
opm i [目录] 包名                      # 不带作者：标题或包 id 在市场中唯一时可直接装
opm i [目录]                          # 不带包名：检查 operit-package.json 里所有包并更新
opm install @市场作者/包名 --host-api-version 1.2.0
opm uninstall [目录] @作者/toolpkg_id
opm search <关键词> [--limit <数量>]   # 搜索标题、描述、详情、包 id 与作者
```

- `install` 不需要登录。包名可以写市场标题（例如 `服务卡片`）、`toolpkg_id`（`com.operit.servicecard`）、项目簇 id（`com-operit-servicecard`）或市场条目 id；点写法与连字符写法等价。带 `@作者/包名` 时只在市场作者名下匹配；不带作者时若只有一个包匹配（标题或任一 id）就安装，多个匹配会列出候选并拒绝，要求改用 `@作者/包名`。`opm search` 同样按标题、描述、详情介绍、包 id 与作者搜索，多个词需全部命中；默认显示全部，可用 `--limit` 限制条数。
- 解析到条目后，从该条目的版本里选满足宿主 ToolPkg API 版本的最高版本（`宿主版本 >= 版本要求的 api_version`，按 semver 比较）。宿主版本用 `--host-api-version` 或 `OPERIT_API_VERSION` 指定；都没给时用内置 SDK 支持的最新版本 `2.0.1`。无兼容版本时跳过并说明。
- 下载后先校验资产的 SHA-256，再解包到 `node_modules/@<作者>/<toolpkg_id>`。作者优先取归档 `manifest.author` 的第一个非空值，没有才用市场作者；`toolpkg_id` 取归档 manifest。包名/作用域只做 npm 合法化（小写，非法字符换成 `-`）。会跳过归档里的 `package.json`，重新生成带 `main`、`version` 和 `operit` 元数据的 `package.json` 供工程依赖使用。生成的 `package.json` 的 `main` 固定为 `index.js`；安装时还会在包根写一个 `index.js`，它读取 `manifest.json` 的 `main` 并转导出该入口（`operit.manifestMain` 记录原入口），所以外部可以 `require('@作者/toolpkg_id')` 裸名引用，更新包后也会跟随新的 `manifest.main`。
- 已安装清单写在工程根的 `operit-package.json`（`schemaVersion: 1`、`packages`），不写 `package-lock.json`。`opm i` 每次都会重新向市场比较版本，只有云端更高才重新下载；同一版本或本地更新则显示已是最新。解包后还会用归档里的 `api_version` 再校验一次兼容性。
- `uninstall` 删除 `node_modules/<安装名>` 和 `operit-package.json` 里的记录。这里的安装名是 `@<manifest 作者>/<toolpkg_id>`，不一定等于市场作者名。
- 项目的 `.opm/` 目录保存发布状态，模板生成的 `.gitignore` 已包含它；`operit-package.json` 是工程依赖清单，应随工程保留。

## 它做什么

0. **补齐依赖**：`dependencies` 里声明了却没装的包，以及 `node.operit` 本身，先跑一次
   `npm install`。缺依赖硬做的结果是一句"解析不到"，
   对使用者没有指导性。要跳过自动安装用 `--no-install`（它会明确告诉你缺什么）。
1. 读 `manifest.json`，取可达种子：`main` + 每个 `subpackages[].entry`（JS 模式还把工程内所有 `.js` 当种子）
2. 顺 `require` 链递归收集被引用的文件（**可达性裁剪** —— 只有真被引用到的才进包）
3. **裸名重写**为归档内的显式 `.js` 相对路径
4. **契约拦截**：`planned` / `unsupported` 的依赖直接让构建失败，不把问题带到运行期
5. **收集 manifest 声明的资源**（见下文「哪些文件会进包」）
6. 入口注入 `process` / `Buffer` 全局（Operit 沙盒没有这两个全局）
7. 压成 zip，写 `.toolpkg`

### TS 与 JS：只看有没有 `tsconfig.json`

| 项目根 | 模式 | 行为 |
| --- | --- | --- |
| 有 `tsconfig.json` | TS | 用项目依赖里的 `typescript` 编译；产物目录取 tsconfig 的 `outDir`，没写就用 `.opm_build` |
| 没有 `tsconfig.json` | JS | 不编译，产物根就是项目根，`.ts` 源码不参与打包 |

编译器按 **项目自己的 `typescript` → opm 自带的那份** 的顺序找：tsconfig 的写法跟着编译器版本变
（例如 `moduleResolution: node10` 在 TS 7 里被移除），优先用项目锁定的版本才不会把本来能编译的工程弄坏；
项目没装时用 opm 自带的一份照样能 build。调用 tsc 不经过 shell，也不要求 PATH 里有全局 `tsc`。

`--tsc <路径>`（或 `manifest.opmbuild.json` 的 `"tsc"` 键）可以显式指定编译器入口，优先级高于项目自带的 typescript。
路径按项目根解析（也可用绝对路径）；`.js` 用当前 Node 执行，`.cmd`/`.bat` 在 Windows 上经 `cmd.exe`，
其他可执行文件直接启动。路径为空或不存在会明确报错，不会悄悄换回默认编译器。`--tsc` 命令行参数覆盖配置文件的 `tsc`。

### 哪些文件会进包

进包的内容分四类：

| 类别 | 处理 |
| --- | --- |
| `manifest.json` | 原样 |
| `main` / `subpackages[].entry` 与 require 闭包 | 读入、重写裸名、顺 require 链递归收集。JS 模式下工程内所有 `.js`/`.mjs`/`.cjs` 都是种子；TS 模式只从 `manifest.main` 和 `subpackages[].entry` 出发，所以 UI 页面要在入口里 `import`（示例里的副作用 import 就是为此），否则用 `extra_files` 显式加入 |
| manifest 声明的资源 | 自动收集，不用写 `extra_files`（详见下文） |
| `manifest.extra_files` 里列出的路径 | 文件直接收；目录**递归**收（跳过 `node_modules` 与点目录，深度上限 10） |

**manifest 声明的资源**按 Operit ToolPkg 格式指南收集，构建时不用手动逐个写 `extra_files`：

- `resources[].path`：文件原样收；目录递归收（保留 `.operit` 等点目录，跳过 `.git`、`node_modules`、`.opm_*` 与构建排除目录，符号链接会报错）。`key` 必须非空且唯一。
- `wasm_modules[].path`：必须存在且以 `.wasm` 结尾。
- `public_api`：必须是存在的文件。
- `workflow_templates[].resource_key`：指向 `resources` 里的**文件**资源，内容必须是合法 JSON；`workspace_templates[].resource_key`：指向**目录**资源，目录里必须有 `.operit/config.json`。
- `logo`：按 `resources[].key` 大小写不敏感匹配，必须是文件资源，支持 SVG / PNG / JPEG / WebP。

资源声明有误或文件缺失时，构建在 `resources` 阶段失败并逐条列出原因。除以上四类外，工程里的杂项
（草稿、截图、临时配置）不会进包——归档内容因此是可解释的：入口/闭包 + manifest 声明 + `extra_files`。

### 构建清单 manifest.opmbuild.json（可选）

项目根放一个 `manifest.opmbuild.json`，把**构建期**的决策与运行时 manifest 分开。
键名与 opm-operit 的 build 参数一致（`project_dir` 除外，它由命令行位置参数给出）：

| 键 | 类型 | 说明 |
| --- | --- | --- |
| `skip_compile` | boolean | 跳过 tsc，直接用已有的编译产物（仅 TS 模式有意义） |
| `out_name` | string | 产物文件名（不含 `.toolpkg`），默认 `<toolpkg_id>.<version>`；manifest 缺少这两个字段时用项目目录名 |
| `out_dir` | string | 产物落盘目录（相对项目根或绝对路径）。**默认 `<项目根>/opmbuild`** |
| `extra_files` | string[] | 额外强制进包的路径。文件直接收；目录**递归**收（跳过 `node_modules` 与点目录，深度上限 10） |
| `tsc` | string | 显式指定 tsc 入口（相对项目根或绝对路径）；等价于命令行 `--tsc`，但命令行优先 |
| `PACKINFO` | object | 生成市场审核用的 `PACKINFO`。仅 `{ "enable": true }` 时生成 |

```json
{
  "skip_compile": false,
  "out_name": "Overmem",
  "out_dir": "opmbuild",
  "extra_files": ["resources", "LICENSE", "README.md"],
  "PACKINFO": { "enable": true }
}
```

- **优先级**：命令行参数 > 本清单；都没有时用默认值（`out_name` 取 `<toolpkg_id>.<version>`）；
- 文件不存在就按默认值；`extra_files` 为空就不打额外文件；
- 不是合法 JSON 会**明确报错**，不会静默忽略。

产物默认落在 `<项目根>/opmbuild`，与 opm-operit 现在的默认值一致（它的 `out_dir` 也是这个语义）。
可达性、重写、额外文件、PACKINFO、打包格式与它一致。

### PACKINFO（可选）

在 manifest 里写：

```json
"packinfo": { "enable": true }
```

就会在归档根生成一个无扩展名的 `PACKINFO`（YAML），供市场审核核对：

```yaml
name: 打包信息
description: 一句话说明
id: top.serveryyswys.yourpkg
version: 1.0.0
author: "甲, 乙"
license: 你的许可证 SPDX 标识
dependencies:
  - "@serveryyswys/node.operit"
  - ms
```

- 字段顺序固定 `name → description → id → version → author → license → dependencies`，
  有才写、缺则跳过；
- `dependencies` 从**归档里实际收进的** `node_modules/<pkg>/...` 反推，
  所以因内建重写带进来的 `node.operit` 也会如实列出；
- `enable` 不为 `true` 时不生成该文件；
- 含 `@` / `,` / `:` 等字符的值会按 YAML 规则加双引号。

### 裸名重写的三条规则

| 请求 | 重写为 |
| --- | --- |
| `lodash` / `uuid` / `axios` | **保持原样**（运行时已内建） |
| Node 内建（`path`、`fs`…） | `<rel>/node_modules/@serveryyswys/node.operit/dist/<subpath>.js` |
| 第三方 npm 包 | 该包入口文件（解析 `main` / `exports`），归档内相对路径 |

**为什么必须显式带 `.js`**：Operit 运行时的 `buildCandidatePaths` 对命中 `/\.[a-z0-9]+$/i` 的名字
只试一个候选、不补扩展名。包名里的 `.operit` 正好命中那个正则，所以 `.../node.operit` 会被当成
完整路径而解析失败 —— 必须写成 `.../node.operit/dist/index.js`。

## 归档结构

`.toolpkg` 就是 zip，**文件直接放在归档根**（没有顶层目录），路径完全照 `manifest.json` 里写的来：

```
manifest.json
main.js
ui/xxx/index.ui.js
resources/**        # manifest.resources 声明的文件或目录资源
modules/*.wasm      # manifest.wasm_modules 声明的模块
src/api.ts          # manifest.public_api（若有）
packages/*.js
node_modules/<被引用到的包>/**/*.js
node_modules/@serveryyswys/node.operit/dist/**/*.js
```

## 与 Operit 内那个 OPM 的关系

Operit 生态里也有一个 OPM（`com.operit.serveryyswys.opm`，ToolPkg 形态），现在提供
init / search / install / remove / manager / license / changelog / build / verify / pack / version
共 11 个工具。

本包是其中 **`build` / `verify` / `version` 的"脱离 Operit"版本**（外加一个给 Node 工程用的
`init`）：同样一条流水线、
同样读 `node.operit` 的契约表，但宿主是普通 Node（`fs` / `child_process`），
没有 `Tools.*` 依赖，因此可以在传统开发环境里跑。

## 许可

**GPL-3.0-or-later**（GNU 通用公共许可证第 3 版或更新版本）。见 `LICENSE`。

构建流水线移植自 [OperitPackageManager](https://github.com/yyswys-yjyj/OperitPackageManager)
（同样以 GPL v3 发布）：`src/build/` 与 `src/commands/` 是逐字移植，只把 `Tools.*` 换成 `node:*`。
逐文件的对应关系在 `NOTICE` 里列了。