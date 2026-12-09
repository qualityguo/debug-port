# 3: 收发页波特率改下拉框（升序、默认 115200）

**Status:** resolved（2026-12-09 维护者验收：直接同意）

**Spec:** `.scratch/ui-polish/spec.md`（决定 3）

- `ui/src/shell/sendReceive/SendReceivePage.tsx`：波特率 `<input class="serial-baud">` 换成 `<select>`，选项来自 `../serialOptions` 的 `BAUD_RATES`（已是数值升序），默认值 `DEFAULT_BAUD`（115200）——与终端页同源同构。
- 退场物：`logic.ts` 的 `parseBaudText` 在收发页的调用路径（自由文本校验）；若仅此一处使用则连函数一起删，测试同步收缩。
- `serialParams.baud` 的状态类型不变（存字符串），connect 参数组装处直接 `Number(...)`。
- 终端页不动（本来就是下拉框）。

## Acceptance

- [ ] 收发页波特率是下拉框，升序排列，默认选中 115200；连接参数按所选值发出（现有票 25 的参数测试对齐）。
- [ ] `parseBaudText` 相关死代码与测试清理干净，vitest/构建全绿。

## Comments

- 分支 `uip/03-send-page-baud-dropdown`，实现 commit `5d087df`。
- 测试证据：`cargo test --workspace` 44 个测试目标 467 条全绿 0 失败（本票无 Rust 改动，照跑确认不回退；预存抖动 `tests/cli.rs::mcp_lists_its_tools_over_stdio…` 本轮未触发，未动它）；vitest 156 条（19 文件）全绿，`--maxWorkers=2`（原 153 + 本票新增 3：渲染下拉一条、connect 参数组装两条）；ui typecheck/lint 与 cargo fmt/clippy 全绿。
- 偏离一：票面把 `parseBaudText` 写在 `logic.ts`，实际它一直定义在 `SendReceivePage.tsx` 内部（模块私有函数，收发页自由文本框唯一一处使用）——连同「波特率非法：必须是正整数」的拦截路一起删，符合「仅此一处连函数一起删」的口径；它本来就没有直接测试，无测试可收缩。
- 偏离二：connect 参数组装抽纯 `serialConnectParams` 进 `logic.ts` 作被测缝——组装原本内联在 `toggleConnection` 的按钮回调里，node 环境的 vitest 驱动不到；抽出来生产路径就这一处调用，票面「组装处 `Number(...)`」照兑现（baud/data_bits/stop_bits 换数，parity/flow_control 的 wire 标签原样；`serialParams.baud` 状态类型不变仍存字符串）。
- 下拉渲染的 vitest 覆盖怎么落：vite.config.ts 的测试环境是 node（仓库约定 vitest 只测不碰 WebSocket/终端的部分，没有 jsdom/testing-library），用 `react-dom/server` 的 renderToString 看首帧渲染输出，钉住「是 select 不是 input、选项升序、默认选中 115200」三条；期望值用独立字面量（不引 `BAUD_RATES`/`DEFAULT_BAUD` 常量，防「常量等于自己」的恒真断言）。交互与连接归 e2e sr.spec——既有断言 `.serial-baud` `toHaveValue('115200')` 对 select 照常成立，e2e 未改动。
- CSS 零改动：`App.css` 里 `.conn-row input` 与 `.conn-row select` 本就共用一条底样式，换控件不带动它。
- **评审修复（2026-12-09）**：`serialConnectParams` 的五字段内联形参（baud/dataBits/stopBits/parity/flowControl 各存字符串）与本页 `useState` 的形状原本两处各写一遍，收成 `logic.ts` 命名类型 `SerialConnectForm` 一份声明共用，组装的返回形状同步立 `SerialConnectParams`（数值类换数、wire 标签原样）。纯类型收拢零行为改动，vitest 照绿；commit `ccf876c`。

## 收口（integration）

实现、双轴评审（Standards / Spec）、评审修复全部落地；随 integration 收口翻 ready-for-human，待维护者验收。

- 分支 `ui-polish-integration`；评审修复 commits：bae7cc7（resize 守卫恢复「不可量则不动」）/ c895ecc（spec 入库）/ 7c5323e（票面 Comments 修正与 integration 确认）/ 353a9df、e1603d6、ccf876c（测试缝与类型收拢）——逐项记录见上文 Comments
- 修复后全量证据：vitest 20 文件 172 用例、cargo fmt / clippy -D warnings / test --workspace 全绿、e2e 67 passed、tsc / eslint / vite build 干净

## Comments

- 2026-12-09 维护者验收：直接同意（与票 01/04 同批，验收记录见票 01）。
