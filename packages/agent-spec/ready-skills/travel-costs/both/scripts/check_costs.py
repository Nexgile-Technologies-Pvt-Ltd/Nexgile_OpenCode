"""Compares travel costs with limits, adds them up and finds the same receipt twice.

Give JSON on the standard input. Amounts and limits come from the receipts and the rules; the program knows no limits of its own.

  {"limits": {"hotel": {"limit": "120.00", "by": "night"}, "meal": {"limit": "28.00", "by": "day"}},
   "from": "2027-05-03", "to": "2027-05-05",
   "costs": [{"day": "2027-05-03", "kind": "hotel", "what": "Hotel Mill", "amount": "260.00", "count": 2, "receipt": true}]}

"count" is how many nights, days, persons or kilometres an amount stands for. Costs of a kind without a limit are counted and named.
"""
import json
import sys
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

CENT = Decimal("0.01")


def money(value, where):
    try:
        number = Decimal(str(value))
        if not number.is_finite():
            raise InvalidOperation
        return number.quantize(CENT, ROUND_HALF_UP)
    except InvalidOperation:
        sys.exit(f'{where}: "{value}" is not a number. Write 1234.50, without a sign for the currency and with a point.')


def main():
    try:
        given = json.load(sys.stdin)
    except ValueError as error:
        sys.exit(f"This is no JSON: {error}")
    limits, costs = given.get("limits", {}), given.get("costs", [])
    first, last = given.get("from"), given.get("to")
    if not costs:
        sys.exit('There is nothing to check: "costs" is empty.')
    totals, seen = {}, {}
    for place, cost in enumerate(costs, 1):
        where = f"Line {place}"
        amount = money(cost.get("amount"), where)
        kind, currency = str(cost.get("kind", "other")), str(cost.get("currency", "")).upper()
        count = Decimal(str(cost.get("count", 1)))
        fits, remarks = amount, []
        rule = limits.get(kind)
        if rule is None:
            remarks.append(f'no limit for "{kind}" was given')
        elif currency and rule.get("currency") and currency != str(rule["currency"]).upper():
            remarks.append(f"the limit is in {rule['currency']}, so it was not compared")
        else:
            most = (Decimal(str(rule["limit"])) * count).quantize(CENT, ROUND_HALF_UP)
            if amount > most:
                fits = most
                remarks.append(f"{amount - most} above the limit of {most} ({count} x {rule['limit']} for each {rule.get('by', 'one')})")
        day = str(cost.get("day", ""))
        if first and last and day and not first <= day <= last:
            remarks.append(f"the day {day} is not within {first} to {last}")
        if cost.get("receipt") is False and (rule or {}).get("receipt", True):
            remarks.append("no receipt")
        key = (day, amount, currency, str(cost.get("what", "")).strip().lower())
        if key in seen:
            remarks.append(f"the same as line {seen[key]}")
        seen.setdefault(key, place)
        total = totals.setdefault(currency, [Decimal(0), Decimal(0), Decimal(0)])
        total[0] += amount
        total[1 if not remarks else 2] += amount
        print(f"{where}: {day} {cost.get('what', kind)}, {amount} {currency}".rstrip() + (f". Fits the limit: {fits}" if fits != amount else "") + (". LOOK: " + "; ".join(remarks) if remarks else ". Fits"))
    for currency, (all_of_it, good, open_) in totals.items():
        print(f"Together {all_of_it} {currency}".rstrip() + f": {good} without a remark, {open_} to look at")


main()
