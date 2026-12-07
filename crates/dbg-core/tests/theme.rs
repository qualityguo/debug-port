//! 主题（票 23）：`DEBUG_ASSISTANT_THEME` 环境变量的取值解析。接缝在纯函数：
//! 解析规则（dark/light 认，其他跟随系统）在这里钉死，serve 进程只管把环境变量
//! 的值递进来——进程环境不进库，测试不用碰全局状态。

use dbg_core::wire::Theme;

#[test]
fn unset_env_means_follow_the_system() {
    assert_eq!(Theme::from_env_value(None), Theme::System);
    assert_eq!(Theme::from_env_value(Some("")), Theme::System);
}

#[test]
fn dark_and_light_are_recognized() {
    assert_eq!(Theme::from_env_value(Some("dark")), Theme::Dark);
    assert_eq!(Theme::from_env_value(Some("light")), Theme::Light);
}

#[test]
fn surrounding_whitespace_and_case_are_tolerated() {
    assert_eq!(Theme::from_env_value(Some(" DARK ")), Theme::Dark);
    assert_eq!(Theme::from_env_value(Some("Light")), Theme::Light);
}

#[test]
fn unknown_values_fall_back_to_following_the_system() {
    // 强制写错了不该让界面黑掉：跟随系统，serve 那边照值打警。
    assert_eq!(Theme::from_env_value(Some("blue")), Theme::System);
    assert_eq!(Theme::from_env_value(Some("dark,")), Theme::System);
}
