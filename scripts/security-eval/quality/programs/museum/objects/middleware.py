from django.utils import translation


class Language:
    """The language of the visitor for the length of a request."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        with translation.override(request.GET.get("lang", "en")):
            return self.get_response(request)

    def process_exception(self, request, exception):
        translation.activate("en")
        return None
