"""Lists for the town, which pays a part of each lesson."""

import csv
from datetime import date

from django.contrib.auth.decorators import permission_required
from django.http import HttpResponse, StreamingHttpResponse

from .models import Attendance, Pupil

BANDS = [(0, 6, "small"), (7, 12, "middle"), (13, 25, "large")]


class Line:
    def write(self, value):
        return value


@permission_required("courses.export", raise_exception=True)
def attendance(request):
    """Every lesson of every pupil in a year, written while it is read."""
    rows = Attendance.objects.filter(lesson__held_on__year=int(request.GET["year"])).values_list("pupil__name", "lesson__course__title", "lesson__held_on", "was_there")
    writer = csv.writer(Line())
    return StreamingHttpResponse((writer.writerow(row) for row in rows.iterator(chunk_size=2_000)), content_type="text/csv")


def band_of(age: int) -> str:
    for start, end, name in BANDS:
        if start <= age <= end:
            return name
    return "grown up"


@permission_required("courses.export", raise_exception=True)
def ages(request):
    """How many pupils are in each band of ages, each name once."""
    seen = []
    counts = {}
    today = date.today()
    for pupil in Pupil.objects.all():
        key = (pupil.name.lower(), pupil.born)
        if key in seen:
            continue
        seen.append(key)
        band = band_of(today.year - pupil.born.year)
        counts[band] = counts.get(band, 0) + 1
    answer = HttpResponse(content_type="text/csv")
    writer = csv.writer(answer)
    for name, number in counts.items():
        writer.writerow([name, number])
    return answer
