# 23: 主题与记忆收口

**What to build:** 浅色 Tabby 风格的两套主题、跟随系统深浅色、`DEBUG_ASSISTANT_THEME` 环境变量强制；分隔条位置记忆；对齐清单里「各项记忆」的逐项核漏。主题的环境变量读取点已定：核心进程读（`serve` 进程拥有环境），经本地接口给外壳——浏览器读不到进程环境变量。

**Blocked by:** 19, 20, 21, 22.

**Status:** resolved（2026-12-08 清账：随 M6 验收批次一并收口，实现早已落地，仅补记状态）

**Spec:** `.scratch/migration/spec.md` User Stories 54–56、124–125。对应方案第 5 节 M4、第 6 节对齐清单「外观与约定」段。测试走接缝 3；主题接口走接缝 1。

- [x] 主题接口：核心启动时读 `DEBUG_ASSISTANT_THEME`（dark/light，未设=跟随系统），新小方法回生效主题（命名贴 wire 风格）；接缝 1 测试
- [x] 外壳应用：浅色为基准的全套主题变量，深色覆盖；`prefers-color-scheme` 实时跟随（matchMedia 监听，不刷新就切）；环境变量强制时不跟随
- [x] 两套主题下全部界面可用可读：标签壳、收发页、终端页、对话框、确认弹窗、状态栏（配色本身属纯外观走人工核对，这条验收的是「没有漏掉不换肤的角落」）
- [x] 分隔条记忆：收发页分隔条位置所有页面共用最后调的那一次（`window.splitter`），刷新与重启保留
- [x] 记忆核漏：对齐清单「各项记忆」逐项核对——端口、远程主机历史、UDP 历史、自动换行间隔、循环周期、SSH 主机/端口/用户、分隔条、标签布局；漏的补上，已齐的在票 Comments 记落点
- [x] 纯外观项人工清单：配色、圆角、尺寸等机器不核对条目登记成文（24 交维护者）
- [x] Playwright 场景：环境变量强制主题（fixture 带环境变量起实例）、跟随系统（`emulateMedia` 切深浅断言主题切换）、分隔条记忆

## Notes

- 浅色 Tabby 风格的视觉基准照方案与旧版 `theme.py`；「Tabby 风格」是观感描述不是逐像素复刻，机器核对到主题切换与覆盖完整为止，好不好看由维护者人工验。
- 核心读环境变量的时机是启动时，读进来的值不改设置文件（它是进程级的强制，不是持久偏好）；设置模型不加热键。
- 旧版的「窗口大小记忆」不适用（浏览器管窗口，第 10 节不适用项），不要实现。

## Comments

**2026-12-07 实现（代理，worktree m4-23-theme-memory，分支 ccode/m4-23-theme-memory，基于 main tip 6553c01，合并 main（票 25）后收口）。**

**主题接口（checklist 1）** — 类型在 `crates/dbg-core/src/wire/methods.rs`：`Theme` 枚举（`system`/`light`/`dark`，serde lowercase）+ `ThemeResult`，解析是纯函数 `Theme::from_env_value`（trim + 忽略大小写认 dark/light；未设、空串、认不出一律回 `system`——写错环境变量不让界面黑掉）。进程环境不进库：serve 入口 `src/main.rs` 读 `DEBUG_ASSISTANT_THEME`（旧名沿用，spec 行为 131），认不出的非空值打一行警后跟随系统，经 `Options.theme`（`crates/dbg-app/src/local_interface.rs`）交给 `Core`（`crates/dbg-app/src/core.rs` 存成字段），dispatch 新臂 `"theme"`（METHODS 总表同步），回答 `{"theme": "..."}`。接缝 1 测试 `crates/dbg-app/tests/theme.rs`（4 条：dark/light/system 从 Options 注入、无参数也行——测试不碰进程环境）；解析向量 `crates/dbg-core/tests/theme.rs`（4 条）；TS 生成物 `ui/src/generated/Theme.ts`/`ThemeResult.ts`（`just gen-types`）。16 处 `Options {` 字面量补 `theme: Theme::System`（机械连锁）。

**外壳应用（checklist 2）** — 折算规则 `ui/src/shell/theme.ts`：`resolveTheme(偏好, 系统深色)`（强制说了算，system 才看系统）+ `applyTheme`（根元素 `data-theme='dark'|'light'`，CSS 只对 dark 覆盖），vitest 向量在 `theme.test.ts`。`ui/src/App.tsx`：theme 方法拉偏好（失败按 system 走，不拦页面）、`matchMedia('(prefers-color-scheme: dark)')` 的 change 监听实时跟随、生效主题落 `data-theme`。**关键发现：** 夹具导航的地址带 `#` 令牌片段，再 `goto` 同一地址是**同文档导航不刷新**——「不刷新就切」的场景断言用窗口记号（设个 `window.live` 看它还在）证明确实没刷新，「刷新后首屏」用 `page.reload()`；`emulateMedia` 若抢在应用挂上监听之前调，change 事件没人收，场景要把「导航后实时切」和「reload 后首屏」分开走。

**覆盖完整（checklist 3）** — `App.css` 配色字面量全部收进顶部 `:root`（浅色基准，21 个变量：底色四层/文字三层/边框两层/强调/语义色/遮罩/阴影）与 `[data-theme='dark']` 两个变量块，全部规则改走 `var()`；`index.css` 的 body 同底色。机器验收是 `ui/src/shell/themeCss.test.ts`（3 条）：字面量不出变量块、深色块把浅色块变量全覆盖（缺一个就是切了主题还留浅色）、index.css 无字面量；检查器 `themeCss.ts` 对源文件做纯文本检查（vitest 的 `?raw` 对 CSS 给空串，改走 fs 读，读空先拦），经突变测试自证不空转。角落盘点：标签壳、加号菜单、收发页三区与右键菜单、终端页侧栏/右键菜单/空态、文件对话框、记录类型弹窗、关闭确认、状态栏三态+提示+退出全走变量。**观感决策：终端面板两套主题恒黑**（`--terminal-bg` 两块同值，xterm 默认配色不动）——Tabby 的观感是浅色主题里终端照样黑底；「终端页记录洗出的可读文本」走核心清洗器与主题无关。

**分隔条（checklist 4）** — 纯逻辑 `logic.ts`：`clampSplitter`（夹在 `SPLITTER_MIN_RECV_PX=140` / 容器高−`SPLITTER_MIN_SEND_PX=120` 里，小数取整，容器太小时退接收区最小）与 `splitterFromSettings`/`splitterToSettings`（`window.splitter` = [接收区高度, 发送区高度] 像素，第一格正整数才算数，旧档缺半边照默认），vitest 向量 9 条。页面 `SendReceivePage.tsx`：接收区/发送区之间 `.splitter` 把手（指针拖动，`setPointerCapture`），**松手走全新读改写**（get_settings → 改 window.splitter → set_settings，不走页面快照——外壳的 tabs 写回随时动过全量，陈旧快照会把别的键顶回去）；起页落存档位置，**被选中时重读一遍**（「所有页面共用最后调的那一次」在会话内也成立：别的页面拖完，这条页面的快照还是旧的）。场景 `ui/e2e/splitter.spec.ts`：真拖 120px → settings.json 落盘 → 切「收发 2」同位置 → 刷新保留 → **重启保留**。**关键发现：** 夹具的存档种子原来每次 `startServe` 都盖写 settings.json——重启场景的第二回把第一回落的 splitter 盖没了；改成已有档案不盖（第二回起的才算重启），对现有场景无感（各自的临时目录首启时文件必缺）。**接口缺口（跟票 21 的串口全参数同一类）：** 设置模型 `Window.splitter: Vec<u32>` 够用，但「实时跟随」依赖页面被选中时重读，两条收发页同屏并排时另一条不实时挪——本地接口没有「设置变了」的事件，要走实时就得加推送，本票按旧版语义（最后调的那次在下次打开/刷新生效）落地。

**记忆核漏（checklist 5）** — 逐项核对（对齐清单「各项记忆」+ spec 54/61）：

| 记忆项 | 设置键 | 落点 | 状态 |
|---|---|---|---|
| 端口 | `net.port` | 收发页起页播种 + 打开连接写回（`SendReceivePage.tsx` 的 load/toggleConnection） | 已有（票 20） |
| 远程主机历史（≤8） | `net.remote_hosts` | 同上，`rememberHistory` 规则 | 已有（票 20） |
| UDP 远程历史（≤8） | `net.udp_remotes` | 同上 | 已有（票 20） |
| 自动换行间隔 | `input.wrap_interval` | 起页播种 + 间隔落定写回（settleInterval） | 已有（票 20） |
| 循环周期 | `input.loop_interval` | 同上 | 已有（票 20） |
| SSH 主机/端口/用户 | `terminal.*` | 连接成功核心记（`core.rs` 的 `remember_terminal_ssh`，密码不建模不落盘）+ 终端页表单播种 | 已有（票 21） |
| 分隔条 | `window.splitter` | 本票（见上） | **本票补上** |
| 标签布局 | `tabs.keys/titles/current` | 外壳写回 + 核心按档重建（ADR 0002） | 已有（票 19） |
| 窗口大小 | — | 不适用（浏览器管窗口，票面 Notes 第 10 节不适用项） | 按票面不做 |

上面「已有」的机器钉子：`ui/e2e/sr.spec.ts`「各项记忆：端口、远程主机历史（≤8 条）、UDP 远程历史（≤8 条）、自动换行间隔、循环周期——写回 set_settings 的对应键，刷新后还在」、`ui/e2e/terminal.spec.ts`「SSH 记忆：记住主机、端口、用户，密码不落盘」、`ui/e2e/tab-shell.spec.ts`「重启恢复上次的标签、标题和当前选中项」。核漏结论：**只缺分隔条，已补；其余齐全无缺口。**

**纯外观人工清单（checklist 6）** — `docs/人工核对清单.md` 增「票 23」段三条：两套配色的观感（浅色 Tabby 风成不成、深色还认不认得出 M0）、深浅切换过渡与终端面板恒黑合不合意、分隔条把手样式，各带出处与落点；票 18 登记时留的那句「浅色归票 23」在此兑现。

**Playwright 场景（checklist 7）** — `ui/e2e/theme.spec.ts` 三条 + `ui/e2e/splitter.spec.ts` 一条，名字贴对齐清单原文（124/125/55）：跟随系统（浅→深→浅往返、计算色真换、记号证明没刷新、reload 首屏即深色）、强制深色不跟随、强制浅色在深色系统里也是浅色（防解析串值）、分隔条记忆。夹具 `harness.ts` 的 `ServeOptions.env` 带环境变量起实例（强制主题场景用）。全套 e2e 54 条绿（票 25 并入后）。

**给下一双（票 24 汇总）的话：** ① `App.tsx` 的主题偏好是外壳连接起来后经 `theme` 方法拉的，首屏到回答之间按系统深浅色顶住（matchMedia 初值），人看不出闪；② 强制主题的实例用 e2e 夹具 `env: { DEBUG_ASSISTANT_THEME: 'dark' }` 就能起，不用碰机器环境；③ 分隔条的最小高度常量（`SPLITTER_MIN_RECV_PX`/`SPLITTER_MIN_SEND_PX`）对着 App.css 两块的最小内容高度，改样式记得对一眼；④ `themeCss.test.ts` 会拦住任何想往 App.css 里写死颜色的手——加新配色先进变量块。

**2026-12-08 M4 收口：实现、双轴评审、评审修复全落（77a09f1 已并入 main，复跑 check 全绿 vitest 113 / e2e 54）。评审 H 项（Options 字面量加 Default）有据跳过：各测试字面量都覆写隔离字段，构造器省不了临时目录。翻 ready-for-human，待维护者验收。**

**2026-12-08 验收反馈：分隔条拖动「看不到变化」实为发送框定高（修复记在票 20），分隔条逻辑 recvHeight/clampSplitter 语义不变；存档的 [收,发] 与真实窗格一致。**
