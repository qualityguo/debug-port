# 03 收发页：右键菜单删「切换字符集」

**Status:** resolved

Spec: `../spec.md`（决定 3）。

## 任务

- 收发页接收框/发送框两套右键菜单（rx/tx）删「切换字符集」菜单项；菜单只剩「清空」「全选」。
- 随菜单项退役的死代码（`flipRxCharset` / `flipTxCharset` 及 `charsetLabel` 若无他用）一并清掉。
- 字符集切换的既有通路不动：选项行的 `rx-charset` / `tx-charset` 下拉 → `update_options`。
- 终端页右键菜单（复制/粘贴/清屏）经查无冗余，**不动**。

## 验收

- 收发页 e2e 补断言：右键菜单不含「切换字符集」，清空/全选仍生效。
- 选项行下拉切换字符集的既有用例原样通过。

## Comments

- 已完成并合入集成分支 ui-polish3（review 修复 fb7598a），票关闭。
