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

use std::time::Duration;

use dbg_transport::testutil::SshTestServer;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let mut port = 2222u16;
    let mut flood_mb = 0usize;
    let mut say_every = 0u64;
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
            "--serve-file" => {
                serve_file = Some(std::path::PathBuf::from(
                    args.next().expect("--serve-file 后面给文件路径"),
                ))
            }
            other => panic!("不认识的参数：{other}"),
        }
    }

    let board = SshTestServer::start_on(port)
        .await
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
    // 敲进来的行也留一份，回车时看看是不是“cat”。
    let mut consumed = 0usize;
    let mut line = Vec::new();
    loop {
        let got =
            match tokio::time::timeout(Duration::from_millis(20), board.received(consumed + 1))
                .await
            {
                Ok(data) => data,
                Err(_) => continue,
            };
        let fresh = &got[consumed..];
        consumed = got.len();
        let mut echo = Vec::new();
        for &byte in fresh {
            match byte {
                b'\r' | b'\n' => {
                    if byte == b'\r' {
                        echo.extend_from_slice(b"\r\n");
                        if line == b"cat" {
                            match &serve_file {
                                Some(path) => match std::fs::read(path) {
                                    Ok(content) => {
                                        eprintln!("cat：吐 {} 字节", content.len());
                                        board.write(&content);
                                    }
                                    Err(error) => echo
                                        .extend_from_slice(format!("cat: {error}\r\n").as_bytes()),
                                },
                                None => {
                                    echo.extend_from_slice("cat: 没给 --serve-file\r\n".as_bytes())
                                }
                            }
                        } else {
                            echo.extend_from_slice(b"you typed it.");
                        }
                        echo.extend_from_slice(b"\r\nroot@board:~# ");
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
