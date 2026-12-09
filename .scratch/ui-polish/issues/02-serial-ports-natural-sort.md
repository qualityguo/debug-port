# 2: 串口扫描清单自然排序

**Status:** resolved（2026-12-09 维护者验收：直接同意）

**Spec:** `.scratch/ui-polish/spec.md`（决定 2）

- `crates/dbg-transport/src/serial.rs` 的 `available_ports()`：返回前对设备名做**自然排序**——把名字按数字/非数字段切开逐段比较，数字段按数值比（`ttyS2` < `ttyS10`），非数字段按字典序；段数不同短者在前。排序就落这一层，核心 `list_serial_ports` 与界面两处（收发页 datalist、终端页 select）零改动。
- 描述字段不参与排序键；同名（不该发生）时保持稳定即可。

## Acceptance

- [ ] 单测覆盖：`ttyS0, ttyS1, ttyS10, ttyS2, ttyACM0, ttyUSB3` 之类的混排输入，输出 S0→S1→S2→…→S10 且 ttyACM/ttyUSB 段各自成序。
- [ ] 收发页扫描下拉与终端页设备下拉都按自然序出现（现有测试对齐）。

## Comments

- 分支 `uip/02-serial-ports-natural-sort`，实现 commit `c7070e6`。
- 测试证据：`cargo test --workspace` 30 个测试目标全绿 0 失败（含 dbg-transport serial_loopback 12 条，其中本票新增 3 条：混排自然序、多数字段 `ttyUSB2.5`<`ttyUSB2.10`<`ttyUSB10.1`、键只有名字/同名稳定）；`just quick` 全绿，vitest 153 条（18 文件）照旧。预存抖动 `tests/cli.rs::mcp_lists_its_tools_over_stdio…` 整轮里败过一次，单跑即过，未动它。
- 偏离一：票面口径测试名用 `ttyS0` 这类裸名，测试里用了真机形状的 `/dev/ttyS0` 全名——枚举层给出的就是带 `/dev/` 的路径（既有枚举测试也钉了这条），前缀段先按字典序比掉，与票面期望序一致。
- 偏离二：票面没规定「同位置一边数字一边非数字」的次序，实现定为数字在前（与字典序里数字小于字母一致），doc 注释里写明；`tty02`/`tty2` 这类等值数字段视为相等，先后交给稳定排序。
- 偏离三：排序落 `available_ports()` 内部没错，但把排序本身抽成同模块 `pub fn sort_naturally(&mut [SerialPortInfo])` 作为被测缝——`available_ports()` 依赖真机端口没法注入输入，抽出来才可在单测里喂混排清单；生产路径就是这一个函数，核心与界面两层零改动照票面兑现。
- Acceptance 第二条「收发页/终端页下拉按自然序出现」：界面从核心 `list_serial_ports` 原样接清单，核心这层排好即两处白得；现有测试对清单只断言字段不断言顺序（依赖真机），按票面口径零改动。

## 收口（integration）

实现、双轴评审（Standards / Spec）、评审修复全部落地；随 integration 收口翻 ready-for-human，待维护者验收。

- 分支 `ui-polish-integration`；评审修复 commits：bae7cc7（resize 守卫恢复「不可量则不动」）/ c895ecc（spec 入库）/ 7c5323e（票面 Comments 修正与 integration 确认）/ 353a9df、e1603d6、ccf876c（测试缝与类型收拢）——逐项记录见上文 Comments
- 修复后全量证据：vitest 20 文件 172 用例、cargo fmt / clippy -D warnings / test --workspace 全绿、e2e 67 passed、tsc / eslint / vite build 干净

## Comments

- 2026-12-09 维护者验收：直接同意（与票 01/04 同批，验收记录见票 01）。
