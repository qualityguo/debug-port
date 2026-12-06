//! 应用：页面会话、本地接口服务、程序入口。

pub mod client;
pub(crate) mod core;
pub mod local_interface;

pub use local_interface::{Instance, Options, serve};
