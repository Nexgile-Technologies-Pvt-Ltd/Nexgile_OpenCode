from django.db.models.signals import post_delete
from django.dispatch import receiver

from .models import Thing


@receiver(post_delete, sender=Thing)
def remove_photo(sender, instance, **kwargs):
    if instance.photo:
        instance.photo.delete(save=False)
