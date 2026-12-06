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
