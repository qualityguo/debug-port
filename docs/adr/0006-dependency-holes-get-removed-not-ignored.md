# 依赖出了漏洞或停止维护，就把它移出依赖树，不在 deny 打豁免

2026-12-06 漏洞库刷新后，RUSTSEC-2026-0543 报 chrono 全版本不再维护。chrono 是 rmcp 3.12 起放进 default features 的（3.11 还没有），经 dbg-mcp 传进整棵依赖树。处理：dbg-mcp 的 rmcp 改 `default-features = false`，显式列出实际用到的 features，chrono 整个退出依赖树；dbg-core 没跟着引 chrono，本地时间改用 advisory 推荐的 jiff。

这条政策的要点是 **`cargo deny` 的关卡不松**：不往 deny.toml 的 ignore 里加豁免条目。豁免是静默的，写一次就没人再看；移出依赖树才让检查保持诚实。transitive 依赖管不了就直接依赖的 feature 管控（rmcp 这次就是靠关 default features 解决的），上游没人管就在 ticket 里挂出来给维护者决策。

新进依赖树的时间库是 jiff，字符集解码是 encoding_rs，正则是 regex——三条都是纯 Rust、有人维护、许可宽松，选型依据一句话记在方案附录 D。

## Considered Options

- deny.toml 加 ignore 豁免：一行完事，但豁免没有到期机制，关卡从此对这个洞失明。
- 等上游：rmcp 哪天把 chrono 从 default features 拿掉就自然解决。不可控，漏洞库已经报警的日子里 `just check` 是红的，提交都没法过。
