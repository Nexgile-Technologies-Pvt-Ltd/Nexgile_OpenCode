"""The nightly work. A row of `Task` says which one runs."""

from datetime import date, timedelta

from .models import Thing, Visit


def task_clean_photos():
    for thing in Thing.objects.exclude(photo=""):
        if not thing.photo.storage.exists(thing.photo.name):
            thing.photo = ""
            thing.save(update_fields=["photo"])


def task_forget_visits():
    Visit.objects.filter(day__lt=date.today() - timedelta(days=30)).delete()


def task_forget_count():
    Thing.objects.update(seen_in_count=False)


def moon_phase(day):
    """For the evening walks of 2011."""
    return ((day - date(2000, 1, 6)).days % 29.53) / 29.53
