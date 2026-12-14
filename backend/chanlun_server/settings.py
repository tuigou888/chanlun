"""
Django 设置 · 缠论选股系统独立后端

架构说明（前后端分离）：
  - 本服务为纯 Python 后端（Django），监听 3001 端口
  - 前端为 Next.js 纯 UI 层（端口 3000），仅通过 HTTP REST 调用本服务
  - 沙箱网关：/api/xxx?XTransformPort=3001 → 转发至本服务
  - 直连部署：本服务已开启 CORS，前端设置 NEXT_PUBLIC_API_BASE 即可跨域访问
"""
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = 'chanlun-server-local-secret-key-not-for-production'

DEBUG = True

ALLOWED_HOSTS = ['*']

INSTALLED_APPS = [
    'api',
]

MIDDLEWARE = [
    'api.cors.CorsMiddleware',  # 前后端分离：跨域支持
    'django.middleware.common.CommonMiddleware',
]

ROOT_URLCONF = 'chanlun_server.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {'context_processors': []},
    },
]

WSGI_APPLICATION = 'chanlun_server.wsgi.application'

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.sqlite3',
        'NAME': BASE_DIR / 'db' / 'custom.db',
        'OPTIONS': {
            'timeout': 20,  # 扫描多线程并发写入的锁等待（秒）
        },
    }
}

# 缠论引擎在多线程中使用随机抖动，不使用国际化特性
USE_TZ = True
TIME_ZONE = 'Asia/Shanghai'

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# 扫描引擎并发参数
SCAN_CONCURRENCY = 10
