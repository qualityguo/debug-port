//! 「带重绑的调用」（spec 决定 3，票 03）：连接层失败→重绑→用新客户端重试
//! 一次——这条同型逻辑原来在 `call()`、`recv` 工具和 `wait::recv_raw` 三处
//! 手写，本模块把它收成一个泛型入口。三处的手写副本退场。
//!
//! 失败判别不比文案：调用方先把结果翻成 [`CallFailure`]（连接层失败还是业务
//! 失败），判别依据是结构标志（错误码/枚举适配器，见 `dbg_app::client`），
//! 不再比对 `core_gone().error` 的中文句子。
//!
//! 注入风格同 `autostart`：取当前客户端、重绑、调用三个动作全是参数，测试用
//! 假客户端计数，零真子进程。

/// 一次调用的失败翻成两条出路：连接层失败（值得重绑重试）与业务失败（核心
/// 正常回答的错误，重试无意义）。
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum CallFailure {
    /// 连接层失败：实例可能换了。带给 agent 的原因照旧。
    ConnectionLost(String),
    /// 业务失败：核心正常回答的「页面不存在」一类。
    Business(String),
}

/// 同一二分的一处翻译（评审修复）：`dbg_app::client::RecvError` 与
/// [`CallFailure`] 本是同一条「连接层失败 / 业务失败」二分的两份平行枚举，
/// lib.rs 的 recv 工具与 wait.rs 的 recv_raw 原先各手抄一遍逐变体翻译——
/// 收拢成这一个 `From`，两处翻译只留这份。
impl From<dbg_app::client::RecvError> for CallFailure {
    fn from(error: dbg_app::client::RecvError) -> Self {
        match error {
            dbg_app::client::RecvError::CoreGone(reason) => CallFailure::ConnectionLost(reason),
            dbg_app::client::RecvError::Reason(reason) => CallFailure::Business(reason),
        }
    }
}

/// [`call_with_rebind`] 的结局：调用方翻成给 agent 的错误。
#[derive(Debug, PartialEq)]
pub(crate) enum RebindOutcome {
    /// 没有实例可调、重绑也没找到：调用方给 NO_INSTANCE 的引导文案。
    NoInstance,
    /// 带原因的失败：业务失败，或重绑重试后仍失败。
    Failed(String),
}

/// 带重绑的调用：先用当前客户端调一次；连接层失败时重绑一次（换实例），
/// 用新客户端把本次调用重试一遍；业务失败原样回来，不重绑。
/// 重试一次的口径照旧版。
pub(crate) async fn call_with_rebind<T, C, FC, FR, RF, FI, IF>(
    current: FC,
    mut rebind: RF,
    mut invoke: IF,
) -> Result<T, RebindOutcome>
where
    FC: std::future::Future<Output = Option<C>>,
    RF: FnMut() -> FR,
    FR: std::future::Future<Output = Option<C>>,
    IF: FnMut(C) -> FI,
    FI: std::future::Future<Output = Result<T, CallFailure>>,
{
    // 没连着先试着重扫一次：实例可能是在 MCP 服务起来之后才出现的。
    let client = match current.await {
        Some(client) => client,
        None => rebind().await.ok_or(RebindOutcome::NoInstance)?,
    };
    match invoke(client).await {
        Ok(value) => Ok(value),
        // 业务失败是核心的正常回答，重绑换实例也无济于事，原样回来。
        Err(CallFailure::Business(reason)) => Err(RebindOutcome::Failed(reason)),
        // 连接层失败不急着报错：实例可能换了，重绑一次，用新客户端把本次调用重试一遍。
        Err(CallFailure::ConnectionLost(reason)) => {
            let Some(client) = rebind().await else {
                // 没有实例可换：原样报连接失败。
                return Err(RebindOutcome::Failed(reason));
            };
            match invoke(client).await {
                Ok(value) => Ok(value),
                Err(CallFailure::Business(reason)) | Err(CallFailure::ConnectionLost(reason)) => {
                    Err(RebindOutcome::Failed(reason))
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    /// 假环境的一切状态：绑着的客户端、重绑能不能找到实例、动作流水。
    /// 客户端就用一个代号，调用动作按代号记流水——测试据此断言「调了谁、
    /// 调了几次、重绑有没有发生」，零真子进程。
    #[derive(Default)]
    struct Fake {
        bound: Option<&'static str>,
        /// 重绑时能不能找到活着的新实例。
        alive: bool,
        log: Vec<String>,
    }

    fn fake(bound: Option<&'static str>) -> Arc<Mutex<Fake>> {
        Arc::new(Mutex::new(Fake {
            bound,
            alive: true,
            log: Vec::new(),
        }))
    }

    fn lock(state: &Mutex<Fake>) -> std::sync::MutexGuard<'_, Fake> {
        state.lock().expect("假环境锁")
    }

    /// 调用动作：按客户端代号查这张表决定结果，记一条流水。
    type Script = Vec<(&'static str, Result<(), CallFailure>)>;

    fn invoke_with(
        state: &Arc<Mutex<Fake>>,
        script: Script,
    ) -> impl FnMut(&'static str) -> std::future::Ready<Result<(), CallFailure>> + '_ {
        move |client| {
            let outcome = script
                .iter()
                .find(|(who, _)| *who == client)
                .map(|entry| entry.1.clone())
                .unwrap_or_else(|| panic!("调用表里没有客户端 {client}"));
            lock(state).log.push(format!("call:{client}"));
            std::future::ready(outcome)
        }
    }

    #[tokio::test]
    async fn 连接层失败_重绑_重试成功() {
        let state = fake(Some("旧"));
        let result = call_with_rebind(
            {
                let bound = lock(&state).bound;
                std::future::ready(bound)
            },
            || {
                let state = state.clone();
                async move {
                    let mut fake = lock(&state);
                    fake.log.push("rebind".to_owned());
                    if fake.alive {
                        fake.bound = Some("新");
                        Some("新")
                    } else {
                        None
                    }
                }
            },
            invoke_with(
                &state,
                vec![
                    ("旧", Err(CallFailure::ConnectionLost("连接断了".into()))),
                    ("新", Ok(())),
                ],
            ),
        )
        .await;
        assert_eq!(result, Ok(()));
        let fake = lock(&state);
        assert_eq!(
            fake.log,
            ["call:旧", "rebind", "call:新"],
            "先调旧客户端，重绑一次，用新客户端重试"
        );
    }

    #[tokio::test]
    async fn 重绑后仍失败_带原因回来() {
        let state = fake(Some("旧"));
        let result = call_with_rebind(
            {
                let bound = lock(&state).bound;
                std::future::ready(bound)
            },
            || {
                let state = state.clone();
                async move {
                    lock(&state).log.push("rebind".to_owned());
                    Some("新")
                }
            },
            invoke_with(
                &state,
                vec![
                    ("旧", Err(CallFailure::ConnectionLost("连接断了".into()))),
                    ("新", Err(CallFailure::ConnectionLost("还是断".into()))),
                ],
            ),
        )
        .await;
        assert_eq!(result, Err(RebindOutcome::Failed("还是断".into())));
        assert_eq!(
            lock(&state).log,
            ["call:旧", "rebind", "call:新"],
            "重试只有一次，不无限重来"
        );
    }

    #[tokio::test]
    async fn 业务失败不触发重绑() {
        let state = fake(Some("旧"));
        let result = call_with_rebind(
            {
                let bound = lock(&state).bound;
                std::future::ready(bound)
            },
            || {
                let state = state.clone();
                async move {
                    lock(&state).log.push("rebind".to_owned());
                    Some("新")
                }
            },
            invoke_with(
                &state,
                vec![("旧", Err(CallFailure::Business("页面不存在".into())))],
            ),
        )
        .await;
        assert_eq!(result, Err(RebindOutcome::Failed("页面不存在".into())));
        assert_eq!(
            lock(&state).log,
            ["call:旧"],
            "业务失败原样回来，一次重绑都没发生"
        );
    }

    #[tokio::test]
    async fn 始终没有实例_报_no_instance() {
        let state = fake(None);
        lock(&state).alive = false;
        let result = call_with_rebind(
            {
                let bound = lock(&state).bound;
                std::future::ready(bound)
            },
            || {
                let state = state.clone();
                async move {
                    lock(&state).log.push("rebind".to_owned());
                    None
                }
            },
            invoke_with(&state, vec![]),
        )
        .await;
        assert_eq!(result, Err(RebindOutcome::NoInstance));
        assert_eq!(
            lock(&state).log,
            ["rebind"],
            "只重绑一次找实例，调用动作一次都没发生"
        );
    }
}
