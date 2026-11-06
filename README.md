# @serveryyswys/opm

把 Operit 插件工程打成 `.toolpkg` 的构建器。**脱离 Operit 生态** —— 在普通的 Node 环境、
普通的编辑器里就能用，不依赖 Operit 运行时，也不依赖 AI 编程环境。

## 安装

```bash
npm i -D @serveryyswys/opm @serveryyswys/node.operit
```

两个都要装：`opm` 是构建器本身，`node.operit` 提供 `BUILTINS.json` 契约表 ——
重写规则的**唯一真源**，opm 不自带副本（副本一定会过期，而过期的契约会把构建带偏）。

## 用法

### 先把工程准备起来（可选，但推荐）

```bash
opm init                      # 在当前目录
opm init ./my-plugin          # 或指定目录
opm init --no-install         # 只写文件，不跑 npm install
opm init --verbose            # 顺带打印它替你做的判断（toolpkg_id、outDir 对齐）
```

它只管三件最容易写错的事：

1. `package.json` 补上 `scripts.build = "opm build"`，以及 `@serveryyswys/opm` /
   `@serveryyswys/node.operit` 两个 devDependency（**不覆盖**已有值）；
2. 没有 `manifest.json` 就生成一个骨架（toolpkg 的身份靠它；`toolpkg_id` 记得改成你自己的）；
3. 工程里有 `.ts` 才补 `tsconfig.json`，且 `outDir` 与 `manifest.main` 对齐。

默认会装一次依赖（用私有源的团队，装的就是私有源里的 `node.operit`）。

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
opm build [项目目录] [--out <名字>] [--out-dir <目录>] [--skip-compile] [--no-install]
opm verify [项目目录] [--skip-compile] [--no-install]
opm version [项目目录]
opm help
```

输出是**全英文、单行的结果**：成功一行，失败是 `error:` 加逐条原因。颜色按终端能力自动开关
（`NO_COLOR` / `FORCE_COLOR` / 非 tty / `TERM=dumb`），重定向到文件时不会夹带转义序列。

```
$ opm build
Packed 26 files (208.3 KB) -> D:\pkg\opmbuild\my.toolpkg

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

项目目录默认为当前目录。产物默认落在 `<项目目录>/opmbuild/<项目目录名>.toolpkg`。

## 它做什么

流水线照 OPM 的顺序，一段不多一段不少：

0. **补齐依赖**：`dependencies` 里声明了却没装的包，以及 `node.operit` 本身，先跑一次
   `npm install`。缺依赖硬做的结果是一句"解析不到"，对使用者没有指导性。
   要跳过自动安装用 `--no-install`（它会明确告诉你缺什么）。
1. 读 `manifest.json`（原样，不做默认值填充）
2. 读 `node.operit` 的契约表
3. 判定模式：有 `tsconfig.json`，或 `src/` 下有 `.ts` / `.tsx` → TS；否则 JS
4. TS 模式：调 tsc 编译（JS 模式跳过）
5. 取可达种子：`main` + 每个 `subpackages[].entry` + manifest 声明的 UI 模块；
   JS 模式额外把工程里所有 `.js` / `.mjs` / `.cjs` 都算种子
6. 顺 `require` 链递归收集被引用的文件（**可达性裁剪** —— 只有真被引用到的才进包）；
   先跑一轮、按需注入 `process` / `Buffer` 后再跑一轮；完全动态的 `require` 无法确定收哪些文件，
   直接报错而不是猜
7. **裸名重写**为归档内的显式 `.js` 相对路径；`planned` / `unsupported` 的依赖让构建失败
8. 收额外文件（`extra_files`）、CHANGELOG（`USECHANGELOG`）、`PACKINFO`
9. 按需把 `process` / `Buffer` 的 prelude 拼到入口，压成 zip 写 `.toolpkg`

### TS 与 JS：看 `tsconfig.json`，也看 `src/` 下的 `.ts`

| 项目根 | 模式 | 行为 |
| --- | --- | --- |
| 有 `tsconfig.json` | TS | 用项目依赖里的 `typescript` 编译；产物目录取 tsconfig 的 `outDir`，没写就用 `.opm_build` |
| 没有 `tsconfig.json`，但 `src/` 下有 `.ts` / `.tsx`（最多下探 6 层） | TS | 同上；没有 tsconfig 可编，会在 `compile` 阶段明确报错告诉你补一个 |
| 两者都没有 | JS | 不编译，产物根就是项目根，`.ts` 源码不参与打包 |

编译器按 **项目自己的 `typescript` → opm 自带的那份** 的顺序找：tsconfig 的写法跟着编译器版本变
（例如 `moduleResolution: node10` 在 TS 7 里被移除），优先用项目锁定的版本才不会把本来能编译的工程弄坏；
项目没装时用 opm 自带的一份照样能 build。调用 tsc 不经过 shell，也不要求 PATH 里有全局 `tsc`。

### 哪些文件会进包

规则照 OPM，只有这几类：

| 类别 | 处理 |
| --- | --- |
| `manifest.json` | 原样，且是归档首条目 |
| `main` / `subpackages[].entry` / UI 模块 | 读入、重写裸名、顺 require 链递归收集 |
| `manifest.extra_files` 里列出的路径 | 文件直接收；目录**递归**收（跳过 `node_modules` 与点目录，深度上限 10） |
| `CHANGELOG` / `CHANGELOG.md` | 仅 `USECHANGELOG.enable === true` 时收，且只收第一个存在的 |
| `PACKINFO` | 仅 `PACKINFO.enable === true` 时生成 |

**不在 require 闭包里、也没写进 `extra_files` 的文件一律不进包。** 这包括工程里的
杂项（草稿、截图、临时配置）—— 归档内容因此是可解释的：闭包 + 入口 + 显式声明。

### 构建清单 manifest.opmbuild.json（可选）

项目根放一个 `manifest.opmbuild.json`，把**构建期**的决策与运行时 manifest 分开。
键名与 OPM 的 build 参数一致（`project_dir` 除外，它由命令行位置参数给出）：

| 键 | 类型 | 说明 |
| --- | --- | --- |
| `skip_compile` | boolean | 跳过 tsc，直接用已有的编译产物（仅 TS 模式有意义） |
| `out_name` | string | 产物文件名（不含 `.toolpkg`），默认取项目根目录名 |
| `out_dir` | string | 产物落盘目录（相对项目根或绝对路径）。**默认 `<项目根>/opmbuild`** |
| `extra_files` | string[] | 额外强制进包的路径。文件直接收；目录**递归**收（跳过 `node_modules` 与点目录，深度上限 10） |
| `PACKINFO` | object | 生成市场审核用的 `PACKINFO`。仅 `{ "enable": true }` 时生成 |
| `USECHANGELOG` | object | 读取并打进 `CHANGELOG` / `CHANGELOG.md`。仅 `{ "enable": true }` 时生效 |

```json
{
  "skip_compile": false,
  "out_name": "Overmem",
  "out_dir": "opmbuild",
  "extra_files": ["resources", "LICENSE", "README.md"],
  "PACKINFO": { "enable": true },
  "USECHANGELOG": { "enable": true }
}
```

- **优先级**：命令行参数 > 本清单 > `manifest.json` 里的同名字段；
- 文件不存在就用 `manifest.json` 里的，都没有就不打额外文件；
- 不是合法 JSON 会**明确报错**，不会静默忽略。

产物默认目录、`out_dir` 的相对/绝对语义、`extra_files` 的递归规则、PACKINFO 与 CHANGELOG 的
处理顺序都与 OPM 一致 —— OPM 那边也把默认产物目录改成了 `<项目根>/opmbuild`。

### PACKINFO（可选）

在 manifest 或 `manifest.opmbuild.json` 里写：

```json
"PACKINFO": { "enable": true }
```

就会在归档根生成一个无扩展名的 `PACKINFO`（YAML），供市场审核核对：

```yaml
name: 打包信息
description: 一句话说明
id: top.serveryyswys.yourpkg
version: 1.0.0
author: serveryyswys
license: GPL-3.0-or-later
CHANGELOG: "Pack the changelog into the toolpkg; Fix the packer output directory"
dependencies:
  - "@serveryyswys/node.operit"
  - ms
```

- 字段顺序固定 `name → description → id → version → author → license → CHANGELOG → dependencies`，
  有才写、缺则跳过；
- `author` / `license` 的兜底链是 **参数 > `manifest.json` > `package.json`** ——
  许可证常常只写在 `package.json` 里，所以这里必须认，否则自家项目的 PACKINFO 反而缺 license；
  `package.json.author` 形如 `Name <mail> (url)` 时只取 `Name`；
- `dependencies` 从**归档里实际收进的** `node_modules/<pkg>/...` 反推，
  所以因内建重写带进来的 `node.operit` 也会如实列出；
- `CHANGELOG` 只在 `USECHANGELOG.enable === true` 时才写：按 `PACKINFO.version`（没有就用
  `manifest.version`）去 CHANGELOG 里找同名条目，取第一个 `###` 之前的正文压成一行；
  版本号不是语义化版本（也不是 `unreleased`）时跳过这一行，并在结果里给一条 `note:`；
- `enable` 不为 `true` 时不生成该文件；
- 含 `@` / `,` / `:` 等字符的值会按 YAML 规则加双引号。

### CHANGELOG（可选）

`USECHANGELOG.enable === true` 时，opm 从项目根读 `CHANGELOG`（优先，无扩展名）或
`CHANGELOG.md`，第一个非空的进包，其余不看。

**opm 只读不写**：没有 `changelog` 命令，也不会替你生成条目。要按版本追加/改写条目、
生成 Keep a Changelog 文件头，用 Operit 内那个 OPM 的 `changelog` 工具。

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

`.toolpkg` 就是 zip，**文件直接放在归档根**（没有顶层目录），路径完全照 `manifest.json` 里写的来。
条目一律 **stored**（不压缩）—— Operit 的安装器按这个前提解析：

```
manifest.json
main.js
ui/xxx/index.ui.js
packages/*.js
node_modules/<被引用到的包>/**/*.js
node_modules/@serveryyswys/node.operit/dist/**/*.js
PACKINFO          # 可选
CHANGELOG         # 可选
```

## 与 Operit 内那个 OPM 的关系

Operit 生态里也有一个 OPM（`com.operit.serveryyswys.opm`，ToolPkg 形态），现在提供
**11 个工具**：init / search / install / remove / manager / license / changelog /
build / verify / pack / version。

本包是其中 **`build` / `verify` / `version` 的"脱离 Operit"版本**（外加一个给 Node 工程用的
`init`）：同样的流水线、同样读 `node.operit` 的契约表，但宿主是普通 Node
（`fs` / `child_process`），没有 `Tools.*` 依赖，因此可以在传统开发环境里跑。

不在这里的部分（`search` / `install` / `remove` / `manager` / `license` / `changelog` / `pack`）
留在 Operit 版：它们要么本来就有 npm 在做，要么依赖 Operit 的资源市场与许可证生成环境。

## 许可

**GPL-3.0-or-later**（GNU 通用公共许可证第 3 版或更新版本）。见 `LICENSE`。

构建流水线移植自 [OperitPackageManager](https://github.com/yyswys-yjyj/OperitPackageManager)
（同样以 GPL v3 发布）：`src/build/` 与 `src/commands/` 是逐字移植，只把 `Tools.*` 换成 `node:*`。
逐文件的对应关系在 `NOTICE` 里列了。
