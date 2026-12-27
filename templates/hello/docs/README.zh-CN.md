# Hello ToolPkg — Operit ToolPkg 示例插件

[English](../README.md) | 简体中文

一个可以直接构建、安装的 Operit 插件最小示例。源码是 `src/` 下的 TypeScript，由 `tsc` 编译到 `dist/`，再由 [opm](#构建) 打成 `.toolpkg`。`opm init` 会在清单里写入 `api_version: "{{API_VERSION}}"`，并把匹配的内置声明树复制到 `types/{{TYPE_SDK}}/`。示例只使用 ToolPkg API 1.0.0 已有的注册能力，同一份源码面向每个内置 SDK 都能通过类型检查。

## 它演示了什么

| 能力 | 注册 API | 关键参数 |
| --- | --- | --- |
| compose_dsl 页面 | `ToolPkg.registerUiRoute` | `id: "hello_home"`，`route: "toolpkg:com.serveryyswys.hello_toolpkg:ui:hello_home"` |
| 主侧边栏入口 | `ToolPkg.registerNavigationEntry` | `id: "hello_sidebar"`，`surface: "main_sidebar_plugins"` |
| 工具箱入口 | `ToolPkg.registerNavigationEntry` | `id: "hello_toolbox"`，`surface: "toolbox"` |
| 应用生命周期 hook | `ToolPkg.registerAppLifecycleHook` | `id: "hello_app_lifecycle"`，`event: "application_on_create"`，`function: onApplicationCreate` |
| XML 渲染 hook | `ToolPkg.registerXmlRenderPlugin` | `id: "hello_xml_render"`，`tag: "hello_demo"`，`function: onXmlRender` |

两个导航入口指向同一条路由，所以主侧边栏和工具箱打开的是同一张页面。页面有四张卡片：UI 注册（计数器、`ctx.showToast` 按钮）、步进帧 state（帧号、下一帧、自动步进）、XML 渲染 hook 与生命周期 hook 的用法说明。

## 步进帧 state 与计时器

页面只用一个 `ctx.useState("hello_frame", 0)` 存当前帧号；点击计数、是否自动步进这些数据放在 `ctx.useMemo` 持有的模型里。任何数据变化都走 `model.commit()`：帧号加一，`setFrame(新帧号)` 让宿主重绘一帧，重绘时从模型读最新数据。`Screen` 每次都读取 `frame`，宿主才会把页面订阅到帧号变化上。

- 点 "下一帧" 或 "点一下" 都会让帧号加一（一次变更只触发一次重绘）。
- 计时器：Operit 2 上 `setInterval` 可用，每 250 ms 自动走一帧（"自动步进" 可开关）；Operit 1 上计时器用不了，自动步进不会动，只能点 "下一帧" 手动步进。
- Operit 1 的 `useState` setter 只接受直接值，不支持 `setCount(c => c + 1)` 这种函数式更新；`useMemo` 的 deps 在 Operit 1 上被忽略、只计算一次，所以订阅和定时器放在只创建一次的 `useMemo` 里。

## 文件

```text
manifest.json        清单（schema_version 1，api_version {{API_VERSION}}，main 为 dist/main.js）
src/main.ts          main 脚本源码：注册 UI 路由、两个导航入口、两个 hook
src/ui/hello.ui.ts   compose_dsl 页面源码（export default Screen）
types/{{TYPE_SDK}}/         与 api_version 对应的内置 ToolPkg TypeScript 类型声明（由 opm init 复制）
tsconfig.json        tsc 配置：src -> dist，ES2020，CommonJS（node16 解析），strict
dist/                tsc 输出，构建生成，被 git 忽略
opmbuild/<toolpkg_id>.<version>.toolpkg   构建产物，由 npm run build 生成
package.json         构建脚本与 devDependencies（opm、node.operit、typescript）
```

`dist/` 由 `tsc` 生成，被 git 忽略。`npm run build` 会把 `.toolpkg` 写到 `opmbuild/`。

## 构建

构建器是 **opm**，即 `@serveryyswys/opm` 这个包（Operit 内 OPM 的 npm build/verify 部分）。它写在 `devDependencies` 里，`npm install` 会把 `opm` 命令装到 `node_modules/.bin`。`npm run build` 就是 `opm build`：没有安装依赖时这个脚本跑不起来。

```sh
npm install
npm run typecheck   # tsc --noEmit
npm run build       # opm build -> opmbuild/<toolpkg_id>.<version>.toolpkg
npm run verify      # opm verify，只做检查，不写文件
```

`opm build` 在本工程里做的事：

1. 读 `manifest.json`，看到 `tsconfig.json`，于是按 TypeScript 模式构建：运行 `tsc -p tsconfig.json`，把 `src/` 编译到 `dist/`。`typescript` 写在 devDependencies 里；opm 自己也带一份，只在工程里没有 typescript 时才用它。
2. 从 `manifest.main`（`dist/main.js`）出发沿 `require` 链收集文件。TypeScript 模式下这是唯一的种子来源，所以 `src/main.ts` 要 import 页面模块：1.x 工程用副作用 import `import "./ui/hello.ui.js"` 保留 require，2.x 工程用 `import * as helloScreenModule from "./ui/hello.ui.js"` 取 screen 函数。编译出的 `dist/main.js` 会 require `dist/ui/hello.ui.js`，页面才会进包。1.x 工程的 `registerUiRoute` 填 `screen: "dist/ui/hello.ui.js"`（Operit 1 的 1.x 声明接受归档内路径字符串）；2.x 工程填 `screen: helloScreenModule.default`（2.0.0/2.0.1 声明要求 `ComposeDslScreen` 函数）。
3. 按需改写裸模块名，只在引用了 `process` / `Buffer` 时注入 Node 垫片（本示例都没引用），然后写 zip。归档里有 `manifest.json`、`dist/main.js` 和 `dist/ui/hello.ui.js`。构建还需要 devDependencies 里的 `@serveryyswys/node.operit`（提供 BUILTINS.json）。

## 安装与验证

1. 在 Operit 的包管理里导入 `opmbuild/<toolpkg_id>.<version>.toolpkg` 并启用。
2. 主侧边栏应出现 "Hello 示例"（surface: main_sidebar_plugins）。
3. 工具箱里也应出现 "Hello 示例"（surface: toolbox），点开和侧边栏是同一个页面。
4. 页面里的计数器可点，帧号随之加一；"下一帧" 让帧号加一；"弹出提示" 会调用 `ctx.showToast`。
   Operit 2 上帧号每 250 ms 自动加一（"自动步进：开"），Operit 1 上不会自动走（计时器不可用），用 "下一帧" 手动步进。
5. 在对话消息里发送下面这一行：

   ```text
   <hello_demo>世界</hello_demo>
   ```

   `hello_demo` 标签会交给 `onXmlRender`，它返回 `{ handled: true, text: "你好，世界！这条内容由 hello_demo 的 XML 渲染 hook 生成。" }`。其它标签返回 `{ handled: false }`，不处理。
6. `application_on_create` 在应用启动时触发 `onApplicationCreate`，它返回 `{ ok: true, eventName, toolpkg, timestampMs }`。

## 自己改的时候注意

- 1.0.0 的 `registerUiRoute` 必须显式给 `route`（Operit 1 会校验，缺失会报 `route is required`）。
- `registerNavigationEntry` 的 `route` 必须能对上一条已注册的 `registerUiRoute`，`surface` 只有 `toolbox` 和 `main_sidebar_plugins` 两种（1.0.0）。
- 传给注册函数的 handler 必须是模块导出。TypeScript 里 `export function onApplicationCreate` / `export function onXmlRender` 会编译成 `exports.onApplicationCreate` / `exports.onXmlRender`，传给注册函数的就是导出的函数引用。内联箭头函数会被拒绝（`requires an exported ToolPkg function reference`）。
- `screen` 的值按所选 API 版本生成。1.x 工程传归档内路径字符串 `"dist/ui/hello.ui.js"`：Operit 1 的 1.x 声明只接受路径字符串，运行时传函数引用会被拒绝。2.0.0/2.0.1 工程传 `helloScreenModule.default`：v200/v201 声明要求 `ComposeDslScreen` 函数引用。编译后的页面文件用 `exports.default = Screen` 导出（TypeScript：`export default function Screen`），两种形式指向同一个函数。
- `getLang()` 返回当前语言代码（如 `zh`、`zh-CN`、`en`），页面文字据此切换中文/英文。
- 换自己的包：改 `manifest.json` 的 `toolpkg_id`，同时改 `src/main.ts` 里的 `TOOLPKG_ID`（它拼出 `HELLO_ROUTE`）。
- 只使用 1.0.0 已有的注册 API；带 `@since 1.0.1` 的 API（如 `registerChatRuntimeHook`）没有用，因为 Operit 1 的 1.0.0 没有它们。
- `types/{{TYPE_SDK}}/` 是 `opm init` 按本工程 `api_version` 复制进来的内置声明树。`opm` 内置三套 SDK：`v100+`（Operit 1 的单一合并手写声明，覆盖 1.0.0、1.0.1、1.1.0、1.2.0，后续新增的 API 用 `@since` 标注）、`v200`（Operit 2 ToolPkg API 2.0.0）和 `v201`（2.0.1）。`v100+` 是 Operit 1 上游 `AAswordman/Operit` 的 `examples/types` 在 commit `5311d673a40ab013bec183b727b4ce69e79427b3`（2026-12-27 同步）的逐字节快照，不是 Operit 2 的 `plugins/types/v100` 兼容声明。`source.json` 记录了 commit 与 25 个文件的 SHA-256，`LICENSE` 是同一 commit 的仓库许可（`LicenseRef-MITNC-1.0`）。源码用 `import type` 引用类型，`tsc` 会把它擦除，所以类型声明不会进入构建出的工具包。
- `tsconfig.json` 使用 `module: "node16"` 和 `moduleResolution: "node16"`：TypeScript 7 移除了旧的 `node`/`node10` 解析。工程没有 `"type": "module"`，所以输出是 CommonJS，正是 Operit 模块加载器需要的格式。

## 注释约定

- 每个模块（`src/main.ts`、`src/ui/hello.ui.ts`）顶部用中英文双语块注释说明它负责什么、被谁调用、依赖什么。
- 导出的函数、hook 与页面函数用简短的双语 JSDoc 说明触发时机与返回值。
- 不写复述代码的过程性注释（例如 `// 注册页面`）。
