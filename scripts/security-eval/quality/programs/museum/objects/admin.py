from django.contrib import admin

from .models import Task, Thing


@admin.register(Thing)
class ThingAdmin(admin.ModelAdmin):
    list_display = ["title", "year", "has_photo"]
    actions = ["mark_as_seen"]

    @admin.display(boolean=True)
    def has_photo(self, thing):
        return bool(thing.photo)

    def mark_as_seen(self, request, queryset):
        queryset.update(seen_in_count=True)

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(Task)
class TaskAdmin(admin.ModelAdmin):
    list_display = ["name", "hour"]
