# 票 03：设置打散（数据日志/数据发送卡片顶行）

Type: task
Status: ready-for-agent
Blocked by: 01

## 内容

在票 01 的骨架上做两张卡片的顶行（参照 `ui/qt-preview.html` 定稿）：

- 数据日志顶行：「数据日志」标题紧挨编码（ASCII/HEX，从单选改下拉，语义不变）与字符集（GBK/UTF8）下拉；右侧一串接收设置（自动换行[默认勾选] + 间隔框、日志模式、暂停显示、锁定）；计数（收/发字节 + 清零）挂行右端。
- 数据发送顶行：标题紧挨编码/字符集下拉；右侧发送设置（解析转义、文件数据源、自动回车、自动校验、循环发送 + 周期框），分组间只用间距不画竖线；TCP Server 客户端栏 / UDP 远程主机栏挂行最右。
- 间隔/周期框只显示数字框，不带「ms」字样。
- 「记录」只在意图行出现，接收设置里不再重复。
- `update_options` 键（`rx_charset`/`tx_charset`、`hex`/`send_hex`、`wrap` 等）原样；`wrap` 默认勾选由界面初始 state 落。

## 验收

- e2e：编码/字符集下拉选 HEX/UTF8 落 `update_options`、自动换行默认勾选、计数与清零在场可用。
- 既有单测不破；`themeCss.test.ts` 全绿。

## Comments
