# 1: 页引用换算收进核心一个模块（C1）

**Status:** ready-for-agent

**Spec:** `.scratch/arch-deepening/spec.md`（决定 1）

**What to build:** 在 `crates/dbg-app` 立一个只做「页引用换算」的深模块，收拢核心里四处手写的「key→位置→页号」小舞步。

- 新模块（命名在设计时定，候选：`page_ref`，GLOSSARY 未收录的概念动工时补词）：接口大体是 `frame_page_of(sessions, key) -> FramePage`；内部完成「`position(|s| s.key() == key)` 现查 + `+1`」，返回 newtype `FramePage(pub u32)`。
- 四个调用点各收成一行，删除各自的 position+加法手写：`flush_appends`（core.rs ≈:630）、`broadcast_ai_input`（≈:757）、`on_board_data`（≈:811）、`broadcast_screen_clear`（≈:857）。
- `+1` 偏移不变式（方法参数从 0 编 / 帧头从 1 编 / 0 核心自留）从三处注释（core.rs 头、wire/frame.rs、ui/src/protocol/pages.ts）收敛为模块内一处实现；壳侧 `pageNumberOf` 保持不动（它是对的）。
- **契约零改动**：MCP 的 `gui:N` 语义、wire 帧格式、spec「stream 帧寻址照旧」全部不碰。本票只动核心实现内部。
- 现查纪律保持：换算函数不缓存位置，每次现查（换位/关页窗口的正确性来源）。

## Acceptance

- [ ] 换算模块单测：覆盖正常、页在尾部、key 不存在、换位窗口中现查（参考 pagePos 六口径测试的风格）。
- [ ] 核心现有测试原样全绿（reorder 各归各钉子、读流 recv 等），`cargo test -p dbg-app` 不红。
- [ ] core.rs 四处调用点 grep 不到裸的 `position(...)+1` 换算残留。
- [ ] `CARGO_INCREMENTAL=0 just quick`（或按 CI 分工口径的本机最小链）全绿。
