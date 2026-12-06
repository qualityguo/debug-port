//! 纯逻辑，无 IO：hex、转义、校验、编码解码、游标、日志清洗、帧等待、board_info、设置模型。
//!
//! 这里也放本地接口的类型和帧格式，因为界面、MCP 服务和核心三方面都要用同一份。

pub mod access;
pub mod wire;
