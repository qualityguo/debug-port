# e2e 红了：ui-polish2 合入后 ai-toggle 三 retry 全挂，record 间歇 10.5s 超时

Type: task
Status: resolved

main（3b796e4）CI 连续挂，阻塞二进制 artifact 产出。表现：

1. `ai-toggle.spec.ts` 三 retry 全挂，自 ui-polish2 起 5.5s 定长失败。
2. `record.spec.ts` 53/85 偶发 10.5s 超时；其余 record 用例过——有环境敏感性。
3. shell 退出入口、splitter、tab-shell、sr 等 PR run 里偶挂——抖动成分。

## Answer / 修法

五个根因，全是「断言过时 / 测试环境假设」或「测试自身 bug」，没有产品功能回归：

1. **ai-toggle 文案过时**：polish2/01 去掉了按钮上的 emoji（`🤖 AI: 允许` →
   `AI 写：允许`），测试照旧等旧文案，5.5s 定长超时。改断言。
2. **ai-toggle 走过场没跟上两个机制变更**：
   - 外壳往回发的终端流帧是二进制（Blob），测试的 `aiCall` 对每条消息都
     `JSON.parse`，撞上流帧直接抛错——跳过非文本帧。
   - ai-operation-modes/01 给 AI 的写加了审批门：解除屏蔽后 send 不再直接
     `ok`，先扣在待批单据里。测试改成「发起 send → 点审批框放行 → 回答兑现」。
3. **record 的 list_dir 环境假设**：对话框默认从进程家目录列起，CI 的真实
   家目录巨大/内容不受控，列目录慢或空 → 10.5s 超时。夹具给 serve 实例一个
   小而受控的 `HOME`（临时目录），断言用 `shell.home`。
4. **stale `ui/dist` 掩盖真相**：本地 `target/debug` 里的 serve 二进制嵌的还是
   中间版本的界面产物，先修的三处本地全绿是假象——重新 `npm run build` +
   `cargo build` 后 CI 的真实症状（`.opt-send-file` disabled 等）才复现。
   **教训：跑 e2e 前必须 ui-build + cargo build，让嵌进二进制的界面是新的**
   （`just e2e` 的依赖次序本来就是这个，单跑 playwright 时容易漏）。
5. **置灰语义（ui-availability/02）后 record 三个用例的启动页假设过时**：
   操作区要连接开着才能动，`send-receive`（无板子）起点连不上——三个 describe
   改 `send-receive-pty` + 先 `connectSerial`。
   - shell.spec 退出入口：polish2/02 给退出加了确认框，测试补点 `.confirm-yes`。
   - splitter.spec 几何断言：测试自己的选择器 bug——`${slot} .options-row`
     撞上收发区的第一份 options 行，改成 `.send-area .options-row`。
   - tab-shell.spec 菜单钳制：polish2/04 给菜单加了 100ms 弹出动画，
     `boundingBox` 量到下落半路的菜单——等 `document.getAnimations()` 播完再量。

sr.spec 255/399 在满载批量下偶挂（时序竞争，单独跑稳定），CI `retries: 2`
本就是为吸收这类抖动设的，未动。

## Comments

- 2026-12-11（诊断+修复子代理）：本地复现 → 逐个归因（见上）→ 受影响 spec
  单独全绿 → 全量 74 用例绿（tab-shell:283 修动画等待后连跑 5 次稳定）。
  提交推送 main，`gh run watch` 到绿后按 `just artifact` 逻辑下载二进制到
  `bin/`。
