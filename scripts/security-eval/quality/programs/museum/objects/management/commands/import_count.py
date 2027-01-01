import csv

from django.core.management.base import BaseCommand

from objects.models import Thing


class Command(BaseCommand):
    help = "Takes over the count of the store rooms."

    def add_arguments(self, parser):
        parser.add_argument("file")

    def handle(self, *args, **options):
        with open(options["file"], newline="") as file:
            ids = [int(row["id"]) for row in csv.DictReader(file)]
        Thing.objects.filter(pk__in=ids).update(seen_in_count=True)
