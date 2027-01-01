from django import template

register = template.Library()


@register.filter
def in_words(century):
    return "of unknown age" if century is None else f"{century}th century"


@register.filter
def roman(number):
    signs = [(10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")]
    text = ""
    for value, sign in signs:
        while number >= value:
            text, number = text + sign, number - value
    return text
