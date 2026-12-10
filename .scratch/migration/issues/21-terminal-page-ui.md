# 21: 终端页界面：连接表单、逐键与快捷键、行列同步

**What to build:** 终端页的完整界面。串口与 SSH 双模式连接表单（SSH 凭据记忆，密码不落盘）；逐键发送与 Tab、粘贴、复制等快捷键；行列随窗口变化并同步远端；重连保留画面；右键菜单；空态提示。M0 的 xterm.js 键入路径已在 18 保住，这张票把它补成完整终端页。

**Blocked by:** 18.

**Status:** resolved（2026-12-08 清账：随 M6 验收批次一并收口，实现早已落地，仅补记状态）

**Spec:** `.scratch/migration/spec.md` User Stories 58–75。对应方案第 5 节 M4、第 6 节对齐清单「终端页」段。测试走接缝 3（板子那头接缝 4 充当：伪终端对、进程内 SSH 测试服务器）；SSH 记忆的设置键走接缝 1。

- [x] 连接表单双模式：串口模式（参数与收发页一致，`transport_list` 枚举）与 SSH 模式（主机/端口/用户/密码，密码密文显示，默认 127.0.0.1 / 22 / root / 空）
- [x] SSH 记忆：记住主机、端口、用户，密码不落盘——设置模型补 `terminal` 键（照旧版键名 `terminal/ssh_host`/`ssh_port`/`ssh_user`），连接成功后写回；接缝 1 测试
- [x] 连接语义：走 `connect`（切模式填凭据、换设备断旧连接，票 11 全语义）；认证失败或远端断开得到提示并回已关闭
- [x] 逐键发送：每键即发，回车、退格、方向键、F1–F4、Ctrl 加字母发对应字节；Tab 和 Shift+Tab 送到板子、不被焦点导航吃掉
- [x] 粘贴与复制：Ctrl+V 粘贴时换行统一转回车；Ctrl+Shift+C 复制选中内容
- [x] 右键菜单：复制、粘贴、清屏（`clear_screen` 接口在票 12）
- [x] 行列同步：窗口大小变化时 `set_term_size`（接口在票 12），SSH 时同步给远端 pty；场景断言全屏程序（vim/top 经假板子模拟）铺满
- [x] 重连保留画面：重连同目标不清屏（核心已保留——外壳收到 clear 帧才清，不自行清 xterm）；换目标才清屏
- [x] ANSI 仿真：16 色与 256 色、加粗、反显、下划线、斜体、光标定位、宽字符——xterm.js 承担，场景用假板子喂序列断言屏幕可见文本
- [x] 滚动与空态：新输出自动滚到底、上翻时不被拽回；未连接显示空态提示
- [x] 记录挂点：勾选「记录」的 UI 就位（类型固定可读文本），选文件流程归 22
- [x] Playwright 场景：对齐清单「终端页」段逐条

## Notes

- 行为唯一权威是旧代码（ADR 0004）：`terminal.py` 的界面部分（键位表、默认值、记忆时机）；SSH 指纹自动接受是已追认的行为（第 10 节第 10 条），界面不拦。
- 终端字符集固定 UTF-8 增量解码（核心已做，票 12/13）；界面没有字符集切换。
- 键位与焦点处理是外壳自己的逻辑，能 vitest 的（键位映射表）不进 Playwright；「Tab 不被吃」「粘贴转回车」这类要真浏览器才作数的进场景。
- xterm.js 的显示边界与旧版 Qt 终端可能有细微差别（第 10 节第 3 条已追认），场景断言以可见文本和颜色类为准，不逐像素对。

## Comments

**2026-12-07 实现（代理，worktree m4-21-terminal-ui，分支 ccode/m4-21-terminal-ui，基于 main tip 8f0d0c9，并入 main tip 7081b6b 后复验）。** Checklist 逐条落点，提交按 TDD 红-绿小步走：

1. **设置模型补 `terminal` 键**（660c822）：`crates/dbg-core/src/settings.rs` 的 `Terminal`——`ssh_host`/`ssh_port`(u16)/`ssh_user` 三字段，serde 字段默认值即旧版 `_restore_ssh_settings` 的缺省（127.0.0.1/22/root），`Default` 走空 JSON 反序列化与缺字段同一条路；密码故意不建模（文件里手塞 password 当未知字段忽略，测试钉住落盘 JSON 不含密码字样）。生成物：`just gen-types` 重出 `Terminal.ts`（bindings/ 与 ui/src/generated/ 两份入库），`tests/types.rs` 登记。
2. **SSH 连接成功后写回**（49b8e43）：`crates/dbg-app/src/core.rs` 的 `ToCore::BoardOpen` 臂——连接落地（`is_open`）才取 `PageSession::ssh_credentials()`（新访问器，只有终端页且已是 SSH 模式才给）写 `remember_terminal_ssh`，凭据没变不写盘；密码从不进设置。接缝 1：`crates/dbg-app/tests/settings.rs` 两条——成功连接写回主机端口用户且文件无密码、失败连接一字不写（连设置文件都不写出来）。
3. **表单纯逻辑**（7f7e0ba）：`ui/src/shell/terminalForm.ts`——`unifyNewlines`（粘贴换行统一转 \r，照旧版 paste_to_device）、`parseSshPort`（1~65535）、`sshTarget`（旧版 current_device 的 ssh://[user@]host:port 形状）、串口选项表（BAUD_RATES 等，照旧版 send_receive.py）；`ui/src/shell/termGrid.ts`——视口换算行列的整除与下限（旧版 `_term_size`）。vitest 覆盖，不进 Playwright。
4. **清屏帧到界面**（8f98f71）：`ui/src/protocol/connection.ts` 补 `onClear`——清屏帧只喊盯着的那页，字节流统计不动；金标准字节序列 vitest 钉住。
5. **终端页完整界面**（c132108）：`ui/src/shell/TerminalPage.tsx` 重写——M0 的键入路径原样保留（watchPage、流帧、onData 一行没动）；连接表单双模式（串口五参数 + 端口下拉 `list_serial_ports` 枚举、SSH 四行凭据密码密文默认 127.0.0.1/22/root/空，`get_settings` 读回记忆值）；连接开关走 `connect`（回答即页面信息），三态药丸 ● 已关闭/连接中…/已打开加原因行；Ctrl+Shift+C 复制选中、Ctrl+V/Ctrl+Shift+V 粘贴经 `attachCustomKeyEventHandler` 拦截（preventDefault 后自己读剪贴板、换行统一转回车再发）；右键菜单复制/粘贴/清屏（清屏走 `clear_screen`，人和 AI 看到同一份）；ResizeObserver + 150ms 去抖（旧版 RESIZE_DELAY_MS）重算行列，`terminal.resize` 与 `set_term_size` 各一份；收到清屏帧才清自己的 xterm（重连同目标没有清屏帧，画面保留）；「记录」勾选框走 `record`（kind 固定 'log' 可读文本），未选路径核心拒（「请先选择记录文件」）勾选如实弹回；空态提示照旧版原话，数据一到让位。顺手修了 `.page-slot[hidden]`（作者样式 display:flex 盖过 hidden 属性，多页面会叠影）。
6. **假板子与接缝 4 增补**（3f45827、3805c40）：`crates/dbg-transport/examples/fake_board.rs` 加 `--echo-keys`（控制键回显成 [UP]/[F1]/^A 这类可读名字，回显按批凑齐——转义序列分几次到也不拆开）、`--demo-ansi` 与 `demo` 命令（重放 ANSI 演示；开头先清屏回原点——光标定位是绝对行列，清了才不管两头的滚屏位置差多少）、`lines N`（吐编号行）、`top`（按远端伪终端自己的行列铺满一屏）、`--reject-passwords`（演认证失败）；`SshTestServer` 补 `start_rejecting_on(port)` 与 `window_size()`。接缝 4 只加不改，`--flood-mb`/`--serve-file`/`cat` 原样。
7. **场景**（`ui/e2e/terminal.spec.ts` 14 条 + harness 增补，3805c40）：checklist 原文逐条——连接表单双模式、SSH 记忆（连上后设置文件有主机端口用户、全文无密码，刷新后表单读回）、认证失败/远端断开得到提示并回已关闭（拒收密码板子 + killBoard 挂断）、逐键发送（方向键/F1–F4/Ctrl+A 回显成可读名字）、Tab 与 Shift+Tab 送到板子不被焦点导航吃掉（焦点仍在 xterm 的 textarea）、粘贴换行统一转回车（粘 'ls\r\npwd' 第一条当场执行、第二条留在提示符）、Ctrl+Shift+C 复制选中（双击选词→剪贴板读回）、右键菜单三条（清屏后标记消失）、行列同步（top 按远端 pty 行列铺满——行数与最后一行的行号对上，窗口变大后 top 重铺更大的屏）、重连同目标不清屏换目标才清屏、ANSI 仿真（可见文本 + xterm 类名：`xterm-bold`/`xterm-italic`/`xterm-underline-N`/反显画成 257 号前背景互换/16 色 `xterm-fg-1` `xterm-fg-2`/256 色 `xterm-fg-208`/定位在这在第 3 行/宽字符可见）、滚动（跟随底部、上翻钉住不被拽回、回底跟随恢复）、未连接空态提示。harness 给场景 `killBoard`/`boardAddr`/`configDir` 与拒收密码启动页。
8. **关键发现**：(a) xterm.js 的 onData 已逐键编好旧版键位表的全套字节（Tab \t、Shift+Tab \x1b[Z、F1–F4 SS3、Ctrl+字母控制符、回车 \r、退格 \x7f），键位映射表在新架构里是 xterm 的活，界面只剩剪贴板两条快捷键——键位逐字节的钉子落在假板子的 --echo-keys 场景上。(b) 页面状态还没有事件广播（票 19 落），已打开的页面按秒轮询 `pages`，远端断开、串口拔出才能到界面上；connect 的回答本身带扣答后的页面信息，认证失败当场就有——轮询是过渡，19 落事件后可拆。(c) xterm 6 的滚动条是自绘的（`.xterm-scrollable-element`），原生 scrollTop/scrollHeight 恒为视口大小，「在不在底部」从画面看（最后一行非空的是不是提示符）；上翻不被拽回是 xterm 原生行为。(d) 假板子的回显必须按批凑齐字节，否则 \x1b[A 这类序列被拆成单字节回显成 `[ESC][A`；命令回音按序拼进回显缓冲（旧假板子的字节顺序一字不差）。(e) 连接回答带原因的提示要强制上报（forceReason）——同样的认证失败再试一次也该再报一次，按秒轮询拿到的同一份原因才去重。
9. **接口缺口如实报**：串口全参数（波特率/数据位/停止位/校验/流控）的接口通路还没有——`ConnectParams` 只有 `device`，核心侧 `SerialSide::spec()` 固定 115200 8N1（票 11 语义）。终端页表单的五参数行照收发页的选项与默认值就位，连接按现有接口传设备路径；波特率等真正生效要等接口长出参数（与票 20 同一缺口，收发页 Comments 已记）。
10. **`just check` 全绿**（并入 main tip 7081b6b 后复验）：fmt / clippy -D warnings / cargo test --workspace / cargo deny --offline / ui-typecheck / ui-lint / vitest（73 条，含票 20 的 logic.test.ts）/ ui-build / e2e（33 场景 = 票 18 的 6 + 票 20 的 13 + 本票 14）。与票 20 的合并冲突两处都取并集：harness（SSH 拒收密码/killBoard/boardAddr/configDir 与收发页启动页/PTY 板子共存，假板子进程改名 `fakeBoardProc` 让开 `PtyBoard`）、CoreConnection（`onEvent` 与 `onClear` 并存）。

**2026-12-08 M4 收口：实现、双轴评审、评审修复全落（77a09f1 已并入 main，复跑 check 全绿 vitest 113 / e2e 54）。串口全参数缺口与票 20 同源，由票 25 收口；评审无本票专项发现。翻 ready-for-human，待维护者验收。**
