# 票 05：数据发送卡头行图标化

Type: task
Status: resolved
Blocked by: 02

## 内容

- **行重排**：数据发送卡头行左侧 = 标题；右侧整组靠右 = 解析转义、自动回车、自动校验、文件、定时发送（闹钟）、条数计数（最右）。都是现有选项/通路的重新安家：
  - 解析转义、自动回车：常亮图标开关（24px 方形，同票 03 的图标语言），挂现有选项；
  - 自动校验：现有下拉缩为紧凑档（去标签、title 语义），选项表不变（不校验/累加和/异或/CRC16/自定义）；
  - 文件：图标点击走现有核心文件选择通路（ADR 0005，FileDialog 复用），选中后图标常亮 + 文件名小片（超长截断、悬停全文），小片「×」= 取消文件数据源；
  - 定时发送：闹钟图标开弹层（启用定时发送开关 + 周期 ms，即现有循环发送 + 周期的重新安家）；启用后图标常亮、按周期真发；一次只开一个弹层，点外/Esc 收。
- 发送设置组从面板撤出（票 02 的过渡承载移除）。
- UDP 远程主机栏 / TCP Server 客户端栏的现有挂点（发送顶行右端）不动，与本组图标共存时的排布在实现时按现有条件渲染逻辑处理。

## 验收

- e2e：转义/回车点亮断言；文件选择后小片在场、「×」清除后消失；定时启用后按周期发送（发送计数增长）、停用后停止。
- vitest：卡头首帧断言更新。
- 人工观察项：图标组与 UDP 远程主机栏/TCP Server 客户端栏同行的折行表现；深浅主题常亮态。

## Comments

- **实现记录（config-popup-ticket-05 落地，三提交：b552f41 认领 / 643eb46 实现·单测批 / 9478fe2 e2e 批）**
  - 改动文件：
    - 页面：`ui/src/shell/sendReceive/SendReceivePage.tsx`（发送设置组从面板撤出；发送卡头行重排为 标题 → 编码 → 字符集 → 连接栏（客户端栏/远程主机栏，现有挂点不动）→ 图标组（转义/回车常亮开关、校验紧凑下拉、文件图标、闹钟+定时弹层）→ 文件名小片 → 条数计数（最右）；sendFile 改惰性取 `page.send_file` 初始化——首帧图标/小片如实，沿上对齐 effect 不变；弹层点外/Esc 收照面板机制、`.autosend-anchor` 内按下不算外点）、`logic.ts` + `logic.test.ts`（fileChipName：小片显路径末段、title 全文）
    - 外壳：`ui/src/shell/configPanel.tsx`（PanelSlots 收成 conn/receive 两槽，bindSend 链退役）、`ui/src/App.tsx`（bindSend 回调与 send 槽传递撤除）、`ui/src/preview.tsx`（dev-only 样例同步）
    - 样式：`ui/src/App.css`（`--accent-weak` 浅深两档；`.icon-btn` 24px 方形/悬停底/常亮强调浅底/置灰不吃悬停；`.send-head-icons` 整组靠右 + 栏在场时兄弟选择器摘 auto；`.autosend-pop` 照 .config-panel 浮层表面 + **`[hidden]` 补 display:none**；`.file-chip` 截断小签；`.opt-checksum` 6.2rem 紧凑档；`.opt-group`/`.sr-opt-select` 死规则与 sr-opt-grid 的 autosend 引用随面板承载退役）
    - 测试：`configPanel.test.ts`（两槽、无 send 槽）、`SendReceivePage.test.ts`（翻转两段次序/发送组撤出/置灰套新控件形态 + 新增发送卡头 describe 七条）、`themeCss.test.ts`（新增发送卡头 describe 六条 + send 槽样式钩子不许残留）；e2e `sr.spec.ts`（顶行结构翻转、发送区六项全程卡头直点、循环发送走弹层、各项记忆 hidden 值断言、计数定位收窄、新增「发送卡头图标」describe 两条）、`record.spec.ts`（五处 opt-send-file 勾选流改图标流，场景名随语义更新）
  - 测试结果：`npx tsc -b` 干净；eslint 干净；`npx vitest run` 30 文件 262 例全绿（基线 248 + 本票新增 14）；全量 playwright **95 passed**（3.1m，workers=1；基线 93 + 本票新增 2）。环境实录：worktree 先 `npm ci`；开工即 `rm target && mkdir target` 解除共享符号链接（本票全程无陈旧产物问题）；`ui-build` 后按 justfile 次序 `cargo build` + `build-fake-board`，dist 内嵌校验两轮——index-CrEEPyaO.css 与 index-D9LNwSOn.css 在二进制里各计 2。
  - 偏离与取舍：
    1. **发送侧编码/字符集下拉（tx-encoding/tx-charset）原样留在卡头行**——票面行重排只列「标题」在左、预览 v3 的发送卡头也没画它们，但票 05 的内容/验收都没裁决这两个控件的去向，而它们是 send_hex/tx_charset 唯一的人类入口（HEX 发送、发送字符集）；撤掉等于无票面依据地砍能力、还会让「发送区六项」「字符集」两段既有 e2e 失去驱动。按「通路零改动、票面没说的不动」处理：位置与行为照旧（带文字标签），与数据日志卡头（票 03 里去标签）暂不对称。**待协调者裁决**：若最终形态确要收走（进弹层或砍掉），另开小票。
    2. **「条数计数（最右）」落成发送字节计数**——票面与预览都没给数据源定义（预览里「条数 24」是无 JS 的静态摆设），现有通路里唯一的发送计数是 `page.tx_count`（字节）。落成 `.send-counters`（发送 N，title「发送计数（字节）」）：定时发送时就近可见增长，恰好承接票面验收「发送计数增长」；权威的「收 N · 发 M」对仍归状态栏（票 03），此处是发送卡头的就近反馈，spec 76 行本身两处都点名，并存是有意的。内层类名用 `.send-tx-count` 不复用 `.tx-count`——后者是数据日志卡头计数的既有 e2e 缝，两份计数不共用钩子。
    3. **「对话框取消」与「小片 ×」的语义分工**——旧勾选框世界「取消勾选 = 清数据源」，重新勾选再取消对话框则回到未选。图标世界里重新校准为：对话框「取消」只关框、不动已选的数据源（图标保持亮）；「取消数据源」归小片「×」（`toggleSendFile(false)`，连路径一起清的旧语义原样）。record 511 场景名随语义更新。
    4. **定时弹层常驻 DOM、hidden 管显隐**——选项卡（opt-autosend/opt-autosend-interval 缝）跟着控件走、首帧可用性仍可断（vitest renderToString 不跑交互）。过程中抓到一处真 bug：`.autosend-pop` 的 `display:flex` 会盖掉 `[hidden]` 的 UA `display:none`，「收起」名存实亡且浮在状态栏上吃点击——补 `.autosend-pop[hidden]{display:none}`（config-popup 入口场景的 statusbar 点击被拦就是这么来的）。
    5. **「一次只开一个弹层」按本组件语义落地**——票 05 分支上只有定时一个卡头弹层（票 03 的「⋯」在兄弟分支）；两弹层互斥的跨组件协调归票 06/协调者（实际体验上点外收起已近似互斥：点另一枚图标先外点收这层再开那层）。
    6. **e2e 交互语义（给票 03/04/06 的同事）**：撤出发送设置段后面板矮了一大截，但开着的面板仍可能盖住发送卡头右端图标——涉及面板与卡头图标混用的场景，先收面板再点图标；弹层里的 hidden 控件值断言（`toHaveValue`）不走可操作性检查，连接断开、图标置灰点不开弹层时可直接读。
  - 人工观察项（待人工核对）：图标组与 UDP 远程主机栏/TCP Server 客户端栏同行的折行表现（图标组整组靠右、组内 4px 密排，栏在场时图标组的 auto 让给栏，窄行折行次序=DOM 序：标题/编码/字符集 → 栏 → 图标组 → 小片 → 条数）；深浅主题常亮态（常亮档与票 03 同一套：`.icon-btn-lit` = accent 字 + color-mix 14% accent 浅底，深色 accent #0e9c 下请重点看——与票 03 人工观察项同一处，可一并看）。

- **合并落点（票 03 并入本分支的适配，提交 fba3824）**：工作期间 integration 分支推进到票 03 关票（a4c8542），`git merge config-popup` 带进两卡头行图标化的交叠面，冲突七文件全部解决，方向是**统一到已合并的票 03 语言、票 05 适配**：
  - 面板只剩连接段一槽（票 03 撤接收槽、票 05 撤发送槽）：PanelSlots 收成 `{conn}`，bindReceive/bindSend 双双退役，configPanel/App 两边汇合。
  - 图标语言统一：撤掉票 05 草案的 `--accent-weak` 变量与 `.icon-btn.lit` 修饰类，发送侧四枚改挂票 03 的 `.icon-btn`/`.icon-btn-lit`（color-mix 14% accent 浅底）；send-head-icons 包裹层（组内 4px 密排 + auto 让位给客户端栏/远程主机栏）保留——它与票 03 的 `.push-right` 是并行的两种整组靠右手法，观感等价。
  - 死皮清理：`.config-opt-slot` 组间细线与 :empty、`sr-opt-group`/`sr-opt-grid` 两列网格皮、全局 opt-wrap-interval 宽度钉随两票的撤承载一起退役（`.config-conn:empty` 保留）。
  - 测试汇合：SendReceivePage.test 的「计数不在页面输出」按票 03 本意收窄到数据日志卡头（发送卡头的条数计数是票 05 的另一份，页面输出里合法在场）；面板承载 describe 合并为「面板承载收尾」（日志卡头四枚恒可用 + 网格皮退役）；themeCss 的面板段断言翻转成「两槽样式钩子退役」、票 05 describe 收窄为弹层表面/[hidden] 档/小片/图标组四条；sr.spec 顶行结构/各项记忆/循环发送等场景按两票语义重排（换行间隔走「⋯」弹层、周期回读在 hidden 闹钟弹层直读、状态栏计数在场断言收窄到 `.statusbar`）。
  - 合并后复验（本分支 = 票 03 + 票 05）：`npx tsc -b` 干净；eslint 干净；`npx vitest run` 30 文件 264 例全绿；全量 playwright **101 passed**（4.0m，workers=1 = 票 03 的 99 + 本票净增 2）；dist 内嵌校验 `index-CHlExIlv.css` 在二进制里计 2。

### 合并落点

- 合并提交：`7baffb0`（integration 分支 `config-popup`，`--no-ff` 合并 config-popup-ticket-05 c8ffc13，无冲突）。
- 票分支顶端：`c8ffc13`（领先 6 提交：b552f41 认领 / 643eb46 实现·单测批 / 9478fe2 e2e 批 / 8d29e7e 实现记录 / fba3824 合并票 03 进本分支（面板收成连接段单槽、图标语言统一到票 03 的 `.icon-btn-lit`） / c8ffc13 合并落点）。票 05 分支已含合并时 integration 顶端 a4c8542，integration 未动，合并零冲突。
- 合并后复验：树一致性校验 `git diff config-popup config-popup-ticket-05` 为空（内容级 fast-forward 等价）；按约定未重跑全量测试——tsc/eslint 干净、vitest 30 文件 264 例全绿、playwright **101 passed** 均照实现者记录（c8ffc13）。
- 协调者裁决（对实现记录偏离 1/2 两条待裁决项）：
  1. **裁决 1（接受）**：tx-encoding/tx-charset 下拉原样留在发送卡头——send_hex/tx_charset 唯一人类入口，票面未裁决收走即不动；若最终形态要收走（进弹层或砍掉），另开小票。
  2. **裁决 2（接受）**：「条数计数」落为发送字节计数（`page.tx_count`）——现有通路唯一发送计数数据源，承接验收「定时启用后发送计数增长」；与状态栏「收 N · 发 M」并存是 spec 76 行本意。
