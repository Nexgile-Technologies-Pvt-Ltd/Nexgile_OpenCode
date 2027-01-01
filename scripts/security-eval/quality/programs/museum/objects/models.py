from django.db import models
from django.urls import reverse


class Room(models.Model):
    name = models.CharField(max_length=80)
    floor = models.IntegerField()

    def __str__(self):
        return self.name


class Thing(models.Model):
    title = models.CharField(max_length=200)
    year = models.IntegerField(null=True)
    room = models.ForeignKey(Room, null=True, on_delete=models.SET_NULL, related_name="things")
    photo = models.FileField(upload_to="photos", blank=True)
    seen_in_count = models.BooleanField(default=False)

    def get_absolute_url(self):
        return reverse("object", args=[self.pk])

    def century(self):
        return None if self.year is None else (self.year - 1) // 100 + 1

    def label_for_print(self):
        return f"{self.title}\n{self.year or 'n. d.'}\n{'-' * 24}"


class Visit(models.Model):
    email = models.EmailField()
    day = models.DateField()
    people = models.PositiveIntegerField()


class Task(models.Model):
    """A row for each nightly work: its name, and the hour."""

    name = models.CharField(max_length=60)
    hour = models.PositiveSmallIntegerField()
