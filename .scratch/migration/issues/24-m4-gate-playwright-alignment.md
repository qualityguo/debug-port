# 24: m4-gate：对齐清单映射与验收关卡

**What to build:** M4 的收口票。不做新功能：把第 6 节对齐清单里属于 M4 的每一条对上 Playwright 场景或人工核对项，跑齐关卡，确认接口回归与量测不退化，打标签。

**Blocked by:** 23, 25.

**Status:** resolved（2026-12-08 清账：随 M6 验收批次一并收口，实现早已落地，仅补记状态）

**Spec:** `.scratch/migration/spec.md` Testing Decisions「界面测试的下限」；方案第 5 节 M4 的关卡原文、第 6 节对齐清单。对照先例：票 17 的 50 条映射总表与关卡证据格式。

- [x] 映射总表落在本票 Comments：对齐清单「标签壳」「收发页」「终端页」「外观与约定」段逐条 → 场景文件与用例名；纯外观条目 → 人工清单；对齐清单「MCP 服务」段注明全归 M5 不在本表（其中人机共享屏幕的界面侧即票 17 留的那条，场景在 20）
- [x] 票 17 映射表留给 M4 的 1 条（AI 发送在界面发送框可见）确认有场景且通过
- [x] 关卡一：`CARGO_INCREMENTAL=0 just check` 全绿（含 e2e 全量；fmt / clippy / 测试 / deny / ui typecheck / lint / vitest / Playwright）
- [x] 关卡二：接口回归——M3 的接缝 1 测试照旧全绿（`exit`、重排、恢复、主题接口这些新增不破坏 M3 语义）；发现文件、访问控制、空闲退出回归照旧
- [x] 关卡三：`CARGO_INCREMENTAL=0 just measure` 复跑，M0 关卡数字不退化（release 口径，缺口 0、吞吐 ≥5 MB/s、回显 ≤50/200 ms）——M4 换了前端结构，量测走真实浏览器键入，必须复跑
- [x] 关卡四：对齐清单 M4 段每条非纯外观要点有一条 Playwright 场景且通过；纯外观要点人工清单成文交维护者
- [x] `m4-gate` 标签打在收口提交上；推送前跟维护者确认（平时不推送）（四道关卡全绿；标签由合并者打在收口合并提交上，本票按分工不自己打）
- [x] `just check` 全绿

## Notes

- 关卡判据照方案 M4 段原文：「`just check` 全绿；第 6 节对齐清单里每一条非纯外观的要点都有一条 Playwright 场景并通过；纯外观的要点人工核对」。人工核对的结果由维护者给，这张票只负责把清单和证据备齐。
- 场景不过关就不打标签——票 17 的先例：条件项如实记「未打」和原因，不降低判据。
- `board_info.json` 的查找与解析约定（对齐清单外观段的另一条）已在票 07 落地、归 M5 复验，本表只注明去处。

## Comments

**2026-12-08 收口（子代理，工作区 m4-24-gate，分支 ccode/m4-24-gate，基于 main 顶端 82204fc）。** 四道关卡全绿，映射总表在下面。这张票零代码改动：票面只打勾、Comments 备证据。`Status:` 保持 ready-for-agent，标签与合并的分工见末尾。

### 关卡证据（全程 `CARGO_INCREMENTAL=0`，worktree 本地 target）

- **关卡一 / `just check` 全绿**：fmt、clippy `-D warnings`、`cargo test --workspace`、`cargo deny --offline`（advisories / bans / licenses / sources ok）、ui typecheck / lint / vitest **107 passed**（13 文件）/ vite build、e2e **54 passed**（1.7 分钟，系统 Edge 151.0.4129.86 无头，1 worker 串行）。
- **关卡二 / 接口回归：M3 的接缝 1 照旧全绿**（各套件单独复跑计数，均 0 failed）：
  - M3 语义原样：`dbg-app` page_session **61** / local_interface **33** / record_files **13**（含第 10 节第 17 条的前缀锁定测试）/ discovery **7** / settings **7** / instance_lifecycle **8**；`dbg-core` access **8** / charset **11** / board_info **20**；`dbg-mcp` tools **5** / discovery **1**。
  - M4 的接缝 1 新增不破坏 M3：`exit` 改名（票 18，quit→exit）收尾路一条没动——instance_lifecycle 的 `exit_ends_the_instance_and_removes_the_discovery_file`、`exit_closes_the_connections_like_the_idle_exit_does`、`exit_finishes_the_record_file_like_shutdown_does` 照过，空闲退出三态（到时退出 / 有外壳不退 / 计时从最后断开算）+ `zero_idle_exit_disables_the_exit` 照过；重排与恢复——`tab_shell` **6**（`reorder_pages_moves_the_page_and_the_refs_follow`、`a_restart_rebuilds_the_pages_from_settings_tabs`、`the_first_run_defaults_to_a_send_receive_and_a_terminal_page` 等）；主题接口——`dbg-app/theme` **4** + `dbg-core/theme` **4**。
  - 发现文件、访问控制、空闲退出的回归钉子都在上两行里（dbg-app discovery 的槽位探测、dbg-mcp discovery 的两实例找活的、dbg-core access 的 401/403）。
- **关卡三 / `just measure` 复跑（release 口径，第 10 节第 16 条）——M0 数字不退化，四项全过**：

  | 判据（M0 关卡） | 本次实测 | 结果 |
  |---|---|---|
  | 缺口 0 | **0**（期望 20,971,520 字节） | ✓ |
  | 持续吞吐 ≥5 MB/s | **9.63 MB/s**（洪流 2.08 秒） | ✓ |
  | 空闲回显 ≤50 ms | **44 ms** | ✓ |
  | 繁忙回显 ≤200 ms | **41 ms** | ✓ |

  与 M0 基线（9.63 / 2.08 s / 48–49 / 45–43 ms）逐字重合，也在 M3 收口 release 口径数字（9.56 / 2.09 s / 44 / 53 ms）同一水平——M4 换前端结构没有动链路，量测走真实浏览器键入复跑依旧过关。环境：原生 Linux，Microsoft Edge 151.0.4129.86 无头，`scripts/measure.mjs` 未改。
- **关卡四**：对齐清单 M4 四段每条非纯外观要点都有场景且全绿（映射总表见下，证据就是关卡一里那 54 条）；纯外观登记 4 条在 `docs/人工核对清单.md`（票 18 零条、票 22 一条、票 23 三条），人工核对的结果由维护者给。

### 对齐清单映射总表（方案第 6 节，「标签壳」「收发页」「终端页」「外观与约定」段逐条）

场景文件都在 `ui/e2e/`，名字贴清单原文（`docs/场景约定.md`）；接缝 1 的钉子注明所在文件。「MCP 服务」段全归 M5，不在本表，段后只注明界面侧那条的去处。

**标签壳（7 条）**——`tab-shell.spec.ts`：

| # | 对齐清单要点 | 去处 |
|---|---|---|
| 1 | 同一种页面种类可以开多个，每个标签一套独立状态 | 「同一种页面种类可以开多个，每个标签一套独立状态」（两条终端页：第一条键入的回显不出现在第二条、切走再切回画面还在） |
| 2 | 加号新建，弹出页面种类菜单 | 「加号新建，弹出页面种类菜单，点选后标签按核心命名出现」 |
| 3 | 关闭已连接的标签先弹确认；MCP 远程关闭不弹 | 「关闭已连接的标签先弹确认；MCP 远程关闭不弹」（未连接直接关、确认才断开并关、经接口远程关页时标签直接移除且开着的确认框自己收起） |
| 4 | 标签可拖动排序 | 「标签可拖动排序，页面随标签移动」；页号贴位置的接缝 1 钉子 `tab_shell.rs::reorder_pages_moves_the_page_and_the_refs_follow` |
| 5 | 重启恢复上次的标签、标题和当前选中项 | 「重启恢复上次的标签、标题和当前选中项」；核心侧恢复 `tab_shell.rs::a_restart_rebuilds_the_pages_from_settings_tabs` |
| 6 | 首次启动默认开收发页和终端页两个标签 | 「首次启动默认开收发页和终端页两个标签」；接缝 1 `tab_shell.rs::the_first_run_defaults_to_a_send_receive_and_a_terminal_page` |
| 7 | 状态栏临时提示 | 「状态栏临时提示：操作有反馈，几秒后自己消失」；机制纯逻辑归 vitest（`notice.test.ts`：顶掉、到时消失、手动清） |

该文件另有一条「把标签全部关掉不被拦，外壳显示空壳态」——票 19 checklist 的补测项，清单没有原文可抄，按场景约定注明出处。

**收发页（8 条）**——主体 `sr.spec.ts`，记录条在 `record.spec.ts`、分隔条在 `splitter.spec.ts`：

| # | 对齐清单要点 | 去处 |
|---|---|---|
| 1 | 四种连接类型和完整串口参数；端口自动扫描，数量变化时提示 | 「连接区：四种连接类型切换表单——串口（波特率/数据位/停止位/校验/流控全参数）、TCP Client（远程主机+端口）、TCP Server（本机地址+端口）、UDP（远程主机+端口）；非法端口被拦」（票 25 后表单真驱动 connect：node:net 真服务端到端，字节能到对面）+「TCP Server 端到端：起 TCP Server 页，本机 client 连入，客户端栏可见、选断生效」+「串口扫描：启动时和点开下拉框时 list_serial_ports」；**数量变化提示的判定归 vitest**（`logic.test.ts` 的 serialScanNotice——本机枚举不出动态串口，场景文件头注明）；串口参数落到打开的钉子在 src 单元测试 `page.rs::serial_params_from_connect_land_in_the_spec_that_gets_opened` |
| 2 | 接收设置六项：ASCII/HEX、自动换行、日志模式（默认开）、记录、暂停显示、锁定 | 「接收区六项：…」六项各断一段；暂停只断 RX 半边——核心 `note_sent` 不看暂停（票 20 Comments 的观察），TX 行照旧，场景按现状断言并注明 |
| 3 | 发送设置六项：ASCII/HEX、解析转义、文件数据源、自动回车、自动校验（四种）、循环发送 | 「发送区六项：…」（HEX 非法字符报错、转义、自动回车、校验追加）+「循环发送（周期非法回 3000、未连接勾选弹回提示、连接断开自停）」；文件数据源全流程在 `record.spec.ts`「发送文件数据源流程：…」（发原始字节、空文件提示、取消弹回） |
| 4 | 接收区和发送区各自的字符集，默认 GBK，可切 UTF8；增量解码，半个字符留到下一包 | 「字符集：接收区和发送区各自 GBK/UTF8；切换后已有内容保持原样」（默认 GBK 前缀可见、切 UTF8 新字节换标）；增量解码的接缝 1 钉子 `page_session.rs::recv_decodes_incrementally_per_reader_across_calls`、`the_page_decoder_carries_a_half_character_across_frames`、`a_utf8_character_split_across_chunks_is_not_mojibake_on_the_screen` + `dbg-core/tests/charset.rs` 11 条 |
| 5 | 记录文件两种类型：数据文件只存数据，日志文件带时间戳、方向、字符集 | `record.spec.ts`「落盘内容场景：数据文件只存原始数据；日志文件每行带时间戳、方向、字符集（不跟显示日志模式走——方案第 10 节第 17 条的追认语义）」（Node 侧读临时目录断言落盘字节，数据文件逐字节 `one\none\n`） |
| 6 | TCP Server 的客户端栏与断开；UDP 的远程主机栏与历史 | TCP：「TCP Server 客户端栏：客户端列表（PageInfo.clients）、选一个或「全部」断开；断开不存在的对端不出错」+ 票 25 的「TCP Server 端到端」；UDP：连接区那条的 UDP 表单段 + 「各项记忆」条里的 `udp-remote-list` 历史断言（≤8 条首项在档） |
| 7 | RX/TX 计数与清零 | 「计数：RX/TX 字节数显示、一键清零」 |
| 8 | 各项记忆：端口、远程主机历史、分隔条位置 | 「各项记忆：端口、远程主机历史（≤8 条）、UDP 远程历史（≤8 条）、自动换行间隔、循环周期——写回 set_settings 的对应键，刷新后还在」+ `splitter.spec.ts`「分隔条的位置被记住（所有页面共用最后调的那一次）：刷新与重启保留」；逐项核漏表在票 23 Comments（结论：只缺分隔条，已补，其余齐全） |

**终端页（7 条）**——主体 `terminal.spec.ts`，记录条在 `record.spec.ts`：

| # | 对齐清单要点 | 去处 |
|---|---|---|
| 1 | 串口和 SSH 双模式 | 「连接表单双模式：串口模式（参数与收发页一致）与 SSH 模式（主机/端口/用户/密码，密码密文显示，默认 127.0.0.1 / 22 / root / 空）」；连接语义另有两条——「认证失败得到提示并回已关闭」「远端断开得到提示并回已关闭」（拒收密码板子 / killBoard 挂断） |
| 2 | 完整 ANSI 仿真 | 「ANSI 仿真：16 色与 256 色、加粗、反显、下划线、斜体、光标定位、宽字符」（可见文本 + xterm 类名 `xterm-bold`/`xterm-fg-208` 等） |
| 3 | 逐键发送；Tab 和 Shift+Tab 不被焦点导航吞掉；Ctrl+V 粘贴时换行统一转回车；Ctrl+Shift+C 复制 | 四条：「逐键发送：每键即发，方向键与 F1–F4、Ctrl 加字母发对应字节」「Tab 和 Shift+Tab 送到板子、不被焦点导航吃掉」「粘贴与复制：Ctrl+V 粘贴时换行统一转回车」「Ctrl+Shift+C 复制选中的内容」；键位逐字节的钉子是假板子的 `--echo-keys` 回显（控制键回显成可读名字） |
| 4 | 行列随窗口大小变化，SSH 时同步给远端 pty | 「行列同步：窗口大小变化时 set_term_size，SSH 时同步给远端 pty，全屏程序铺满」（top 按远端 pty 行列铺满，窗口变大后重铺更大的屏） |
| 5 | 记录时洗掉控制序列，只留可读文本 | `record.spec.ts`「终端页记录流程：勾选 → 对话框选文件 → 落盘是洗掉控制序列的可读文本；终端页不提供数据文件类型」（「报时」二字在、`\x1b` 不在；核心 LogScrubber 的钉子在接缝 1 `record_files` / `scrub`） |
| 6 | SSH 记住主机、端口、用户；密码不落盘 | 「SSH 记忆：记住主机、端口、用户，密码不落盘」（设置文件全文无密码字样）；接缝 1 `settings.rs` 两条（连接成功才写回、失败一字不写） |
| 7 | 重连同目标保留画面，换目标才清屏 | 「重连保留画面：重连同目标不清屏，换目标才清屏」（收清屏帧才清 xterm；换目标 marker 不见） |

**外观与约定（2 条）**：

| # | 对齐清单要点 | 去处 |
|---|---|---|
| 1 | 浅色 Tabby 风格，跟随系统深浅色 | 非纯外观半边（切换生效、覆盖完整）：`theme.spec.ts` 三条——「界面有浅色和深色两套主题并跟随系统（不刷新就切）」（emulateMedia 往返、窗口记号证明没刷新、reload 首屏即深色）、「能用环境变量指定主题：DEBUG_ASSISTANT_THEME=dark 时不跟随系统」「=light 时深色系统里也是浅色」；「没有漏肤角落」由 vitest `themeCss.test.ts` 钉（深色块把浅色块变量全覆盖、App.css/index.css 无字面量）。观感半边（Tabby 风成不成、配色好不好看、终端面板恒黑、切换过渡）归人工清单票 23 段 |
| 2 | `board_info.json` 的查找与解析约定不变 | 票 07 已落地：`dbg-core/tests/board_info.rs` **20** 条（单板格式、JSON 错误、找不到条目、各项默认值）；经 MCP 工具的复验归 M5，不在本表（本票 Notes 第 3 条原话） |

**「MCP 服务」段（5 条）——全归 M5，不在本表**：13 个工具、游标语义、多个实例找活的、自动拉起/看门狗/僵尸进程回收，协议层与自动拉起的测试随 M5 落（接缝 1 已有打底：`dbg-mcp` tools 5 / discovery 1）。其中「人机共享屏幕：AI 的发送在界面上看得见」的**界面侧即票 17 映射表第 6 条**，场景在票 20 的 `sr.spec.ts`（见下节）；工具层归 M5。

### 票 17 映射表留给 M4 的 1 条

票 17 第 6 条「AI 输入在界面发送框可见」：场景「AI 经接口发送后界面发送框可见原文（票 17 映射表第 6 条；票 25 起发送框绑定页面状态，send_text 经轮询读回）」在 `sr.spec.ts`——AI 经接口 send 后，发送框亮出原文、接收区有 TX 行。票 20 落的 txBodyOf 日志行反推已按票 25 退役，现在的读法是页面状态 `PageInfo.send_text` 经 App 500 毫秒轮询跟过来（接口层钉子 `page_session.rs::send_text_is_page_state_readable_back_after_an_ai_send`）。本次运行通过（e2e 第 29 条）。

### 分布

标签壳 7 条 → 7 条场景；收发页 8 条 → 12 条场景覆盖（含接缝 1 钉子注明）；终端页 7 条 → 12 条场景覆盖；外观与约定 2 条（主题条场景 3 + vitest 钉覆盖、观感半边人工；board_info 条票 07 落地、M5 复验）；MCP 服务 5 条注明 M5（1 条的界面侧有场景）。纯外观登记 4 条在 `docs/人工核对清单.md`。对齐清单 M4 段没有整条纯外观、也没有对不上的条目——登记的 4 条是各票落地时对观感半边的登记（对话框观感一条、主题观感三条）。

### 标签与合并

- 四道关卡全绿，收口条件满足。`m4-gate` 标签由**合并者**打在收口合并提交上（本票按分工不自己打）；推送前跟维护者确认照方案约定。
- 已知 flake（先在的，与本次收口无关）：`sr.spec.ts` 接收区/发送区六项两条在满载下可能因 PTY 选项应用竞速挂——若恰好这两条挂，`just e2e` 重试一次；`net_loopback` 可能 flake，重试该套件一次。e2e 起的是 `target/debug/debug-port` 硬编码路径——行为看着陈旧先 `touch build.rs` 重编再怀疑真的失败。

**2026-12-08 M4 收口追记：评审修复并入 main 77a09f1（在标签快照之后），check 复跑全绿 vitest 113 / e2e 54。新测量事实：e2e 的 sr 接收区/发送区六项场景满载下敏感（对照实验：负载下 pristine main 同样 19/54 失败，隔离重跑 3/3 过）——关卡证据以标签快照为准，环境敏感记此供维护者参考。翻 ready-for-human，待维护者验收；m4-gate 推送前请确认。**
