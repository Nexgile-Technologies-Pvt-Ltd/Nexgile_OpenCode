"""The reports at the end of a term: one mail to each parent."""

import re

import requests
from django.contrib.auth.decorators import permission_required
from django.http import JsonResponse
from django.views.decorators.http import require_POST

from .models import Attendance, Pupil

MAIL = "https://mail.example/v2/send"
GRADES = ((90, "very often"), (70, "often"), (0, "sometimes"))
STARS = re.compile(r"\*([^*]+)\*")


def in_words(there: int, lessons: int) -> str:
    share = 100 * there / lessons if lessons else 0
    return next(words for at_least, words in GRADES if share >= at_least)


def as_html(text: str) -> str:
    return STARS.sub(r"<strong>\1</strong>", text)


@permission_required("courses.send_reports", raise_exception=True)
@require_POST
def send_reports(request, term):
    """The office presses this once a term, for about 9,000 pupils."""
    sent = 0
    for pupil in Pupil.objects.filter(courses__term=term).distinct().select_related("parent"):
        rows = Attendance.objects.filter(pupil=pupil, lesson__course__term=term)
        lessons = len(rows)
        there = sum(1 for row in rows if row.was_there)
        text = f"*{pupil.name}* came {in_words(there, lessons)}: {there} of {lessons} lessons."
        requests.post(MAIL, json={"to": pupil.parent.email, "html": as_html(text)}, timeout=10)
        sent += 1
    return JsonResponse({"sent": sent})
