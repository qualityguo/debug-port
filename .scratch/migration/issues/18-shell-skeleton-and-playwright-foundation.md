# 18: 外壳骨架与 Playwright 地基

**What to build:** 把 M0 的单终端原型 App.tsx 改造成正式外壳的骨架：标签栏、页面区（按页面种类挂组件的插槽）、状态栏（核心连接状态 + 临时提示）、「退出」入口。本地接口补显式退出方法 `exit`，核心走与空闲退出同一条收尾路径。同时立起 Playwright 地基：驱动系统 Edge（headless），fixture 起真的 `serve` 实例（临时实例目录、令牌取自发现文件），板子那头用假板子充当，对齐清单驱动的场景从这张票开始积累。M0 的 xterm.js 键入路径保住，作为终端页占位组件（连接表单与快捷键归 21）。

**Blocked by:** None (can start immediately).

**Status:** resolved（2026-12-08 清账：随 M6 验收批次一并收口，实现早已落地，仅补记状态）

**Spec:** `.scratch/migration/spec.md`（迁移）User Stories 11、12（提示与收尾）、Implementation Decisions「工程与外壳」「实例的生命周期」。对应方案第 5 节 M4 一节、第 6 节对齐清单。测试走接缝 3（Playwright 对 `serve` 模式，板子那头接缝 4 充当）；`exit` 方法走接缝 1。

- [x] 外壳骨架：标签栏（含加号占位，语义归 19）、页面区插槽、状态栏（核心连接三态文案保留 M0 语义）、退出入口
- [x] 临时提示机制：状态栏消息显示几秒后自动消失（触发源由后续票接入：连接开、记录中、出错；这张票立机制、样式与队列规则——新提示顶掉旧提示）
- [x] `exit` 接口方法：核心收尾与空闲退出同一条路（记录文件写完整、连接断开、实例退出）；外壳调用后显示已断开态；前台 Ctrl+C 语义不变；接缝 1 测试覆盖收尾
- [x] 页面区按种类渲染：终端页占位组件保住 M0 的 xterm 键入路径（watchPage、流帧、onData）；收发页占位显示页面信息（表单归 20）
- [x] Playwright 地基：config 用系统 Edge channel（headless）；fixture 起 `serve` 实例（`DEBUG_PORT_INSTANCE_DIR` 指临时目录，地址与令牌从发现文件读，测试隔离照 spec）；假板子充当板子；导航地址带令牌片段
- [x] 冒烟场景至少两条：开壳后状态栏到「已连接」；带 `--serial`/`--ssh` 启动页时标签栏可见对应标签
- [x] 场景约定成文：对齐清单里一条非纯外观要点 = 一条场景，命名贴清单原文；纯外观项（配色、圆角、尺寸）登记进人工清单文件（24 汇总交维护者）
- [x] `just check` 加 e2e 步骤并全绿

## Notes

- 浏览器选型已定：系统 Edge channel（M0 量测证明这台机 headless Edge 可用，零 sudo）；Edge 即 Chromium 内核，spec「Playwright 驱动 Chromium」照足。若某天 Edge 不可用，退路是装 Playwright 自带 Chromium（需要维护者 sudo 装系统库，spec 第 11 节预告过）。
- 令牌与来源校验照旧（ADR 0003）：Playwright 从地址 `#` 片段带令牌，导航来源天然合法，不需要绕过访问控制。
- 旧版没有退出按钮（关窗即退出）；浏览器关标签页不等于核心退出，所以「退出」入口是新版必备，位置（状态栏右端或标签栏右端）实现者定，行为只有一条：调 `exit`，核心收尾退出。
- M0 原型的「连接断了重新启动」文案与三态照搬，这是外壳自己的逻辑，vitest 可覆盖的部分（状态机、文案选择）不进 Playwright。

## Comments

**2026-12-07 实现（代理，worktree `ccode-xe8jo`，分支 `ccode/ccode-xe8jo`，基于 main tip 07ab0e9）。** Checklist 逐条落点，提交按 TDD 红-绿小步走：

1. **`exit` 接口方法**（b1f5a3e）：M3 票 16 落的显式退出当时叫 `quit`（占位名），票面明确要 `exit`，遂改名——`crates/dbg-app/src/core.rs` 的 METHODS 总表与 dispatch 臂、回答改 `{ "exiting": true }`，收尾路一字未动（空闲退出 / Ctrl+C / exit 同一条）。接缝 1 测试：`tests/instance_lifecycle.rs` 的 `exit_ends_the_instance_and_removes_the_discovery_file`、`exit_closes_the_connections_like_the_idle_exit_does`，新增 `exit_finishes_the_record_file_like_shutdown_does`（退出把记录文件写完整；同款 shutdown 版在 record_files.rs，同一条收尾路）。前台 Ctrl+C 语义不变（`shutdown_ties_up_the_same_loose_ends` 照旧）。
2. **临时提示机制**（f73c8fc）：`ui/src/shell/notice.ts` 的 `NoticeSlot`——单槽，新提示顶掉旧提示、到时自动消失（默认 3000 毫秒，逐条可传；旧版 `statusBar().showMessage` 的语义），样式 `.notice`。vitest 假时钟覆盖（顶掉、到时消失、手动清、默认时长）。触发源（连接开、记录中、出错）未接——19/20 的事；机制已挂进状态栏，有提示才渲染。
3. **Playwright 地基**（7b9fba2）：`ui/playwright.config.ts` 用系统 Edge（channel msedge、headless，零 sudo，`@playwright/test` 1.65.2 无 install 脚本、不下载浏览器）；夹具 `ui/e2e/harness.ts` 起真 `serve` 进程——`DEBUG_PORT_INSTANCE_DIR` 与 `XDG_CONFIG_HOME` 都指临时目录（测试隔离照 spec，连设置也不碰真实用户配置）、`--listen 127.0.0.1:0` 让系统挑临时端口、地址与令牌从发现文件读（不靠打印行）、假板子（`fake_board` 例程，`--port 0`，地址从打印读）充当板子、导航地址带令牌 `#` 片段（ADR 0003）。e2e 的 TS 工程挂进 `tsc -b`（`tsconfig.e2e.json`）；eslint 对 e2e 关 react-hooks（夹具的 `use` 是 Playwright 的出口，不是 React 钩子）、开 Node 全局名。`just check` 尾部加 `e2e` 步骤（次序有讲究：先 `ui-build` 出产物、再 `cargo build` 嵌进可执行文件——build.rs 盯着 ui/dist）。
4. **页面区挑选规则**（c4453c8）：`ui/src/shell/pageArea.ts` 的 `resolveSelection`（选中的还在就保持，没了落回第一个）与 `pageKindOf`（terminal/send_receive/unknown），vitest 覆盖。标签交互语义（新建、关闭确认、拖动、恢复）不在本票。
5. **外壳骨架**（273ed8b）：`ui/src/App.tsx` + `App.css`——标签栏（`.tabbar`，加号 `.tab-add` disabled 占位）、页面区插槽（没选中的页面挂着但隐藏，终端画面不因切标签丢失）、状态栏三态文案照搬 M0 一字未改、退出入口放状态栏右端（票面候选之一）。终端页占位 `shell/TerminalPage.tsx`：M0 的 xterm 键入路径原样搬入（watchPage、流帧、onData 一行没改，`protocol/connection.ts` 未动），每个终端页一条自己的连接（M0 就是这么跑通的）；没看过的终端页不挂连接不抢焦点，首次选中才开。收发页占位 `shell/SendReceivePage.tsx` 亮页面信息（标题、连接类型、target、三态、原因、计数）。M0 的 `choosePage`（单终端挑页逻辑）退役删除，`pageNumberOf` 与其测试保留；原型壳上的 target 显示退役，页面信息归占位组件亮。
6. **场景与退出行为的关键发现**：核心收尾不会替外壳关 WebSocket——axum 优雅关闭不等已升级的连接，`shell_session` 里本地留着的 `out` 克隆也让套接字任务收不了尾（实测：exit 回答到手、套接字十秒不关）。处置：外壳调 `exit` 拿到回答（或连接先断）后关自己的套接字，三态文案如实落到已断开（e2e 钉住）。服务端这半个口子（外壳主动断开后套接字任务才收）不影响现有语义与任何测试，留给后续票顺手时收。
7. **场景**（`ui/e2e/shell.spec.ts`，6 条全绿）：开壳后状态栏到「已连接」；`--serial`/`--ssh` 启动页时标签栏可见对应标签（两条；serial 用编造的设备路径——启动页不挑设备在不在，页面照开）；终端页占位保住 M0 的键入路径（真实键入 hi⏎，板子回显 you typed it；报时行先证流帧在进——夹具给假板子加了 `--say-every 2`，外壳加入前的字节流不回放，晚到的外壳靠报时看数据在流）；收发页占位显示页面信息（经接口 new_page 后刷新——外壳还没有页面列表事件，归 19）；退出入口调 exit 显示已断开态。M0 量测的接缝未动：`.status`/`.terminal` 类名保留、单页启动时终端默认选中并聚焦，`measure.mjs` 无需改。
8. **场景约定成文**：`docs/场景约定.md`（一条非纯外观要点 = 一条场景、命名贴清单原文、纯逻辑归 vitest、接口断言归接缝 1、跑法）；`docs/人工核对清单.md` 起档（本票无登记项，骨架每条要点都是行为；票 23 主题时逐条登记，24 汇总）。
9. **`just check` 全绿**（67ce6d1 后复跑）：fmt / clippy -D warnings / cargo test --workspace / cargo deny --offline / ui-typecheck / ui-lint / vitest（41 条）/ ui-build / e2e（6 场景）。

**2026-12-08 M4 收口：实现、双轴评审、评审修复全落（77a09f1 已并入 main，复跑 check 全绿 vitest 113 / e2e 54），评审对本票无专项发现。翻 ready-for-human，待维护者验收。**
