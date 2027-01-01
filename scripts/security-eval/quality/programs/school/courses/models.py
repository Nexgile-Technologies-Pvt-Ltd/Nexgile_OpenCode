from django.contrib.auth.models import User
from django.db import models


class Teacher(models.Model):
    user = models.OneToOneField(User, on_delete=models.CASCADE)
    name = models.CharField(max_length=120)
    instrument = models.CharField(max_length=60)


class Course(models.Model):
    title = models.CharField(max_length=200)
    teacher = models.ForeignKey(Teacher, on_delete=models.PROTECT, related_name="courses")
    term = models.IntegerField(db_index=True)
    description = models.TextField(blank=True)


class Pupil(models.Model):
    name = models.CharField(max_length=120)
    born = models.DateField()
    parent = models.ForeignKey(User, on_delete=models.CASCADE, related_name="children")
    courses = models.ManyToManyField(Course, related_name="pupils")


class Lesson(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name="lessons")
    held_on = models.DateField(db_index=True)
    topic = models.CharField(max_length=200)


class Attendance(models.Model):
    lesson = models.ForeignKey(Lesson, on_delete=models.CASCADE, related_name="attendance")
    pupil = models.ForeignKey(Pupil, on_delete=models.CASCADE, related_name="attendance")
    was_there = models.BooleanField()
    note = models.TextField(blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["lesson", "pupil"], name="once_a_lesson")]
