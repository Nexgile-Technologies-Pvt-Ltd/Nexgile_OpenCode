#!/usr/bin/env python3
"""Works out the uptime of one month of a hosted Runtime once more, from its raw measurements.

    python3 hosted-uptime.py measurements-2026-12.csv

The file comes from the page of the state in Studio ("Download the measurements"). The rule stands in
docs/agents/hosted-runtime.md, under "Uptime". This program needs nothing but Python 3.9 or later, and
shares no code with the platform, so that the number can be checked by whoever does not trust it.

With --json it prints one line for a program.
"""

import csv
import json
import re
import sys
from datetime import datetime, timedelta, timezone

MINUTE = timedelta(minutes=1)
GOOD = frozenset("un")  # everything answered; `n`: the customer has no check package
BAD = frozenset("phc")  # the page, the health or the small run did not answer
# `x`: the place that measures was not in order itself. `.`: it did not look. Both count for nothing.


def moment(text):
    return datetime.fromisoformat(text.replace("Z", "+00:00")).astimezone(timezone.utc) if text else None


def month_of(name, looks):
    """The month from the name of the file, else that of the first measurement."""
    found = re.search(r"(\d{4})-(\d{2})(?!\d)", name)
    first = datetime(int(found[1]), int(found[2]), 1, tzinfo=timezone.utc) if found else min(looks).replace(day=1, hour=0)
    return first, (first + timedelta(days=32)).replace(day=1)


def main(arguments):
    names = [one for one in arguments if not one.startswith("--")]
    if len(names) != 1:
        sys.exit(__doc__)
    existed, windows, looks = None, [], {}
    with open(names[0], newline="", encoding="utf-8") as file:
        for row in csv.DictReader(file):
            begin, end = moment(row["from"]), moment(row["until"])
            if row["kind"] == "existed":
                existed = (begin, end)
            elif row["kind"] == "measured":
                if len(row["results"]) != 60:
                    sys.exit(f"The line of {row['from']} does not hold 60 minutes.")
                for minute, letter in enumerate(row["results"]):
                    looks.setdefault(begin + minute * MINUTE, []).append(letter)
            else:
                windows.append((row["kind"], begin, end))
    if existed is None:
        sys.exit("This is not a file of measurements: the line `existed` is missing.")

    first, last = month_of(names[0].replace("\\", "/").rsplit("/", 1)[-1], looks or {existed[0]: []})
    up = down = partly = apart = 0
    for at, letters in looks.items():
        # a minute that had begun before the Runtime was ready is none of its minutes
        if not first <= at < last or at < existed[0] or (existed[1] and at >= existed[1]):
            continue
        good, bad = GOOD.intersection(letters), BAD.intersection(letters)
        if not good and not bad:
            continue
        # a window takes each minute that it touches
        if any(begin < at + MINUTE and (end is None or end > at) for _, begin, end in windows):
            apart += 1
        elif good:
            up += 1
            partly += 1 if bad else 0
        else:
            down += 1

    counted = up + down
    # cut after two decimals, never made nicer
    hundredths = up * 10_000 // counted if counted else None
    percent = None if hundredths is None else f"{hundredths // 100}.{hundredths % 100:02d}"
    if "--json" in arguments:
        print(json.dumps({"month": f"{first:%Y-%m}", "up": up, "down": down, "partly": partly, "apart": apart, "uptime": percent}))
        return
    print(f"Month (UTC)                                  {first:%Y-%m}")
    print(f"Minutes in which it was there                {up}")
    print(f"  of these, one place alone got no answer    {partly}")
    print(f"Minutes in which it was not there            {down}")
    print(f"Measured in a window, so they do not count   {apart}")
    print(f"Uptime                                       {percent + ' %' if percent else 'nothing was measured'}")


main(sys.argv[1:])
