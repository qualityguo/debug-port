//! 串口连接。

use super::{BoxedWriter, ConnectError, Connection, Control, SerialSpec};

/// 本机串口列表里的一条：设备名和可得的描述。USB 设备的描述取 product，
/// 缺了退到 manufacturer；都给不出的（板上串口、PCI 之类）是 None——
/// 「设备  描述」的格式化是页面（M4）的事，这层只把信息带上。
#[derive(Debug)]
pub struct SerialPortInfo {
    pub port: String,
    pub description: Option<String>,
}

/// 枚举本机的串口设备，没有串口的机器返回空列表。
///
/// 旧版把 pyserial `comports()` 的结果直接填进下拉框，它在 Linux 上不报错，
/// 这里同样把枚举当成不会失败的操作：底层真出了错就当一个都没有（对拍一致）。
/// serialport 的 `libudev` 特性没开（本机没装 libudev-dev，票 01 记过账），
/// 走的是扫 `/sys/class/tty` 的回退路径，USB 设备的 product/manufacturer
/// 照样从 sysfs 读得到，本票要的描述信息不缺。
pub fn available_ports() -> Vec<SerialPortInfo> {
    let mut ports = Vec::new();
    for info in serialport::available_ports().unwrap_or_default() {
        let description = match info.port_type {
            serialport::SerialPortType::UsbPort(usb) => usb.product.or(usb.manufacturer),
            _ => None,
        };
        ports.push(SerialPortInfo {
            port: info.port_name,
            description,
        });
    }
    sort_naturally(&mut ports);
    ports
}

/// 把清单按设备名的**自然序**排好（票 02）：字典序会把 `ttyS10` 排到 `ttyS2`
/// 前面，人眼里该是 S0、S1、S2、…、S10。规则是名字按数字/非数字段切开逐段
/// 比，数字段按数值、非数字段按字典序、段数不同短者在前；描述字段不进排序
/// 键，同名（枚举不该给出）时保持原来的相对顺序（稳定排序）。
pub fn sort_naturally(ports: &mut [SerialPortInfo]) {
    ports.sort_by(|a, b| natural_cmp(&a.port, &b.port));
}

/// 设备名的一段：数字段存原文，比较时按数值；非数字段按字典序。
enum Segment {
    Number(String),
    Text(String),
}

/// 设备名的自然序比较：名字按数字/非数字段切开逐段比——数字段按数值比
/// （`ttyS2` < `ttyS10`），非数字段按字典序；段数不同短者在前。
fn natural_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;

    let (a_segments, b_segments) = (segments(a), segments(b));
    for (x, y) in a_segments.iter().zip(&b_segments) {
        let ord = match (x, y) {
            (Segment::Number(x), Segment::Number(y)) => number_cmp(x, y),
            (Segment::Text(x), Segment::Text(y)) => x.cmp(y),
            // 同位置一边是数字一边不是：数字在前（与字典序里数字小于字母一致）。
            (Segment::Number(_), Segment::Text(_)) => Ordering::Less,
            (Segment::Text(_), Segment::Number(_)) => Ordering::Greater,
        };
        if ord != Ordering::Equal {
            return ord;
        }
    }
    // 共同的段都相等：段数少的在前（`ttyS` 在 `ttyS2` 前）。
    a_segments.len().cmp(&b_segments.len())
}

/// 数字段的数值比较不经 parse：去掉前导零后先比位数、再比剩下的字典序，
/// 多长的数字串都不会溢出。
fn number_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    let a = a.trim_start_matches('0');
    let b = b.trim_start_matches('0');
    a.len().cmp(&b.len()).then_with(|| a.cmp(b))
}

/// 把名字切成数字/非数字段的序列：相邻同类字符并成一段。
fn segments(name: &str) -> Vec<Segment> {
    let mut segments = Vec::new();
    let mut run = String::new();
    let mut in_number = false;
    for ch in name.chars() {
        if ch.is_ascii_digit() != in_number && !run.is_empty() {
            let text = std::mem::take(&mut run);
            segments.push(match in_number {
                true => Segment::Number(text),
                false => Segment::Text(text),
            });
        }
        in_number = ch.is_ascii_digit();
        run.push(ch);
    }
    if !run.is_empty() {
        segments.push(match in_number {
            true => Segment::Number(run),
            false => Segment::Text(run),
        });
    }
    segments
}

pub(crate) async fn open(spec: &SerialSpec) -> Result<Connection, ConnectError> {
    // 独占与否的定案（M2）：照旧版不独占。旧版用的 pyserial 默认不独占，
    // 第二个进程再开同一个端口是常事；serialport 默认独占，这里显式关掉。
    // 其余线路参数照旧版收发页 open_port 的全集设进去（ADR 0004，三处拷贝的并集）。
    let builder = serialport::new(&spec.port, spec.baud)
        .data_bits(spec.data_bits)
        .parity(spec.parity)
        .stop_bits(spec.stop_bits)
        .flow_control(spec.flow_control)
        .exclusive(false);
    let port = tokio_serial::SerialStream::open(&builder)?;
    let (reader, writer) = tokio::io::split(port);
    let writer: BoxedWriter = Box::new(writer);
    Ok(Connection::new(
        reader,
        writer,
        Control::None,
        // 串口没有 EOF 的概念（拔出是读出错，不是文件尾），真读到 0 只能当成坏了。
        "串口没有 EOF 的概念，却读到了文件尾",
    ))
}
