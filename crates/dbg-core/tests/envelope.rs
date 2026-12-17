//! 文本帧的 JSON 信封，形状沿用旧版 `ipc.py`：
//!
//! ```text
//! {"id":1,"method":"pages"}            → {"id":1,"ok":true,"result":{...}}
//! {"method":"send","params":{...}}     → {"ok":false,"error":"..."}
//! ```

use dbg_core::wire::{Request, Response, UpdateOptionsParams};
use serde_json::json;

#[test]
fn a_request_from_the_old_protocol_parses() {
    let request: Request = serde_json::from_str(r#"{"id":1,"method":"pages"}"#).unwrap();

    assert_eq!(request.id, Some(1));
    assert_eq!(request.method, "pages");
}

#[test]
fn a_request_without_id_parses() {
    let request: Request =
        serde_json::from_str(r#"{"method":"send","params":{"page":1}}"#).unwrap();

    assert_eq!(request.id, None);
    assert_eq!(request.method, "send");
    assert_eq!(request.params, json!({"page": 1}));
}

#[test]
fn a_request_serializes_to_the_documented_shape() {
    let request = Request {
        id: Some(7),
        method: "ping".into(),
        params: json!({}),
    };

    assert_eq!(
        serde_json::to_string(&request).unwrap(),
        r#"{"id":7,"method":"ping","params":{}}"#
    );
}

#[test]
fn a_successful_response_carries_the_result() {
    let response = Response::ok(Some(1), json!({"pong": true}));

    assert_eq!(
        serde_json::to_string(&response).unwrap(),
        r#"{"id":1,"ok":true,"result":{"pong":true}}"#
    );
}

#[test]
fn a_failed_response_carries_the_error_and_the_id_when_known() {
    let known = Response::error(Some(1), "未知方法");
    let unknown = Response::error(None, "请求不是合法的 JSON");

    assert_eq!(
        serde_json::to_string(&known).unwrap(),
        r#"{"id":1,"ok":false,"error":"未知方法"}"#
    );
    assert_eq!(
        serde_json::to_string(&unknown).unwrap(),
        r#"{"id":null,"ok":false,"error":"请求不是合法的 JSON"}"#
    );
}

#[test]
fn a_response_parses_back() {
    let ok: Response =
        serde_json::from_str(r#"{"id":1,"ok":true,"result":{"pong":true}}"#).unwrap();
    let err: Response = serde_json::from_str(r#"{"id":null,"ok":false,"error":"x"}"#).unwrap();

    assert_eq!(ok, Response::ok(Some(1), json!({"pong": true})));
    assert_eq!(err, Response::error(None, "x"));
}

/// `update_options` 的「收发分区显示」字段（票 config-popup/04）的双向折算
/// 向量：JSON → Rust 给键收下、没给的键（旧外壳的请求）落 `None` 缺省关；
/// Rust → JSON 只有给了才出键——信封保持旧形状的最小增量。
#[test]
fn update_options_split_field_converts_both_ways() {
    let given: UpdateOptionsParams =
        serde_json::from_str(r#"{"page":"gui:0","rx_tx_split":true}"#).unwrap();
    assert_eq!(given.rx_tx_split, Some(true));
    let off: UpdateOptionsParams =
        serde_json::from_str(r#"{"page":"gui:0","rx_tx_split":false}"#).unwrap();
    assert_eq!(off.rx_tx_split, Some(false));
    let absent: UpdateOptionsParams = serde_json::from_str(r#"{"page":"gui:0"}"#).unwrap();
    assert_eq!(absent.rx_tx_split, None, "旧外壳不带键：缺省关（None）");

    let on = serde_json::to_value(&UpdateOptionsParams {
        page: "gui:0".into(),
        rx_tx_split: Some(true),
        ..Default::default()
    })
    .unwrap();
    assert_eq!(on["rx_tx_split"], json!(true));
    let none = serde_json::to_value(&UpdateOptionsParams {
        page: "gui:0".into(),
        ..Default::default()
    })
    .unwrap();
    assert!(none.get("rx_tx_split").is_none(), "缺省不出键");
}
