#!/bin/bash

set -euo pipefail

PROJECT_DIR="${PROJECT_DIR:-/home/z/my-project/backend}"
BUILD_DIR="${BUILD_DIR:?BUILD_DIR is required}"
# Django settings: BASE_DIR/db/custom.db，部署时 BASE_DIR 即 next-service-dist
SOURCE_DB_DIR="$PROJECT_DIR/db"
TARGET_DB_DIR="$BUILD_DIR/next-service-dist/db"
TARGET_DB_PATH="$TARGET_DB_DIR/custom.db"

mkdir -p "$TARGET_DB_DIR"

if [ -f "$SOURCE_DB_DIR/custom.db" ]; then
    echo "🗄️  复制 Django 数据库到构建产物..."
    cp -a "$SOURCE_DB_DIR/." "$TARGET_DB_DIR/"
else
    echo "ℹ️  未找到 backend/db/custom.db，将随部署产物初始化空数据库"
    echo "    首次启动前请执行：cd next-service-dist && python manage.py migrate"
fi

echo "✅ 构建产物数据库已准备完成"
ls -lah "$TARGET_DB_DIR" 2>/dev/null || true
