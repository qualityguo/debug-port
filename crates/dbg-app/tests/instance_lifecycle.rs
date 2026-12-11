//! 实例的生命周期（票 16）：空闲退出、显式退出、退出前的收尾。接缝 1 + 发现文件。
//!
//! 空闲退出是旧版没有的新行为（行为变化第 12 条），按补测项写，没有旧断言可对。
//! 不引入假时钟：时长可配，测试把时长设到极短实测。计时从最后一个外壳断开算起，
//! 「外壳」包括 MCP 服务的连接（`LocalClient` 就是 MCP 服务连核心的方式）。

use std::time::Duration;

use dbg_app::client::LocalClient;
use dbg_app::{Options, discovery, serve, testutil::instance_dir};
use dbg_transport::testutil::PtyPair;
use dbg_transport::{SerialSpec, Spec};
use serde_json::json;

struct Fixture {
    instance: dbg_app::Instance,
    dir: std::path::PathBuf,
    /// 串口页对着的板子；不带页面的实例没有。
    board: Option<PtyPair>,
    /// 起实例之前的时刻：空闲计时在 `serve` 里面开始，实际等待不会比
    /// `现在 - started` 更长，用它做「没到点就退了」的下界才不抖。
    started: tokio::time::Instant,
}

/// 起一个带一条串口页的实例：退出时板子那一头要看到挂断。
/// `idle_exit_seconds` 写进实例自己的设置文件（临时目录，附录 C 第 7 条）。
async fn start_serial(idle_exit_seconds: u64) -> Fixture {
    let dir = instance_dir("lifecycle");
    let settings_path = dir.join("settings.json");
    std::fs::write(
        &settings_path,
        json!({ "idle_exit_seconds": idle_exit_seconds }).to_string(),
    )
    .unwrap();
    let board = PtyPair::open().unwrap();
    let started = tokio::time::Instant::now();
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        pages: vec![Spec::Serial(SerialSpec {
            port: board.slave_path().to_string_lossy().into_owned(),
            baud: 115_200,
            data_bits: dbg_transport::DataBits::Eight,
            parity: dbg_transport::Parity::None,
            stop_bits: dbg_transport::StopBits::One,
            flow_control: dbg_transport::FlowControl::None,
        })],
        instance_dir: Some(dir.clone()),
        instance_name: None,
        settings_path: Some(settings_path),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
    })
    .await
    .unwrap();
    // 页面一上来就连，连好了夹具才算就绪。
    board.wait_until_raw(Duration::from_secs(5)).await.unwrap();
    Fixture {
        instance,
        dir,
        board: Some(board),
        started,
    }
}

/// 起一个不带页面的实例。
async fn start(idle_exit_seconds: u64) -> Fixture {
    let dir = instance_dir("lifecycle");
    let settings_path = dir.join("settings.json");
    std::fs::write(
        &settings_path,
        json!({ "idle_exit_seconds": idle_exit_seconds }).to_string(),
    )
    .unwrap();
    let started = tokio::time::Instant::now();
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        pages: Vec::new(),
        instance_dir: Some(dir.clone()),
        instance_name: None,
        settings_path: Some(settings_path),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
    })
    .await
    .unwrap();
    Fixture {
        instance,
        dir,
        board: None,
        started,
    }
}

impl Fixture {
    /// 照 MCP 服务的方式连上去。
    async fn client(&self) -> LocalClient {
        let client = LocalClient::connect(self.instance.addr(), self.instance.token())
            .await
            .unwrap();
        // 核心按顺序处理消息：它回答了 ping，说明「外壳连上了」已经处理过。
        assert!(client.call("ping", json!({})).await.ok);
        client
    }

    /// 板子那一头是不是已经看到挂断（连接随退出收尾）。先放掉夹具自己那份从端，
    /// 否则它挡着，主端永远看不出挂断（和 `page_session.rs` 的 wait_hung_up 一样）。
    async fn wait_hung_up(&mut self) {
        let board = self.board.as_mut().expect("这条夹具带串口页");
        board.release_slave();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        while !board.is_hung_up().unwrap() {
            assert!(
                tokio::time::Instant::now() < deadline,
                "实例退出了，板子那一头却一直没看到挂断"
            );
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    /// 实例退出后该看见的两件事：发现文件删了、接口停了。
    async fn assert_exited(&self) {
        assert!(
            discovery::find_alive(&self.dir).is_empty(),
            "退出后发现文件删掉"
        );
        assert!(
            LocalClient::connect(self.instance.addr(), self.instance.token())
                .await
                .is_err(),
            "接口也停了，连不上一个退出的实例"
        );
    }
}

// ---- 空闲退出的三种情况（补测项）：到时退出、有外壳连着不退出、退出前收尾 ----

#[tokio::test]
async fn an_instance_with_no_shell_exits_after_the_idle_timeout() {
    let mut fixture = start_serial(1).await;

    // 没有任何外壳连过：空闲计时从开张起算，到点自己退出。
    let started = fixture.started;
    tokio::time::timeout(Duration::from_secs(10), fixture.instance.wait_exit())
        .await
        .expect("实例该在空闲超时后自己退出");
    let elapsed = started.elapsed();
    assert!(
        elapsed >= Duration::from_millis(900),
        "没到点就退了？才 {elapsed:?}"
    );

    // 退出前收尾：连接关了（和旧版关窗一样）、发现文件删了、接口停了。
    fixture.wait_hung_up().await;
    fixture.assert_exited().await;
}

#[tokio::test]
async fn an_instance_with_a_shell_connected_does_not_exit() {
    let mut fixture = start(1).await;
    // MCP 服务的连接也是外壳：长连着就不退。
    let client = fixture.client().await;

    // 空闲时长过了两轮，外壳还连着，实例就还在。
    tokio::time::sleep(Duration::from_millis(2500)).await;
    assert!(
        client.call("ping", json!({})).await.ok,
        "有外壳连着，实例不该自己退"
    );
    assert_eq!(discovery::find_alive(&fixture.dir).len(), 1);

    // 外壳一走，计时从这一刻起，到点退出。
    drop(client);
    tokio::time::timeout(Duration::from_secs(10), fixture.instance.wait_exit())
        .await
        .expect("最后一个外壳断开后，实例该自己退出");
    fixture.assert_exited().await;
}

#[tokio::test]
async fn the_idle_clock_starts_when_the_last_shell_leaves() {
    let mut fixture = start(2).await;

    // 连上（计时解除），马上断开（计时挂上），没到点就再连上。
    let first = fixture.client().await;
    drop(first);
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let second = fixture.client().await;

    // 越过原本的到点：重连把计时推倒了，实例还活着。
    tokio::time::sleep(Duration::from_millis(1200)).await;
    assert!(
        second.call("ping", json!({})).await.ok,
        "空闲计时从最后一个外壳断开算起，重连推倒了它，实例不该退"
    );

    // 从这一次断开起算：到点退出。
    drop(second);
    tokio::time::timeout(Duration::from_secs(10), fixture.instance.wait_exit())
        .await
        .expect("从最后一次断开起算，实例该自己退出");
    fixture.assert_exited().await;
}

#[tokio::test]
async fn zero_idle_exit_disables_the_exit() {
    let fixture = start(0).await;

    // 0 = 不退出：过了几轮空闲时长，谁都没连它，实例照常服务。
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let client = fixture.client().await;
    assert!(client.call("ping", json!({})).await.ok);
    assert_eq!(discovery::find_alive(&fixture.dir).len(), 1);

    fixture.instance.shutdown().await;
}

// ---- 显式退出方法 `exit`（票 18）：语义同空闲退出的收尾，发现文件删掉 ----

#[tokio::test]
async fn exit_ends_the_instance_and_removes_the_discovery_file() {
    let mut fixture = start(0).await; // 不设空闲退出，退出全靠 exit
    let client = fixture.client().await;

    let response = client.call("exit", json!({})).await;
    assert!(response.ok, "exit 该成功：{:?}", response.error);
    assert_eq!(response.result.unwrap(), json!({ "exiting": true }));

    // 回答拿到了，实例随后收尾退出。
    tokio::time::timeout(Duration::from_secs(10), fixture.instance.wait_exit())
        .await
        .expect("exit 之后实例该退出");
    fixture.assert_exited().await;
}

#[tokio::test]
async fn exit_closes_the_connections_like_the_idle_exit_does() {
    let mut fixture = start_serial(0).await;
    let client = fixture.client().await;

    assert!(client.call("exit", json!({})).await.ok);
    tokio::time::timeout(Duration::from_secs(10), fixture.instance.wait_exit())
        .await
        .expect("exit 之后实例该退出");

    // 收尾和关窗（Ctrl+C、空闲退出）一条路：板子那一头看到挂断。
    fixture.wait_hung_up().await;
}

#[tokio::test]
async fn exit_finishes_the_record_file_like_shutdown_does() {
    let mut fixture = start_serial(0).await;
    let client = fixture.client().await;

    // 开记录（终端页的可读文本型），板子说话，等落盘。
    let path = fixture.dir.join("records").join("exit_record.log");
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let answer = client
        .call(
            "select_path",
            json!({ "page": "gui:0", "path": path.to_string_lossy() }),
        )
        .await;
    assert!(answer.ok, "select_path 该成功：{:?}", answer.error);
    let answer = client
        .call(
            "record",
            json!({ "page": "gui:0", "on": true, "kind": "log" }),
        )
        .await;
    assert!(answer.ok, "record 该成功：{:?}", answer.error);
    let board = fixture.board.as_mut().expect("这条夹具带串口页");
    board.write(b"BEFORE EXIT\n").unwrap();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    loop {
        if std::fs::read_to_string(&path)
            .unwrap_or_default()
            .contains("BEFORE EXIT")
        {
            break;
        }
        assert!(tokio::time::Instant::now() < deadline, "记录一直没落盘");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    // exit 收尾：实例退出、板子看到挂断，记录文件完整不截断。
    assert!(client.call("exit", json!({})).await.ok);
    tokio::time::timeout(Duration::from_secs(10), fixture.instance.wait_exit())
        .await
        .expect("exit 之后实例该退出");
    fixture.wait_hung_up().await;
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(
        text.contains("BEFORE EXIT"),
        "退出把记录文件写完整：{text:?}"
    );
}

// ---- 回归：shutdown（Ctrl+C 的路）和 exit、空闲退出是同一条收尾 ----

#[tokio::test]
async fn shutdown_ties_up_the_same_loose_ends() {
    let mut fixture = start_serial(0).await;
    let addr = fixture.instance.addr();
    let token = fixture.instance.token().to_owned();

    // Ctrl+C 的路径就是它（src/main.rs）：收尾齐了才回来。
    fixture.instance.shutdown().await;

    // 和 exit、空闲退出同一条收尾路：板子看到挂断、发现文件删掉、接口停了。
    let board = fixture.board.as_mut().unwrap();
    board.release_slave();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while !board.is_hung_up().unwrap() {
        assert!(
            tokio::time::Instant::now() < deadline,
            "实例关掉了，板子那一头还没看到挂断"
        );
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert!(discovery::find_alive(&fixture.dir).is_empty());
    assert!(LocalClient::connect(addr, &token).await.is_err());
}
