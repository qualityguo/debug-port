//! `debug-port` 的程序入口。

use std::net::SocketAddr;
use std::process::ExitCode;

use clap::{Args, Parser, Subcommand};
use dbg_app::{Options, PageOptions, serve};
use dbg_transport::{SerialSpec, SshSpec};

#[derive(Parser)]
#[command(
    name = "debug-port",
    version,
    about = "调试助手：一个无头的核心，加浏览器界面和 MCP 服务两种外壳"
)]
struct Cli {
    /// 不带子命令时等于 `serve`。
    #[command(subcommand)]
    command: Option<Command>,
}

#[derive(Subcommand)]
enum Command {
    /// 起核心和本地接口，打出带令牌的地址。Ctrl+C 退出，各页面的连接随之收尾。
    Serve(ServeArgs),
}

#[derive(Args)]
struct ServeArgs {
    /// 本地接口监听的地址，只能是回环地址。端口给 0 就由系统挑。
    #[arg(long, default_value = "127.0.0.1:0")]
    listen: SocketAddr,

    /// 启动时开一个串口页，写成“设备:波特率”。
    #[arg(long, value_name = "设备:波特率", value_parser = serial_spec)]
    serial: Option<SerialSpec>,

    /// 启动时开一个 SSH 页，写成“[用户@]主机[:端口]”，用户默认 root，端口默认 22。
    /// 密码从环境变量 DEBUG_PORT_SSH_PASSWORD 读。
    ///
    /// 板子每重烧一次主机指纹就变，所以主机指纹一律接受。这是有意的。
    #[arg(long, value_name = "用户@主机:端口", value_parser = ssh_spec)]
    ssh: Option<SshSpec>,
}

impl Default for ServeArgs {
    fn default() -> Self {
        ServeArgs {
            listen: SocketAddr::from(([127, 0, 0, 1], 0)),
            serial: None,
            ssh: None,
        }
    }
}

fn serial_spec(text: &str) -> Result<SerialSpec, String> {
    let (port, baud) = text
        .rsplit_once(':')
        .ok_or_else(|| "串口要写成“设备:波特率”，例如 /dev/ttyUSB0:115200".to_owned())?;
    let baud = baud
        .parse()
        .map_err(|_| format!("波特率“{baud}”不是数字"))?;
    Ok(SerialSpec {
        port: port.to_owned(),
        baud,
    })
}

fn ssh_spec(text: &str) -> Result<SshSpec, String> {
    let (user, rest) = match text.split_once('@') {
        Some((user, rest)) => (user.to_owned(), rest),
        None => ("root".to_owned(), text),
    };
    let (host, port) = match rest.rsplit_once(':') {
        Some((host, port)) => (
            host,
            port.parse().map_err(|_| format!("端口“{port}”不是数字"))?,
        ),
        None => (rest, 22),
    };
    Ok(SshSpec {
        host: host.to_owned(),
        port,
        user,
        password: String::new(),
    })
}

#[tokio::main]
async fn main() -> ExitCode {
    let args = match Cli::parse().command {
        Some(Command::Serve(args)) => args,
        None => ServeArgs::default(),
    };
    match run(args).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("debug-port：{error:#}");
            ExitCode::FAILURE
        }
    }
}

async fn run(args: ServeArgs) -> anyhow::Result<()> {
    // 日志写标准错误，标准输出只留那一行地址。
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .with_writer(std::io::stderr)
        .try_init()
        .ok();

    let ssh_password = std::env::var("DEBUG_PORT_SSH_PASSWORD").unwrap_or_default();
    let mut pages = Vec::new();
    if let Some(spec) = args.serial {
        pages.push(PageOptions::Serial(spec));
    }
    if let Some(mut spec) = args.ssh {
        spec.password = ssh_password;
        pages.push(PageOptions::Ssh(spec));
    }

    let instance = serve(Options {
        listen: args.listen,
        pages,
    })
    .await?;
    println!("本地接口：{}", instance.url());

    tokio::signal::ctrl_c().await?;
    instance.shutdown().await;
    Ok(())
}
