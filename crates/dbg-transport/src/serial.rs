//! 串口连接。

use super::{BoxedReader, BoxedWriter, ConnectError, Connection, SerialSpec};

pub(crate) async fn open(spec: &SerialSpec) -> Result<Connection, ConnectError> {
    // serialport 默认独占打开端口，第二个进程再开会得到“忙”；旧版用的 pyserial 默认不独占。
    // 这里照旧版。要不要独占留给 M2 的传输层去定。
    let builder = serialport::new(&spec.port, spec.baud).exclusive(false);
    let port = tokio_serial::SerialStream::open(&builder)?;
    let (reader, writer) = tokio::io::split(port);
    let (reader, writer): (BoxedReader, BoxedWriter) = (Box::new(reader), Box::new(writer));
    Ok(Connection { reader, writer })
}
