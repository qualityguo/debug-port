//! `debug-port` 的程序入口。
//!
//! 一个可执行文件，三个入口：`debug-port` 起核心和本地接口并打开浏览器；`debug-port serve`
//! 只起服务；`debug-port mcp` 是 MCP 服务，经 stdio 说 MCP，连已经运行的实例。

use std::net::SocketAddr;
use std::process::{Command, ExitCode, Stdio};

use clap::{Args, Parser, Subcommand};
use dbg_app::{Options, serve};
use dbg_transport::{DataBits, FlowControl, Parity, SerialSpec, Spec, SshSpec, StopBits};

include!(concat!(env!("OUT_DIR"), "/ui_assets.rs"));

#[derive(Parser)]
#[command(
    name = "debug-port",
    version,
    about = "调试助手：一个无头的核心，加浏览器界面和 MCP 服务两种外壳"
)]
struct Cli {
    /// 不带子命令时等于 `serve`，另外打开浏览器。
    #[command(subcommand)]
    command: Option<Sub>,
}

#[derive(Subcommand)]
enum Sub {
    /// 起核心和本地接口，打出带令牌的地址，不开浏览器。Ctrl+C 退出，各页面的连接随之收尾。
    Serve(ServeArgs),
    /// 起 MCP 服务（stdio），连已经运行的实例。没有实例时工具会说明原因。
    Mcp,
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

    /// 实例的名字：并行隔离用（票 single-instance）。不给了是默认实例（每用户
    /// 一个，同目录再跑一次 serve 会被单实例守卫拒绝并给出已有实例的地址）；
    /// 给了就落 `instance-<名字>.json`，MCP 侧用环境变量 DEBUG_PORT_INSTANCE
    /// 指名连它。
    #[arg(long, value_name = "名字", value_parser = dbg_app::discovery::validate_name)]
    instance: Option<String>,
}

impl Default for ServeArgs {
    fn default() -> Self {
        ServeArgs {
            listen: SocketAddr::from(([127, 0, 0, 1], 0)),
            serial: None,
            ssh: None,
            instance: None,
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
        // 旧版界面的默认值：8 数据位、无校验、1 停止位、无流控。
        // 完整的命令行参数是页面（M4）的事，这里先按旧版默认值开。
        data_bits: DataBits::Eight,
        parity: Parity::None,
        stop_bits: StopBits::One,
        flow_control: FlowControl::None,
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
    // 日志写标准错误，标准输出只留那一行地址（`mcp` 的标准输出是说 MCP 用的，更不能占）。
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .with_writer(std::io::stderr)
        .try_init()
        .ok();

    let args = Cli::parse();
    let (serve_args, open_browser) = match args.command {
        Some(Sub::Mcp) => {
            return match dbg_mcp::run_stdio().await {
                Ok(()) => ExitCode::SUCCESS,
                Err(error) => {
                    eprintln!("debug-port mcp：{error:#}");
                    ExitCode::FAILURE
                }
            };
        }
        Some(Sub::Serve(args)) => (args, false),
        None => (ServeArgs::default(), true),
    };

    match run(serve_args, open_browser).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("debug-port：{error:#}");
            ExitCode::FAILURE
        }
    }
}

/// 起核心和本地接口。`open_browser` 时把带令牌的地址交给浏览器。
async fn run(args: ServeArgs, open_browser: bool) -> anyhow::Result<()> {
    let ssh_password = std::env::var("DEBUG_PORT_SSH_PASSWORD").unwrap_or_default();
    // 主题强制（票 23）：serve 进程拥有环境，启动时读一次。旧名沿用
    // （spec 行为 131）；认不出的值跟随系统，但得说一声，别让人以为写对了。
    let theme_value = std::env::var("DEBUG_ASSISTANT_THEME").ok();
    let theme = dbg_core::wire::Theme::from_env_value(theme_value.as_deref());
    // 认不出的值跟随系统，但得说一声，别让人以为写对了。
    if theme == dbg_core::wire::Theme::System
        && let Some(raw) = theme_value
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
    {
        eprintln!("DEBUG_ASSISTANT_THEME='{raw}' 认不出（只认 dark/light），改为跟随系统深浅色");
    }
    let mut pages = Vec::new();
    if let Some(serial) = args.serial {
        pages.push(Spec::Serial(serial));
    }
    if let Some(mut ssh) = args.ssh {
        ssh.password = ssh_password;
        pages.push(Spec::Ssh(ssh));
    }

    let instance = serve(Options {
        listen: args.listen,
        pages,
        instance_dir: None,
        // 票 single-instance：命名实例落同名发现文件，默认实例钉死 instance.json。
        instance_name: args.instance,
        settings_path: None,
        theme,
        ui: dbg_app::UiAssets(ASSETS),
    })
    .await?;
    println!("本地接口：{}", instance.url());
    // 先把 Ctrl+C 接住：调起浏览器要经 interop 起进程，这一两百毫秒里按了 Ctrl+C 也该走收尾。
    // SIGTERM 一起接住（票 sigterm-leftover-instance/01）：kill 默认把进程直接
    // 掐死，发现文件没人删——MCP 懒重连连着死地址，看门狗放弃后无人拉起。
    // 两个信号走同一条收尾（instance.shutdown：核心退出，监督任务删发现文件）。
    let ctrl_c = tokio::signal::ctrl_c();
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        .expect("SIGTERM 监听注册得上");

    if open_browser {
        match browser(&instance.url()) {
            Ok(mut command) => {
                // 浏览器是另一个进程，不等它。
                command
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()
                    .inspect(|_| eprintln!("已请浏览器打开 {}", instance.url()))
                    .map_err(|error| anyhow::anyhow!("浏览器打不开：{error}"))?;
            }
            Err(error) => eprintln!("{error}，请手动打开 {}", instance.url()),
        }
    }

    tokio::select! {
        _ = ctrl_c => {}
        _ = term.recv() => {}
    }
    instance.shutdown().await;
    Ok(())
}

/// 该拿什么打开一个地址。
///
/// - 设了 `BROWSER` 就用它（`BROWSER="程序 参数"`，地址接在最后）。
/// - 在 WSL 里就是 Windows 那头的默认浏览器，经 interop 调 `cmd.exe`。
/// - 别处用 `xdg-open`。
fn browser(url: &str) -> anyhow::Result<Command> {
    if let Some(browser) = std::env::var_os("BROWSER").filter(|value| !value.is_empty()) {
        let browser = browser.to_string_lossy().into_owned();
        let mut words = shell_words(&browser);
        let program = words
            .next()
            .ok_or_else(|| anyhow::anyhow!("BROWSER 里没有程序名"))?;
        let mut command = Command::new(program);
        command.args(words).arg(url);
        return Ok(command);
    }
    if in_wsl() {
        // `start` 的第一个带引号的参数是窗口标题，不是地址，所以先给一个空标题。
        let mut command = Command::new("cmd.exe");
        command.args(["/c", "start", "", url]);
        return Ok(command);
    }
    let mut command = Command::new("xdg-open");
    command.arg(url);
    Ok(command)
}

/// 在不在 WSL 里：内核版本号里带着 microsoft。
fn in_wsl() -> bool {
    std::fs::read_to_string("/proc/sys/kernel/osrelease")
        .map(|release| release.to_ascii_lowercase().contains("microsoft"))
        .unwrap_or(false)
}

/// 按空白拆开，单双引号里的算一个词。
fn shell_words(text: &str) -> impl Iterator<Item = String> {
    let mut words = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;
    for character in text.chars() {
        match quote {
            Some(open) if character == open => quote = None,
            Some(_) => current.push(character),
            None if character == '"' || character == '\'' => quote = Some(character),
            None if character.is_whitespace() => {
                if !current.is_empty() {
                    words.push(std::mem::take(&mut current));
                }
            }
            None => current.push(character),
        }
    }
    if !current.is_empty() {
        words.push(current);
    }
    words.into_iter()
}
