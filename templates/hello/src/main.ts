/**
 * Hello ToolPkg — 插件主入口 / Plugin main entry
 *
 * 简体中文
 * 本文件是 src/main.ts，由 tsc 编译到 dist/main.js，manifest.json 的 main 指向 dist/main.js。
 * 它是 Operit ToolPkg API 1.0.0 示例插件的入口，同时面向 Operit 1 与 Operit 2。
 * 宿主在插件加载时调用 registerToolPkg()，由它注册：
 *   - 一个 compose_dsl 页面，路由为 toolpkg:com.serveryyswys.hello_toolpkg:ui:hello_home，
 *     页面源码在 src/ui/hello.ui.ts，编译到 dist/ui/hello.ui.js；
 *   - 两个导航入口（主侧边栏 main_sidebar_plugins、工具箱 toolbox），都指向同一个页面；
 *   - 一个应用生命周期 hook：application_on_create，处理函数为 onApplicationCreate；
 *   - 一个 XML 渲染 hook：把 <hello_demo>名字</hello_demo> 渲染成一句问候，处理函数为 onXmlRender。
 * API 1.0.0 要求传给注册函数的 handler 必须是模块导出的函数引用，因此两个 handler 用
 * export function 导出，tsc 会把它们编译成 exports.onApplicationCreate / exports.onXmlRender。
 * 注册数据需要能 JSON 序列化，所以 registerUiRoute 的 screen 传归档内路径字符串 "dist/ui/hello.ui.js"。
 * screen 的序列化约束只在 Operit 1 上存在：Operit 1 传函数引用会被拒绝，
 * Operit 2 没有这个约束，函数引用和路径字符串都接受。为了两边通用，示例传路径字符串。
 * 文件末尾的副作用 import "./ui/hello.ui.js" 让编译产物 require 到页面模块：
 * opm 的 TS 模式只从 manifest.main 出发沿 require 链收集文件，页面靠这条 require 进入工具包。
 *
 * English
 * This is src/main.ts, compiled by tsc to dist/main.js; manifest.json points main at dist/main.js.
 * It is the entry point of the Hello ToolPkg example, written for Operit ToolPkg API 1.0.0 and
 * meant to load on both Operit 1 and Operit 2. The host calls registerToolPkg() when the
 * package loads; it registers:
 *   - one compose_dsl screen with route toolpkg:com.serveryyswys.hello_toolpkg:ui:hello_home,
 *     whose source is src/ui/hello.ui.ts and whose compiled file is dist/ui/hello.ui.js;
 *   - two navigation entries (main sidebar main_sidebar_plugins, toolbox toolbox) that both
 *     open that screen;
 *   - an application lifecycle hook for application_on_create, handled by onApplicationCreate;
 *   - an XML render hook that turns <hello_demo>name</hello_demo> into a greeting line,
 *     handled by onXmlRender.
 * API 1.0.0 requires handlers passed to registration functions to be exported function
 * references, so both handlers are declared with export function; tsc compiles them into
 * exports.onApplicationCreate and exports.onXmlRender.
 * Registration data must be JSON-serializable, so registerUiRoute takes the archive-relative
 * screen path string "dist/ui/hello.ui.js". This serialization constraint exists only on Operit 1:
 * Operit 1 rejects a function reference as screen, while Operit 2 has no such constraint and
 * accepts both a function reference and a path string. The example passes the path string so
 * it runs on both.
 * The side-effect import "./ui/hello.ui.js" at the bottom of this file makes the compiled
 * main.js require the screen module: opm's TypeScript mode collects files by following the
 * require chain from manifest.main, and that require is how the screen enters the tool package.
 */

import type { ToolPkg as ToolPkgTypes } from "../types/v100+/toolpkg";
import "./ui/hello.ui.js";

/**
 * 包 ID、页面路由与 XML 标签名。修改 manifest.json 的 toolpkg_id 时 TOOLPKG_ID 要同步改。
 * Package id, screen route and XML tag. Keep TOOLPKG_ID in sync with manifest.json.
 */
const TOOLPKG_ID = "com.serveryyswys.hello_toolpkg";
const HELLO_ROUTE = "toolpkg:" + TOOLPKG_ID + ":ui:hello_home";
const HELLO_XML_TAG = "hello_demo";

/** 是否使用英文界面（getLang() 返回值不以 zh 开头即视为英文）。 / Whether the UI is English (getLang() does not start with "zh"). */
function useEnglish(): boolean {
  return String(getLang()).toLowerCase().indexOf("zh") !== 0;
}

/**
 * 应用生命周期 hook：application_on_create 触发时由宿主调用。
 * 返回一份 JSON 摘要，用来在运行日志里确认 hook 已执行及触发时间。
 *
 * Application lifecycle hook: called by the host when application_on_create fires.
 * Returns a JSON summary that lets the run log confirm the hook ran and when.
 */
export function onApplicationCreate(event: ToolPkgTypes.AppLifecycleHookEvent): ToolPkgTypes.AppLifecycleHookReturn {
  return { ok: true, eventName: event.eventName, toolpkg: TOOLPKG_ID, timestampMs: Date.now() };
}

/**
 * XML 渲染 hook：接管 <hello_demo>名字</hello_demo> 标签。
 * 只处理 tagName 为 hello_demo 的节点；其它标签返回 { handled: false }，由宿主按默认方式渲染。
 * 命中时取标签内部文本，去掉嵌套标签并 trim，再按界面语言返回 { handled: true, text }。
 *
 * XML render hook: handles the <hello_demo>name</hello_demo> tag.
 * Only nodes whose tagName is hello_demo are handled; any other tag returns { handled: false }
 * so the host keeps its default rendering. On a match, the inner text is taken, nested tags
 * are stripped and the result is trimmed; returns { handled: true, text } in the UI language.
 */
export function onXmlRender(event: ToolPkgTypes.XmlRenderHookEvent): ToolPkgTypes.XmlRenderHookReturn {
  const payload = event.eventPayload;
  const tagName = String(payload.tagName || "").trim().toLowerCase();
  if (tagName !== HELLO_XML_TAG) {
    return { handled: false };
  }

  const xml = String(payload.xmlContent || "");
  const matched = /<hello_demo\b[^>]*>([\s\S]*?)<\/hello_demo>/i.exec(xml);
  const name = (matched ? matched[1] : "").replace(/<[^>]*>/g, "").trim();

  const text = useEnglish()
    ? (name ? "Hello, " + name + "! Rendered by the hello_demo XML hook." : "Hello! Rendered by the hello_demo XML hook.")
    : (name ? "你好，" + name + "！这条内容由 hello_demo 的 XML 渲染 hook 生成。" : "你好！这条内容由 hello_demo 的 XML 渲染 hook 生成。");

  return { handled: true, text: text };
}

/**
 * 注册本插件的页面、导航入口和两个 hook。宿主在包加载期间调用，返回 true 表示注册成功。
 *
 * Registers the screen, navigation entries and both hooks of this plugin. The host calls it
 * while the package is loading; returning true signals successful registration.
 */
export function registerToolPkg(): boolean {
  ToolPkg.registerUiRoute({
    id: "hello_home",
    route: HELLO_ROUTE,
    runtime: "compose_dsl",
    screen: "dist/ui/hello.ui.js",
    params: {},
    title: { zh: "Hello 示例", en: "Hello Example" }
  });

  ToolPkg.registerNavigationEntry({
    id: "hello_sidebar",
    route: HELLO_ROUTE,
    surface: "main_sidebar_plugins",
    title: { zh: "Hello 示例", en: "Hello Example" },
    icon: "AutoAwesome",
    order: 120
  });

  ToolPkg.registerNavigationEntry({
    id: "hello_toolbox",
    route: HELLO_ROUTE,
    surface: "toolbox",
    title: { zh: "Hello 示例", en: "Hello Example" },
    icon: "AutoAwesome",
    order: 120
  });

  ToolPkg.registerAppLifecycleHook({
    id: "hello_app_lifecycle",
    event: "application_on_create",
    function: onApplicationCreate
  });

  ToolPkg.registerXmlRenderPlugin({
    id: "hello_xml_render",
    tag: HELLO_XML_TAG,
    function: onXmlRender
  });

  return true;
}
