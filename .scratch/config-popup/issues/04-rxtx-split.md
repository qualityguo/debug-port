# 票 04：收发分区显示（唯一新增选项）

Type: task
Status: resolved
Blocked by: 03

## 内容

- **新选项**：收发选项增加「收发分区显示」一个字段——本地接口 `update_options` 增字段，协议层做双向折算并单测；核心侧按最小改法承载：显示日志条目带方向标记（收/发），外壳按选项过滤显示。关 = 现状单栏混合（默认）；开 = 数据日志并排拆「收」「发」两栏。
- **外壳**：「⋯」弹层里的开关接入该选项（票 03 留的位）。开 = 两栏，各带小标题（收/发）与计数（计数与状态栏计数同源）；关 = 单栏。暂停显示、清零对两栏同效；两栏各自滚动语义与整栏一致。
- 卡头行共用一个「数据日志」标题（两栏在卡体内部拆分，不拆成两张卡）。

## 验收

- 协议单测：选项字段双向折算（照编码选择折算先例）；核心测试：选项存取随现有模式补。
- e2e：开分区 → 两栏在场；发一条数据「发」栏出现记录、收数据「收」栏增长；关 → 单栏恢复；清零两栏与状态栏计数同清；暂停时两栏都停。
- 人工观察项：分栏在窄卡下的观感；深浅主题下两栏小标题/虚线分隔的层次。

## Comments

- **实现记录（config-popup-ticket-04 落地，七提交：dc222b6 认领 / 6cb8d06 协议层 / dce39d4 纯逻辑 / ae6dca2 外壳 / 63f5358 修正 / a889948 合并票 05 / 89b7721 合并适配）**
  - 改动文件：
    - 协议：`crates/dbg-core/src/wire/methods.rs`（`UpdateOptionsParams` 增 `rx_tx_split: Option<bool>`——serde default、缺省不出键，旧外壳请求原样解析）、`crates/dbg-core/tests/envelope.rs`（字段双向折算的金标准向量：JSON→Rust 给键收下/没键落 None、Rust→JSON 给开才出键）、`crates/dbg-app/src/send_receive.rs`（核心侧最小承载：只存取，默认关；存取单测随现有模式补——照 `state.autosend` 读私有字段的先例，不设公有访问器）、`ui/src/generated/UpdateOptionsParams.ts`（`DBG_UPDATE_TYPES=1` 重生成）
    - 外壳：`ui/src/shell/sendReceive/logic.ts`（方向折算纯逻辑：`logChunkDirection` 块认 TX 行前缀归栏、`splitLogColumns` 快照按行拆两栏）、`ui/src/shell/sendReceive/SplitLog.tsx`（新组件：「收」「发」两栏，各带小标题与 pane-count）、`ui/src/shell/sendReceive/SendReceivePage.tsx`（「⋯」弹层接 `opt-split` 开关落 `rx_tx_split`；卡体条件渲染单栏/SplitLog；page_log 增量按方向折算分缓冲、rAF flush 一并落三份；log 快照对账整段重拆；清空三份一起清；两栏各自滚底且同受锁定；右键菜单带 `el`，全选认点中的那一栏）、`ui/src/App.css`（`.log-split`/`.log-pane`/`.log-pane-head`/`.pane-count`——小标题 muted、虚线分隔与数字 tabular-nums 全走主题变量）、`ui/src/preview.tsx`（弹层样例补分区开关，dev-only 同步）
    - 测试：`logic.test.ts`（折算向量 6 条）、`SplitLog.test.tsx`（新文件，结构向量：两栏并排、小标题次序、计数同源、只读取值）、`SendReceivePage.test.ts`（默认关 = 现状单栏、弹层开关不在首帧 DOM、卡头仍一个「数据日志」标题）、`themeCss.test.ts`（小标题 muted + 虚线走主题变量、计数 tabular-nums）、e2e：`config-popup.spec.ts` 新增三场景（开/关分区、计数同清、暂停两栏停）
  - 测试结果：`npx tsc -b`（app+e2e）干净；eslint 干净；`npx vitest run` 31 文件 276 例全绿（合并基线 254 + 本票净增 12 = 266，并入票 05 后 276，两票测试增量并存）；`cargo test --workspace` 全绿（协议向量与存取单测在内；票 05 未动 crates/，合并不改变这份结果）；全量 playwright **104 passed**（3.4m，workers=1，合并态：基线 99 + 本票 3 + 票 05 的 2），票 04 三场景单跑复验 3 passed。环境实录：开工先 `rm target && mkdir target` 解除共享符号链接；ui-build 后取 `ui/dist/assets/index-XnoVR2x1.css` 新 hash（合并前那次是 `index-DKrQiooK.css`），`cargo build` 后 `grep -c` 各命中 2 处、新类名 `log-pane-head` 也在二进制里，未遇旧产物、无需 touch build.rs；fake_board 照 justfile 次序重编。
  - 偏离与取舍：
    1. **方向折算落在文本层，wire 零改动**：日志条目的方向标记本来就在行前缀里（log_prefix 的 `[RX]`/`[TX]`），核心不改 PageLog 事件（spec Out of Scope：本地接口除一个选项字段外零改动）——外壳照前缀过滤（spec「外壳按选项过滤显示」的字面落法）。增量按块路由（一次一帧，块起点即方向，粒度准确）；只有 log 快照按行重拆，见偏离 2 的边角。
    2. **非日志模式的分栏语义**：不带前缀的块只可能是非日志模式的接收数据与补的换行（TX 补行永远带前缀），归「收」栏。已知边角：非日志模式 + 自动换行开着时，AI 补的 TX 行不带行尾换行、与后续接收数据粘在一行，快照按行拆会把粘着的行归「收」栏（增量路由不受影响，块起点仍准；默认路径是日志模式，混合单栏的既有行为一字未动）。
    3. **勾选框按本地 state 默认关落**：PageInfo 不带 `rx_tx_split`（不另加读回通路），刷新后勾选回默认关、两栏回单栏——照 wrap 的先例（界面初始 state 落默认、toggle 推核心）；核心只存不用，显示语义全在外壳，存的值不影响任何核心行为。
    4. **分栏 DOM 条件渲染**（照票 03 弹层的既有惯例，非 hidden 常驻）：关 = DOM 与现状一致（不照搬预览 HTML 的 `.log-wrap` 包裹层——静态 mock 需要它做双形态，真组件用三元切换）；开 = SplitLog 进场。单栏混合的内容始终维护，两栏是它按方向滤出来的两份，开关即时生效。
    5. **右键菜单全选认点中的那一栏**：menu state 加 `el`（点出菜单的那块文本域）——分栏后菜单可开在任意一栏，原「selectAllReceive 固定选混合栏」在分栏态会选到隐藏元素；清空照整栏语义三份一起清，两态行为一致。
  - 人工观察项（待人工核对，照票面与 spec）：分栏在窄卡下的观感（分隔条拖矮、窗口压窄时两栏 `min-width: 0` 的收缩表现）；深浅主题下两栏小标题（muted）与虚线分隔（`--border` dashed）的层次（themeCss 只钉了变量，观感归人工，票面点名）；非日志模式 + 自动换行开着时的分栏观感（见偏离 2）；开关切换瞬间的滚动位置（切回单栏滚底、切分栏两栏各自滚底，是否顺眼）。

### 合并落点

- 合并提交：`e6cdf5a`（integration 分支 `config-popup`，`--no-ff` 合并 config-popup-ticket-04 974e3d5，无冲突）。
- 票分支顶端：`974e3d5`（领先 8 提交：dc222b6 认领 / 6cb8d06 协议层 / dce39d4 纯逻辑 / ae6dca2 外壳 / 63f5358 修正 / a889948 合并票 05 进本分支 / 89b7721 合并适配 / 974e3d5 实现记录）。票 04 分支已含 7baffb0（票 05 合并提交），integration 仅多出票 05 关票提交 7842131（只动票 05 文件），票 04 未动该文件，合并零冲突。
- 合并后复验：树一致性校验 `git diff config-popup config-popup-ticket-04` 唯一差异即 7842131 的票 05 关票注记（预期内），代码树一致；按约定未重跑全量测试——tsc/eslint 干净、vitest 31 文件 276 例全绿、cargo test --workspace 全绿、playwright **104 passed** 均照实现者记录（974e3d5）。
- 要点：`rx_tx_split` 协议字段双向折算（serde default、缺省不出键，旧外壳请求原样解析）；外壳 SplitLog 并排「收」「发」两栏（小标题 + 计数与状态栏同源）；方向折算落行前缀文本层——核心 wire 零改动，按 `[RX]`/`[TX]` 前缀归栏。
