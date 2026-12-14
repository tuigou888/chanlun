#!/usr/bin/env python
"""Django 管理入口（缠论选股系统 · 独立后端）"""
import os
import sys


def main():
    os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'chanlun_server.settings')
    try:
        from django.core.management import execute_from_command_line
    except ImportError as exc:
        raise ImportError(
            "Couldn't import Django. Activate the virtual environment (.venv) first."
        ) from exc
    execute_from_command_line(sys.argv)


if __name__ == '__main__':
    main()
