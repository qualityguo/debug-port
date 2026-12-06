//! 应用：页面会话、本地接口服务、程序入口。

pub mod core;
pub mod local_interface;

pub use local_interface::{Instance, Options, PageOptions, serve};
