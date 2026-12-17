# 票 03：数据日志卡头行图标化 + 计数/清零迁状态栏

Type: task
Status: resolved
Blocked by: 02

## 内容

- **行重排**：数据日志卡头行左侧 = 标题 + 编码下拉 + 字符集下拉（去文字标签，title 补语义，位置与行为照旧）；右侧整组靠右（首个图标 `margin-left:auto`）= 暂停、锁定、日志模式、「⋯」。
- **图标按钮**：统一 24px 方形、悬停底、选中常亮 = 强调色浅底。三枚全是现有收发选项的重新安家，通路（update_options）零改动：
  - 暂停：两态图标——显示中 ⏸（灰）、暂停 ▶（常亮），挂现有「暂停显示」选项；
  - 锁定：常亮开关，挂现有「锁定」选项；
  - 日志模式：常亮开关，亮 = 分片一行、不亮 = 帧一行，挂现有「日志模式」选项。
- **「⋯」弹层**：一次只开一个，点外/Esc 收（照面板的收起机制）。本票落两项之一：自动换行开关 + 周期数字框（ms，迁自左栏接收设置组，只记现有选项）；「收发分区显示」开关的位留出，功能归票 04。
- **计数/清零迁状态栏**：数据日志卡头右端的计数与清零移除；状态栏核心连接药丸之后显示当前收发页的「收 N · 发 M」+ 清零；终端页时这组整体隐藏；清零走现有清零操作，整栏（及票 04 分栏后两栏）计数一起清。
- 接收设置组从面板撤出（票 02 的过渡承载移除）。

## 验收

- e2e：暂停点击日志停滚、再点恢复且图标两态切换；锁定/日志模式点亮断言；「⋯」弹层开收、自动换行开关生效；状态栏计数随收发增长、清零归零；终端页计数隐藏。
- vitest：卡头首帧断言更新（图标默认不亮、下拉齐全）。
- 人工观察项：图标常亮态在深浅主题下的对比度（照 ui-restyle-b 的对比要求）；行窄时的折行表现；状态栏计数字号/间距与药丸的协调。

## Comments

- **实现记录（config-popup-ticket-03 落地，四提交：60f7a01 认领 / cd06e76 实现 / c312b6b e2e 修正 / 94606f6 注释对齐）**
  - 改动文件：
    - 页面：`ui/src/shell/sendReceive/SendReceivePage.tsx`（数据日志卡头重排——左=标题+编码/字符集下拉（去文字标签、title 补语义），右=暂停/锁定/日志模式/⋯ 四枚图标整组靠右（首个 `margin-left:auto`）；「⋯」弹层收自动换行+周期 ms（开合照面板的 pointerdown 外点+Esc，一次只开一个，收发分区显示位留出）；卡头计数/清零移除；接收设置组过渡承载撤出）、`ui/src/shell/sendReceive/EncodingSelect.tsx`（加 `title` 透传）、`ui/src/App.tsx`（panelSlots 收两槽、bindReceive 退役；状态栏核心药丸后显当前收发页「收 N · 发 M」+ 清零——清零走现有 `clear_counters`，置灰沿用矩阵 actions；终端页/无页面整组不渲染）、`ui/src/shell/configPanel.tsx`（`PanelSlots` 收 `conn`/`send` 两槽）、`ui/src/App.css`（新增 `.icon-btn`/`.icon-btn-lit`（24px 方形、悬停底、常亮=强调色浅底，`color-mix` 只引主题变量，state-pill 同款手法）、`.push-right`、`.sr-more-anchor`/`.sr-more-pop`（锚按钮下方右对齐，浮层皮肤照面板/右键菜单同款变量）、`.statusbar .counters`（tabular-nums 防抖宽）；删卡头 `.counters`/`.btn-ghost` 两档旧规则）、`ui/src/preview.tsx`（dev-only 同步：面板两槽、卡头图标与弹层样例、状态栏计数）
    - 测试：`SendReceivePage.test.ts`（首帧断言更新：图标齐全与默认态、下拉 title、旧勾选框类名不残留、计数不在页面输出、接收设置组撤出）、`configPanel.test.ts`（两槽）、`themeCss.test.ts`（图标/弹层/状态栏计数四条 CSS 不变量）、e2e：`config-popup.spec.ts` 新增六场景（暂停两态停滚/恢复、锁定与日志模式翻转、⋯弹层开收+换行生效、状态栏计数增长与清零、清零置灰矩阵、终端页计数隐藏）、`sr.spec.ts`/`record.spec.ts`（面板段控件改点卡头图标与弹层；计数定位随迁状态栏）
  - 测试结果：`npx tsc -b`（app+e2e）干净；eslint 干净；`npx vitest run` 30 文件 254 例全绿（基线 248 + 本票净增 6）；全量 playwright **99 passed**（3.5m，workers=1，基线 93 + 本票 6 新场景）。环境实录：开工先 `rm target && mkdir target` 解除共享符号链接；`ui-build` 后取 `ui/dist/assets/index-BHo8Xeh9.css` 新 hash，`cargo build` 后 `grep -c` 确认二进制嵌了它（顺带验到新类名 `icon-btn-lit` 也在），未遇旧产物、无需 touch build.rs；fake_board 照 justfile 次序重编。
  - 偏离与取舍：
    1. **「图标默认不亮」的落点按选项默认值纠正**：暂停/锁定默认不亮；日志模式默认开（分片一行）所以首帧即亮——票面验收句写「图标默认不亮」，但日志模式的选项语义（亮 = 分片一行，默认分片一行）优先，vitest 首帧断言按「暂停/锁定不亮、日志模式亮 + aria-pressed 如实」落，e2e 同口径（首轮场景把「点一下」写成点亮，与默认态矛盾，已纠正为翻转断言）。
    2. **弹层内容条件渲染**（照 exemptions-popover/审批框的既有惯例）而非 `hidden` 常驻：弹层默认关时换行控件不在 DOM，首帧 vitest 因此不覆盖 opt-wrap 的勾选态与置灰——分别由 e2e「⋯弹层」场景（默认勾选）与可用性场景（恒可用）接管。
    3. **状态栏计数组复用 `counters`/`rx-count`/`tx-count`/`clear-counters` 类名**：e2e 的缝原样搬家，定位器零改名；代价是 `.page-slot:not([hidden])` 限定的 vis() 查不到计数（已改全局定位——状态栏只显当前页，单元素无歧义）。计数显示格式从「接收 N 字节 · 发送 M 字节」收成「收 N · 发 M」（照预览基准 v3）。
    4. **弹层锚右对齐（`right: 0`）而非预览的 `left: 0`**：⋯ 贴卡头右缘，向左展开不探出卡片/视口；交互基准不要求像素级一致。
    5. **「⋯」按钮不随弹层开合点亮**：面板入口的先例是开合不加常亮态，本票不发明新态；锁定/日志模式/暂停三枚的常亮严格跟选项值。
    6. **App.tsx 的清零错误提示**：照外壳既有路（notices，danger 档），与页面侧 updateOptions 的错误路径同款式；成功不弹提示（归零本身可见）。
  - 人工观察项（待人工核对，照票面）：图标常亮态在深浅主题下的对比度（`.icon-btn-lit` = accent 字 + 14% accent 浅底，深色 accent #0e639c 下请重点看）；行窄时的折行表现（卡头 `flex-wrap: wrap` 仍在，图标组换行后 push-right 的表现）；状态栏计数字号/间距与药丸的协调（计数落 muted 标签 + 正文色数字，清零照状态栏按钮淡字档；间隔/周期框的 ms 后缀只在弹层可见文本里出现了一次，与发送段的 title 惯例不完全一致，请一并看）。

### 合并落点

- 合并提交：`b390705`（integration 分支 `config-popup`，`--no-ff` 合并 config-popup-ticket-03 020d045，无冲突）
- 票分支顶端：`020d045`（领先 5 提交：60f7a01 认领 / cd06e76 实现 / c312b6b e2e 修正 / 94606f6 注释对齐 / 020d045 实现记录）
- 合并后复验：树一致性校验 `git diff config-popup config-popup-ticket-03` 为空（内容级 fast-forward 等价）；按约定未重跑全量测试——tsc/eslint 干净、vitest 30 文件 254 例全绿、playwright **99 passed** 均照实现者记录（020d045）。
