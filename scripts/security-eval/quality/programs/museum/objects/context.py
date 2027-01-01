def opening_times(request):
    return {"opening": "Tuesday to Sunday, 10 to 17"}


def closing_days(request):
    return {"closed": ["January 1", "December 25"]}
