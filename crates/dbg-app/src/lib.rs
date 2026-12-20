//! 应用：页面会话、本地接口服务、程序入口。

pub mod addresses;
pub mod approval;
pub mod approval_gate;
pub mod client;
pub(crate) mod connect_settler;
pub(crate) mod core;
pub mod discovery;
pub mod local_interface;
pub(crate) mod page;
pub(crate) mod page_ref;
pub(crate) mod record;
pub(crate) mod send_receive;
pub mod settings;
pub mod ui;

#[cfg(feature = "testutil")]
pub mod testutil;

pub use local_interface::{Instance, Options, serve};
pub use ui::UiAssets;
