from django.urls import path

from courses import exports, reports, views

urlpatterns = [
    path("courses/", views.course_list, name="courses"),
    path("courses/<int:course_id>/", views.course_page, name="course"),
    path("courses/<int:course_id>/lessons/", views.enter_lesson, name="lesson"),
    path("teachers/", views.teacher_list, name="teachers"),
    path("me/", views.my_children, name="children"),
    path("reports/<int:term>/", reports.send_reports, name="reports"),
    path("exports/attendance/", exports.attendance, name="attendance"),
    path("exports/ages/", exports.ages, name="ages"),
]
