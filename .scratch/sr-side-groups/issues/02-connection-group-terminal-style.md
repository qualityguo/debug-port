# 票 02：连接组照终端页重做（行式表单 + 锁高 + 原生设备下拉）

Type: task
Status: resolved
Blocked by: 01

## 内容

连接组照终端页连接栏（`ui/src/shell/TerminalPage.tsx` 的 `.term-side > .term-conn` 与 `.term-row`）重做：

- **行式表单**：标签在左（3.2em）、控件占满余宽；分组标题样式对齐终端页。
- **串口六行与终端页逐字段一致**：设备用终端页同款原生 `<select>`（空态「(未检测到串口设备)」、选项文案「端口  描述」）；波特率/数据位/停止位/校验位/流控沿用共享选项表（`serialOptions.ts`），标签文字与终端页一致。串口扫描节奏照旧（定时轮询 + 现有触发点），喂原生下拉。
- **TCP Client（远程主机、端口）/ TCP Server（本机地址、端口）** 同风格行式；UDP 无参数行（远程主机留数据发送顶行，票 sr-relayout/03 的位置，本票不动它）。
- **组高锁定**：按串口配置态（行数最多）锁定连接组高度（沿用 `--sr-conn-min-h` 先例，值按行式表单重估）；切类型、连接/断开都不改变组高，状态药丸与主按钮钉组底、位置不漂。
- **自绘候选下拉退役（收发页内）**：删掉本页 `suggestOpen`/键盘导航/空态弹层那套代码（ui-polish3/04 的成果在本页退场；终端页不受影响）；设备相关 e2e 改原生 `selectOption`。
- **connect 参数零改动**：五样参数照旧走 `serialConnectParams`，设备校验、类型换型语义、错误提示全部照旧。

## 验收

- e2e：串口连接流（原生下拉选设备 → 打开）、类型切换参数面板换（`[data-conn-form]`）、切类型时右侧面板不跳（组高锁定的行为断言能测就测，测不了登记人工核对）、置灰矩阵照旧。
- vitest 全量绿（含 `themeCss.test.ts`）；tsc、eslint 干净。

## 环境注意

- e2e 前按 justfile 次序 ui-build + cargo build；新 worktree 首次 cargo build 后若 e2e 吃到旧产物，`touch build.rs` 强制重跑。

## Comments

### 2026-12-12（实现记录）

**改动文件**：

- `ui/src/shell/sendReceive/SendReceivePage.tsx`：连接组行式重做——类型行 + 串口六行 + TCP 两式各行（`.sr-row`，终端页 `term-row` 同构）；设备换终端页同款原生 `<select>`（空态「(未检测到串口设备)」、选项文案「端口  描述」）；自绘候选整套退役（`suggestOpen`/`suggestIndex`/`openSuggest`/`onDeviceKeyDown`/`pickDevice`/`device-suggest` JSX/点别处收起的 document effect）；`portOptions` 照终端页兜底（已选设备路径总在清单里）。
- `ui/src/App.css`：`.sr-row` 行式（标签在左 3.2em、控件占余宽）；`.sr-conn` gap 对齐终端页 6px、锁高 `--sr-conn-min-h` 重估 22rem → 19rem（e2e 实量串口配置态内容 293px）；`.sr-group-title` 对齐 `.term-group-title`（muted + `--font-size-group`）；连接组控件皮肤并入终端页同三条规则（描边/底色/悬停/聚焦圈）；`.conn-field`/`.conn-device-wrap`（连接组侧）/`.device-suggest*`/`.conn-device`/`.conn-host`/`.conn-port` 固定宽全部清理；`.sr-conn-footer` 撤掉压候选弹层的 z-index。
- `ui/src/preview.tsx`：静态页连接组改行式（原引用 `conn-field`，样式才得以清干净）。
- `ui/src/shell/sendReceive/SendReceivePage.test.ts`：连接组渲染断言改行式 + 原生下拉（含空态选项、自绘候选残留反断言）。
- `ui/src/shell/themeCss.test.ts`：钉布局不变量的 describe 改到新先例（行式 3.2em、锁高 19rem、钉底）。
- `ui/e2e/harness.ts`：新增 `routeSerialScanWithBoard`——PTY 板子由 serialport 的回退扫描（/sys/class/tty）够不到，夹具在开页前装 WebSocket 路由把板子路径补进 `list_serial_ports` 回答（其余消息双向透传）。
- `ui/e2e/sr.spec.ts`：`connectSerial` 改原生 `selectOption`（先等选项挂载）；扫描用例改「启动 + SERIAL_SCAN_MS 轮询」断言（点开才扫已退役）；自绘候选两条用例退役；空态用例改原生下拉版；新增「连接组锁高」用例（切类型/连接/断开组高与钉底按钮组内偏移不变）。
- `ui/e2e/record.spec.ts`、`ui/e2e/reorder-ownership.spec.ts`：`connectSerial` 同步改 `selectOption`。
- `docs/人工核对清单.md`：三条涉及本票的观察项更新（自绘候选条目标注退役；竖排改行式；22rem 改 19rem）。

**标签采用（追加指示的实测结论）**：TCP Client/TCP Server 的行标签采用两字「**远程**」「**本机**」。实测四字「远程主机/本机地址」装不下 3.2em 标签宽：0.85rem 字号下四字 57.1px > 3.2em 43.5px，固定宽内会折行（Playwright 实量，`scrollHeight > clientHeight` 判折行）。缩成两字后全表标签列统一 3.2em，三张表单控件左缘实测全对齐（x=75），无折行。曾试过「给网络两式加宽到 4.2em 保四字」的落法，按追加指示以两字为准（两字的语义由类型下拉与同行「端口」交代）。

**测试结果**：vitest 28 文件 236 用例全绿（含 themeCss.test.ts）；tsc、eslint 干净；e2e 全量 85 条全绿（sr 22 条含新增锁高与空态，record/reorder/splitter/terminal 等全部跟随通过）。

**偏离与取舍**：

1. 「点开下拉框时扫描」未保留：票面「终端页是 onFocus 扫，不照搬」，自绘候选退役后唯一触发点是 `openSuggest` 里的顺手扫描，随它退场；扫描节奏=进串口模式首扫 + SERIAL_SCAN_MS（2s）常驻轮询，下拉清单至多落后一个周期。扫描 e2e 的断言跟随改写。
2. 设备值语义照旧但载体变了：`device` state 初值仍是 ''（空态选项值也是 ''，未选即不发 device 参数，connect 通路零改动）；`portOptions` 照终端页把已选路径兜底进清单——这条是原生下拉能回显「扫描够不到的路径」的唯一通路，也是 e2e 选 PTY 板子的前提（配合夹具注入）。
3. e2e 夹具动了 `harness.ts`（仅 `send-receive-pty` 启动类）：本机枚举不出伪终端（sr.spec 文件头记账在先），原生下拉没有板子路径就选不了，注入是「PTY 板子充当扫得见的串口设备」的接缝延伸；非 PTY 启动类零影响。
4. `.sr-conn-footer` 的 `position:relative; z-index:11` 随候选弹层退役撤掉（注释明说只为压弹层）；UDP 远程主机栏的 `conn-device-wrap` 壳在发送顶行（票面不动它），保留精简规则并注明。
5. 锁高值 19rem：e2e 先以 18rem 红了一次（串口内容实量 292.9px > 288px），加到 19rem（304px，约 11px 余量）后绿——锁高断言恰好起了「值重估」的机器验收作用。
6. 左栏观感有一处已知不一致：连接组控件有终端页同款描边/底色，接收/发送设置两组仍是原生外观（票 01 的领域，本票只动连接组内部）。是否统一归票 04 人工核对后另议。

**机器测不了的观察项（请人工过，汇总归票 04）**：

- 组高锁定观感：四种类型、连接与断开组高恒 304px（e2e 已钉不变量），但 19rem 比「串口配置态内容 293px」多约 11px——串口模式下最后一行与钉底 footer 之间的空隙观感是否可接受；嫌松可微调 `--sr-conn-min-h`（themeCss.test 与锁高 e2e 会跟着拦）。
- 行式对齐与松紧：标签 3.2em、控件占余宽的行距（6px）与终端页观感是否连续；「远程/本机」两字标签读起来是否够（语境：类型下拉选中 TCP Client/Server + 同行端口）。
- 深浅两主题下连接组控件皮肤（描边/聚焦圈）与终端页的一致性；原生设备下拉弹开后的清单观感（原生控件，主题只能管到框体）。
- 200px 栏里「端口  描述」长选项文案的截断表现（伪终端路径较短，真 USB 设备描述长时靠原生省略）。

**合并落点**：`git merge sr-side-groups` 已在本分支执行（见下一条 Comment）；分支顶端为票 02 实现 + Comments，`Status` 留 `claimed` 待验收。

### 2026-12-12（合并落点）

`ticket-02`（b7a5465）以 `--no-ff` 合入集成分支 `sr-side-groups`，合并提交 f79cc61；回归 `just ui-typecheck ui-test` 全绿（28 文件 236 用例，含 themeCss.test.ts）。
