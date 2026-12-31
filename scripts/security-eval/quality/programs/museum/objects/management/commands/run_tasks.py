from datetime import datetime

from django.core.management.base import BaseCommand

from objects import tasks
from objects.models import Task


class Command(BaseCommand):
    help = "Runs the work of this hour. Cron starts it each hour."

    def handle(self, *args, **options):
        for row in Task.objects.filter(hour=datetime.now().hour):
            work = getattr(tasks, f"task_{row.name}", None)
            if work is None:
                self.stderr.write(f"There is no work called {row.name}.")
                continue
            work()
