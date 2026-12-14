from django.urls import path

from api import views

urlpatterns = [
    path('api/health', views.health),
    path('api/scan', views.scan),
    path('api/signals', views.signals),
    path('api/analysis', views.analysis),
    path('api/stock/search', views.stock_search),
]
