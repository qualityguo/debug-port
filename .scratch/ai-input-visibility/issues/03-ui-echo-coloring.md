# 3: 界面：回显匹配着色，AI 输入整段染青色（best-effort）

**Status:** ready-for-agent

**Spec:** `.scratch/ai-input-visibility/spec.md`（决定 1）

**Blocked by:** 02

- `CoreConnection` 收到 `ai_input` 事件（02 的事）转发给终端页；终端页把它记为「待匹配的 AI 输入」（每个页面一份，新事件覆盖旧的——AI 连发时旧的放弃）。
- 随后 `onOutput` 到的字节在交给 `terminal.write` 前做匹配：与待匹配文本逐字符对上（容忍 pty 折行插入的 `\r\n`、忽略行列重排）的字节，本地包 SGR 前景色码再写进 xterm；匹配累计超出合理窗口（如 2 秒或字节数超限）就放弃本次匹配。匹配失败（输出插屏、shell 改写）静默降级为不着色，绝不阻断显示。
- 颜色整段前景色 cyan，深浅两套主题各配一档（theme/themeCss 的现有机制）；终端内不加文字前缀。
- 本地包的颜色码只进 xterm 显示，不进字节流统计、不进记录（记录走核心 scrub，见票 5）。
- 匹配器是纯逻辑，放 `ui/src/shell/`（如 `echoMatch.ts`），vitest 单测覆盖：连续命中、折行插入 `\r\n`、中途插输出导致失配、连发覆盖。

## Acceptance

- [ ] AI 发的命令在终端里整段青色，人打的字不变色。
- [ ] 失配时显示完全正常（降级不着色）。
- [ ] vitest 全绿，e2e 不回退。

## Comments

**分支**：`aiv/03-ui-echo-coloring`（worktree `/home/ghq/worktrees/aiv-t03`）。
**落地**：代码 commit `52af190`（票 03：回显匹配整段染青），基于 integration tip `828e6c6`；收尾并 integration 时无新提交，merge 无操作。

### 实现口径

- 匹配器 `ui/src/shell/echoMatch.ts`：`EchoMatcher` 纯逻辑（不碰 WebSocket/终端，时刻从外面注入），一页一份挂在 TerminalPage 自己的连接上。`setPending(text, at, sgr)` 记「待匹配的 AI 输入」，新事件覆盖旧的（连发时旧半截原样补交，绝不丢显示）；`feed(text, at)` 在 `onOutput` 进 `terminal.write` 前过一遍，命中的整段本地包 `\x1b[…m` + `\x1b[39m` 收尾。
- 折行容忍：失配位遇到 `\r` 或 `\n` 就跳过（攒进命中段跟着整段包色），之后接得上就继续、接不上按失配——`\r\n` 对拆在两个 chunk 也吃得下（流在哪切都行）。失配（输出插屏、shell 改写）整段放弃、攒下的原样吐出，之后不再着色。
- 超窗两档照票面：时间窗默认 2000ms，从事件到达那拍算，下一拍 `feed` 生效（纯逻辑不开定时器，没有输出就没有拍，也就没有着色机会）；字符预算默认 4096，吃满没对上就放弃。
- 颜色两档走 theme/themeCss 现有机制：App.css 变量块新增 `--ai-echo`（浅 `#0891b2`、深 `#22d3ee`，深浅覆盖完整性由 themeCss.test 钉着），TerminalPage 按事件当时的 `getComputedStyle` 现值经 `sgrFromColor` 折成真彩色 SGR 参数（`38;2;r;g;b`），界面中途切主题下一拍事件就用新档；认不出兜底标准 cyan（36）。颜色码只进 xterm 显示——字节流统计在 `connection.stats`（吃原始帧，在着色之前）、记录走核心 scrub，都不经过它。
- 事件只认本页：`event.page` 与 `watchPage` 的页号一致才记（事件广播给所有外壳，票 02）；App 外壳那条连接的 `onEvent` 不动（继续只理 pages_changed）。清屏帧到达时把待匹配一并丢掉。
- **偏离票面（口径差异，实质等价）**：①「容忍折行插入的 `\r\n`」实现为 `\r`、`\n` 逐个容忍（同一规则的两个半拍，边界更稳）；②「字节数超限」按 UTF-16 码元数计（feed 拿到的是解码后文本；回显基本单字节，上限是粗防护不是精确计量）；③ TerminalPage 的接线（事件过滤、CSS 变量读取）不进 vitest——vite.config 钉着「只测不碰界面的那部分」（node 环境），这部分靠 e2e（CI）。

### 测试证据（vitest 全部在 `--maxWorkers=2` 上限下跑）

- 新增 `ui/src/shell/echoMatch.test.ts` 11 条：连续命中（分段到达、攒段包色、命中后原样）、无待匹配放行、折行 `\r\n` 容忍（段内折行跟着包色）、`\r\n` 后接不上按失配、中途插输出失配（放弃后不再着色）、连发覆盖（旧半截补交 / 未凑齐无声覆盖）、时间窗（窗内攒、窗过放弃）、字符预算（吃满中途放弃）、`sgrFromColor`（#rrggbb/#rgb、兜底 36）。红绿循环逐条推进（失配/超时两条的行为止已由前一条的最小实现带出，测试钉边界）。
- 前端全量：vitest 15 文件 124 用例全绿（票 02 时 14/113）；typecheck、eslint 干净。
- `just quick` 其余项：cargo fmt --check 干净、clippy `-D warnings` 干净、cargo test --workspace 全绿（0 失败；票 02 Comments 提到的 cli 竞态用例本机这次通过）。e2e 与 ui-build 交给 CI。
- 观感（整段青色、两档深浅是否顺眼）归人工核对清单的票 23 段口径，验收第一、二条待维护者过目。
