# 票 04：e2e 收尾与人工核对清单

Type: task
Status: ready-for-agent
Blocked by: 01, 02, 03

## 内容

三票合入后的整装收尾（spec Testing Decisions 的全量落地）：

- **e2e 全量过一遍**：`sr.spec.ts`（连接流、三组摆位、置灰矩阵、右键菜单、意图行/记录、设备原生下拉）、`record.spec.ts`、分隔条 e2e；确认无 `.device-suggest` 残留断言；断言只测外部行为。
- **回归面**：vitest 全量（含 `themeCss.test.ts`）、tsc、eslint 全干净。
- **人工核对清单**：把三票 Comments 里登记的观察项汇总进 `docs/人工核对清单.md`——三组总高一定；切类型/连接/断开/折叠四条路径下下方两组、两卡片与小组件不动；钉底按钮不漂；发送按钮与发送框同高同行最右；串口/TCP Client 模式发送标题行右端无模式控件、TCP Server/UDP 各自的模式控件靠右出现；矮窗口整栏滚动。
- **spec 对账**：逐条 User Story 与 Implementation Decisions 过一遍，缺的补、偏的记进本票 Comments（不改 spec——偏离要走人的追认）。

## 验收

- e2e 全绿、vitest 全绿、tsc/eslint 干净；人工核对清单条目齐全。
