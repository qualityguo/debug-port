# 界面改版方案 B：观感重排（设计规格）

> **文档性质**：设计规格，不是讨论稿。照着做即可复现，不需要再做设计决策。
> **参考实现**：`ui/b-preview.html` + `ui/src/bPreview.tsx` + `ui/src/bPreview.css`（dev-only，不进构建）。
> **作用对象**：`ui/src/App.css`（主）、`ui/src/App.tsx`、`ui/src/shell/TerminalPage.tsx`、`ui/src/shell/sendReceive/SendReceivePage.tsx`、`ui/src/shell/themeCss.test.ts`。
> **一句话**：不改信息架构、不改交互、不改类名主干，只重新分配**明度层级、视觉权重、度量**三件事。

---

## 1. 为什么改

现状不是"没有设计"——底色体系（浅色 Tabby / 深色 VS Code）、状态三态语言、终端恒黑的产品决定都是成立的。问题集中在三处：**层级靠不住、权重放错位、度量太密**。

### 1.1 诊断（均为实测，非感觉）

| # | 问题 | 实测依据 |
|---|---|---|
| 1 | 未选中的标签几乎读不出来 | 浅色 `#afb3bb` on `#f6f7f8` = **1.96:1**，深色 = **2.24:1** |
| 2 | 全局开关挤进页签行 | `AI 写` 挂主色实底、`退出` 独占描边框，与页签同一视觉层级 |
| 3 | 深色下卡片没有边界 | 卡片 vs 页底 = **1.09:1**，且无描边 |
| 4 | 侧栏边框围着一片空 | `.sr-side` 默认拉伸到视口全高（锁高本身保留，只修外框，见 4.3） |
| 5 | 收发页工具条消失 | `.send-receive .ai-intent` 抹掉了分割线与行高，AI 意图和「记录」像两个浮块 |
| 6 | 发送按钮是通栏柱子 | `.send-row .send-button { width: 6rem }` + 拉伸满高，空态是一大块浅色 |
| 7 | 日志空态是白板 | 终端页有 `EMPTY_HINT`，收发页的 textarea 全空无提示 |
| 8 | 字号四档太密且职责重叠 | 0.85 / 0.8 / 0.75 / 0.95 并存，0.8 既当提示又当控件字；0.8 与 0.85 差 0.8px，无法承担层级 |
| 9 | 页签是浮块 | 标签高 21px 浮在 34px 栏里，强调线悬在半空（见 4.1） |
| 10 | 未连接状态点太暗 | 深色 `--text-faint #555` on 面板 = **2.24:1**，低于图形元素 3:1 |
| 11 | 弹层各写一套 | 圆角三档（确认框 8 / 菜单 6 / 记录类型 **4**）、描边两套（`--border` 与 `--border-strong`）、菜单项左右内衬 **19.2px** 且没有外边距，项文字直接贴边框 |
| 12 | 深色强调线不够亮 | 页签强调线与键盘焦点环都走 `--accent #0e639c`，压在页签栏 `#232324` 上只有 **2.46:1**，低于非文本元素 3:1 |

### 1.2 三条设计原则

1. **表面按"页底 → 卡片 → 输入井"三层排布，方向在两个主题里一致。**
   卡片是这一层最亮的表面，输入井比卡片暗一档、但比页底亮一档。三层都是低对比（1.1–1.3:1），边界靠 **1px 描边**兑现，不靠明度硬拉——拉狠了就成了色块拼接。
2. **视觉权重跟"操作的作用域"走，不跟"实现位置"走。**
   页签行只放页签；全局开关（AI 写、退出）下沉到状态栏；破坏性/安全性信号（退出 hover、AI 屏蔽）是唯一允许抢眼的例外，因为那是安全提示，不是装饰。
3. **度量收敛：字号按语义分档、控件一个高度、圆角按角色分档、间距走 4 起的阶梯。**
   层级用字重与字距表达，不用 0.5px 的字号差硬撑。

### 1.3 明确不改变的

- 信息架构与控件顺序；所有类名主干（`.tab` / `.sr-card-head` / `.ai-intent` / `.term-record` …）；
- 交互行为、`record` / `select_path` / `clear_counters` 的接口语义；
- 终端恒黑（`--terminal-bg` 浅色 `#000000` 是产品决定）；
- xterm 的 ANSI 16 色、滚动条、断开遮罩；
- 窗口分隔条（`.splitter`）的拖拽语义与记忆。

---

## 2. 设计规范

### 2.1 表面层级

| 层 | token | 浅色 | 深色 | 用在哪 |
|---|---|---|---|---|
| 页底 | `--bg` | `#eff1f4` | `#181819` | body、页面区、选中页签的凹面 |
| 卡片 | `--bg-panel` | `#ffffff` | `#232324` | 侧栏、收发两卡、页签栏、状态栏 |
| 输入井 | `--bg-code` | `#fafbfc` | `#1a1a1b` | 日志框、发送框、代码块 |
| 终端 | `--terminal-bg` | `#000000` | `#141414` | xterm 容器（不动） |

实测对比度：卡片 vs 页底 **1.13:1**（浅/深同值），输入井 vs 卡片 **1.04 / 1.11:1**，描边 vs 卡片 **1.31 / 1.26:1**。
也就是说：**井的区分几乎完全靠描边**，这是有意为之——要让眼睛先看到"这里可以打字"，而不是先看到一块深色。

变更对照（两个块必须一起改，`missingOverrides` 会查名单）：

| token | 浅色：原 → 新 | 深色：原 → 新 |
|---|---|---|
| `--bg` | `#f6f7f8` → `#eff1f4` | `#1e1e1e` → `#181819` |
| `--bg-panel` | `#ffffff`（不变） | `#252526` → `#232324` |
| `--bg-code` | `#ffffff` → `#fafbfc` | `#141414` → `#1a1a1b` |
| `--border` | `#d5d8de` → `#dde1e7` | `#333333` → `#343436` |
| `--text-faint` | `#afb3bb` → `#8b939e` | `#555555` → `#7d7d7d` |

`--bg-input` 不动（仍等于 `--bg-panel`）：单行控件跟卡片同色，只有文本域才下沉成井。

`--border` 浅色从 `#d5d8de` 提到 `#dde1e7`（变淡），因为页底压深了，粗描边会显得脏；深色从 `#333` 到 `#343436`（微提亮，因为卡片提亮了一档）。

### 2.2 文字四档

| 档 | token | 浅色 | 深色 | 对比度（浅 / 深） | 用途 |
|---|---|---|---|---|---|
| 正文 | `--text` | `#24292f` | `#d4d4d4` | 12.95 / 11.97 | 内容、卡头标题、选中页签 |
| 次要 | `--text-muted` | `#6e7781` | `#9e9e9e` | 4.02 / 5.86 | 未选中页签、分组标题、标签、按钮 |
| 弱 | `--text-faint` | `#8b939e` | `#7d7d7d` | 3.10 / 3.81 | **只给图形**（状态点、图标），不给正文 |
| 置灰 | `--disabled` | `#b0b6bf` | `#565b64` | — | 控件 disabled（不动） |

两条硬规则：

- **`--text-faint` 不再承担可读文本**。它从 `#afb3bb / #555555` 提到 `#8b939e / #7d7d7d`，唯一目的是让"未连接"状态点在深色下达标（2.24 → 3.81）。
- 未选中页签改用 `--text-muted`（4.02 / 5.86）。**这是对票 `ui-polish/01` 的一次改判**：那条要求"比 muted 再暗一档"，实测那一档只有 1.96:1，读不出来。选中态仍靠 600 字重 + 2px 强调线区分，不靠让未选中变瞎。

### 2.3 字号

| 档 | 值 | 用途 |
|---|---|---|
| 大 | `0.85rem`（`--font-size-body`） | 正文、弹层正文、空态标题 |
| 中 | `0.8125rem`（13px） | 页签、页面容器、工具条、菜单项、弹层标题 |
| 紧凑 | `0.8rem` | **控件字**：按钮、输入井、`select` / `input`、文件条目、连接表单行标签、状态药丸 |
| 小 | `0.75rem`（`--font-size-secondary` / `--font-size-group`） | 标签、卡头、分组标题、状态栏、弹层提示行 |
| 微 | `0.72rem` | 计数、卡头按钮（唯一例外） |

三条规则：

- **0.8rem 是"控件字"，不是第五个字号档。** 凡是长在控件里的字（按钮、输入框、文本域、选项、文件条目、连接表单行标签）都归这一档；原来的 0.78 那个"略高于小档"的中间值已取消，全并进 0.8——0.78 与 0.8 差 0.32px，比被批的 0.8 / 0.85 更难感知，留着只会让"该用哪个"变成掷骰子。
- **0.8125 与 0.8 之间那 0.2px 不承担任何层级**。前者是界面行文（页签、容器、工具条、菜单项、弹层标题），后者是控件内的短标签；选 13px 是为了整数像素行文更稳，选 12.8px 是为了跟 24px 控件成比例。**主次一律靠字重、字距、色阶表达**，不靠这两档的差。
- **`--font-size-group` 从 `0.95rem` 改为 `0.75rem`**：分组标题不再靠"大一号"分层，改为 600 字重 + `0.06em` 字距 + 上方一条细线。0.95 那档在 200px 侧栏里已经比控件还显眼，是层级失真的来源。

注意这里**不是把档数砍到三档**，而是把"0.8 与 0.85 差 0.8px"那种假层级换成"每档都有明确职责"：正文 / 容器 / 控件 / 标签 / 计数。五条一读就知道该用哪条。

### 2.4 圆角

| 值 | 用在哪 |
|---|---|
| `4px` | 标签内的关闭钮、状态栏按钮、`+` 钮、**菜单项**（含文件条目以外的可点项） |
| `5px` | 所有 `select` / 单行 `input`、**弹层按钮**（确认框、文件对话框、记录类型） |
| `6px` | 输入井（textarea）、主操作按钮（发送）、**菜单面**、审批框的原文块、文件列表 |
| `8px` | 卡片、侧栏、终端容器、**弹层（modal）** |
| `999px` | 状态药丸 |

页签 **不含**圆角（`0`）：通高页签加圆角会变成"按钮"，而它需要读成"页"。

按角色分两族，别再按"哪个组件"分：**面（8/6）**、**件（5/4）**。新加一个弹层时先问"它是面还是件"，圆角就定了。

### 2.5 控件高度与间距

- 所有 `select` / 单行 `input`：**24px**，`box-sizing: border-box`，`padding: 0 6px`（`select` 右侧 20px 给箭头）。
- 卡头行：`min-height: 34px`；状态栏 32px；页签栏 34px。
- 弹层里三档：**菜单项 24px**、**弹层按钮 24px**（确认框 26px，因为它独立成行、需要压住注目的权重）、**文件条目 22px**。
- 间距阶梯：`4 / 6 / 8 / 10 / 12`。容器内衬 12，卡内 10，区块间 8–10，行内 6。弹层的 `padding: 14px 16px` 是这一阶梯之外的**单发例外**（弹层是独屏，不需要挤密度），文档 4.12 里只有一个地方这么写。
- `.term-row` 标签列 **保持 `width: 3.2em`**（不加宽不减宽，见 5.5），只补 `flex: none` 防压缩。

### 2.6 新增 token：`--select-arrow`

原生下拉箭头跨平台不一致（Windows / Chromium / GTK 三种长相），改为自绘并收进主题块：

```css
/* 自绘下拉箭头（10×6 描边折线）。深浅各一份，%23 是 url 里转义过的 #，
   主题检查的 COLOR_LITERAL 不会误判；两块的变量名单保持一致。 */
--select-arrow: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%236e7781' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
```

深色块同位置写一份，`stroke` 换成 `%239e9e9e`。两块必须同时加，否则 `missingOverrides` 会红。

### 2.7 新增 token：`--accent-line`（强调的"线"与"描边"）

强调色要同时干两件互相拉扯的活：**填充**（主按钮底 + 白字）和**细线**（页签指示线、键盘焦点环）。一个值满足不了两头：

| 用法 | 现用值 | 问题 |
|---|---|---|
| 主按钮底 + 白字 | `--accent` | 深色 `#0e639c` 对白字 **6.40:1**，很好；把 `--accent` 提到 `#1177bb` 会掉到 **4.79:1** |
| 页签 2px 线 / 2px 焦点环 | `--accent` | 深色压在页签栏 `#232324` 上只有 **2.46:1**（对页底 2.77），低于 3:1 |

所以拆一支，只换"线"：

```css
:root {
  /* 与浅色 accent 同值：浅色本身已达标（4.37:1），不必造第二个蓝 */
  --accent-line: #1d7bd1;
}
[data-theme='dark'] {
  /* 取 accent 的 hover 档：深色下对页签栏 3.28:1、对页底 3.70:1 */
  --accent-line: #1177bb;
}
```

实测（本轮新增，见附录 A）：

| 前景 / 背景 | 浅色 | 深色 |
|---|---|---|
| `--accent`（原） / 页签栏 | 4.37 | **2.46 ❌** |
| `--accent-line`（新） / 页签栏 | 4.37 | **3.28 ✅** |
| `--accent-line` / 页底 | 3.86 | **3.70 ✅** |

使用范围只有三处：`.tab-current` 的下边线、全局 `:focus-visible` 的 2px 环、连接表单里贴边的 1px 环（见 4.11）。**填充一律继续用 `--accent`**——按钮、`.term-menu` 的 hover 高亮都不动。

> 这一条会动 `themeCss.test.ts` 的一处断言，见 5.2。若人工复核觉得 3.28 仍偏暗，可再提一档到 `#1a8ad9`（对页签栏 4.25:1），代价是调色板里多一个蓝；本规格选"复用已有的 `--accent-hover` 值"，不新增色相。

---

## 3. 结构

### 3.1 外壳：三段，职责按作用域切

改前：

```
┌─ header.tabbar ────────────────────────────────────────────┐
│ [终端 ×][TCP ×][串口 ×] +            [AI 写：允许][退出]   │  ← 全局开关混在页签里
├─ page-area ────────────────────────────────────────────────┤
│                                                            │
├─ footer.statusbar ─────────────────────────────────────────┤
│ ● 已连接  提示…                         免问白名单（1）     │  ← 28px，只有一行字
└────────────────────────────────────────────────────────────┘
```

改后：

```
┌─ header.tabbar ────────────────────────────────────────────┐  34px
│ [终端 ×][TCP 192.168.1.50:4001 ×][串口 /dev/ttyUSB0 ×] +   │  ← 只有页签
├─ page-area ────────────────────────────────────────────────┤
│                                                            │
├─ footer.statusbar ─────────────────────────────────────────┤  32px
│ ● 已连接 │ 提示…      免问白名单（1） ⬤AI 写：允许  退出   │  ← 全局开关归位
└────────────────────────────────────────────────────────────┘
```

状态栏从 28px 加到 32px，页签栏从 ~32.7px 到 34px，内容区净减约 5px——用这点高度换回"页签行只有页签"。

### 3.2 收发页：工具条 / 日志卡 / 发送卡，三段

```
┌ .sr-side (208px, 贴内容高) ┬ .sr-panes ─────────────────────────────────┐
│ 连接                       │ [AI 正在做：…]                    [☐ 记录] │ ← 工具条 30px + 下沿细线
│  主机 [________]           ├────────────────────────────────────────────┤
│  端口 [___]                │ ┌ .receive-area ─────────────────────────┐ │
│  用户 [________]           │ │ 数据日志  编码[ASCII▾] 字符集[GBK▾]  12,340 字节 清零 │
│  密码 [________]           │ ├────────────────────────────────────────┤ │
│  ● 已连接                  │ │                                        │ │
│  [断开]                    │ │        还没有收到数据                  │ │
│ ─────────────────          │ │   连接成功后，收发的字节会出现在这里   │ │
│ 接收设置                   │ │                                        │ │
│  编码 [ASCII▾]             │ └────────────────────────────────────────┘ │
│ ─────────────────          │ ══ splitter ══                            │
│ 发送设置                   │ ┌ .send-area ────────────────────────────┐ │
│  编码 [ASCII▾]             │ │ 数据发送  编码[ASCII▾] 字符集[GBK▾]    │ │
│  循环 [____] ms            │ │ [输入井……………………………]        [发送] │ │
└────────────────────────────┴────────────────────────────────────────────┘
```

三条要看的：

1. **工具条独立于卡片之上**，左侧 AI 意图、右侧「记录」，下沿一条细线。这是产品本来有的结构（`SendReceivePage` 的 `.ai-intent` 就在 `.sr-panes` 里），只是被 `.send-receive .ai-intent { border-bottom: none }` 抹平了——方案里删掉那条覆盖即可，不动 JSX。
2. **卡头做真卡头**：通栏到卡片边缘，`min-height: 34px`，下沿细线，右侧的计数/清零落在里面。
3. **发送按钮落回常规尺寸**（30px 高、`min-width: 5.5rem`），贴右下角，发送框吃满剩余宽度。

### 3.3 终端页：与收发页同一套工具条

```
┌ .term-side (200px) ┬ .term-main ────────────────────────────────────────┐
│ 连接               │ [AI 正在做：…]                          [☐ 记录]  │ ← 30px + 细线
│  主机 [______]     ├───────────────────────────────────────────────────┤
│  …                 │ ┌ .terminal-wrap（黑屏，圆角 8px，无描边）──────┐ │
│  ● 已连接          │ │  # ls                                          │ │
│  [断开]            │ │  README.md  src  docs                          │ │
│                    │ │  #                                             │ │
└────────────────────┴─┴────────────────────────────────────────────────┘
```

两页的工具条**必须同构**：同样的 30px 行高、同样的下沿细线、同样的「记录」位置。这是整个方案里最容易被后续改动破坏的一条，写进验收清单。

### 3.4 状态栏的六件东西与省略优先级

从左到右：状态药丸 → 刷新（仅断连）→ 提示（`notice`）→ 待批（仅有待批）→ 免问白名单 → AI 写 → 退出。

- 只有 `notice` 是 `flex: 1; min-width: 0`，窗口变窄时它先被省略（`text-overflow: ellipsis`，本来就是这个行为）；
- 其余全部 `flex: none`，任何宽度下都不压缩、不换行；
- 1100px 以下时提示会短到只剩几个字，这是可接受的；不需要再引入第二套折叠逻辑。

**不做连接目标摘要**（上一版预览里那条 `ssh://root@…:2222`）。原因：状态栏的"已连接"指的是**和本地核心进程的连接**，而调试机地址是**页面里的连接**，两者是两个层级。放一行等宽地址在这里会让人以为它们是同一个连接。参考实现里的 `.b-target` 仅作视觉占位，**落地时删除**。

---

## 4. 逐组件规格

每节给"改哪条规则 → 改成什么"。CSS 片段是最终形态，可直接替换原规则整块；注释里的"原 xx"是对照值。

### 4.1 页签栏

**问题**：标签是 21px 的浮块，选中块上下各留 7px 白，2px 强调线悬在栏中间，读起来像一排按钮而不是页。

**关键动作：`align-items: stretch`。** 不加这条，后面所有尺寸都白调。

```css
.tabbar {
  position: relative;
  display: flex;
  align-items: stretch;          /* 原 center：页签通高，强调线落到栏底 */
  gap: 1px;                      /* 原 2px */
  height: 34px;                  /* 新增 */
  padding: 0 8px;                /* 原 0.3rem 0.6rem 0（上下不对称） */
  background: var(--bg-panel);   /* 新增：页签栏与卡片同色，选中块才凹得下去 */
  border-bottom: 1px solid var(--border);
}

.tab {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  border-bottom: 2px solid transparent;
  margin-bottom: -2px;           /* 不动：把强调线压到栏底那条 border 上 */
  background-clip: padding-box;
  border-radius: 0;              /* 原 4px 4px 0 0：页签不圆 */
  color: var(--text-muted);      /* 原 var(--text-faint)：1.96:1 读不出来 */
  padding: 0 0.45rem 0 0.75rem;  /* 原 0.25rem 0.5rem 0.25rem 0.9rem */
  font-size: 0.8125rem;          /* 原 0.85rem */
  cursor: pointer;
  user-select: none;
  transition: background var(--transition-fast), color var(--transition-fast);
}

.tab:not(.tab-current):hover {
  background: var(--hover);      /* 不动 */
  color: var(--text);            /* 原 var(--text-muted)：hover 时字跟着亮一档 */
}

.tab-current {
  background: var(--bg);         /* 不动 */
  color: var(--text);            /* 不动 */
  border-bottom-color: var(--accent-line);  /* 原 var(--accent)：深色 2.46:1，见 2.7 */
  font-weight: 600;              /* 不动：机器缝锚点 */
}
```

> `.tab-current` 只改**一个值**：强调线从 `--accent` 换到 `--accent-line`（理由与实测见 2.7）。这动到 `themeCss.test.ts` 的一条断言，改法与理由写在 5.2——**不许用"再写一条同选择器覆盖"绕过**。
> `font-weight: 600` 不动。选中态的"凹进"效果不是靠它自己，而是靠 `.tabbar` 有了 `--bg-panel` 底：选中块翻回 `--bg`，浅色下比栏暗、深色下比栏深。

```css
.tab-close {
  /* 其余不动 */
  color: var(--text-faint);      /* 原 var(--text-muted)：未选中页签上别抢字 */
  width: 1rem;                   /* 原 1.1rem */
  height: 1rem;
  font-size: 0.85rem;            /* 原 0.9rem */
}
.tab-current .tab-close {
  color: var(--text-muted);      /* 新增：选中页签上关闭钮要回到可读档 */
}
.tab-close:hover {
  background: var(--hover);
  color: var(--danger);          /* 不动 */
}

.tab-add {
  align-self: center;            /* 新增：stretch 之后 + 钮不能跟着拉满 */
  width: 22px;                   /* 原：靠 padding 撑开 */
  height: 22px;
  padding: 0;
  border-radius: 4px;
  font-size: 1rem;
  line-height: 1;
  color: var(--text-muted);
}
.tab-add:hover {
  background: var(--hover);      /* 新增：与页签 hover 同一套语言 */
}
```

### 4.2 状态栏

```css
.statusbar {
  display: flex;
  align-items: center;
  gap: 10px;                     /* 原 1rem */
  height: 32px;                  /* 新增：原靠 padding 撑到 ~28px */
  padding: 0 10px;               /* 原 0.35rem 0.8rem */
  box-sizing: border-box;        /* 新增：32px 含 border-top */
  font-size: var(--font-size-secondary);
  background: var(--bg-panel);
  border-top: 1px solid var(--border);
}
```

**状态药丸**（三处共用：外壳状态栏、终端页侧栏、收发页侧栏）。底色挂在 `.state-pill` 上，不在三处各写一遍——同一个状态不该有三种长相：

```css
.state-pill {
  /* display / align-items / gap 原样保留 */
  padding: 2px 9px 2px 7px;      /* 左窄右宽：先色点后文字 */
  border-radius: 999px;
  background: color-mix(in srgb, var(--ok) 12%, transparent);
  font-weight: 500;
}
.state-pill-connecting {
  background: color-mix(in srgb, var(--warn) 14%, transparent);
}
.state-pill-closed {
  background: color-mix(in srgb, var(--text-muted) 12%, transparent);
}
/* 状态栏里它是行内项，别被 notice 挤 */
.status {
  flex: none;
}
```

> `align-self: flex-start` 不能加在 `.state-pill` 上：状态栏是横向 flex，加了会把它顶到栏顶。两处侧栏各自加，见 4.3。

`.state-pill` 原有 `::before` 的 8px 色点全部保留——色点走 `--ok` / `--warn` / `--text-faint`（这是 `themeCss.test.ts` 钉的另一组锚点，别动）。

**状态栏按钮**统一成"淡字 + hover 才显形"：

```css
.statusbar .btn-ghost {
  flex: none;
  height: 22px;
  padding: 0 8px;
  border: 1px solid transparent;  /* 占位，避免 hover 时文字位移 */
  border-radius: 4px;
  background: none;
  color: var(--text-muted);
  font-size: 0.75rem;
  line-height: 20px;
}
.statusbar .btn-ghost:hover {
  background: var(--hover);
  color: var(--text);
}
/* 退出是破坏性操作：hover 吃警示色，不是主色 */
.statusbar .exit:hover {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 10%, transparent);
}
```

**AI 写总闸**从主色实底降成描边 chip，但保留"屏蔽态实底"这个安全例外：

```css
.statusbar .ai-toggle {
  flex: none;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: none;
  color: var(--text);
  font-size: 0.75rem;
  line-height: 20px;
}
/* 绿点：允许时是"通"的信号，屏蔽时换深色点（底变黄） */
.statusbar .ai-toggle::before {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 6px;
  border-radius: 50%;
  background: var(--ok);
  vertical-align: 1px;
}
/* 例外档：屏蔽是安全信号，允许它抢眼（.ai-toggle-blocked 的实底保留） */
.statusbar .ai-toggle.ai-toggle-blocked {
  background: var(--warn);
  border-color: var(--warn);
  color: var(--warn-text);
}
.statusbar .ai-toggle.ai-toggle-blocked::before {
  background: var(--warn-text);
}
.statusbar .ai-toggle.ai-toggle-blocked:hover {
  background: var(--warn);
  color: var(--warn-text);
}
```

> 特异性要写成 `.statusbar .ai-toggle.ai-toggle-blocked`（0,3,0），否则会被 `.statusbar .ai-toggle`（0,2,0）压掉底色，屏蔽态变成一个没信号的黄字按钮——这是安全总闸，不能糊。

**JSX 迁移**（`App.tsx`）：删掉 `<header className="tabbar">` 末尾的两个块，整段搬到 `<footer className="statusbar">` 的「免问白名单」之后。

```diff
--- a/ui/src/App.tsx
+++ b/ui/src/App.tsx
@@ header.tabbar 末尾
-        {aiAllowed !== null && (
-          <button
-            className={`ai-toggle btn-primary${aiAllowed ? '' : ' ai-toggle-blocked'}`}
-            ...
-          >
-            {aiAllowed ? 'AI 写：允许' : 'AI 写：已屏蔽'}
-          </button>
-        )}
-        <button className="exit btn-ghost" onClick={() => setConfirmExit(true)} ...>
-          退出
-        </button>
       </header>
@@ footer.statusbar 末尾（免问白名单 div 之后）
+        {/* 两个全局开关归一处（原在页签行）：AI 写是安全总闸，退出是全局
+            操作，作用域都是整个应用，归状态栏。页签行只放页签。 */}
+        {aiAllowed !== null && (
+          <button
+            className={`ai-toggle btn-ghost${aiAllowed ? '' : ' ai-toggle-blocked'}`}
+            onClick={toggleAiWrite}
+            aria-pressed={!aiAllowed}
+            title="全局屏蔽 AI 对调试机的写操作（send 类工具）；只挡 AI，人的操作不受影响"
+          >
+            {aiAllowed ? 'AI 写：允许' : 'AI 写：已屏蔽'}
+          </button>
+        )}
+        <button className="exit btn-ghost" onClick={() => setConfirmExit(true)}
+                title="退出 debug-port（会关闭所有页面和连接）">
+          退出
+        </button>
       </footer>
```

三处语义零改动：`aria-pressed`、`toggleAiWrite` 的乐观更新/回滚、退出的二次确认框。

### 4.3 侧栏（两页共用）

```css
.sr-side,
.term-side {
  align-self: flex-start;   /* 关键：不再拉伸到容器全高，边框贴内容 */
  max-height: 100%;         /* 内容超出视口时仍可滚，不破窗 */
  border-radius: 8px;       /* 原 6px */
  padding: 12px;            /* 原 10px 12px */
  gap: 6px;                 /* .term-side 新增；.sr-side 原 0.4rem */
}

.sr-side {
  width: 208px;             /* 原 200px（可调：给行式表单的控件多 8px） */
  /* --sr-conn-min-h: 17.75rem：连接组锁高，切 TCP/UDP/串口时
     下方「接收设置」「发送设置」两组不上下移动。代价是 SSH 模式下连接组
     下方留约 100px 空白——这是明确接受的取舍（2026-12-12 直接指示）。
     2026-12 改判：§4.4 控件 24px 化后串口配置态内容实测 265→282px，涨破
     276px 锁，切类型组位跳 6px——锁高保值让位于锁高目的，值按新度量重估
     成 17.75rem（282px + 2px 取整余量），「一字不改」的原指示就此作废。 */
}
```

**为什么锁高与"贴内容"能同时成立**：`align-self: flex-start` 管的是侧栏**外框**不拉伸到视口全高；`--sr-conn-min-h` 管的是侧栏**内部**第一组的高度。两件事各管一层：

```
┌─ .sr-side（外框贴内容，不拉全高）─┐
│ 连接                              │
│  方式/SSH/主机/端口               │
│  ● 已打开                         │
│  [打开连接]                       │
│                                   │ ← 锁高在 SSH 模式下的留白（~100px）
├───────────────────────────────────┤ ← 第一条分组细线的位置恒定
│ 接收设置                          │
├───────────────────────────────────┤
│ 发送设置                          │
└───────────────────────────────────┘ ← 外框到这里结束，下面是页底
```

如果只删锁高，外框确实更矮，但切连接类型时下面两组会整块上下跳——那是比留白更难受的观感。

**分组分层**：去掉"靠字号变大"，改成字重 + 字距 + 上方细线。

```css
.sr-group-title,
.term-group-title {
  font-weight: 600;              /* 不动 */
  color: var(--text-muted);      /* 不动 */
  font-size: var(--font-size-group);  /* 值改 0.75rem，见 2.3 */
  letter-spacing: 0.06em;        /* 新增 */
}

/* 第二、三组上方一条细线：分组边界不靠空行，靠线 */
.sr-side > .sr-opt-group {
  margin-top: 6px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
```

**连接组底部**：状态药丸左对齐（不拉满），连接按钮通栏 26px。

```css
.sr-conn-footer {
  display: flex;
  flex-direction: column;
  gap: 8px;                      /* 原 0.3rem */
  margin-top: 8px;               /* 新增：与表单留一口气 */
}
/* 侧栏是 column flex，药丸默认拉满宽——加底之后必须收窄，否则成一条长条 */
.sr-conn-footer .state-pill,
.term-state {
  align-self: flex-start;
}
.sr-conn-footer .state-pill {
  font-size: 0.8rem;             /* 新增 */
}
.sr-conn-footer .conn-toggle {
  width: 100%;                   /* 不动 */
  height: 26px;                  /* 新增 */
  padding: 0;                    /* 新增 */
  border-radius: 5px;            /* 新增 */
}
```

> 连接按钮的**颜色档位不动**：`.conn-toggle` 仍是 `btn-primary`（主色实底，"打开连接 / 断开"是这一页的主操作）；终端页的 `.term-open` 仍是 `btn-secondary`。本方案只改尺寸，不降权重——上一版预览里画成描边按钮是示意，别照抄。

> `.sr-conn-footer` 不许出现 `margin-top: auto`（`themeCss.test.ts` 钉了这条，见 5.4）。

### 4.4 控件：同高同圆角、自绘箭头

```css
select,
input:not([type='checkbox']):not([type='radio']) {
  height: 24px;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 5px;
  background-color: var(--bg-input);
  font-size: 0.8rem;
  padding: 0 6px;
  /* 不写 color：字色继承 .shell 的 --text，disabled 时由统一置灰底子接管。
     写了反而会以更高特异性压掉 --disabled，置灰控件看起来还能点。 */
}

select {
  appearance: none;
  padding-right: 20px;
  background-image: var(--select-arrow);
  background-repeat: no-repeat;
  background-position: right 6px center;
  background-size: 9px;
}

select:hover,
input:not([type='checkbox']):not([type='radio']):not(:disabled):hover {
  border-color: var(--border-strong);
}
```

**连带必改一条**（否则卡头控件和侧栏控件会差 1.6px，看起来"顶行更矮"）：

```css
.sr-card-head select,
.sr-card-head input,
.sr-card-head .btn-secondary {
  height: 24px;              /* 原 1.4rem（22.4px） */
  box-sizing: border-box;
}
```

行式表单的标签列**保持 3.2em**：

```css
.term-row {
  gap: 6px;                  /* 原 4px */
}
.term-row > span {
  flex: none;                /* 新增：标签不被压缩 */
  width: 3.2em;              /* 不动：机器缝锚点 */
  color: var(--text-muted);
  font-size: 0.8rem;
}
.term-row > select,
.term-row > input {
  min-width: 0;
  flex: 1;
}
```

### 4.5 收发页容器与卡片

```css
.send-receive {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: 10px;                     /* 原 0.75rem */
  padding: 10px 12px 12px;       /* 原 0.5rem 0.75rem 0.75rem */
  font-size: 0.8125rem;          /* 原 0.85rem */
}

.sr-panes {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;                      /* 原 0.4rem */
}

.receive-area,
.send-area {
  border: 1px solid var(--border);   /* 新增：深色下没这条卡就糊在页底 */
  border-radius: 8px;                /* 原 6px */
  padding: 0 10px 10px;              /* 原 0.5rem：左右给卡头通栏用 */
  gap: 8px;                          /* 原 0.25rem */
  position: relative;                /* 空态绝对定位的锚 */
  box-sizing: border-box;            /* 新增：border 不撑大 */
}
```

**卡头**：

```css
.sr-card-head {
  min-height: 34px;
  margin: 0 -10px 2px;           /* 负 margin 抵消卡内衬，通栏 */
  padding: 0 10px;
  border-bottom: 1px solid var(--border);
  column-gap: 10px;              /* 原 0.55rem */
}

.sr-card-title {
  font-weight: 600;              /* 不动 */
  color: var(--text);            /* 不动 */
  font-size: 0.75rem;            /* 新增：原继承 0.85rem，比标签还大 */
  letter-spacing: 0.06em;        /* 新增 */
  margin-right: 0;               /* 原 0.15rem：gap 已管间距 */
}

.sr-card-head label {
  color: var(--text-muted);      /* 新增 */
  font-size: 0.75rem;            /* 新增 */
}

.sr-card-head .counters {
  font-size: 0.72rem;            /* 原 0.75rem */
}

/* 「清零」从次按钮降成文字档：卡头里不需要一个描边按钮去和标题抢 */
.sr-card-head .btn-ghost {
  height: 20px;
  padding: 0 6px;
  border-radius: 4px;
  font-size: 0.72rem;
  color: var(--text-muted);
}
.sr-card-head .btn-ghost:hover {
  background: var(--hover);
  color: var(--text);
}
```

连带 JSX 一处：`SendReceivePage.tsx` 的「清零」类名 `clear-counters btn-secondary` → `clear-counters btn-ghost`（`.clear-counters` 选择器不变，e2e 不受影响）。

### 4.6 工具条：AI 意图 + 记录

**先删一条现有覆盖**——这是整个方案里改动最小、收益最大的一行：

```diff
-/* 收发页的意图行不画线（…） */
-.send-receive .ai-intent {
-  border-bottom: none;
-  margin-bottom: 0;
-  flex: none;
-}
```

删掉之后收发页自动回到 `.ai-intent` 的基础形态（有细线、有行高、`flex: none` 已在基础规则里），两页结构天然一致。

```css
.ai-intent {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;                     /* 原 8px */
  min-height: 30px;              /* 新增：固定行高，有无线都占位 */
  padding: 0 2px 4px;            /* 原 padding-bottom: 6px */
  border-bottom: 1px solid var(--border);
  margin-bottom: 8px;
  font-size: 0.8125rem;          /* 原 0.85rem */
  position: relative;            /* 历史浮层的锚，不动 */
}

.term-record {
  display: flex;
  align-items: center;
  gap: 5px;                      /* 原 4px */
  color: var(--text-muted);
  font-size: 0.75rem;            /* 新增 */
  margin-left: auto;             /* 不动：靠右是这个组件唯一的排版约定 */
}
.term-record:hover {
  color: var(--text);
}

/* 收发页的纵向间距由 .sr-panes 的 gap 统一管：基础规则那 8px 外面距是给
   终端页的（.term-main 不是 gap 容器），在这里归零，否则工具条与日志卡
   之间就是 8 + 8 = 16px。 */
.sr-panes > .ai-intent {
  margin-bottom: 0;
}
```

**JSX 不动**。「记录」本来就在 `.ai-intent` 里、本来就有 `margin-left: auto`——上一版把它挪进卡头是误判，问题出在那一行被抹掉了线与行高。

### 4.7 输入井

```css
.receive-text,
.send-text {
  border: 1px solid var(--border);   /* 不动 */
  border-radius: 6px;                /* 原 4px */
  padding: 8px 10px;                 /* 新增：原来没有任何内衬，字贴着边框 */
  font-size: 0.8rem;                 /* 新增：原继承 0.85rem，和卡头标签一样大 */
  line-height: 1.6;                  /* 新增 */
}

.receive-text {
  flex: 1;
  min-height: 6rem;
  background: var(--bg-code);
  color: var(--text);
  font-family: var(--font-mono);     /* 不动：机器缝锚点 */
  white-space: pre;
  resize: none;
}
```

`.send-text` 的 `flex: 1 1 auto; min-height: 2.5rem` 等全部不动。

### 4.8 发送行

```css
.send-row {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: stretch;          /* 不动 */
  gap: 8px;                      /* 原 0.4rem */
}

.send-row .send-button {
  flex: none;
  width: auto;                   /* 原 6rem */
  min-width: 5.5rem;             /* 新增 */
  height: 30px;                  /* 新增：原拉伸满高，成为一根通栏柱子 */
  padding: 0 1.1rem;             /* 新增 */
  border-radius: 6px;            /* 新增 */
  font-size: 0.8rem;             /* 新增 */
  align-self: flex-end;          /* 新增：贴右下角 */
}
```

### 4.9 日志空态

终端页已有 `EMPTY_HINT` 的先例，收发页补一个同语言、但不同类的空态（避免和 `.terminal-empty` 的遮罩逻辑纠缠）。

```css
.sr-empty {
  position: absolute;
  inset: 44px 10px 12px;         /* 让开 34px 卡头 */
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  pointer-events: none;          /* 不挡 textarea 的右键菜单 */
  color: var(--text-muted);
  font-size: 0.8rem;
}
/* 一个虚线小方块：暗示"这里将来会有内容" */
.sr-empty::before {
  content: '';
  width: 22px;
  height: 22px;
  margin-bottom: 2px;
  border: 1px dashed var(--border-strong);
  border-radius: 6px;
}
.sr-empty strong {
  color: var(--text);
  font-weight: 500;
  font-size: 0.85rem;
}
```

JSX（`SendReceivePage.tsx`，`<textarea className="receive-text" …/>` 之后）：

```tsx
{receiveText === '' && (
  <div className="sr-empty">
    <strong>还没有收到数据</strong>
    <span>连接成功后，收发的字节会出现在这里</span>
  </div>
)}
```

> `pointer-events: none` 是必须的：这个卡片有右键菜单（`onContextMenu` → `setMenu({ target: 'rx' })`），空态浮在上面不能把右键吃掉。

### 4.10 终端区

```css
.term-page {
  gap: 10px;                     /* 原 12px */
}
.terminal-wrap {
  border-radius: 8px;            /* 原 6px */
  /* 不加描边：黑屏直接沉进页面（票 ui-polish2/03 的决定，保留） */
}
```

`.terminal` 的 `padding: 10px` **不能动**（`themeCss.test.ts` 钉了 `padding: 10px`）。

### 4.11 焦点描边

键盘焦点环是非文本指示物，和页签强调线是同一类问题，一起换成 `--accent-line`：

```css
/* 全局：凡可点控件，键盘进来给 2px 环 */
:is(button, select, input, textarea):focus-visible {
  outline: 2px solid var(--accent-line);   /* 原 var(--accent)：深色 2.46:1 */
  outline-offset: 1px;                     /* 不动 */
}

/* 连接表单里贴边框的 1px 环（特异性更高，单独改） */
.term-page select:focus-visible,
.term-page input:focus-visible,
.sr-conn select:focus-visible,
.sr-conn input:focus-visible {
  outline: 1px solid var(--accent-line);   /* 原 var(--accent) */
  outline-offset: -1px;                    /* 不动 */
}
```

菜单项与文件条目的焦点**不换描边**：它们走 `outline: none` + `--hover` 底（见 `.tab-menu button:focus-visible` 那一组）。方向键扫过时靠底色比靠细环更容易看见，这条沿用不动。

### 4.12 弹层：确认框 / 审批框 / 菜单 / 文件对话框

现状是"每个弹层各自决定长相"：圆角三档（确认框 8 / 菜单 6 / 记录类型 **4**）、描边两套（`--border` 与 `--border-strong` 混用）、菜单项左右内衬 19.2px 又没有任何外边距，项文字直接怼在边框上。

统一成**两级表面 + 一套控件**：

| 弹层 | 现在 | 改为 |
|---|---|---|
| `.confirm` / `.approval-dialog` | 8px 圆角、`--border`、内衬 `1rem 1.2rem` | 保持 8px，内衬 `14px 16px`，`max-width` 24 → 26rem |
| `.file-dialog` | 8px、**`--border-strong`**、`0.7rem` | 8px + `--border`，内衬 12px，宽 30 → 32rem |
| `.record-kind-dialog` | **4px**、`--border-strong`、`0.8rem` | 8px + `--border`，内衬 12px |
| `.tab-menu` | 6px、无内衬、项左右 19.2px | 6px、4px 内衬、项 24px 高 |
| `.term-menu` | 6px、无内衬、项左右 14.4px | 同上，保留 `min-width: 96px` |
| `.context-menu` | 6px、**`--border-strong`**、2.4px 内衬 | 6px + `--border`、4px 内衬 |

```css
/* ---- 表面：modal 8px（与卡片同档）、菜单 6px（与输入井同档） ---- */
.confirm,
.file-dialog,
.record-kind-dialog {
  background: var(--bg-panel);
  border: 1px solid var(--border);   /* 原 file / record 用 --border-strong */
  border-radius: 8px;                /* 原 record 4px */
  box-shadow: var(--shadow);
}

.confirm {
  padding: 14px 16px;                /* 原 1rem 1.2rem：左右 19.2 偏宽、上下 16 偏窄 */
  max-width: 26rem;                  /* 原 24rem：三条按钮均分时 24 太挤 */
}
.confirm p {
  margin: 0 0 10px;                  /* 原 0.8rem */
  font-size: var(--font-size-body);  /* 显式：原来靠继承 .shell */
  line-height: 1.55;                 /* 新增 */
}
.confirm-actions {
  gap: 8px;                          /* 原 0.6rem */
}
.confirm-actions button {
  height: 26px;                      /* 原约 26.4，靠 padding 撑出来的 */
  box-sizing: border-box;            /* 必须有：否则 padding 会把三颗按钮撑成三种高度 */
  padding: 0 12px;                   /* 原 0.3rem 1rem */
  border: 1px solid var(--border);
  border-radius: 5px;                /* 原 4px */
  font-size: 0.8rem;                 /* 原 0.85rem */
  line-height: 24px;
}

/* 第三颗「暂不处理」是"不表态"：描边留位但透明，权重让给允许与拒绝。
   多带一层 .approval-dialog，是为了压过 App.css 里既有的
   .confirm-actions .approval-collapse（同为 (0,2,0)，靠书写顺序不可靠）。 */
.approval-dialog .confirm-actions .approval-collapse {
  padding: 0 12px;
  border-color: transparent;
}
```

> `.approval-collapse` 原来自带 `padding: 0.3rem 1rem` 与 `border: 1px solid transparent`，特异性 `(0,2,0)`，比 `.confirm-actions button` 的 `(0,1,1)` 高。不显式压回来，它就**比另两颗高 9.6px、内衬也不一致**——这是本方案里唯一一个"看着是 CSS、其实是特异性算术"的坑，所以规矩写好：覆盖既有局部规则时，**宁可多带一层上下文类名，也不赌书写顺序**。

```css
/* ---- 审批框：原文块与输入井同一档（井色 + 6px + 8/10 内衬） ---- */
.approval-text {
  margin: 0 0 10px;                  /* 原 0.8rem */
  border-radius: 6px;                /* 原 4px */
  padding: 8px 10px;                 /* 原 0.5rem 0.7rem */
  font-size: 0.8rem;                 /* 原 0.85rem */
  line-height: 1.55;                 /* 新增：多行 hex 原文才读得清 */
}

/* 意图行 / 待批提示 / 「本次不再询问」三行归一小档 */
.confirm .approval-intent,
.confirm .approval-hint,
.confirm .approval-again {
  margin: 0 0 10px;
  font-size: 0.75rem;                /* 原 0.85 / 0.8 / 0.8 */
}
```

> `.approval-hint` 的规则**必须带 `.confirm` 前缀**：`.confirm p` 是 `(0,1,1)`，单写 `.approval-hint` 的 `(0,1,0)` 会被它压掉，字仍是 0.85rem。这是本方案里唯一需要靠特异性取胜的地方，是为覆盖既有规则，不是绕过验收。

```css
/* ---- 菜单：4px 内衬 + 24px 项 + 4px 项圆角 ---- */
.tab-menu,
.term-menu,
.context-menu {
  padding: 4px;                      /* 原 0 / 0 / 2.4px */
  border: 1px solid var(--border);   /* 原 context 用 --border-strong */
  border-radius: 6px;                /* 不动 */
}
.tab-menu button,
.term-menu > button,
.context-menu button {
  height: 24px;                      /* 原靠 padding + 行高撑到约 27 */
  padding: 0 10px;                   /* 原 19.2 / 14.4 / 12.8 */
  border-radius: 4px;                /* 新增 */
  font-size: 0.8125rem;              /* 原 0.85 / 0.85 / 继承 0.85 */
}
.tab-menu,
.context-menu {
  min-width: 96px;                   /* 新增：两三个字的项贴着边框像标签 */
}
```

```css
/* ---- 文件对话框 ---- */
.file-dialog {
  gap: 8px;                          /* 原 0.4rem */
  padding: 12px;                     /* 原 0.7rem */
  width: min(32rem, 90vw);           /* 原 30rem：长文件名会折行 */
}
.file-dialog-title {
  font-size: 0.8125rem;              /* 原 var(--font-size-group) */
  font-weight: 600;                  /* 新增 */
  letter-spacing: 0.02em;            /* 新增 */
}
.file-dialog-path { font-size: 0.75rem; }        /* 原 0.8rem */
.file-dialog-list { border-radius: 6px; }        /* 原 4px */
.file-entry {
  height: 22px;                      /* 原靠 padding 撑 */
  padding: 0 8px;                    /* 原 0.15rem 0.6rem */
  font-size: 0.8rem;                 /* 原 0.85rem */
}
.file-dialog-row { gap: 8px; }                   /* 原 0.4rem */
.file-dialog-row button {
  height: 24px;                      /* 新增：与同排的 24px 输入框齐 */
  box-sizing: border-box;            /* 新增 */
  padding: 0 10px;                   /* 原 0.15rem 0.7rem */
  border-radius: 5px;                /* 原 4px */
  font-size: 0.8rem;                 /* 原 0.85rem */
}

/* ---- 记录类型弹窗（标题复用 .file-dialog-title，尺寸跟着上面的标题走） ---- */
.record-kind-dialog {
  gap: 8px;                          /* 原 0.5rem */
  padding: 12px;                     /* 原 0.8rem */
  min-width: 18rem;                  /* 表注的兜底：内容再短弹窗也不缩成药丸 */
}
.record-kind-row { gap: 8px; }                   /* 原 0.5rem */
.record-kind-row button {
  height: 24px;
  box-sizing: border-box;            /* 新增 */
  padding: 0 12px;                   /* 原 0.2rem 0.9rem */
  border-radius: 5px;                /* 原 4px */
  font-size: 0.8rem;                 /* 原 0.85rem */
}
```

三条连带说明：

1. **`.file-dialog-title` 必须显式给字号**。它原来取 `--font-size-group`（0.95rem），而 2.3 把这个 token 降到 0.75rem——不显式覆盖，文件对话框标题会比正文（0.85rem）还小，"标题"读成"注脚"。
2. **`.file-dialog-name` 不用单独写**：它是单行 `input`，4.4 的全局控件规则已经把它定在 24px、5px 圆角。
3. **JSX 一行不动**。这一步全部是 CSS；`.record-kind-dialog` 的标题复用的就是 `.file-dialog-title`，会一起生效。

实测尺寸（1440×980，浅色，见附录 C 的陈列台）：

| 元素 | 外框 | 关键内量 |
|---|---|---|
| 关闭确认框 | 450 × 87 | 内衬 `14px 16px`，按钮 26px |
| 审批框 | 450 × 272 | 原文块 416 × 58，按钮三等分各 133px |
| 加号菜单 / 右键菜单 | 106 × 58 / 106 × 82 | 项 24px，内衬 4px |
| 文件对话框 | 538 × 240 | 条目 22px，底行按钮 24px、输入 24px |
| 记录类型 | 314 × 77（`min-width: 18rem` 兜底） | 按钮 24px |

---

## 5. 与机器验收的关系

`ui/src/shell/themeCss.test.ts` 用源文本做不变量检查。本方案会撞上 **2 处**（5.1 的字色、5.2 的强调线锚点），需要同步改断言并在注释里写清改判理由；另外三条（5.3–5.5）不是冲突，是**必须守住的边界**——改 CSS 时很容易顺手破坏，所以列在这里当检查表。

判断标准：**如果设计判断变了，就改断言并写下理由；如果只是想绕过断言，就提高特异性——后者一律不许。**

### 5.1 要改判 1：`.tab` 的字色

```ts
// 原断言
it('dims the idle tab text a notch below muted', () => {
  expect(ruleBody('App.css', '.tab')).toContain('color: var(--text-faint)')
})
```

实测 `--text-faint` 在页底上 1.96:1，读不出来。改判为 muted：

```ts
// 改后
it('keeps idle tab text readable at muted (faint 实测 1.96:1 不达标，2026-12 改判)', () => {
  expect(ruleBody('App.css', '.tab')).toContain('color: var(--text-muted)')
})
```

### 5.2 要改判 2：`.tab-current` 的强调线锚点

```ts
// 原断言
it('marks the current tab with the themed accent line and heavier text', () => {
  const body = ruleBody('App.css', '.tab-current')
  expect(body).toContain('var(--accent)')
  expect(body).toMatch(/font-weight\s*:/)
})
```

这条断言的本意是"选中态必须带主题强调色"，它把强调色写死成 `--accent`，于是**深色下 2.46:1 的线也通过检查**——机器缝只保证"有强调色"，不保证"看得见"。2.7 把"填充"和"线"拆成两支后，改成：

```ts
// 改后
it('marks the current tab with the themed accent line and heavier text', () => {
  const body = ruleBody('App.css', '.tab-current')
  // 强调线走 accent-line：accent 在深色页签栏上只有 2.46:1，不达 3:1
  expect(body).toContain('var(--accent-line)')
  expect(body).toMatch(/font-weight\s*:/)
})
```

`font-weight` 那条不动。同时 2.7 新增的 `--accent-line` 必须在 `:root` 与 `[data-theme='dark']` 双侧都写，否则 `missingOverrides` 直接红——这层保护不用改。

> 注意：`toContain('var(--accent)')` 不能靠把值改成 `var(--accent-hover)` 蒙混——少了右括号就失配，这正说明这条断言钉的是"具体哪一支 token"，改就必须明着改。

### 5.3 边界 1：侧栏锁高原样保留

```ts
// 断言形状不变（min-height 走变量）；值的断言 2026-12 按新度量改判过一次
expect(ruleBody('App.css', '.sr-side')).toMatch(/--sr-conn-min-h\s*:\s*17\.75rem/)
expect(ruleBody('App.css', '.sr-conn')).toMatch(/min-height\s*:\s*var\(--sr-conn-min-h\)/)
```

曾考虑删掉锁高让侧栏更矮，但锁高的唯一职责是**让「接收设置」「发送设置」在切换 TCP / UDP / 串口时不上下移动**——这个收益比省下 100px 留白重要。2026-12-12 直接指示保留留白、保住组位置，故：

- `.sr-conn { min-height: var(--sr-conn-min-h) }` **一字不改**；
- `.sr-side` 与 `.term-side` 仍加 `align-self: flex-start`——它只影响**外框**高度，不影响组位置，两者不矛盾（见 4.3 的示意图）。
- `--sr-conn-min-h` 的**值** 2026-12 改判一次：§4.4 控件 24px 化后串口配置态内容实测 265→282px，涨破 276px 锁，切类型组位跳 6px——锁高保值让位于锁高目的（切类型组位置不跳），按新度量重估成 17.75rem（282px + 2px 取整余量；四种连接类型 × 深浅主题实测，串口态最高）。「一字不改」的原指示以此次改判为准。

因此本方案在 `themeCss.test.ts` 上的改判：5.1 的字色、5.2 的强调线，加上 2026-12 对锁高值断言的这一次（断言形状不变，值随实测走）；「min-height 走变量」的形状断言原样通过。

**验收要盯的是**：切换四种连接类型时，第一条分组细线（`接收设置` 上方那条）的 y 坐标不变。这是锁高是否真的在生效的唯一直接证据。

### 5.4 边界 2：`margin-top: auto`

```ts
expect(body).not.toMatch(/margin-top\s*:\s*auto/)
```

本方案不碰这条，`.sr-conn-footer` 用 `margin-top: 8px`。**保持不动**，只在改 `.sr-conn-footer` 时注意别写回 `auto`。

### 5.5 边界 3：颜色字面量

`--select-arrow` 的两个 data URI 里 `%23` 是转义后的 `#`，`COLOR_LITERAL = /(#[0-9a-fA-F]{3,8}\b)|…/` 不会命中，检查能过。但规则要守住：

- 两个 URI 只能写在 `:root` 和 `[data-theme='dark']` 里，不许写进 `select` 规则；
- 两块变量名单必须一致（`missingOverrides` 会查），新增一个就必须两边都加。

其余所有色值继续走变量，包括 `color-mix` 里的 `var(--ok)` / `var(--warn)` / `var(--danger)`。

---

## 6. 落地步骤

分四个提交，每个都能独立回滚、独立跑测试。

### Step 1：token + 纯 CSS（不动 JSX，不碰 e2e）

改 `ui/src/App.css`：2.1–2.7 的 token（含新增的 `--accent-line`）、4.1–4.12 里除 4.2/4.5/4.9 的 JSX 部分外的全部规则、删 `.send-receive .ai-intent` 覆盖。
同步改 `themeCss.test.ts` 的 5.1、5.2（两处改判）。`--sr-conn-min-h` 与 `min-height` 一字不动（5.3）。

```bash
cd ui && npx tsc -b && npx vitest run src/shell/themeCss.test.ts
npx playwright test        # 期望全绿：本步不动 DOM 结构，选择器全在
```

预期观感变化：页签通高可读、卡片有边、侧栏外框贴内容（连接组仍锁高）、工具条有线、发送按钮不再是柱子、弹层圆角与控件对齐。这一步体量最大，但**零 JSX**——出了问题一定是 CSS。

### Step 2：全局开关迁到状态栏

改 `ui/src/App.tsx`（4.2 的 diff）。CSS 一起进（状态栏药丸、按钮、AI chip）。

```bash
cd ui && npx tsc -b && npx eslint src/App.tsx
npx playwright test e2e/ai-toggle.spec.ts e2e/tab-shell.spec.ts
```

要盯的：`ai-toggle` 的 `aria-pressed` 断言、`approval-dialog` 里对 `.tabbar` 的定位假设。若 `tab-shell.spec` 里有 `tabbar` 内含 `exit` 的断言，改为 `statusbar`。

### Step 3：日志空态

改 `SendReceivePage.tsx`（4.9 的 JSX）+ `.sr-empty` CSS。

```bash
cd ui && npx tsc -b
npx playwright test e2e/record.spec.ts e2e/sr-*.spec.ts
```

空态只在 `receiveText === ''` 时出现，`record.spec` 用的是 textarea 的 value，不受影响。

### Step 4：弹层与焦点环（4.11 / 4.12）

纯 CSS，可以并在 Step 1 里一起提；单独拆出来是因为它**只影响弹层**，出问题容易定位，也便于单独回滚。

```bash
cd ui && npx vitest run src/shell/themeCss.test.ts
npx playwright test e2e/ai-toggle.spec.ts e2e/record.spec.ts
```

要盯的三处：

1. **审批框三颗按钮仍等宽**：`.approval-dialog .confirm-actions button { flex: 1 }` 的规则没动，高度从"padding 撑出来"变成显式 26px，`min-width: 0` 必须保留（否则「暂不处理」把均分挤歪）。
2. **菜单在窄窗仍不越界**：`.tab-menu` 新增了 `min-width: 96px`，`max-height: calc(100vh - 100% - 0.5rem)` 那条不动；窗口高度不足时仍内部滚动。
3. **记录类型弹层的标题跟着变小**：它复用 `.file-dialog-title`，4.12 已把该标题显式定到 0.8125rem，不会因为 `--font-size-group` 降到 0.75 而缩成注脚。

---

## 7. 验收

### 7.1 机器

```bash
cd ui && npx tsc -b && npx eslint . && npx vitest run && npx playwright test
```

`themeCss.test.ts` 必须全绿：色值仍在两个块、两块名单一致（新增的 `--accent-line` 两侧都有）、`.tab-current` 仍有 `--accent-line` 与字重、`.terminal` 仍有 10px 衬垫、`.term-row > span` 仍是 3.2em。

### 7.2 人工（八张截图 + 一组切换连拍）

| 截图 | 要看的三件事 |
|---|---|
| 浅色 · 收发页 | 页签通高且强调线贴栏底；卡片有 1px 边；工具条细线与卡片间距 8px |
| 浅色 · 终端页 | 侧栏外框贴内容高度；两页工具条同构 |
| 浅色 · 空态 | 空态在卡片内居中，不与卡头重叠，右键菜单仍能弹出 |
| 浅色 · 弹层 | 审批框三颗按钮等宽、原文块与输入井同款；菜单项不贴边框；文件对话框标题明显大于正文 |
| 深色 · 收发页 | 卡片与页底分得开（1.13 + 描边）；工具条细线可见；发送按钮不糊 |
| 深色 · 状态栏 | 药丸的 12% 绿底可读；AI chip 的绿点在深底上不消失 |
| 深色 · AI 屏蔽态 | 屏蔽时是黄底深字的实心 chip，与"允许"档一眼可分 |
| 深色 · 弹层 | 弹层与页底分得开；路径文字（`--info`）与条目可读；键盘焦点环亮得出来 |

补三个交互态：页签 hover（底色 + 字变 `--text`）、退出 hover（红字 + 10% 红底）、**键盘 Tab 走一遍**（焦点环是 `--accent-line`，深色下要看得出是环而不是"描边加粗了一点"）。

**锁高专项（必做）**：在侧栏依次切 串口 / SSH / TCP Client / TCP Server / UDP，每种拍一张侧栏，比对「接收设置」上方那条细线的 y 坐标——**必须完全不动**。同时确认连接组下方的留白在每种类型下都存在（SSH/TCP 下更明显），这是锁高的预期代价，不算 bug。

不靠肉眼也能验。往连接组里加行，下面几组不该动；加到超过锁高才该撑开：

```js
const probe = () => page.evaluate(() => {
  const group = document.querySelectorAll('.sr-side > .sr-opt-group')[0]
  const conn = document.querySelector('.sr-conn')
  return {
    connH: conn.getBoundingClientRect().height,
    groupTop: group.getBoundingClientRect().top,
  }
})
// 基线          → { connH: 284, groupTop: X }
// 插入 2 行后   → { connH: 284, groupTop: X }        ← 关键：X 一个字都不许变
// 插入 8 行后   → { connH: 330, groupTop: X + 46 }  ← 内容超锁高才撑开
```

落地实测（1280×720，TCP Client，2026-12 改判锁高 17.75rem 后；注入的行经过 `.sr-conn` 的 4px flex gap，每行实占 20px）：基线 `284 / 354`，+2 行仍 `284 / 354`，+8 行 `330 / 400`。这组数字同时证明了两件事：**锁高真的在挡移动**，且**它是下限不是硬裁剪**（内容多了会撑开，不会把表单压扁或截断）。

**`--bg-code` 连带（必看）**：浅色 `#ffffff → #fafbfc`、深色 `#141414 → #1a1a1b` 影响全部 4 处引用——日志框、发送框、审批原文块、免问白名单清单。前两处已在收发页截图里；后两处在弹层截图里。要确认的是同一件事：**井色变浅/变深之后，1px 描边还在**，否则文本域会重新变成"一块没有边界的色块"。

### 7.3 已知取舍（有意接受，不要当缺陷改）

1. **连接组锁高带来留白**：SSH / TCP 模式下，连接表单与「接收设置」之间有约 100px 空白（串口模式几乎填满）。换来的是切类型时下方两组不上下跳。2026-12-12 明确保留留白、保住组位置。若将来要消掉留白，只能二选一（见 5.3），不能两者兼得。

### 7.4 仍未覆盖（下一轮，不在本方案内）

1. **窄窗下的弹层未逐屏复验**：本方案的尺寸只在 1440×980 上定过（也看过 1100 宽的主界面）。1280 以下、尤其 900px 宽时，审批框的原文块换行、文件对话框底行四个控件挤成一行，需要单独拍一轮再定是否加断点。
2. **xterm 的 ANSI 16 色与选中色**：终端调色板仍是 xterm 默认，没有按本方案的明度体系校核。深色下终端底 `#141414` 与卡片 `#232324` 只差一档，配色是否需要跟着调，属独立议题（1.3 已声明本期不动）。
3. **三处进场动效未动**：`fade-in` / `dialog-in` / `menu-in` 的时长与曲线沿用原值，本方案只改静态观感。若之后给按钮加 hover 位移，要先算进"只许三处动效"的预算里。
4. **浅色主按钮白字 4.37:1（本次核对时发现的既有问题）**：`--accent-text #ffffff` on `--accent #1d7bd1`，比 AA 的 4.5 差 3%。本方案不修，因为两条路都要动整套主按钮：把浅色 accent 压深到 `#1668b3`（白字 5.73，但主按钮明显变深、和深色主题的蓝更接近）或压到 `#125a9c`（7.07，等于换了一种蓝）；换成深字反而更差（`#24292f` on `#1d7bd1` 只有 3.35）。字号改大也解决不了——0.85rem 仍是小字，AA 门槛不变。要修建议单开一张票。深色 `#0e639c` 配白字是 6.40，没这个问题。

---

## 附录 A：对比度实测

| 前景 / 背景 | 浅色 | 深色 | 判定 |
|---|---|---|---|
| 正文 `--text` / 页底 | 12.95 | 11.97 | ✅ |
| 次要文字 `--text-muted` / 卡片 | 4.55 | 5.86 | ✅ (AA) |
| 次要文字 / 页底 | 4.02 | 5.86 | ✅ |
| 页签 idle `--text-muted` / 页签栏 | 4.55 | 5.86 | ✅（原 1.96 / 2.24 ❌） |
| `--text-faint` / 卡片 | 3.10 | 3.81 | ⚠ 仅图形（原 2.24 ❌） |
| 卡片 vs 页底 | 1.13 | 1.13 | 层级靠描边 |
| 输入井 vs 卡片 | 1.04 | 1.11 | 层级靠描边 |
| 描边 `--border` vs 卡片 | 1.31 | 1.26 | ✅ 可见即可 |
| 药丸字 `--ok` / 卡片 | 5.08 | 4.71 | ✅ |
| 页签强调线 `--accent`（原） / 页签栏 | 4.37 | **2.46** | ❌ 见 2.7 |
| 页签强调线 `--accent-line`（新） / 页签栏 | 4.37 | **3.28** | ✅ |
| 页签强调线 `--accent-line` / 页底 | 3.86 | 3.70 | ✅ |
| 主按钮白字 / `--accent` | 4.37 | 6.40 | ⚠ 浅色是既有值，见 7.4 第 4 条 |

> 页签栏的底色是 `--bg-panel`（浅 `#ffffff` / 深 `#232324`），不是页底。原来那版按页底算得 2.77，实际压住的表面更暗，只有 2.46——这也是"看截图觉得还行、量一下并不行"的典型例子。

## 附录 B：改动清单索引

| 文件 | 位置 | 动作 |
|---|---|---|
| `App.css` | `:root` / `[data-theme='dark']` | 按 2.1 变更对照改 5 个色值（`--bg-panel` 只改深色）；`--font-size-group` 0.95 → 0.75rem（两块）；新增 `--select-arrow`、`--accent-line`（两块各一份） |
| `App.css` | `.tabbar` `.tab` `.tab-close` `.tab-add` `.tab-current` | 4.1 |
| `App.css` | `.statusbar` `.status` `.state-pill-*` `.statusbar .btn-ghost` `.statusbar .ai-toggle` | 4.2 |
| `App.css` | `.sr-side` `.term-side` `.sr-group-title` `.term-group-title` `.sr-opt-group` `.sr-conn-footer`（`--sr-conn-min-h` 与 `.sr-conn` 的 `min-height` 不动） | 4.3 |
| `App.css` | `select` / `input` 全局、`.sr-card-head select`、`.term-row` | 4.4 |
| `App.css` | `.send-receive` `.sr-panes` `.receive-area` `.send-area` `.sr-card-head` `.sr-card-title` `.counters` | 4.5 |
| `App.css` | 删 `.send-receive .ai-intent`；改 `.ai-intent` `.term-record`；新增 `.sr-panes > .ai-intent` | 4.6 |
| `App.css` | `.receive-text` `.send-text` | 4.7 |
| `App.css` | `.send-row` `.send-row .send-button` | 4.8 |
| `App.css` | 新增 `.sr-empty` | 4.9 |
| `App.css` | `.term-page` `.terminal-wrap` | 4.10 |
| `App.css` | `:is(button, select, input, textarea):focus-visible`、`.term-page` / `.sr-conn` 的 1px 焦点环 | 4.11 |
| `App.css` | `.confirm` `.confirm p` `.confirm-actions` `.approval-text` `.approval-*`、`.tab-menu` `.term-menu` `.context-menu`、`.file-dialog*` `.file-entry`、`.record-kind-*` | 4.12 |
| `App.tsx` | `tabbar` 末尾两块 → `statusbar` 末尾；`ai-toggle` 类名 `btn-primary` → `btn-ghost` | 4.2 |
| `SendReceivePage.tsx` | `clear-counters btn-secondary` → `btn-ghost` | 4.5 |
| `SendReceivePage.tsx` | 新增 `.sr-empty` 条件渲染 | 4.9 |
| `themeCss.test.ts` | 5.1 / 5.2 两处断言 | 改判并写理由 |

## 附录 C：怎么跑参考实现

```bash
cd ui && npx vite --port 5178
# http://localhost:5178/b-preview.html
# 右上浮条切深浅色；四个页签分别是：终端页 / 有数据 / 空态 / 弹层
```

第四个页签「弹层」是**陈列台**：把审批框、关闭确认、退出确认、加号菜单、日志右键菜单、文件对话框、记录类型七样并排摆出来，用的都是产品的真实类名，只是把 `position: fixed/absolute` 改回静态。对照截图用它，比去真应用里一条条触发省事。

参考实现与本规格的**三处差异**（都是预览的示意，落地以本规格为准）：

1. 预览状态栏里有一条假的目标地址（`ssh://root@…:2222`），落地**删除**，理由见 3.4；
2. 预览把连接按钮画成 `btn-secondary`（描边），落地**保持 `btn-primary`**，只改尺寸；
3. 预览把 `--accent-line` 写在 `.b-preview` 作用域上（为了不动产品文件），落地按 2.7 移进 `:root` 与 `[data-theme='dark']` 两个块——取值一致，观感无差别。

侧栏锁高在预览里**已经与规格一致**（`--sr-conn-min-h: 17.75rem` 来自 `App.css`，预览不再覆盖成 `auto`），所以预览里能看到连接组下方那段留白——那是预期效果，不是渲染错误。
