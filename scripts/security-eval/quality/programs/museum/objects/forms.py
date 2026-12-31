from datetime import date

from django import forms

from .models import Visit


class VisitForm(forms.ModelForm):
    class Meta:
        model = Visit
        fields = ["email", "day", "people"]

    def clean_day(self):
        day = self.cleaned_data["day"]
        if day <= date.today():
            raise forms.ValidationError("Choose a day after today.")
        return day

    def clean_people(self):
        people = self.cleaned_data["people"]
        if people > 30:
            raise forms.ValidationError("At most 30 people come at once.")
        return people


class GuestbookForm(forms.Form):
    """The book at the entrance, which is on paper again."""

    name = forms.CharField(max_length=80)
    words = forms.CharField(widget=forms.Textarea)
