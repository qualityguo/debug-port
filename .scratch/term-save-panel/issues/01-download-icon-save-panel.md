# 01 · 终端页「记录」换下载图标 +「保存」面板：保存当前数据、实时保存可按大小拆分

**Status:** resolved

**Type:** feature（用户报，带参考截图）

## 需求（2026-12-19 用户口径）

- 终端页的「记录」勾选框去掉，换成**下载图标**（意图行右端，原位置不动）。
- 图标点开面板，两段（照参考图）：
  - **保存当前数据**：把终端框现有的内容一次性保存到文件。点「保存…」文件名
    自动生成 `终端日志_年月日_时分秒.txt`（位置经文件对话框挑）。
  - **实时保存**：文件路径（输入框 + 文件夹图标挑位置）+「按大小拆分」下拉
    （不拆分 / 10MB / 50MB）+「开始保存」（记录中翻「停止保存」）。
- **收发页保留现状**（「记录」勾选框 + 类型选择对话框不动）。

## 实现

### 核心（Rust）

- wire：`RecordParams` 加 `split: Option<RecordSplit>`（缺省不拆分，旧档案与
  旧调用零影响）；新枚举 `RecordSplit`（Mb10/Mb50）；新方法 `save_snapshot`
  `{ page, path, text } → { path, bytes }`（原文落盘，新建或覆盖，不追加；
  空路径报「请先选择保存位置」，打不开报「保存当前数据失败」）。
- `RecordFile` 长出拆分机制：记账已写字节，跨限那一拍换文件——扩展名前插
  `-001` 起的编号（取不存在的最小号，`create_new` 新建不追加）；粒度是一次
  写入（一帧），换行并进同一次写入，不甩进下一个文件。两页记录共用这一份。
- `PageSession::save_snapshot`；dispatch/方法总表同步（`save_snapshot` 进
  METHODS 与 page_params 名单）。

### 界面（终端页）

- 意图行右端 `.term-download`（复用卡头的 `.icon-btn/.icon-btn-lit` 家族：
  24px、muted→hover 翻字色、记录中亮 accent）。
- `.record-pop` 面板挂意图行正下方、右缘对齐图标，皮肤照「⋯」连接弹层那套
  （菜单底、描边、8px 圆角、阴影、menu-in）；两段 + 细分隔线 + 右对齐脚部钮。
- 保存当前数据：文件名 `terminalLogName(new Date())` 预填进文件对话框；
  落盘内容 = xterm 缓冲逐行并排（`dumpLines`，去末尾空行，空缓冲给空串）。
- 实时保存：路径框（面板打开时先吃核心存着的 selected_path）+ 浏览钮开
  文件对话框 + 拆分下拉（值即 wire 的 RecordSplit）；「开始保存」= select_path
  + record(on, kind:'log', split)；记录中路径/浏览/拆分全锁住，按钮翻
  「停止保存」；图标亮灭跟 `PageInfo.recording` 走（刷新后如实，票 26）。
- 收层归 `shell/useOutsideDismiss`（pointerdown 外点 + Esc），锚点 = 面板、
  入口图标、文件对话框——**pointerdown 先于 click** 是关键：对话框「取消」的
  click 里同步重挂 window click 监听的话，同一个点击冒泡到 window 就会把面板
  顺手收走（首版手写 window click 收层踩的坑）。

## 决策与取舍

- 「保存…」走对话框而不是直接落盘：参考图的「保存…」带省略号（开对话框的
  惯例），文件名自动生成解决的是「不用想名字」，存哪里仍归用户挑。
- 拆分编号 `-NNN` 插在扩展名前（`a.log` → `a-001.log`）：排序稳定、不撞原名。
- 保存入口沿用可用性口径（断开/连接中 disabled，票 ui-availability/02）：
  与旧「记录」开关同一份判定。

## 测试

- Rust：`record.rs` 单测 5 条（编号路径、不拆分一路写、跨限换文件、跳过已占
  编号、write_line 整行记账）；`record_files.rs` 集成 2 条（save_snapshot 原文
  落盘/覆盖/两种报错；拆分在真实记录流里换文件 + 逐字节对账不丢）。
- 单测：`termSave.test.ts`（文件名形状、缓冲转文本、拆分三档）；
  `TerminalPage.test.ts` 置灰断言翻到 `term-download`；`themeCss.test.ts` 钉
  图标钉右端与面板皮肤合同。
- e2e：`record.spec.ts` 终端页两段重写（实时保存全流程含锁住/翻档/停止；
  保存当前数据含文件名自动生成形状）+ 刷新如实翻图标；`terminal.spec.ts`
  置灰与同行断言、`intent.spec.ts` 同步翻 `term-download`；收发页各段零改动
  （保留现状由既有断言钉着）。
- 验证：`cargo test -p dbg-app`（246）与 `-p dbg-mcp` 全绿、clippy 无新增、
  vitest 324 全过、`tsc -b` 过、Playwright 全套 120 用例全绿
  （`just gen-types` + `just ui-build` + `cargo build` 后跑）。

## Comments

### 备注

- 「保存当前数据」读的是界面 xterm 缓冲——核心不存终端回滚，屏幕的真相在
  界面这一侧（清屏语义同源）。
- 10MB/50MB 档在 e2e 里不真灌满（10 MiB 太重），拆分换文件的机制由 Rust
  单测（限额 8 字节的缩小版）+ 集成（真灌 10.5 MiB）钉住；e2e 只钉三档在
  界面上真实送达核心。
