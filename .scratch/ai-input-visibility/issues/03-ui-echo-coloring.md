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
