//! 界面内嵌在可执行文件里，由本地接口在自己的地址上提供，不用另起前端开发服务器。

use dbg_app::{Options, UiAssets, serve};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// 发现文件放临时目录里，测试不碰真实的用户目录。
/// 每次调用一个新目录：三条测试并行起，共用一个目录会抢同一个槽位。
fn instance_dir() -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "debug-port-static-ui-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

async fn start(ui: UiAssets) -> dbg_app::Instance {
    serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        pages: Vec::new(),
        instance_dir: Some(instance_dir()),
        ui,
    })
    .await
    .unwrap()
}

/// 手写一个 GET，回来状态码、`content-type` 和正文。
async fn get(addr: std::net::SocketAddr, path: &str) -> (u16, String, String) {
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream
        .write_all(
            format!("GET {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n").as_bytes(),
        )
        .await
        .unwrap();
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).await.unwrap();
    let raw = String::from_utf8_lossy(&raw);
    let (head, body) = raw.split_once("\r\n\r\n").expect("有响应头和正文");
    let status: u16 = head
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse().ok())
        .unwrap_or_else(|| panic!("状态行看不懂：{head}"));
    let content_type = head
        .lines()
        .find_map(|line| line.split_once(':'))
        .filter(|(name, _)| name.eq_ignore_ascii_case("content-type"))
        .map(|(_, value)| value.trim().to_owned())
        .unwrap_or_default();
    (status, content_type, body.to_owned())
}

const BUILT: &[(&str, &[u8])] = &[
    ("index.html", "<html>界面</html>".as_bytes()),
    ("assets/app-9f2a.js", "console.log(1)".as_bytes()),
    ("assets/app-9f2a.css", "body{}".as_bytes()),
];

fn built_ui() -> UiAssets {
    UiAssets(BUILT)
}

#[tokio::test]
async fn the_interface_serves_the_built_ui() {
    let instance = start(built_ui()).await;

    let (status, content_type, body) = get(instance.addr(), "/").await;
    assert_eq!(status, 200);
    assert_eq!(content_type, "text/html; charset=utf-8");
    assert_eq!(body, "<html>界面</html>");

    let (status, content_type, body) = get(instance.addr(), "/assets/app-9f2a.js").await;
    assert_eq!(status, 200);
    assert_eq!(content_type, "text/javascript; charset=utf-8");
    assert_eq!(body, "console.log(1)");

    let (status, content_type, _) = get(instance.addr(), "/assets/app-9f2a.css").await;
    assert_eq!(status, 200);
    assert_eq!(content_type, "text/css; charset=utf-8");

    instance.shutdown().await;
}

#[tokio::test]
async fn a_path_nobody_serves_gets_the_page_itself() {
    let instance = start(built_ui()).await;

    // 界面是单页应用，刷新哪个地址都该回到同一页。
    let (status, _, body) = get(instance.addr(), "/anything").await;
    assert_eq!(status, 200);
    assert_eq!(body, "<html>界面</html>");

    instance.shutdown().await;
}

#[tokio::test]
async fn without_a_built_ui_the_page_says_how_to_build_it() {
    let instance = start(UiAssets(&[])).await;

    let (status, _, body) = get(instance.addr(), "/").await;
    assert_eq!(status, 200);
    assert!(body.contains("just ui-build"), "{body}");

    instance.shutdown().await;
}
