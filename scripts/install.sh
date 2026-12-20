#!/usr/bin/env bash
# debug-port 安装脚本：从 GitHub Releases 下载最新构建，装到用户态 bin。
# 用法（任意机器，无需 clone 仓库、无需 gh 登录）:
#   curl -fsSL https://raw.githubusercontent.com/qualityguo/debug-port/main/scripts/install.sh | bash
# 可用环境变量: DEST=安装目录（默认 ~/.local/bin）
set -euo pipefail
REPO="qualityguo/debug-port"
DEST="${DEST:-$HOME/.local/bin}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "下载 $REPO 最新 release…"
curl -fsSL -o "$tmp/pkg.tar.gz" \
  "https://github.com/$REPO/releases/latest/download/debug-port-linux-amd64.tar.gz"
tar -xzf "$tmp/pkg.tar.gz" -C "$tmp"
mkdir -p "$DEST"
install -m 0755 "$tmp/debug-port" "$DEST/debug-port"

echo "已安装: $DEST/debug-port"
"$DEST/debug-port" --help 2>/dev/null | head -1 || true
