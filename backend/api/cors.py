"""
前后端分离 CORS 中间件

网关模式（XTransformPort 转发）下前后端同源，无需 CORS；
直连部署模式（NEXT_PUBLIC_API_BASE 指向后端）时允许跨域。
生产环境建议将 allow_origin 收紧为前端域名白名单。
"""


class CorsMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.method == 'OPTIONS':
            response = self._preflight()
        else:
            response = self.get_response(request)
        response['Access-Control-Allow-Origin'] = '*'
        response['Access-Control-Allow-Methods'] = 'GET, POST, DELETE, OPTIONS'
        response['Access-Control-Allow-Headers'] = 'Content-Type, Authorization'
        response['Access-Control-Max-Age'] = '86400'
        return response

    @staticmethod
    def _preflight():
        from django.http import HttpResponse
        return HttpResponse()
