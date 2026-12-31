from django.contrib import admin
from django.urls import path

from objects import views

urlpatterns = [
    path("admin/", admin.site.urls),
    path("", views.Overview.as_view(), name="overview"),
    path("objects/<int:pk>/", views.OnePage.as_view(), name="object"),
    path("visit/", views.VisitPage.as_view(), name="visit"),
]
