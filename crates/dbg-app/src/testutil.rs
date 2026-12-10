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

/// 给测试用的自动批准人（票 ai-operation-modes/01 之后 AI 的写默认必问）：
/// 起一个后台任务，把实例上挂着的审批单逐条「放行一次」。与审批门无关的
/// 既有测试用这半句就能照旧跑；审批门自己的行为归 `tests/approval_gate.rs`。
/// 实例关掉后连接断开，任务自然收摊。
pub async fn auto_approve(instance: &crate::local_interface::Instance) {
    let client = crate::client::LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            let pending = client
                .call("list_pending_approvals", serde_json::json!({}))
                .await;
            let Some(result) = pending.result else { return };
            let requests = result["requests"].as_array().cloned().unwrap_or_default();
            for request in requests {
                let id = request["request"].clone();
                let _ = client
                    .call(
                        "resolve_approval",
                        serde_json::json!({ "request": id, "choice": "allow-once" }),
                    )
                    .await;
            }
        }
    });
}
