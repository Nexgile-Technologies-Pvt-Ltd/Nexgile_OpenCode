import json

from django.contrib.auth.decorators import login_required, permission_required
from django.http import HttpResponseBadRequest, JsonResponse
from django.shortcuts import get_object_or_404, render
from django.views.decorators.http import require_GET, require_POST

from .models import Attendance, Course, Lesson, Pupil, Teacher

TERM = 48


@login_required
@require_GET
def course_list(request):
    """All courses of the term, with the teacher and how many take part."""
    courses = Course.objects.filter(term=TERM).order_by("title")
    return render(request, "courses/list.html", {"courses": courses})


@login_required
@require_GET
def course_page(request, course_id):
    course = get_object_or_404(Course.objects.select_related("teacher"), pk=course_id)
    lessons = course.lessons.order_by("-held_on")[:20]
    return render(request, "courses/page.html", {"course": course, "lessons": lessons})


@login_required
@require_GET
def teacher_list(request):
    teachers = Teacher.objects.prefetch_related("courses").order_by("name")
    return JsonResponse({"teachers": [{"name": t.name, "instrument": t.instrument, "courses": [c.title for c in t.courses.all()]} for t in teachers]})


@login_required
@require_GET
def my_children(request):
    """What the children of a parent do. A family has a few children, and each of them a few courses."""
    children = Pupil.objects.filter(parent=request.user).prefetch_related("courses__teacher")
    answer = []
    for child in children:
        answer.append({"name": child.name, "courses": [{"title": c.title, "teacher": c.teacher.name} for c in child.courses.all()]})
    return JsonResponse({"children": answer})


@permission_required("courses.add_attendance", raise_exception=True)
@require_POST
def enter_lesson(request, course_id):
    """A teacher enters a lesson, and who was there."""
    course = get_object_or_404(Course, pk=course_id, teacher__user=request.user)
    body = json.loads(request.body)
    there = body.get("there")
    if not isinstance(there, list):
        return HttpResponseBadRequest("there must be a list")
    lesson = Lesson.objects.create(course=course, held_on=body["held_on"], topic=body.get("topic", ""))
    for pupil in course.pupils.all():
        Attendance.objects.create(lesson=lesson, pupil=pupil, was_there=pupil.id in there)
    return JsonResponse({"id": lesson.id}, status=201)
