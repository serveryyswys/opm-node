/**
 * Hello ToolPkg — compose_dsl 页面 / compose_dsl screen
 *
 * 简体中文
 * 本文件是 src/ui/hello.ui.ts，由 tsc 编译到 dist/ui/hello.ui.js，并以 default export 导出 Screen(ctx)。
 * main.ts 里的副作用 import "./ui/hello.ui.js" 让编译产物 require 到本模块，opm 才会把它打进工具包；
 * main.ts 用 ToolPkg.registerUiRoute 把它注册为路由
 * toolpkg:com.serveryyswys.hello_toolpkg:ui:hello_home（screen 填归档内路径 "dist/ui/hello.ui.js"），
 * 并在主侧边栏和工具箱各挂一个入口。
 * 页面只使用宿主注入的 ctx：ctx.UI 负责布局（LazyColumn、Column、Card、Text、Button），
 * ctx.MaterialTheme.colorScheme 提供主题色，ctx.showToast 弹出提示。
 *
 * 状态更新采用步进帧：整个页面只有一个 ctx.useState —— hello_frame，存的是当前帧号。
 * 点击计数、是否自动步进这些数据放在 ctx.useMemo 持有的模型 createHelloModel() 里；
 * 任何数据变化都走 model.commit()：帧号加一，再 setFrame(新帧号) 让宿主重绘一帧，
 * 重绘时从模型读最新数据。复杂页面适合这种模式：一次变更只触发一次重绘，
 * 也不必为每个字段单独建一个 state。Screen 每次渲染都读取 frame，宿主因此把页面订阅到帧号变化上。
 *
 * 计时器：Operit 2 上 setInterval 可用，每 STEP_INTERVAL_MS 调一次 model.tick() 自动走帧；
 * Operit 1 上计时器用不了（回调不会执行），自动步进不会动，只能用“下一帧”按钮手动步进。
 * 页面有四张卡片：UI 注册、步进帧 state、XML 渲染 hook 和生命周期 hook；
 * 文字随 getLang() 在中英文间切换。
 *
 * English
 * This is src/ui/hello.ui.ts, compiled by tsc to dist/ui/hello.ui.js, which default-exports Screen(ctx).
 * The side-effect import "./ui/hello.ui.js" in main.ts makes the compiled main.js require this module,
 * which is how opm packs it. main.ts registers it as route
 * toolpkg:com.serveryyswys.hello_toolpkg:ui:hello_home with ToolPkg.registerUiRoute (screen is the
 * archive-relative path "dist/ui/hello.ui.js") and mounts it in both the main sidebar and the toolbox.
 * The screen only uses the host-injected ctx: ctx.UI lays out the content (LazyColumn, Column,
 * Card, Text, Button), ctx.MaterialTheme.colorScheme supplies theme colors and ctx.showToast
 * shows a toast.
 *
 * State updates are frame-stepped: the page has exactly one ctx.useState, hello_frame, which
 * holds the current frame number. Click count and the auto-step flag live in the model created
 * by createHelloModel() and held by ctx.useMemo. Every data change goes through model.commit():
 * the frame number goes up and setFrame(newFrameNo) makes the host render one new frame, which
 * reads the latest data from the model. Complex screens benefit because one change triggers one
 * render and no per-field state is needed. Screen reads frame on every render, so the host
 * subscribes the page to frame number changes.
 *
 * Timers: setInterval works on Operit 2 and calls model.tick() every STEP_INTERVAL_MS to step
 * frames automatically. Timers do not work on Operit 1 (callbacks never run), so auto stepping
 * stays still there and the "Next frame" button is the only way to step.
 * The page has four cards: UI registration, frame-stepped state, the XML render hook and the
 * lifecycle hook; strings follow getLang() and switch between Chinese and English.
 */

import type { ComposeDslContext, ComposeNode } from "../../types/v100+/compose-dsl";

const STEP_INTERVAL_MS = 250;

/** 页面文案：zh 为中文，en 为英文。 / Screen strings: zh for Chinese, en for English. */
const TEXT = {
  zh: {
    title: "Hello ToolPkg",
    subtitle: "Operit ToolPkg API 1.0.0 示例。同一张页面，同时挂在主侧边栏和工具箱。",
    uiTitle: "UI 注册",
    uiBody: "页面由 registerUiRoute 注册为 compose_dsl 路由；两条 registerNavigationEntry 把它分别挂到主侧边栏（main_sidebar_plugins）和工具箱（toolbox）。",
    counter: "点击次数：",
    click: "点一下",
    toastButton: "弹出提示",
    toastText: "这是 ctx.showToast 弹出的提示",
    frameTitle: "步进帧 state",
    frameBody: "整个页面只有一个 ctx.useState：hello_frame，存的是当前帧号。点击计数等数据放在 ctx.useMemo 持有的模型里；数据一变就调用 commit()，帧号加一，setFrame(新帧号) 触发一次重绘。",
    frameLabel: "当前帧：",
    nextFrame: "下一帧",
    autoOn: "自动步进：开",
    autoOff: "自动步进：关",
    autoHint: "Operit 2 上 setInterval 可用，每 250 ms 自动走一帧；Operit 1 上计时器用不了，请点“下一帧”手动步进。",
    xmlTitle: "XML 渲染 hook",
    xmlBody: "在对话消息里发送下面这一行，hello_demo 标签会被 registerXmlRenderPlugin 注册的渲染器接管：",
    xmlSample: "<hello_demo>世界</hello_demo>",
    xmlResult: "渲染结果：你好，世界！这条内容由 hello_demo 的 XML 渲染 hook 生成。",
    lifecycleTitle: "生命周期 hook",
    lifecycleBody: "registerAppLifecycleHook 注册了 application_on_create。应用启动时宿主调用导出的 onApplicationCreate，返回 { ok: true }。",
    footer: "计数和帧号都在同一个模型里：点一下也会 commit()，同样只触发一次重绘。"
  },
  en: {
    title: "Hello ToolPkg",
    subtitle: "An Operit ToolPkg API 1.0.0 example. One screen, mounted in both the main sidebar and the toolbox.",
    uiTitle: "UI registration",
    uiBody: "The screen is registered as a compose_dsl route with registerUiRoute. Two registerNavigationEntry calls mount it in the main sidebar (main_sidebar_plugins) and in the toolbox (toolbox).",
    counter: "Clicks: ",
    click: "Click me",
    toastButton: "Show a toast",
    toastText: "This toast comes from ctx.showToast",
    frameTitle: "Frame-stepped state",
    frameBody: "The page has exactly one ctx.useState: hello_frame, the current frame number. Data such as the click count lives in a model held by ctx.useMemo. A data change calls commit(): the frame number goes up and setFrame(newFrameNo) schedules one new render.",
    frameLabel: "Current frame: ",
    nextFrame: "Next frame",
    autoOn: "Auto step: on",
    autoOff: "Auto step: off",
    autoHint: "setInterval works on Operit 2 and steps a frame every 250 ms. Timers do not work on Operit 1, so use Next frame to step manually.",
    xmlTitle: "XML render hook",
    xmlBody: "Send the line below in a chat message. The hello_demo tag is handled by the renderer registered with registerXmlRenderPlugin:",
    xmlSample: "<hello_demo>World</hello_demo>",
    xmlResult: "Rendered: Hello, World! Rendered by the hello_demo XML hook.",
    lifecycleTitle: "Lifecycle hook",
    lifecycleBody: "registerAppLifecycleHook registers application_on_create. On app start the host calls the exported onApplicationCreate, which returns { ok: true }.",
    footer: "The click count and the frame number share one model: a click also calls commit() and triggers exactly one new render."
  }
};

/**
 * 页面模型的类型：点击计数、自动步进开关、帧号和帧号订阅者。
 * 每个改变数据的操作最终都调用 commit()，把新帧号交给订阅者（Screen 里的 setFrame）。
 *
 * Type of the page model: click count, auto-step flag, frame number and frame subscribers.
 * Every mutating operation ends in commit(), which hands the new frame number to the
 * subscribers (setFrame inside Screen).
 */
interface HelloModel {
  count: number;
  autoStep: boolean;
  frameNo: number;
  listeners: Array<(frameNo: number) => void>;
  onChange(listener: (frameNo: number) => void): void;
  commit(): void;
  click(): void;
  tick(): void;
  toggleAutoStep(): void;
}

/**
 * 页面数据模型：点击计数、是否自动步进和帧号。
 * 模型不放进 state，由 ctx.useMemo 持有。commit() 把帧号加一并通知订阅者，
 * 订阅者把新帧号写进唯一的 state hello_frame，宿主据此重绘下一帧。
 *
 * Page model: click count, auto-step flag and the frame number. It is held by ctx.useMemo,
 * not by state. commit() bumps the frame number and notifies subscribers; the subscriber
 * writes that number into hello_frame, the only state of the page, which schedules one render.
 */
function createHelloModel(): HelloModel {
  return {
    count: 0,
    autoStep: true,
    frameNo: 0,
    listeners: [],
    onChange(listener) {
      this.listeners.push(listener);
    },
    commit() {
      this.frameNo += 1;
      for (let i = 0; i < this.listeners.length; i += 1) {
        this.listeners[i](this.frameNo);
      }
    },
    click() {
      this.count += 1;
      this.commit();
    },
    tick() {
      if (this.autoStep) {
        this.commit();
      }
    },
    toggleAutoStep() {
      this.autoStep = !this.autoStep;
      this.commit();
    }
  };
}

/**
 * 渲染整个页面：读取语言、主题色、帧号 state 与模型，返回一棵 ComposeNode 树。
 * 每次渲染都读取 frame，宿主才会在 setFrame 之后重绘页面。
 *
 * Renders the whole screen: reads the language, theme colors, the frame state and the model,
 * then returns a ComposeNode tree. Reading frame on every render is what subscribes the page
 * to setFrame updates.
 */
export default function Screen(ctx: ComposeDslContext): ComposeNode {
  const UI = ctx.UI;
  const colors = ctx.MaterialTheme.colorScheme;
  const lang = String(getLang()).toLowerCase();
  const t = lang.indexOf("zh") === 0 ? TEXT.zh : TEXT.en;
  const [frame, setFrame] = ctx.useState<number>("hello_frame", 0);
  const model = ctx.useMemo("hello_model", createHelloModel, []);

  ctx.useMemo("hello_frame_source", function () {
    model.onChange(setFrame);
    setInterval(function () { model.tick(); }, STEP_INTERVAL_MS);
    return null;
  }, []);

  /** 页面小节统一的卡片外观。 / Shared card look for the page sections. */
  function card(title: string, children: ComposeNode[]): ComposeNode {
    return UI.Card(
      { fillMaxWidth: true, containerColor: colors.surface, elevation: 1 },
      UI.Column(
        { fillMaxWidth: true, padding: 14, spacing: 8 },
        [UI.Text({ text: title, style: "titleMedium", color: colors.onSurface }), ...children]
      )
    );
  }

  return UI.LazyColumn(
    { fillMaxSize: true, padding: 16, spacing: 12 },
    [
      UI.Column({ fillMaxWidth: true, spacing: 4 }, [
        UI.Text({ text: t.title, style: "headlineMedium", color: colors.onSurface }),
        UI.Text({ text: t.subtitle, style: "bodyMedium", color: colors.onSurfaceVariant })
      ]),
      card(t.uiTitle, [
        UI.Text({ text: t.uiBody, style: "bodyMedium", color: colors.onSurfaceVariant }),
        UI.Text({ text: t.counter + model.count, style: "titleMedium", color: colors.primary }),
        UI.Button({ text: t.click, fillMaxWidth: true, onClick: function () { model.click(); } }),
        UI.Button({ text: t.toastButton, fillMaxWidth: true, onClick: function () { ctx.showToast(t.toastText); } })
      ]),
      card(t.frameTitle, [
        UI.Text({ text: t.frameBody, style: "bodyMedium", color: colors.onSurfaceVariant }),
        UI.Text({ text: t.frameLabel + frame, style: "titleMedium", color: colors.primary }),
        UI.Button({ text: t.nextFrame, fillMaxWidth: true, onClick: function () { model.commit(); } }),
        UI.Button({ text: model.autoStep ? t.autoOn : t.autoOff, fillMaxWidth: true, onClick: function () { model.toggleAutoStep(); } }),
        UI.Text({ text: t.autoHint, style: "bodySmall", color: colors.onSurfaceVariant })
      ]),
      card(t.xmlTitle, [
        UI.Text({ text: t.xmlBody, style: "bodyMedium", color: colors.onSurfaceVariant }),
        UI.Text({ text: t.xmlSample, style: "bodyLarge", color: colors.primary }),
        UI.Text({ text: t.xmlResult, style: "bodySmall", color: colors.onSurfaceVariant })
      ]),
      card(t.lifecycleTitle, [
        UI.Text({ text: t.lifecycleBody, style: "bodyMedium", color: colors.onSurfaceVariant })
      ]),
      UI.Text({ text: t.footer, style: "labelMedium", color: colors.onSurfaceVariant })
    ]
  );
}

