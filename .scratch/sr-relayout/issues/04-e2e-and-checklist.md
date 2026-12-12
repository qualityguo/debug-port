# 票 04：e2e 全面改断言 + 人工核对清单

Type: task
Status: ready-for-agent
Blocked by: 02, 03

## 内容

- `ui/e2e/sr.spec.ts` 全面改断言到新结构：连接栏竖排表单（类型切换参数面板换）、编码/字符集下拉落 `update_options`、自动换行默认勾选、意图行右端「记录」、右键菜单仍只清空/全选、设备自绘下拉在新栏内照常（候选/回填/空态/键盘/置灰不弹）。
- `ui/e2e/record.spec.ts` 用例迁到新结构，语义原样。
- `ui/e2e/intent.spec.ts` 有收发页相关断言则随新位置改，无则不动。
- 观感项（200px 栏宽、钉底按钮、窄缝分隔条、无边框分层）登记进 `docs/人工核对清单.md`。
- 收尾确认：`themeCss.test.ts`、`SendReceivePage.test.ts`、`usePageShell` 用例全绿。

## 验收

- 全套 e2e + vitest 绿。

## Comments
