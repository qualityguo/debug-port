# 01 界面样式一致性一批修（纯 CSS）

Status: resolved（2026-12-10，commit be5af76）

合并的审查条目：#14（裸按钮）、#22（标签溢出）、#23（状态栏溢出）、#1+9（字体栈
三处漂移）、#15（勾选框颜色）、#4（emoji 图标）、#11（connecting 无色）、#7（恒黑
守护注释）、#25 的目录色部分。

## 要做的事

1. **按钮三款公共类**：抽 `.btn-primary`（accent 底，如「打开连接」）、
   `.btn-secondary`（描边，如发送/确认）、`.btn-ghost`（纯文字弱按钮）；把目前无样式的
   裸按钮（打开/关闭连接、清零、断开客户端）与已有按钮（term-open、send-button、
   ai-toggle、exit）归队。
2. **标签标题溢出**：`.tab-title` 限宽 + 省略号 + `title` 属性挂全文。
3. **状态栏溢出**：`.notice` 加 `min-width: 0` + 省略号，长错误不挤走「AI 写」「退出」。
4. **等宽字体单一来源**：`--font-mono` 落进主题块（主题块本就豁免字面量检查；
   字体清单不是配色，机检不受影响）；终端页 CSS、收发页两处文本域、文件对话框路径
   全部改引变量；xterm 构造参数从 `getComputedStyle` 读同一份（复用 ThemeVarReader
   手法），三处对齐测试跟着改预期。
5. **accent-color**：勾选框/单选钮 `accent-color: var(--accent)`，随主题换肤。
6. **去 emoji**：「🤖 AI: 允许/已屏蔽」改纯文字「AI 写：允许/已屏蔽」，屏蔽态沿用
   现有警示描边。
7. **connecting 色**：外壳状态栏 connecting 态补 `--warn` 色（样式部分；药丸统一
   归 02）。
8. **文件对话框目录色**：`.file-entry-dir` 从警示黄（`--warn`）改成分类语义色
   （`--info` 或结构性前缀），不再占用警示语义。
9. **恒黑守护注释**：浅色主题 `--terminal-bg: #000000` 处注明「产品决定，勿随主题化」。

## 验收

- `just quick`（fmt/clippy/test + 前端三件套）全绿；`themeCss` 机检自动纳管新变量。
- 人工核对清单补一段：按钮三款、标签截断、状态栏省略、勾选框颜色、目录色。

## Comments

- 已实现（2026-12-10）：九个小项全部落地。typecheck 过、vitest 184/184 过；
  lint 的 2 error 3 warning 经 `git stash` 对照确认是存量（HEAD 上同样报），
  本票未新增。等宽栈单一来源改走 `--font-mono`，`themeCss.test.ts` 的
  「三处对齐」测试随之改钉变量值与四处引用。待人工核对清单过目后收票。
  改动文件：App.css、App.tsx、index.css、TerminalPage.tsx、SendReceivePage.tsx、
  themeCss.test.ts。
