"""Works out the days of a plan: when each step begins and ends, and which steps must not be late.

Give JSON on the standard input:

  {"start": "2027-05-03", "end": "2027-06-30", "holidays": ["2027-05-06"],
   "steps": [{"id": "A", "days": 3}, {"id": "B", "days": 5, "after": ["A"]}, {"id": "C", "days": 15, "after": ["A"], "calendar": true},
             {"id": "D", "days": 2, "after": ["B"], "not_before": "2027-06-01"}]}

"days" are working days from Monday to Friday without the holidays. With "calendar": true every day counts, as for a delivery. "end" is the wished day
and may be left out. A step begins on the next working day after everything that it waits for.
"""
import json
import sys
from datetime import date, timedelta

ONE = timedelta(days=1)


def main():
    try:
        plan = json.load(sys.stdin)
        start = date.fromisoformat(plan["start"])
        wished = date.fromisoformat(plan["end"]) if plan.get("end") else None
        free = {date.fromisoformat(day) for day in plan.get("holidays", [])}
        steps = {str(step["id"]): step for step in plan["steps"]}
    except (ValueError, KeyError, TypeError) as error:
        sys.exit(f"The plan cannot be read: {error}. Days are written 2027-05-03, and each step needs an id and its days.")
    if len(steps) != len(plan["steps"]):
        sys.exit("Two steps have the same id.")

    def works(day):
        return day.weekday() < 5 and day not in free

    def next_working(day):
        while not works(day):
            day += ONE
        return day

    def last_of(first, step):
        many = int(step["days"])
        if step.get("calendar"):
            return first + ONE * max(many - 1, 0)
        day = first
        while many > 1:
            day += ONE
            many -= works(day)
        return day

    done, waiting = {}, []

    def plan_step(name, asked_by=None):
        if name in done:
            return
        if name not in steps:
            sys.exit(f'Step "{asked_by}" waits for "{name}", which is not in the plan.')
        if name in waiting:
            sys.exit("These steps wait for each other: " + " -> ".join([*waiting[waiting.index(name):], name]))
        waiting.append(name)
        step = steps[name]
        first, because = start, None
        for before in map(str, step.get("after", [])):
            plan_step(before, name)
            if done[before][1] + ONE > first or because is None and done[before][1] + ONE >= first:
                first, because = done[before][1] + ONE, before
        if step.get("not_before") and date.fromisoformat(step["not_before"]) > first:
            first, because = date.fromisoformat(step["not_before"]), None
        first = next_working(first)
        done[name] = (first, last_of(first, step), because)
        waiting.pop()

    for name in steps:
        plan_step(name)
    end = max(last for _, last, _ in done.values())
    chain, at = [], next(name for name in steps if done[name][1] == end)
    while at:
        chain.append(at)
        at = done[at][2]
    for name, (first, last, _) in done.items():
        print(f"{name}: {first:%a} {first} to {last:%a} {last}, {steps[name]['days']} {'days' if steps[name].get('calendar') else 'working days'}")
    print(f"The plan ends on {end:%A} {end}.")
    print(f"Must not be late: {' -> '.join(reversed(chain))}")
    if wished:
        working = sum(works(min(end, wished) + ONE * step) for step in range(1, abs((end - wished).days) + 1))
        print(f"The wished day {wished} is met, with {working} working days to spare." if end <= wished else f"The wished day {wished} is NOT met: {working} working days too late.")


main()
