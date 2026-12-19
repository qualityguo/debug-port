//! 本地接口的类型导出成 TypeScript，生成物入库。生成物和 Rust 这边对不上时这里失败。
//!
//! 改了类型之后跑 `just gen-types` 重新生成。

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use dbg_core::settings::{Input, Net, Protocol, Settings, Tabs, Terminal, Window};
use dbg_core::wire::{
    AddressesResult, AiWriteAllowedResult, ApprovalChoice, ClearCountersParams,
    ClearCountersResult, ClearExemptionsParams, ClearExemptionsResult, ClearScreenParams,
    ClearScreenResult, ClosePageParams, ClosePageResult, ConnectParams, CoreEvent, DirEntry,
    DisconnectClientParams, DisconnectClientResult, ExemptionsResult, ListDirParams, ListDirResult,
    LogParams, LogResult, NewPageParams, NewPageResult, PageId, PageInfo, PageState, PagesResult,
    PendingApprovalInfo, PendingApprovalsResult, ReadAtParams, ReadAtResult, RecordKind,
    RecordParams, RecordResult, RecordSplit, RecvParams, RecvResult, ReorderPagesParams,
    ReorderPagesResult, Request, ResolveApprovalParams, ResolveApprovalResult, Response,
    SaveSnapshotParams, SaveSnapshotResult, ScreenParams, ScreenResult, SelectPathParams,
    SelectPathResult, SendChecksum, SendParams, SendResult, SerialParamsInfo, SerialPortInfo,
    SerialPortsResult, SetAiWriteAllowedParams, SetSettingsParams, SetTermSizeParams,
    SetTermSizeResult, SettingsResult, Theme, ThemeResult, UpdateOptionsParams,
    UpdateOptionsResult,
};
use ts_rs::TS;

fn generated_dir() -> &'static Path {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../ui/src/generated");
        std::fs::create_dir_all(&dir).unwrap();
        dir
    })
}

/// `JsonValue` 的生成物。ts-rs 给它的名字带目录，别的生成物就按这个路径 import。
fn json_value_path() -> PathBuf {
    generated_dir().join("serde_json/JsonValue.ts")
}

/// 生成物该和 Rust 类型一模一样；设了 `DBG_UPDATE_TYPES` 就直接写文件。
fn check<T: TS + 'static>(path: PathBuf) {
    let declared = T::export_to_string().unwrap();

    if std::env::var_os("DBG_UPDATE_TYPES").is_some() {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        std::fs::write(&path, declared).unwrap();
        return;
    }

    let on_disk = std::fs::read_to_string(&path).ok();
    assert_eq!(
        on_disk.as_deref(),
        Some(declared.as_str()),
        "{} 和 Rust 类型对不上，跑 just gen-types 重新生成",
        path.display()
    );
}

fn generated(name: &str) -> PathBuf {
    generated_dir().join(format!("{name}.ts"))
}

#[test]
fn the_typescript_types_in_the_ui_match_the_rust_types() {
    check::<Request>(generated("Request"));
    check::<Response>(generated("Response"));
    check::<PageId>(generated("PageId"));
    check::<PageState>(generated("PageState"));
    check::<PageInfo>(generated("PageInfo"));
    check::<PagesResult>(generated("PagesResult"));
    check::<SendParams>(generated("SendParams"));
    check::<SendResult>(generated("SendResult"));
    check::<SendChecksum>(generated("SendChecksum"));
    check::<RecvParams>(generated("RecvParams"));
    check::<RecvResult>(generated("RecvResult"));
    check::<ConnectParams>(generated("ConnectParams"));
    check::<NewPageParams>(generated("NewPageParams"));
    check::<NewPageResult>(generated("NewPageResult"));
    check::<ClosePageParams>(generated("ClosePageParams"));
    check::<ClosePageResult>(generated("ClosePageResult"));
    check::<ReorderPagesParams>(generated("ReorderPagesParams"));
    check::<ReorderPagesResult>(generated("ReorderPagesResult"));
    check::<ReadAtParams>(generated("ReadAtParams"));
    check::<ReadAtResult>(generated("ReadAtResult"));
    check::<DisconnectClientParams>(generated("DisconnectClientParams"));
    check::<DisconnectClientResult>(generated("DisconnectClientResult"));
    check::<ScreenParams>(generated("ScreenParams"));
    check::<ScreenResult>(generated("ScreenResult"));
    check::<UpdateOptionsParams>(generated("UpdateOptionsParams"));
    check::<UpdateOptionsResult>(generated("UpdateOptionsResult"));
    check::<ClearCountersParams>(generated("ClearCountersParams"));
    check::<ClearCountersResult>(generated("ClearCountersResult"));
    check::<CoreEvent>(generated("CoreEvent"));
    check::<ClearScreenParams>(generated("ClearScreenParams"));
    check::<ClearScreenResult>(generated("ClearScreenResult"));
    check::<SetTermSizeParams>(generated("SetTermSizeParams"));
    check::<SetTermSizeResult>(generated("SetTermSizeResult"));
    check::<ListDirParams>(generated("ListDirParams"));
    check::<DirEntry>(generated("DirEntry"));
    check::<ListDirResult>(generated("ListDirResult"));
    check::<SelectPathParams>(generated("SelectPathParams"));
    check::<SelectPathResult>(generated("SelectPathResult"));
    check::<RecordKind>(generated("RecordKind"));
    check::<RecordParams>(generated("RecordParams"));
    check::<RecordResult>(generated("RecordResult"));
    check::<RecordSplit>(generated("RecordSplit"));
    check::<SaveSnapshotParams>(generated("SaveSnapshotParams"));
    check::<SaveSnapshotResult>(generated("SaveSnapshotResult"));
    check::<LogParams>(generated("LogParams"));
    check::<LogResult>(generated("LogResult"));
    check::<SerialParamsInfo>(generated("SerialParamsInfo"));
    check::<SerialPortInfo>(generated("SerialPortInfo"));
    check::<SerialPortsResult>(generated("SerialPortsResult"));
    check::<AddressesResult>(generated("AddressesResult"));
    check::<Settings>(generated("Settings"));
    check::<Tabs>(generated("Tabs"));
    check::<Net>(generated("Net"));
    check::<Input>(generated("Input"));
    check::<Window>(generated("Window"));
    check::<Protocol>(generated("Protocol"));
    check::<Terminal>(generated("Terminal"));
    check::<SettingsResult>(generated("SettingsResult"));
    check::<SetSettingsParams>(generated("SetSettingsParams"));
    check::<SetAiWriteAllowedParams>(generated("SetAiWriteAllowedParams"));
    check::<AiWriteAllowedResult>(generated("AiWriteAllowedResult"));
    check::<PendingApprovalInfo>(generated("PendingApprovalInfo"));
    check::<PendingApprovalsResult>(generated("PendingApprovalsResult"));
    check::<ApprovalChoice>(generated("ApprovalChoice"));
    check::<ResolveApprovalParams>(generated("ResolveApprovalParams"));
    check::<ResolveApprovalResult>(generated("ResolveApprovalResult"));
    check::<ExemptionsResult>(generated("ExemptionsResult"));
    check::<ClearExemptionsParams>(generated("ClearExemptionsParams"));
    check::<ClearExemptionsResult>(generated("ClearExemptionsResult"));
    check::<Theme>(generated("Theme"));
    check::<ThemeResult>(generated("ThemeResult"));
    check::<serde_json::Value>(json_value_path());
}
