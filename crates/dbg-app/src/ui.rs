//! 界面由本地接口在自己的地址上提供：构建产物内嵌在可执行文件里，不用另起前端开发服务器。

/// 内嵌的界面：路径和内容。构建产物由可执行文件那一侧用 `include_bytes!` 交进来。
#[derive(Debug, Clone, Copy, Default)]
pub struct UiAssets(pub &'static [(&'static str, &'static [u8])]);

impl UiAssets {
    fn get(self, path: &str) -> Option<(&'static [u8], &'static str)> {
        let (name, body) = self.0.iter().find(|(name, _)| *name == path)?;
        Some((body, content_type(name)))
    }
}

/// 界面还没构建时给的那一页。
const NOT_BUILT: &str = "<!doctype html><html lang=\"zh-CN\"><meta charset=\"utf-8\"><title>debug-port</title>\
<body style=\"font-family:system-ui;margin:3rem auto;max-width:34rem;line-height:1.6\">\
<h1>界面还没有构建</h1><p>在仓库里跑 <code>just ui-build</code>，再重新启动 debug-port。</p></body></html>";

/// 回一个页面的请求。
pub fn respond(ui: UiAssets, path: &str) -> axum::response::Response {
    use axum::http::{StatusCode, header};
    use axum::response::IntoResponse;

    let path = path.trim_start_matches('/');
    let (body, content_type) = ui
        .get(path)
        // 找不到的路径回界面的首页，`/` 也一样。构建产物里的首页叫 index.html。
        .or_else(|| ui.get("index.html"))
        .unwrap_or((NOT_BUILT.as_bytes(), "text/html; charset=utf-8"));
    (StatusCode::OK, [(header::CONTENT_TYPE, content_type)], body).into_response()
}

/// 按扩展名给 `content-type`。给不出的按二进制流，浏览器照常下载。
fn content_type(name: &str) -> &'static str {
    let extension = name
        .rsplit_once('.')
        .map(|(_, extension)| extension)
        .unwrap_or_default();
    match extension {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    }
}
