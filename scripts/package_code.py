"""源码打包：将整个项目（frontend/ + backend/ + 数据 + 测试）打为可下载 zip。

排除：依赖目录、构建产物、日志、缓存、平台目录（skills/upload/download 等）。
产物：<项目根>/download/缠论选股系统-源码.zip（zip 内根目录 chanlun-app/）
环境变量 OUT 可覆盖产物路径。
"""
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.environ.get('OUT') or os.path.join(ROOT, 'download', '缠论选股系统-源码.zip')
ARCROOT = 'chanlun-app'

EXCLUDE_DIRS = {
    'node_modules', '.next', '.venv', 'venv', '__pycache__', '.git',
    'skills', 'upload', 'download', 'tool-results', 'examples', 'tests',
    '.turbo', '.vercel', '.claude',
}
EXCLUDE_DIR_AT_ROOT = {'db', 'prisma', 'download'}  # 全栈时代遗留（数据已并入 backend/db）
EXCLUDE_FILES_SUFFIX = ('.log', '.pyc', '.pyo', '.tsbuildinfo')
EXCLUDE_FILES = {'.DS_Store', 'next-env.d.ts', 'backend.log', 'dev.log',
                 'server.log', '.eslintcache', 'dev.out.log',
                 '.env', '.env.local', '.initial_snapshot.json'}


def excluded_dir(name: str, rel: str) -> bool:
    if name in EXCLUDE_DIRS:
        return True
    if rel.count(os.sep) == 0 and name in EXCLUDE_DIR_AT_ROOT:
        return True
    return False


def main():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    n_files = 0
    total = 0
    with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for dirpath, dirnames, filenames in os.walk(ROOT):
            rel = os.path.relpath(dirpath, ROOT)
            if rel == '.':
                rel = ''
            dirnames[:] = [d for d in dirnames if not excluded_dir(d, os.path.join(rel, d) if rel else d)]
            for f in filenames:
                relf = os.path.join(rel, f) if rel else f
                if f in EXCLUDE_FILES or f.endswith(EXCLUDE_FILES_SUFFIX):
                    continue
                if relf.startswith('.git') or relf == '.env.local':
                    continue
                src = os.path.join(dirpath, f)
                try:
                    size = os.path.getsize(src)
                except OSError:
                    continue
                if size > 30 * 1024 * 1024:
                    continue
                z.write(src, os.path.join(ARCROOT, relf))
                n_files += 1
                total += size
    print(f'打包完成：{OUT}')
    print(f'文件数 {n_files}，原始 {total/1048576:.1f} MB，压缩后 {os.path.getsize(OUT)/1048576:.1f} MB')


if __name__ == '__main__':
    main()
