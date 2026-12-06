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
    ports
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
