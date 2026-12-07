//! 设置文件的读与写（票 07 建的模型，这里落盘）。
//!
//! 路径按平台惯例定稿（M3）：`$XDG_CONFIG_HOME/debug-port/settings.json`，
//! 没有就 `~/.config/debug-port/settings.json`。测试一律注入临时目录
//! （附录 C 第 7 条），不读写真实的用户设置。

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use dbg_core::settings::Settings;

/// 设置文件的位置：跟着 XDG 配置目录走。`XDG_CONFIG_HOME` 和 `HOME` 都没有时
/// 返回 None——设置只留在内存里，写盘跳过。
pub fn default_path() -> Option<PathBuf> {
    default_path_from(
        std::env::var_os("XDG_CONFIG_HOME"),
        std::env::var_os("HOME"),
    )
}

/// 同上，目录可注入（测试不碰真实的环境变量）。空串按没设过算。
fn default_path_from(config_home: Option<OsString>, home: Option<OsString>) -> Option<PathBuf> {
    let base = match config_home.filter(|value| !value.is_empty()) {
        Some(dir) => PathBuf::from(dir),
        None => PathBuf::from(home.filter(|value| !value.is_empty())?).join(".config"),
    };
    Some(base.join("debug-port").join("settings.json"))
}

/// 读设置：文件不在（或读不了、解不开）就从默认值开始，和首次安装一个样。
/// 设置是能手改的，改坏了不该让整个实例起不来。
pub fn load(path: &Path) -> Settings {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Settings::default(),
        Err(error) => {
            tracing::warn!(path = %path.display(), %error, "设置文件读不了，从默认值开始");
            return Settings::default();
        }
    };
    match serde_json::from_str(&text) {
        Ok(settings) => settings,
        Err(error) => {
            tracing::warn!(path = %path.display(), %error, "设置文件解不开，从默认值开始");
            Settings::default()
        }
    }
}

/// 写设置：整个文件重写成缩进的 JSON，末尾留一个换行，人能看、能备份、能手改。
pub fn store(path: &Path, settings: &Settings) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut text = serde_json::to_string_pretty(settings).expect("设置一定能转成 JSON");
    text.push('\n');
    std::fs::write(path, text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_default_path_follows_the_platform_convention() {
        let from_xdg = default_path_from(Some("/conf".into()), Some("/home/u".into()));
        assert_eq!(
            from_xdg,
            Some(PathBuf::from("/conf/debug-port/settings.json"))
        );
        let from_home = default_path_from(None, Some("/home/u".into()));
        assert_eq!(
            from_home,
            Some(PathBuf::from("/home/u/.config/debug-port/settings.json"))
        );
        // 空串按没设过算。
        assert_eq!(
            default_path_from(Some("".into()), Some("/home/u".into())),
            from_home
        );
        // 两处都没有：没有文件可写，设置只留内存。
        assert_eq!(default_path_from(None, None), None);
    }
}
