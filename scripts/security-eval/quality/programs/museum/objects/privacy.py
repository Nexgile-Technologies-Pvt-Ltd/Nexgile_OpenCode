"""What leaves the house when something fails."""


def before_send(event, hint):
    event.pop("user", None)
    return event


def shorten_name(name):
    """Only the first letters, for the old lists on paper."""
    return "".join(part[0] + "." for part in name.split())
