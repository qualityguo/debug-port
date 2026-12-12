# 票 02：连接组照终端页重做（行式表单 + 锁高 + 原生设备下拉）

Type: task
Status: ready-for-agent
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
