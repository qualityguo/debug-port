//! 给集成测试用的帮手，只在 `testutil` 特性下编译。

use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

/// 给一条测试一个自己的实例发现目录：不碰真实的用户目录，并行测试也不抢同一个槽位。
/// 每次调用一个新目录：测试失败时不关实例，槽位不释放，共用一个目录会互相占满。
/// 前缀只让人读路径时知道这份目录是谁的。
pub fn instance_dir(prefix: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "debug-port-{prefix}-{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// 给一条测试一个自己的设置文件路径：不碰真实的用户设置（附录 C 第 7 条）。
/// 内容把空闲退出关掉（0）：多数测试与生命周期无关，别让 10 分钟的默认
/// 空闲退出在慢机器上把实例中途收走。要测空闲退出就自己写设置
/// （见 `tests/instance_lifecycle.rs`），把时长设到极短实测。
/// 文件已存在，正好是「设置从文件来」的样子。
pub fn settings_file(prefix: &str) -> PathBuf {
    let path = instance_dir(prefix).join("settings.json");
    std::fs::write(&path, r#"{ "idle_exit_seconds": 0 }"#).unwrap();
    path
}
