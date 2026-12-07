# 18: 外壳骨架与 Playwright 地基

**What to build:** 把 M0 的单终端原型 App.tsx 改造成正式外壳的骨架：标签栏、页面区（按页面种类挂组件的插槽）、状态栏（核心连接状态 + 临时提示）、「退出」入口。本地接口补显式退出方法 `exit`，核心走与空闲退出同一条收尾路径。同时立起 Playwright 地基：驱动系统 Edge（headless），fixture 起真的 `serve` 实例（临时实例目录、令牌取自发现文件），板子那头用假板子充当，对齐清单驱动的场景从这张票开始积累。M0 的 xterm.js 键入路径保住，作为终端页占位组件（连接表单与快捷键归 21）。

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

**Spec:** `.scratch/migration/spec.md`（迁移）User Stories 11、12（提示与收尾）、Implementation Decisions「工程与外壳」「实例的生命周期」。对应方案第 5 节 M4 一节、第 6 节对齐清单。测试走接缝 3（Playwright 对 `serve` 模式，板子那头接缝 4 充当）；`exit` 方法走接缝 1。

- [ ] 外壳骨架：标签栏（含加号占位，语义归 19）、页面区插槽、状态栏（核心连接三态文案保留 M0 语义）、退出入口
- [ ] 临时提示机制：状态栏消息显示几秒后自动消失（触发源由后续票接入：连接开、记录中、出错；这张票立机制、样式与队列规则——新提示顶掉旧提示）
- [ ] `exit` 接口方法：核心收尾与空闲退出同一条路（记录文件写完整、连接断开、实例退出）；外壳调用后显示已断开态；前台 Ctrl+C 语义不变；接缝 1 测试覆盖收尾
- [ ] 页面区按种类渲染：终端页占位组件保住 M0 的 xterm 键入路径（watchPage、流帧、onData）；收发页占位显示页面信息（表单归 20）
- [ ] Playwright 地基：config 用系统 Edge channel（headless）；fixture 起 `serve` 实例（`DEBUG_PORT_INSTANCE_DIR` 指临时目录，地址与令牌从发现文件读，测试隔离照 spec）；假板子充当板子；导航地址带令牌片段
- [ ] 冒烟场景至少两条：开壳后状态栏到「已连接」；带 `--serial`/`--ssh` 启动页时标签栏可见对应标签
- [ ] 场景约定成文：对齐清单里一条非纯外观要点 = 一条场景，命名贴清单原文；纯外观项（配色、圆角、尺寸）登记进人工清单文件（24 汇总交维护者）
- [ ] `just check` 加 e2e 步骤并全绿

## Notes

- 浏览器选型已定：系统 Edge channel（M0 量测证明这台机 headless Edge 可用，零 sudo）；Edge 即 Chromium 内核，spec「Playwright 驱动 Chromium」照足。若某天 Edge 不可用，退路是装 Playwright 自带 Chromium（需要维护者 sudo 装系统库，spec 第 11 节预告过）。
- 令牌与来源校验照旧（ADR 0003）：Playwright 从地址 `#` 片段带令牌，导航来源天然合法，不需要绕过访问控制。
- 旧版没有退出按钮（关窗即退出）；浏览器关标签页不等于核心退出，所以「退出」入口是新版必备，位置（状态栏右端或标签栏右端）实现者定，行为只有一条：调 `exit`，核心收尾退出。
- M0 原型的「连接断了重新启动」文案与三态照搬，这是外壳自己的逻辑，vitest 可覆盖的部分（状态机、文案选择）不进 Playwright。
