"""Works out what each offer costs altogether for the quantity that is wanted, and sorts them.

Give the offers as JSON on the standard input. Amounts are texts with a point, all in the same currency, and all with tax or all without:

{"quantity": "800", "offers": [
  {"supplier": "North", "price": "0.95", "per": "1", "steps": [{"from": "1000", "price": "0.80"}], "discount": "3",
   "costs": [{"what": "freight", "amount": "45"}], "smallest": "100", "pack": "50"}]}

"per": the price is for so many (100 when it is a price for a hundred). "steps": another price from a quantity on. "discount": percentage of the goods.
"smallest": the smallest order. "pack": only whole packs can be ordered. All but "supplier" and "price" can be left out.
"""
import json
import sys
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation


def number(value, place):
    try:
        found = Decimal(str(value))
    except InvalidOperation:
        sys.exit(f'{place}: "{value}" is no number. Write it with a point and nothing else, such as 1234.50.')
    if not found.is_finite() or found < 0:
        sys.exit(f'{place}: "{value}" cannot be here.')
    return found


def cents(value):
    return value.quantize(Decimal("0.01"), ROUND_HALF_UP)


def whole(offer, name, quantity):
    """The quantity that has to be ordered to get at least this one."""
    ordered = max(quantity, number(offer.get("smallest", 0), name))
    pack = number(offer.get("pack", 0), name)
    return ordered if pack == 0 or ordered % pack == 0 else (ordered // pack + 1) * pack


def cost(offer, name, ordered):
    price = number(offer["price"], name)
    for step in sorted(offer.get("steps", []), key=lambda one: number(one["from"], name)):
        if ordered >= number(step["from"], name):
            price = number(step["price"], name)
    goods = ordered * price / number(offer.get("per", 1), name)
    more = sum((number(one["amount"], f'{name}, {one.get("what", "cost")}') for one in offer.get("costs", [])), Decimal(0))
    return cents(goods * (1 - number(offer.get("discount", 0), name) / 100) + more)


def main():
    try:
        given = json.load(sys.stdin)
    except json.JSONDecodeError as error:
        sys.exit(f"The input is no JSON: {error}")
    quantity = number(given["quantity"], "quantity")
    if quantity == 0:
        sys.exit("The quantity is 0.")
    found = []
    for offer in given["offers"]:
        name = offer["supplier"]
        ordered = whole(offer, name, quantity)
        found.append((cost(offer, name, ordered), name, ordered, offer))
    found.sort(key=lambda one: (one[0], one[1]))
    for place, (total, name, ordered, offer) in enumerate(found, 1):
        more = "" if place == 1 else f", {total - found[0][0]} more than {found[0][1]}"
        print(f"{place}. {name}: {total} for {ordered}, that is {(total / quantity).quantize(Decimal('0.0001'), ROUND_HALF_UP)} for each of the {quantity} wanted{more}")
        if ordered > quantity:
            print(f"   {ordered - quantity} more than wanted have to be ordered.")
        for step in offer.get("steps", []):
            larger = whole(offer, name, number(step["from"], name))
            if larger > ordered and cost(offer, name, larger) < total:
                print(f"   LOOK: {larger} cost only {cost(offer, name, larger)}.")


main()
