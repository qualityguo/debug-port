//! 纯逻辑，无 IO。迁移过程中按里程碑往这里放：hex、转义、校验、编码解码、游标、日志清洗、
//! 帧等待、board_info、设置模型。现在有的是帧格式和握手的访问规则。
//!
//! 例外：`board_info` 要读板级文件和密码文件（读是它本职的一部分，M1 清单点名要搬）；
//! 其余模块不做文件、网络、进程 IO。
//!
//! 这里也放本地接口的类型和帧格式，因为界面、MCP 服务和核心三方面都要用同一份。

pub mod access;
pub mod board_info;
pub mod charset;
pub mod hex;
pub mod log_prefix;
pub mod osc;
pub mod scrub;
pub mod settings;
pub mod tap;
pub mod wire;
