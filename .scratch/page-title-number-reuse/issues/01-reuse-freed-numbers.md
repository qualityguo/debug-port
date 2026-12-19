# 01 · 关掉的页签编号不回收：关一开一，新页签的序号一直往上数

**Status:** resolved

**Type:** task（用户报的行为修正）

## 问题

关掉一个页签再新建同种类的，新页签的编号不回到开头：比如终端页关光了，
再开的一条叫「终端 2」而不是「终端」。编号只会涨不会落。

## 根因

`Core::next_title` 用的是每种类一个**只涨不落**的计数器
（`counters: HashMap<&'static str, usize>`，旧版 `_counters` 的直译），
`close_page` 不回收编号。恢复场景靠 `note_restored_title` 把计数器顶回
存档标题的最大号——整套机制就是为了维护这一本账。

## 修法（2026-12-19）

- `next_title` 改成**补最小编号**：占号从现清单的标题现扫
  （新增 `title_number`：精确词根算 1、`词根 n`（n>1）算 n），取最小空位。
  同种类关光就从词根重新起；中间缺号（如剩「终端」「终端 3」）先补「终端 2」。
- 计数器和 `note_restored_title` 整个删掉：恢复的标题本来就在页面清单里，
  扫描自然接得上，不用另记一本账。`PageKind::key()` 因此失去最后一个调用方，
  一并删除（wire 的 `plugin` 字段出自 `page.rs` info 的 match，与它无关）。
- 行为只影响「关掉之后新建」的命名；不关页的顺序建页
  （收发、收发 2、收发 3…）与恢复后接建（终端占 1 号 → 新建终端 2）结果不变，
  原有断言全部保留。

## 测试

- 新增集成测试 `new_page_fills_freed_numbers_after_close`
  （`crates/dbg-app/tests/page_session.rs`）：关「终端 2」再开 → 补回「终端 2」；
  同种类关光再开 → 叫回「终端」。
- 过时命名顺带翻新：`new_page_continues_the_kind_counters_...` 改名
  `new_page_takes_the_next_free_number_after_the_startup_pages`；
  `tab_shell.rs`、e2e `tab-shell.spec.ts` 里「命名计数不回收」的注释按新语义改写
  （e2e 断言不受影响：那条流程建页前终端页已关光，页签按选中态认，不认标题）。

## Comments

### 实现记录（2026-12-19）

`cargo test -p dbg-app` 全绿（240 通过，含新增补位用例），
`cargo clippy -p dbg-app --all-targets` 无警告（顺带消掉了 `key` 的 dead_code）。
