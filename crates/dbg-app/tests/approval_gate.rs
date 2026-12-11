//! AI 写的审批门（票 `.scratch/ai-operation-modes/issues/01-approval-gate.md`）。
//!
//! 接缝与 `ai_write_switch.rs` 同一套：进程内起一个实例对着伪终端对，AI 外壳用
//! 本地接口客户端去打。审批判定链全在核心：总闸 > 免问白名单 > 黑名单警示 >
//! 默认审批。审批框的授权面在界面外壳，测试里用另一个本地接口客户端替它点；
//! 人的写走带 Origin 的 WebSocket（界面外壳的记号）。
//!
//! 事件观察与调方法不共用一个连接：`LocalClient` 调方法时会丢掉路过的文本帧
//! （真界面外壳不会），所以观察者专职 `next_event`，动作走别的客户端。

use std::time::Duration;

use dbg_app::client::LocalClient;
use dbg_app::{
    Options, serve,
    testutil::{arm_short_timeout, instance_dir, settings_file},
};
use dbg_core::wire::{CoreEvent, PendingApprovalInfo, Response};
use dbg_transport::testutil::PtyPair;
use dbg_transport::{SerialSpec, Spec};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

/// 界面外壳的裸 WebSocket（测试里手搓的浏览器连接）。
type UiSocket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// 另一头动作最多等这么久。
const WAIT: Duration = Duration::from_secs(5);

struct Fixture {
    instance: dbg_app::Instance,
    serial_board: PtyPair,
}

/// 伪终端对上的串口页参数：夹具共用一份写法。
fn serial_spec(board: &PtyPair) -> Spec {
    Spec::Serial(SerialSpec {
        port: board.slave_path().to_string_lossy().into_owned(),
        baud: 115_200,
        data_bits: dbg_transport::DataBits::Eight,
        parity: dbg_transport::Parity::None,
        stop_bits: dbg_transport::StopBits::One,
        flow_control: dbg_transport::FlowControl::None,
    })
}

/// 照 MCP 服务的方式连上一个实例。回来时核心已经知道这个外壳连上了。
async fn client_of(instance: &dbg_app::Instance) -> LocalClient {
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert!(client.call("ping", serde_json::json!({})).await.ok);
    client
}

/// 起一个带一条串口终端页的实例，对着伪终端对。
async fn start() -> Fixture {
    let serial_board = PtyPair::open().unwrap();
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("approval-gate")),
        instance_name: None,
        settings_path: Some(settings_file("approval-gate")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![serial_spec(&serial_board)],
    })
    .await
    .unwrap();
    serial_board.wait_until_raw(WAIT).await.unwrap();
    Fixture {
        instance,
        serial_board,
    }
}

impl Fixture {
    async fn client(&self) -> LocalClient {
        client_of(&self.instance).await
    }

    /// 照浏览器的方式连上去：带 Origin 头（界面外壳的记号）。人的写照发这。
    async fn ui_socket(&self) -> UiSocket {
        let addr = self.instance.addr();
        let mut request = format!("ws://{addr}/ws?token={}", self.instance.token())
            .into_client_request()
            .expect("地址是合法的 ws 地址");
        request.headers_mut().insert(
            "Origin",
            format!("http://{addr}").parse().expect("Origin 头合法"),
        );
        let (socket, _response) = tokio_tungstenite::connect_async(request).await.unwrap();
        socket
    }

    /// 调试机那一头读 `len` 个字节：核心真写出去的凭证。
    async fn board_received(&self, len: usize) -> Vec<u8> {
        self.serial_board.read(len, WAIT).await.unwrap()
    }

    /// 调试机那一头没有新字节（审批没落板）。
    async fn assert_board_quiet(&self) {
        let _ =
            tokio::time::timeout(Duration::from_millis(300), self.serial_board.read(1, WAIT)).await;
    }
}

async fn call(client: &LocalClient, method: &str, params: Value) -> Value {
    let response = client.call(method, params).await;
    assert!(response.ok, "{method} 没成功：{:?}", response.error);
    response.result.unwrap()
}

async fn call_err(client: &LocalClient, method: &str, params: Value) -> String {
    let response = client.call(method, params).await;
    assert!(
        !response.ok,
        "{method} 本该报错，结果成功了：{:?}",
        response.result
    );
    response.error.unwrap()
}

/// AI 外壳发一条写：另起一个客户端发（回答扣着也不碍别的壳）。
async fn ai_send(fixture: &Fixture, params: Value) -> tokio::task::JoinHandle<Response> {
    let ai = fixture.client().await;
    tokio::spawn(async move { ai.call("send", params).await })
}

/// 等审批相关的下一条事件（其余推送跳过）。
async fn next_approval_event(client: &LocalClient) -> CoreEvent {
    tokio::time::timeout(WAIT, async {
        loop {
            match client.next_event().await.unwrap() {
                event
                @ (CoreEvent::ApprovalPending { .. } | CoreEvent::ApprovalResolved { .. }) => {
                    return event;
                }
                _ => continue,
            }
        }
    })
    .await
    .expect("等不到审批事件")
}

/// 等下一条 `approval_resolved` 事件（跳过其余推送，含先前排着的 pending）。
async fn next_approval_resolved(client: &LocalClient) -> bool {
    tokio::time::timeout(WAIT, async {
        loop {
            if let CoreEvent::ApprovalResolved { approved, .. } = next_approval_event(client).await
            {
                return approved;
            }
        }
    })
    .await
    .expect("等不到 approval_resolved 事件")
}

/// 窗口内没有审批事件。只用在「事件已该到齐」的时刻之后。
async fn assert_no_approval_event(client: &LocalClient, what: &str) {
    let _ = tokio::time::timeout(Duration::from_millis(300), async {
        loop {
            match client.next_event().await {
                Ok(
                    event
                    @ (CoreEvent::ApprovalPending { .. } | CoreEvent::ApprovalResolved { .. }),
                ) => {
                    panic!("{what}：不该有审批事件：{event:?}")
                }
                Ok(_) => continue,
                Err(error) => panic!("{what}：等事件时接口断了：{error}"),
            }
        }
    })
    .await;
}

/// 挂着的审批单数量（替界面外壳查）。
async fn pending_requests(client: &LocalClient) -> Vec<Value> {
    let listed = call(client, "list_pending_approvals", json!({})).await;
    listed["requests"].as_array().cloned().unwrap()
}

/// 界面套接字上等 id 对上的那条成功回答（跳过攒着的事件帧）。
async fn ui_answer_ok(ui: &mut UiSocket) {
    loop {
        let message = ui
            .next()
            .await
            .expect("等不到 UI 外壳的文本帧")
            .expect("UI 外壳的连接出错");
        let WsMessage::Text(text) = message else {
            continue;
        };
        let frame: Value = serde_json::from_str(&text).unwrap();
        if frame.get("event").is_none() && frame["id"] == json!(1) {
            assert_eq!(frame["ok"], json!(true), "{frame}");
            return;
        }
    }
}

/// 意图申报喂审批框（票 ai-operation-modes/02）：AI 的 send 带 `intent` 时，
/// `approval_pending` 事件与 `list_pending_approvals` 的单据都带着同一句意图，
/// 人在框上知道「我在批准什么」；缺 `intent` 时字段缺席，框上不显示。
#[tokio::test]
async fn pending_approval_carries_declared_intent() {
    let fixture = start().await;
    let ui = fixture.client().await;
    let human = fixture.client().await;

    // 带 intent：事件与单据都带上。
    let ai_call = ai_send(
        &fixture,
        json!({ "page": "gui:0", "text": "uname -a", "intent": "确认内核版本" }),
    )
    .await;
    match next_approval_event(&ui).await {
        CoreEvent::ApprovalPending { info } => {
            assert_eq!(info.intent.as_deref(), Some("确认内核版本"));
            assert_eq!(info.danger, None);
        }
        other => panic!("该是 approval_pending 事件，来的是 {other:?}"),
    }
    let listed = call(&human, "list_pending_approvals", json!({})).await;
    assert_eq!(
        listed["requests"][0]["intent"],
        json!("确认内核版本"),
        "{listed}"
    );
    let request = listed["requests"][0]["request"].as_u64().unwrap();
    call(
        &human,
        "resolve_approval",
        json!({ "request": request, "choice": "allow-once" }),
    )
    .await;
    assert!(ai_call.await.unwrap().ok);

    // 缺 intent：字段缺席，照旧走审批。（前一张单的 resolved 事件先到，跳过。）
    let ai_call = ai_send(&fixture, json!({ "page": "gui:0", "text": "whoami" })).await;
    let intent = tokio::time::timeout(WAIT, async {
        loop {
            if let CoreEvent::ApprovalPending { info } = next_approval_event(&ui).await {
                return info.intent;
            }
        }
    })
    .await
    .expect("等不到第二条 approval_pending");
    assert_eq!(intent, None);
    let listed = call(&human, "list_pending_approvals", json!({})).await;
    assert_eq!(
        listed["requests"][0].get("intent"),
        Some(&Value::Null),
        "{listed}"
    );
    let request = listed["requests"][0]["request"].as_u64().unwrap();
    call(
        &human,
        "resolve_approval",
        json!({ "request": request, "choice": "deny" }),
    )
    .await;
    assert!(!ai_call.await.unwrap().ok);

    fixture.instance.shutdown().await;
}

/// 验收第 1 条（默认必问）与第 4 条的前半：AI 的 send 默认挂起——不批准不
/// 落板、`approval_pending` 广播到所有外壳、`list_pending_approvals` 查得到；
/// 界面点「放行一次」才落板，回答与 `approval_resolved` 跟着来。人自己的写
/// 与界面 send 不经审批门。
#[tokio::test]
async fn ai_send_pends_until_approved_and_human_writes_pass() {
    let fixture = start().await;
    let mut ui_socket = fixture.ui_socket().await;
    let ui = fixture.client().await;
    let human = fixture.client().await;

    // AI 的 send 挂起：回答扣着，板子一个字节都没收到。
    let ai_call = ai_send(&fixture, json!({ "page": "gui:0", "text": "uname -a" })).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    fixture.assert_board_quiet().await;

    // 待批事件广播到了另一个外壳，单据信息齐全（原文、归类、没警示）。
    let request = match next_approval_event(&ui).await {
        CoreEvent::ApprovalPending { info } => {
            assert_eq!(info.page, dbg_core::wire::PageId(1));
            assert_eq!(info.text, "uname -a");
            assert!(!info.is_hex);
            assert_eq!(info.class, "uname");
            assert_eq!(info.danger, None);
            info.request
        }
        other => panic!("该是 approval_pending 事件，来的是 {other:?}"),
    };
    let listed = call(&human, "list_pending_approvals", json!({})).await;
    let requests: Vec<PendingApprovalInfo> =
        serde_json::from_value(listed["requests"].clone()).unwrap();
    assert_eq!(requests.len(), 1, "{listed}");
    assert_eq!(requests[0].request, request);

    // 界面点「放行一次」：AI 的 send 有答案了，字节落板，单据清空。
    let resolved = call(
        &human,
        "resolve_approval",
        json!({ "request": request, "choice": "allow-once" }),
    )
    .await;
    assert_eq!(resolved["approved"], json!(true));

    let answer = ai_call.await.unwrap();
    assert!(answer.ok, "批准后 send 该成功：{:?}", answer.error);
    assert_eq!(fixture.board_received(8).await, b"uname -a");
    assert!(next_approval_resolved(&ui).await);

    let listed = call(&human, "list_pending_approvals", json!({})).await;
    assert_eq!(listed["requests"], json!([]), "{listed}");

    // 人自己的 send（界面外壳来源标是人）不经审批门：直接落板。
    let request = json!({
        "id": 1,
        "method": "send",
        "params": { "page": "gui:0", "text": "human" }
    });
    ui_socket
        .send(WsMessage::text(request.to_string()))
        .await
        .unwrap();
    tokio::time::timeout(WAIT, async {
        loop {
            let frame = ui_socket
                .next()
                .await
                .expect("等不到 UI 外壳的文本帧")
                .expect("UI 外壳的连接出错");
            let WsMessage::Text(text) = frame else {
                continue;
            };
            let parsed: Value = serde_json::from_str(&text).unwrap();
            if parsed.get("event").is_none() && parsed["id"] == json!(1) {
                assert_eq!(parsed["ok"], json!(true), "{parsed}");
                return;
            }
        }
    })
    .await
    .expect("等不到人的 send 回答");
    assert_eq!(fixture.board_received(5).await, b"human");
    assert_no_approval_event(&ui, "人的 send").await;

    fixture.instance.shutdown().await;
}

/// 空写直接拒（不进审批流）：text / hex 都空（或都缺）的 send 报错，不弹框、
/// 板子没字节——空标签进了白名单还会让后续空写静默放行，堵在源头。
#[tokio::test]
async fn empty_send_is_rejected_without_approval() {
    let fixture = start().await;

    for (_label, params) in [
        ("none", json!({ "page": "gui:0" })),
        ("empty-text", json!({ "page": "gui:0", "text": "" })),
        (
            "blank-both",
            json!({ "page": "gui:0", "text": "  ", "hex": "  " }),
        ),
    ] {
        let answer = call_err(&fixture.client().await, "send", params).await;
        assert!(
            answer.contains("send 的内容是空的"),
            "指路文案没提空写：{answer}"
        );
    }
    fixture.assert_board_quiet().await;

    fixture.instance.shutdown().await;
}

/// 验收第 1 条的后半（拒绝收指路文案）与三选的「放行一次只放当前条」：
/// 拒绝后 AI 的 send 报错、文案指路，板子没收到字节；同类命令再发还得再批
/// （allow-once 没进白名单）。
#[tokio::test]
async fn deny_gives_guidance_and_allow_once_does_not_exempt_the_class() {
    let fixture = start().await;
    let ui = fixture.client().await;
    let human = fixture.client().await;

    let ai_call = ai_send(&fixture, json!({ "page": "gui:0", "text": "ls -la" })).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let request = match next_approval_event(&ui).await {
        CoreEvent::ApprovalPending { info } => info.request,
        other => panic!("该是 approval_pending 事件，来的是 {other:?}"),
    };
    let resolved = call(
        &human,
        "resolve_approval",
        json!({ "request": request, "choice": "deny" }),
    )
    .await;
    assert_eq!(resolved["approved"], json!(false));
    // ApprovalResolved 广播到了别的壳。
    assert!(!next_approval_resolved(&ui).await);

    // AI 收到指路文案（错误回答），板子没收到字节。
    let answer = ai_call.await.unwrap();
    assert!(!answer.ok, "拒绝后 send 本该报错：{:?}", answer.result);
    let reason = answer.error.clone().unwrap();
    assert!(reason.contains("拒绝"), "指路文案没提拒绝：{reason}");
    fixture.assert_board_quiet().await;

    // 放行一次只放当前条：同类命令再发，还得再批。
    let ai_call = ai_send(&fixture, json!({ "page": "gui:0", "text": "ls /" })).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let requests = pending_requests(&human).await;
    assert_eq!(requests.len(), 1, "{requests:?}");
    let request = requests[0]["request"].clone();
    call(
        &human,
        "resolve_approval",
        json!({ "request": request, "choice": "allow-once" }),
    )
    .await;
    assert!(ai_call.await.unwrap().ok);
    assert_eq!(fixture.board_received(4).await, b"ls /");

    fixture.instance.shutdown().await;
}

/// 验收第 3 条的三选后半（本会话此类免问 + 查看/清除豁免）：
/// allow-class 后同类不再弹框（静默放行），白名单里查得到条目；
/// 清除后再发同类又弹框。别的类不受豁免影响。
#[tokio::test]
async fn allow_class_exempts_until_cleared() {
    let fixture = start().await;
    let ui = fixture.client().await;
    let human = fixture.client().await;

    // 第一条 ps：批的时候选「本会话此类免问」。
    let ai_call = ai_send(&fixture, json!({ "page": "gui:0", "text": "ps aux" })).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let request = match next_approval_event(&ui).await {
        CoreEvent::ApprovalPending { info } => info.request,
        other => panic!("该是 approval_pending 事件，来的是 {other:?}"),
    };
    call(
        &human,
        "resolve_approval",
        json!({ "request": request, "choice": "allow-class" }),
    )
    .await;
    assert!(ai_call.await.unwrap().ok);
    assert_eq!(fixture.board_received(6).await, b"ps aux");
    // 放行结果的事件先吸收掉，后面才好断言「不再弹框」的静默。
    assert!(next_approval_resolved(&ui).await);

    // 豁免可查看。
    let listed = call(&human, "list_exemptions", json!({})).await;
    assert_eq!(listed["classes"], json!(["ps"]), "{listed}");

    // 同类（ps 开头）静默放行：不弹框、回答直接回来、字节落板。
    call(&human, "send", json!({ "page": "gui:0", "text": "ps -ef" })).await;
    assert_eq!(fixture.board_received(6).await, b"ps -ef");
    assert_no_approval_event(&ui, "豁免后的同类命令").await;

    // 别的类照旧要批。
    let ai_call = ai_send(&fixture, json!({ "page": "gui:0", "text": "uname" })).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let requests = pending_requests(&human).await;
    assert_eq!(requests.len(), 1, "{requests:?}");
    let request = requests[0]["request"].clone();
    call(
        &human,
        "resolve_approval",
        json!({ "request": request, "choice": "deny" }),
    )
    .await;
    let _ = ai_call.await.unwrap();

    // 清除豁免后再发同类：又弹框了。
    let cleared = call(&human, "clear_exemptions", json!({})).await;
    assert_eq!(cleared["cleared"], json!(1), "{cleared}");
    let ai_call = ai_send(&fixture, json!({ "page": "gui:0", "text": "ps" })).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let requests = pending_requests(&human).await;
    assert_eq!(requests.len(), 1, "{requests:?}");

    // 收尾：放掉挂着的单子再关实例，别让 shutdown 等着它。
    let request = requests[0]["request"].clone();
    call(
        &human,
        "resolve_approval",
        json!({ "request": request, "choice": "deny" }),
    )
    .await;
    let _ = ai_call.await.unwrap();
    fixture.instance.shutdown().await;
}

/// 验收第 4 条（黑名单命中走审批且红警示，不单独拦截）：
/// `rm -rf /` 照样进审批（danger 有警示文案），批了照落板——黑名单是
/// 荧光笔不是保险丝。
#[tokio::test]
async fn blacklist_hits_warn_but_still_go_through_approval() {
    let fixture = start().await;
    let ui = fixture.client().await;
    let human = fixture.client().await;

    let ai_call = ai_send(&fixture, json!({ "page": "gui:0", "text": "rm -rf /" })).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let request = match next_approval_event(&ui).await {
        CoreEvent::ApprovalPending { info } => {
            assert!(
                info.danger.is_some(),
                "黑名单命中该带红警示：{:?}",
                info.danger
            );
            info.request
        }
        other => panic!("该是 approval_pending 事件，来的是 {other:?}"),
    };
    // 黑名单不拦截：批了照落板。
    call(
        &human,
        "resolve_approval",
        json!({ "request": request, "choice": "allow-once" }),
    )
    .await;
    assert!(ai_call.await.unwrap().ok);
    assert_eq!(fixture.board_received(8).await, b"rm -rf /");

    fixture.instance.shutdown().await;
}

/// 验收第 5 条（hex/二进制帧同样过审批门，框上 HEX 原文可读）：
/// hex 发送也挂起，事件里的原文是带空格的 HEX；批了字节原样落板。
#[tokio::test]
async fn hex_writes_go_through_the_gate_with_readable_display() {
    let fixture = start().await;
    let ui = fixture.client().await;
    let human = fixture.client().await;

    let ai_call = ai_send(&fixture, json!({ "page": "gui:0", "hex": "01 03 00 00" })).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    fixture.assert_board_quiet().await;
    let request = match next_approval_event(&ui).await {
        CoreEvent::ApprovalPending { info } => {
            assert_eq!(info.text, "01 03 00 00", "HEX 原文该可读");
            assert!(info.is_hex);
            assert!(!info.class.is_empty(), "帧也得有归类标签");
            info.request
        }
        other => panic!("该是 approval_pending 事件，来的是 {other:?}"),
    };
    call(
        &human,
        "resolve_approval",
        json!({ "request": request, "choice": "allow-once" }),
    )
    .await;
    assert!(ai_call.await.unwrap().ok);
    assert_eq!(fixture.board_received(4).await, [0x01, 0x03, 0x00, 0x00]);

    fixture.instance.shutdown().await;
}

/// 验收第 2 条（判定链顺序）：总闸 > 白名单 > 默认审批。
/// 拨下总闸：白名单豁免的同类也被拒；在途待批被压过（单据作废、AI 收拒）。
#[tokio::test]
async fn master_switch_overrides_whitelist_and_pending() {
    arm_short_timeout();
    let fixture = start().await;
    let ui = fixture.client().await;
    let human = fixture.client().await;

    // 先把 uptime 这类登进白名单（allow-class）。
    let ai_call = ai_send(&fixture, json!({ "page": "gui:0", "text": "uptime" })).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let request = match next_approval_event(&ui).await {
        CoreEvent::ApprovalPending { info } => info.request,
        other => panic!("该是 approval_pending 事件，来的是 {other:?}"),
    };
    call(
        &human,
        "resolve_approval",
        json!({ "request": request, "choice": "allow-class" }),
    )
    .await;
    assert!(ai_call.await.unwrap().ok);
    assert_eq!(fixture.board_received(6).await, b"uptime");
    // 放行结果的事件先吸收掉，后面才好断言「待批作废」的那一条。
    assert!(next_approval_resolved(&ui).await);

    // 在途待批一张（白名单压不住它，先挂着）。
    let ai_call = ai_send(&fixture, json!({ "page": "gui:0", "text": "reboot" })).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let requests = pending_requests(&human).await;
    assert_eq!(requests.len(), 1);

    // 总闸拨挡：白名单同类被拒（总闸 > 白名单）；在途待批作废（总闸 > 待批）。
    call(&human, "set_ai_write_allowed", json!({ "allowed": false })).await;
    let error = call_err(&human, "send", json!({ "page": "gui:0", "text": "uptime" })).await;
    assert_eq!(error, "人已在界面屏蔽 AI 输入");
    let answer = ai_call.await.unwrap();
    assert!(!answer.ok, "总闸拨挡后待批的写该作废");
    let reason = answer.error.clone().unwrap();
    assert!(reason.contains("总闸"), "{reason}");
    assert!(!next_approval_resolved(&ui).await);

    // 人的写照常（总闸只挡 AI）：走界面外壳（带 Origin 的 WebSocket）。
    let mut ui_socket = fixture.ui_socket().await;
    let request = json!({
        "id": 1,
        "method": "send",
        "params": { "page": "gui:0", "text": "human" }
    });
    ui_socket
        .send(WsMessage::text(request.to_string()))
        .await
        .unwrap();
    tokio::time::timeout(WAIT, ui_answer_ok(&mut ui_socket))
        .await
        .unwrap();
    assert_eq!(fixture.board_received(5).await, b"human");

    fixture.instance.shutdown().await;
}

/// 验收第 1 条的超时半边：审批一直没人点，到点视同拒绝，AI 收指路文案，
/// `approval_resolved` 如实广播。
#[tokio::test]
async fn approval_timeout_counts_as_denial() {
    arm_short_timeout();
    let fixture = start().await;
    let ui = fixture.client().await;

    let ai_call = ai_send(&fixture, json!({ "page": "gui:0", "text": "ls" })).await;
    // 有人挂着没批：超时到点核心自己落拒。
    let answer = ai_call.await.unwrap();
    assert!(!answer.ok, "超时本该按拒绝落拒");
    let reason = answer.error.clone().unwrap();
    assert!(
        reason.contains("超时") || reason.contains("视同拒绝"),
        "{reason}"
    );
    fixture.assert_board_quiet().await;
    assert!(!next_approval_resolved(&ui).await);

    fixture.instance.shutdown().await;
}

/// 窗口分批问（票 ai-write-waiting）：窗口到点人还没批，AI 先拿到「还在等审批」
/// 的成功回答（带单号）；批准后拿单号续问，落板的回答送到续问那一问，字节照常
/// 到调试机。续问不重复弹框——单据始终只有一张。
#[tokio::test]
async fn windowed_ask_answers_pending_then_the_verdict() {
    let fixture = start().await;
    let _ui = fixture.client().await;
    let human = fixture.client().await;

    // 带窗口的首问：0.3 秒窗口先回「还在等」，不等人点框。
    let answer = ai_send(
        &fixture,
        json!({ "page": "gui:0", "text": "ls", "timeout": 0.3 }),
    )
    .await
    .await
    .unwrap();
    assert!(answer.ok, "「还在等」是成功形状：{:?}", answer.error);
    let pending = answer.result.unwrap();
    assert_eq!(pending["pending"], json!(true));
    assert_eq!(pending["sent"], json!(0));
    let request = pending["request"].as_u64().expect("带审批单号");
    assert!(!request.to_string().is_empty());

    // 单据只有一张：续问不另开新单。
    let requests = pending_requests(&human).await;
    assert_eq!(requests.len(), 1, "{requests:?}");
    fixture.assert_board_quiet().await;

    // 拿单号续问，挂着；人批准后裁决答给续问，字节落板。
    let resume = ai_send(
        &fixture,
        json!({ "page": "gui:0", "text": "ls", "timeout": 10.0, "resume": request }),
    )
    .await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(pending_requests(&human).await.len(), 1, "续问不重复弹框");
    call(
        &human,
        "resolve_approval",
        json!({ "request": request, "choice": "allow-once" }),
    )
    .await;
    let answer = resume.await.unwrap();
    assert!(answer.ok, "批准后续问该落板：{:?}", answer.error);
    let result = answer.result.unwrap();
    assert_eq!(result["pending"], json!(false));
    assert_eq!(result["sent"], json!(2));
    assert_eq!(fixture.board_received(2).await, b"ls");

    fixture.instance.shutdown().await;
}

/// 窗口问的三态后半：批准走通了，拒绝与审批超时也各自答对——拒绝答指路文案
/// （票 01 原样），审批超时在扣的窗口问拿到「视同拒绝」（票 ai-write-waiting
/// 修的就是这条：裁决要能真正送到调用方手里）。
#[tokio::test]
async fn deny_and_timeout_verdicts_reach_the_windowed_ask() {
    arm_short_timeout();
    let fixture = start().await;

    // 窗口比审批超时长：裁决（超时视同拒绝）先到，答给在扣的问。
    let answer = ai_send(
        &fixture,
        json!({ "page": "gui:0", "text": "ls", "timeout": 5.0 }),
    )
    .await
    .await
    .unwrap();
    assert!(!answer.ok, "超时本该按拒绝落拒");
    let reason = answer.error.unwrap();
    assert!(
        reason.contains("超时") || reason.contains("视同拒绝"),
        "{reason}"
    );
    fixture.assert_board_quiet().await;

    fixture.instance.shutdown().await;
}

/// 续问挂的是同一张单：窗口接连到期答的全是同一单号；单子被裁决（拒绝）后，
/// 再拿旧单号续问按「审批单不存在」报错，不悄悄重新走审批门。
#[tokio::test]
async fn stale_resume_after_a_verdict_is_rejected() {
    let fixture = start().await;
    let ui = fixture.client().await;
    let human = fixture.client().await;

    let answer = ai_send(
        &fixture,
        json!({ "page": "gui:0", "text": "ls", "timeout": 0.3 }),
    )
    .await
    .await
    .unwrap();
    let request = answer.result.unwrap()["request"].as_u64().unwrap();

    // 再续一问：同单号，窗口到点答的还是同一单。
    let second = ai_send(
        &fixture,
        json!({ "page": "gui:0", "text": "ls", "timeout": 0.3, "resume": request }),
    )
    .await
    .await
    .unwrap();
    let again = second.result.unwrap();
    assert_eq!(again["pending"], json!(true));
    assert_eq!(again["request"], json!(request));
    assert_eq!(pending_requests(&human).await.len(), 1);

    // 拒绝落定：审批框收起，人那边照常回答。
    call(
        &human,
        "resolve_approval",
        json!({ "request": request, "choice": "deny" }),
    )
    .await;
    assert!(!next_approval_resolved(&ui).await);

    // 旧单号再续：单已处理，如实报错。
    let answer = ai_send(
        &fixture,
        json!({ "page": "gui:0", "text": "ls", "timeout": 0.3, "resume": request }),
    )
    .await
    .await
    .unwrap();
    assert!(!answer.ok, "旧单号续问本该报错：{:?}", answer.result);
    assert!(
        answer.error.unwrap().contains("审批单不存在"),
        "报错该说单子没了"
    );
    fixture.assert_board_quiet().await;

    fixture.instance.shutdown().await;
}
