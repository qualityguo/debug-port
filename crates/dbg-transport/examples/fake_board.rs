//! 假板子：进程内的 SSH 测试服务器当板子，给手工验证用。不是 sshd，不用 sudo。
//!
//! ```sh
//! cargo run -p dbg-transport --features testutil --example fake_board -- --port 2222
//! DEBUG_PORT_SSH_PASSWORD=secret cargo run -- --ssh root@127.0.0.1:2222
//! ```
//!
//! 它像一块开了 root shell 的板子：连上先吐一段带颜色的横幅，之后敲什么回显什么，
//! 回车就“执行”一条命令。`--flood-mb N` 让它连上后一次吐 N 兆字节的输出，
//! 用来量终端的吞吐。`--serve-file 路径` 让“cat”这条命令把文件吐出来（M0 关卡的
//! 20 MB 量测就是这么跑的：`just measure` 会自己生成数据和起板子）。
//! `--echo-keys` 把控制键回显成可读的名字（[UP]、[F1]、^A 这类），界面场景
//! 靠它断言“哪个键到了板子”。`--demo-ansi` 连上时吐一段 ANSI 演示（16 色与
//! 256 色、加粗、斜体、下划线、反显、光标定位、宽字符），敲 `demo` 可以重放——
//! 界面晚到的话，开场那一段早流过去了。
//! 命令就三条：`cat`（吐 --serve-file）、`lines N`（吐 N 行编号行，滚动看的是它）、
//! `top`（按当前伪终端行列铺满一屏，行列同步看的是它）。

use std::time::Duration;

use dbg_transport::testutil::SshTestServer;

/// 控制键的回显名（--echo-keys）。长的序列在前，短的前缀不会误吃。
const KEY_NAMES: &[(&[u8], &[u8])] = &[
    (b"\x1b[Z", b"[SHIFT-TAB]"),
    (b"\x1b[A", b"[UP]"),
    (b"\x1b[B", b"[DOWN]"),
    (b"\x1b[C", b"[RIGHT]"),
    (b"\x1b[D", b"[LEFT]"),
    (b"\x1b[H", b"[HOME]"),
    (b"\x1b[F", b"[END]"),
    (b"\x1b[3~", b"[DEL]"),
    (b"\x1b[5~", b"[PGUP]"),
    (b"\x1b[6~", b"[PGDN]"),
    (b"\x1bOP", b"[F1]"),
    (b"\x1bOQ", b"[F2]"),
    (b"\x1bOR", b"[F3]"),
    (b"\x1bOS", b"[F4]"),
];

/// ANSI 演示（--demo-ansi）：票 21 的仿真要点一样一份，可见文本都是中文词。
/// 开头先清屏回原点：光标定位是绝对行列，清了才不管两头的滚屏位置差多少，
/// 两边（vt100 和 xterm）画出来的是同一张版面。
const ANSI_DEMO: &str = concat!(
    "\x1b[2J\x1b[H",
    "\x1b[1m加粗\x1b[0m \x1b[3m斜体\x1b[0m \x1b[4m下划线\x1b[0m \x1b[7m反显\x1b[0m",
    " \x1b[31m16色红\x1b[0m \x1b[32m16色绿\x1b[0m \x1b[38;5;208m256色橙\x1b[0m\r\n",
    "\r\n",
    "\x1b[3;5H定位在这\r\n",
    "宽字符：调试终端\r\n",
    "root@board:~# ",
);

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let mut port = 2222u16;
    let mut flood_mb = 0usize;
    let mut say_every = 0u64;
    let mut echo_keys = false;
    let mut demo_ansi = false;
    let mut reject_passwords = false;
    let mut serve_file: Option<std::path::PathBuf> = None;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--port" => {
                port = args
                    .next()
                    .expect("--port 后面给端口号")
                    .parse()
                    .expect("端口是数字")
            }
            "--flood-mb" => {
                flood_mb = args
                    .next()
                    .expect("--flood-mb 后面给兆字节数")
                    .parse()
                    .expect("是数字")
            }
            "--say-every" => {
                say_every = args
                    .next()
                    .expect("--say-every 后面给秒数")
                    .parse()
                    .expect("是数字")
            }
            "--echo-keys" => echo_keys = true,
            "--demo-ansi" => demo_ansi = true,
            "--reject-passwords" => reject_passwords = true,
            "--serve-file" => {
                serve_file = Some(std::path::PathBuf::from(
                    args.next().expect("--serve-file 后面给文件路径"),
                ))
            }
            other => panic!("不认识的参数：{other}"),
        }
    }

    let board = if reject_passwords {
        SshTestServer::start_rejecting_on(port).await
    } else {
        SshTestServer::start_on(port).await
    }
    .expect("起得来测试服务器");
    println!(
        "假板子在 ssh://root@{} ，密码是 secret。Ctrl+C 退出。",
        board.addr()
    );
    // 等第一个客户端连上，等多久都行：这是给人手工用的，不是测试。
    loop {
        match board.wait_for_shell_any().await {
            Ok(()) => break,
            Err(error) => eprintln!("还没有客户端连上：{error}，接着等"),
        }
    }
    eprintln!("有客户端连上了，开始吐横幅、报时和回显");

    board.write(b"\x1b[1;32mfake board\x1b[0m ready\r\n\r\nroot@board:~# ");
    if demo_ansi {
        board.write(ANSI_DEMO.as_bytes());
    }
    if flood_mb > 0 {
        // 一行 81 字节（80 列加换行），重复到够数。
        let line = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!@#$%^&*() 0123456789\r\n";
        let total = flood_mb * 1024 * 1024;
        let chunk: Vec<u8> = line.iter().cycle().take(64 * 1024).copied().collect();
        let started = std::time::Instant::now();
        let mut sent = 0usize;
        while sent < total {
            board.write(&chunk);
            sent += chunk.len();
        }
        eprintln!(
            "吐了 {flood_mb} MB，用了 {} 毫秒",
            started.elapsed().as_millis()
        );
        board.write(b"\r\nroot@board:~# ");
    }

    // 每隔一阵报一次时：晚打开的页面也有东西可看。
    if say_every > 0 {
        let writer = board.writer();
        tokio::spawn(async move {
            let mut count: u64 = 0;
            loop {
                tokio::time::sleep(Duration::from_secs(say_every)).await;
                count += 1;
                eprintln!("报时 {count}");
                let mut line = format!("\x1b[33m[{count}]\x1b[0m 报时。\r\n").into_bytes();
                line.extend_from_slice(b"root@board:~# ");
                writer.write(&line);
            }
        });
    }

    // 回显：测试服务器里没有伪终端的行规程，键盘回显由这里做。
    // 敲进来的行也留一份，回车时看看是哪条命令。
    let mut consumed = 0usize;
    let mut line = Vec::new();
    loop {
        // 先等第一个字节，再把转眼就到的后续字节一并收进来：
        // 转义序列（\x1b[A 这类）分几次到也别拆开回显。
        let start = consumed;
        let mut got =
            match tokio::time::timeout(Duration::from_millis(20), board.received(consumed + 1))
                .await
            {
                Ok(data) => data,
                Err(_) => continue,
            };
        consumed = got.len();
        while let Ok(data) =
            tokio::time::timeout(Duration::from_millis(5), board.received(consumed + 1)).await
        {
            got = data;
            consumed = got.len();
        }
        let fresh = &got[start..];
        let mut echo = Vec::new();
        let mut cursor = 0usize;
        while cursor < fresh.len() {
            // --echo-keys：已知控制序列先于单字节回显成可读名字。
            if echo_keys
                && let Some((sequence, name)) = KEY_NAMES
                    .iter()
                    .find(|(sequence, _)| fresh[cursor..].starts_with(sequence))
            {
                echo.extend_from_slice(name);
                cursor += sequence.len();
                continue;
            }
            let byte = fresh[cursor];
            cursor += 1;
            match byte {
                b'\r' | b'\n' => {
                    if byte == b'\r' {
                        echo.extend_from_slice(b"\r\n");
                        echo.extend(execute(&board, &line, &serve_file));
                        line.clear();
                    }
                }
                0x03 => {
                    echo.extend_from_slice(b"^C");
                    line.clear();
                }
                0x7f | 0x08 => {
                    echo.extend_from_slice(b"\x08 \x08");
                    line.pop();
                }
                0x09 if echo_keys => echo.extend_from_slice(b"[TAB]"),
                0x1b if echo_keys => echo.extend_from_slice(b"[ESC]"),
                0x01..=0x1a if echo_keys => {
                    echo.extend_from_slice(format!("^{}", (byte - 1 + b'A') as char).as_bytes())
                }
                0x20..=0x7e => {
                    echo.push(byte);
                    line.push(byte);
                }
                _ => {}
            }
        }
        if !echo.is_empty() {
            board.write(&echo);
        }
    }
}

/// 一条敲进来的命令（回车收到的 line）的回音：cat 吐文件，lines N 吐 N 行编号行，
/// top 按当前伪终端行列铺满一屏，demo 重放 ANSI 演示。别的原样答一句。
/// 回的是字节，交给调用方按序拼进回显（旧假板子的顺序一字不差）。
fn execute(board: &SshTestServer, line: &[u8], serve_file: &Option<std::path::PathBuf>) -> Vec<u8> {
    let mut out = Vec::new();
    let text = String::from_utf8_lossy(line).to_string();
    if text == "cat" {
        match serve_file {
            Some(path) => match std::fs::read(path) {
                Ok(content) => {
                    eprintln!("cat：吐 {} 字节", content.len());
                    out.extend_from_slice(&content);
                }
                Err(error) => out.extend_from_slice(format!("cat: {error}\r\n").as_bytes()),
            },
            None => out.extend_from_slice("cat: 没给 --serve-file\r\n".as_bytes()),
        }
        out.extend_from_slice(b"root@board:~# ");
        return out;
    }
    if let Some(count) = text
        .strip_prefix("lines ")
        .and_then(|count| count.trim().parse().ok())
    {
        for i in 1..=count {
            out.extend_from_slice(format!("{i:04} of {count}\r\n").as_bytes());
        }
        out.extend_from_slice(b"root@board:~# ");
        return out;
    }
    if text == "top" {
        // 行列同步的那半边：铺满用的行列就是远端伪终端自己的（界面 set_term_size
        // 同步过来的），铺满几行就是几行。
        let (cols, rows) = board.window_size();
        for row in 1..=rows {
            let label = format!("row {row}");
            let fill = "x".repeat((cols as usize).saturating_sub(label.len()));
            out.extend_from_slice(format!("\x1b[{row};1H{label}{fill}").as_bytes());
        }
        out.extend_from_slice(b"\x1b[1;1H");
        return out;
    }
    if text == "demo" {
        out.extend_from_slice(ANSI_DEMO.as_bytes());
        return out;
    }
    out.extend_from_slice(b"you typed it.\r\nroot@board:~# ");
    out
}
