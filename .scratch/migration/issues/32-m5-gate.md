# 32: m5-gate：协议层对拍与真实注册流程收口

**What to build:** M5 的收口票。不做新功能：跑齐方案 M5 段的三道关卡，确认接口回归与量测不退化，打标签。关卡原文：MCP 检查器列出 13 个工具；协议层测试覆盖 `test_mcp_server.py` 的全部断言；在 OpenCode 和 VS Code 里各注册一次，各走通一遍完整调试流程。

**Blocked by:** 26 (PageInfo 读回), 27, 28, 29, 30, 31.

**Status:** ready-for-agent

**Spec:** `.scratch/migration/spec.md` Testing Decisions；方案第 5 节 M5 关卡原文。对照先例：票 24 的四道关卡与映射总表格式、票 17 的断言归属表。

- [ ] 映射总表落在本票 Comments：附录 A.2 里 `test_mcp_server.py` 的断言逐条 → `dbg-mcp` 协议层测试名；`test_gui_autostart.py` 纯逻辑/系统 IO 断言 → 票 30/31 的测试名
- [ ] 关卡一：`CARGO_INCREMENTAL=0 just check` 全绿
- [ ] 关卡二：MCP 检查器列出 13 个工具，截图/清单记 Comments
- [ ] 关卡三：OpenCode 注册走通完整调试流程一遍（transport_open → send_and_wait → screen → log_export），VS Code 同样一遍；经过记 Comments（走真板子或回环均可，如实记环境）——OpenCode 已走通（Comments）；**VS Code 维护者决定保留待后续实现（2026-12-08），不阻塞收口**
- [ ] 关卡四：接口回归——M3/M4 的接缝测试照旧全绿；`CARGO_INCREMENTAL=0 just measure` 复跑，M0 关卡数字不退化
- [ ] `board_info` 经 MCP 工具复验一条（票 07 Notes 留给 M5 的复验）
- [ ] `m5-gate` 标签打在收口提交上；推送前跟维护者确认
- [ ] `just check` 全绿

## Notes

- 关卡判据照方案 M5 段原文，不降低；注册流程里发现的问题当普通缺陷开新票修，不塞进收口票。
- 人工注册是唯一碰真子进程的地方，协议层测试仍零真子进程。

**2026-12-08 维护者收尾决定。** VS Code 注册 + 完整流程**保留待后续实现**，不阻塞 m5-gate：本机 VS Code 1.133.0 缺 Copilot Chat 扩展，MCP 入口不存在（Comments 里的做法留着补走时用）。OpenCode 一侧已走通。M5 其余三道关卡与量测证据齐全，票 26–31 的 ready-for-human 状态照 M4 先例保留，验收随里程碑并入一并完成。
