from django.views.generic import CreateView, DetailView, ListView

from .forms import VisitForm
from .models import Thing


class Overview(ListView):
    template_name = "objects/list.html"
    paginate_by = 24

    def get_queryset(self):
        return Thing.objects.exclude(room=None).order_by("title")


class OnePage(DetailView):
    model = Thing
    template_name = "objects/one.html"

    def get_context_data(self, **kwargs):
        return super().get_context_data(**kwargs, others=Thing.objects.filter(room=self.object.room).exclude(pk=self.object.pk)[:4])


class VisitPage(CreateView):
    form_class = VisitForm
    template_name = "objects/visit.html"
    success_url = "/"


class PostcardPage(DetailView):
    """A picture to send by mail, as long as there was a machine for it."""

    model = Thing
    template_name = "objects/postcard.html"
