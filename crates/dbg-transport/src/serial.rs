//! 串口连接。

use super::{BoxedWriter, ConnectError, Connection, Control, SerialSpec};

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
