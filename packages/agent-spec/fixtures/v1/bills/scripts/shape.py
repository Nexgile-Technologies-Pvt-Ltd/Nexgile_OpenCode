import re
from decimal import Decimal


def judge(seen, needed=(), pattern="", most="10000"):
    answer = seen["output"]
    wrong = {name: "is not there" for name in needed if answer.get(name) in (None, "", [])}
    number, total = answer.get("number"), answer.get("total")
    if number and not re.search(pattern, str(number)):
        wrong["number"] = "does not look as it has to"
    if total and Decimal(str(total)) > Decimal(str(most)):
        wrong["total"] = f"is more than {most}"
    reason = ", ".join(f"{name} {what}" for name, what in wrong.items())
    return {"mark": max(1, 5 - len(wrong)), "reason": reason or "Everything is as it has to be", "places": list(wrong)}
