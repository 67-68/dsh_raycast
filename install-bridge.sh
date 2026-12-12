#!/usr/bin/env bash
# 安装并链接 dsh-raycast-bridge 到 DSH 的 web profile
set -euo pipefail

DSH_HOME="${DSH_HOME:-$HOME/.dsh}"
PROFILE_DIR="$DSH_HOME/profiles/web"
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BRIDGE_SRC="$PROJECT_DIR/dsh-raycast-bridge"
TARGET_MODULE_DIR="$PROFILE_DIR/node_modules/dsh-raycast-bridge"

echo "==> [1/3] 检查 DSH Web 目录: $PROFILE_DIR"
if [ ! -d "$PROFILE_DIR" ]; then
  echo "错误: 未找到 $PROFILE_DIR，请确认 DSH 已初始化"
  exit 1
fi

echo "==> [2/3] 复制 dsh-raycast-bridge 插件到 $TARGET_MODULE_DIR"
rm -rf "$TARGET_MODULE_DIR"
mkdir -p "$TARGET_MODULE_DIR"
cp -R "$BRIDGE_SRC/" "$TARGET_MODULE_DIR/"

echo "==> [3/3] 检查 cordis.patch.yml 配置"
PATCH_FILE="$PROFILE_DIR/cordis.patch.yml"

if grep -q "dsh-raycast-bridge" "$PATCH_FILE"; then
  echo "cordis.patch.yml 中已存在 dsh-raycast-bridge 配置，跳过写入。"
else
  echo "向 cordis.patch.yml 追加 dsh-raycast-bridge 配置..."
  # 在顶层 insert 列表中追加
  # 注意：必须在第一项 "- insert:" 下面插入，或者追加一个独立的 insert 块
  cat << 'EOF' >> "$PATCH_FILE"

# Loopback HTTP bridge for Raycast
- insert:
    - id: raycast-bridge
      name: 'dsh-raycast-bridge'
EOF
  echo "配置写入完成。"
fi

echo "==> 安装完成！请重启 DSH Web (或重新执行 npx @deepseek-ai/dsh web) 以加载 bridge 插件。"
