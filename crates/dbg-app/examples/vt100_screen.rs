//! 把一段字节流喂给 vt100，打印屏幕内容和颜色网格，给 M0 关卡的比对用。
//! xterm.js 那边（scripts/screen_compare.mjs）吃同一条流，两边的结果对上，
//! vt100 这条依赖才算够用（方案附录 D）。
//!
//! ```sh
//! cargo run -p dbg-app --features testutil --example vt100_screen -- --rows 24 --cols 80 <流文件>
//! ```

use anyhow::bail;
use std::io::Write as _;
use std::num::NonZero;
use vt100::Color;

fn main() -> anyhow::Result<()> {
    let mut rows = 24u16;
    let mut cols = 80u16;
    let mut file: Option<String> = None;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--rows" => {
                rows = args
                    .next()
                    .ok_or_else(|| anyhow::anyhow!("--rows 缺值"))?
                    .parse()?
            }
            "--cols" => {
                cols = args
                    .next()
                    .ok_or_else(|| anyhow::anyhow!("--cols 缺值"))?
                    .parse()?
            }
            other => {
                if file.is_some() {
                    bail!("多余的参数 {other}");
                }
                file = Some(other.to_owned());
            }
        }
    }
    let Some(file) = file else {
        bail!("用法：vt100_screen --rows 24 --cols 80 <流文件>");
    };
    let bytes = std::fs::read(&file)?;

    let mut parser = vt100::Parser::new(
        NonZero::new(rows).ok_or_else(|| anyhow::anyhow!("行数不能是 0"))?,
        NonZero::new(cols).ok_or_else(|| anyhow::anyhow!("列数不能是 0"))?,
        0,
    );
    parser.write_all(&bytes)?;
    let screen = parser.screen();

    let mut lines = Vec::new();
    for r in 0..rows {
        let mut line = String::new();
        for c in 0..cols {
            line.push_str(
                screen
                    .cell(r, c)
                    .map(|cell| cell.contents())
                    .unwrap_or_default(),
            );
        }
        lines.push(line.trim_end().to_owned());
    }

    // 颜色网格：只记非默认的格子，键是「行,列」，值是 [前景, 背景]。
    let mut attrs = serde_json::Map::new();
    for r in 0..rows {
        for c in 0..cols {
            let Some(cell) = screen.cell(r, c) else {
                continue;
            };
            let fg = color_name(cell.fgcolor());
            let bg = color_name(cell.bgcolor());
            if fg == "default" && bg == "default" {
                continue;
            }
            attrs.insert(format!("{r},{c}"), serde_json::json!([fg, bg]));
        }
    }

    println!("{}", serde_json::json!({ "rows": lines, "attrs": attrs }));
    Ok(())
}

fn color_name(color: Color) -> String {
    match color {
        Color::Default => "default".to_owned(),
        Color::Idx(n) => format!("idx:{n}"),
        Color::Rgb(r, g, b) => format!("rgb:{r},{g},{b}"),
    }
}
