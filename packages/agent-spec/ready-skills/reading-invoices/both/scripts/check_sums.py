"""Checks the sums of an invoice.

Give the invoice as JSON on the standard input. Amounts are texts with a point, such as "1234.50":

{"lines": [{"name": "Chair", "quantity": "4", "price": "180.00", "discount": "0", "amount": "720.00", "rate": "20"}],
 "discount": "0", "freight": "0", "net": "720.00", "tax": [{"rate": "20", "net": "720.00", "amount": "144.00"}],
 "total": "864.00", "paid": "0", "to_pay": "864.00"}

Leave out what is not on the paper. "discount" of a line is a percentage, that of the invoice an amount.
It prints one line for each sum: OK, ROUNDING, WRONG or NOT CHECKED.
"""
import json
import sys
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

CENT = Decimal("0.01")


def number(value, place):
    try:
        found = Decimal(str(value))
    except InvalidOperation:
        sys.exit(f'{place}: "{value}" is no number. Write it with a point and nothing else, such as 1234.50.')
    if not found.is_finite():
        sys.exit(f'{place}: "{value}" is no number.')
    return found


def cents(value):
    return value.quantize(CENT, ROUND_HALF_UP)


def say(name, worked_out, on_paper, allowed=CENT):
    difference = cents(on_paper) - cents(worked_out)
    if difference == 0:
        print(f"OK           {name}: {cents(on_paper)}")
    elif abs(difference) <= allowed:
        print(f"ROUNDING     {name}: {cents(on_paper)} on the paper, {cents(worked_out)} worked out")
    else:
        print(f"WRONG        {name}: {cents(on_paper)} on the paper, {cents(worked_out)} worked out, difference {difference}")


def main():
    try:
        invoice = json.load(sys.stdin)
    except json.JSONDecodeError as error:
        sys.exit(f"The input is no JSON: {error}")
    lines = invoice.get("lines", [])
    total_of_lines = Decimal(0)
    by_rate = {}
    for place, line in enumerate(lines, 1):
        name = f'line {place} ({line.get("name", "no name")})'
        amount = number(line["amount"], name) if "amount" in line else None
        if "quantity" in line and "price" in line:
            discount = number(line.get("discount", 0), name)
            worked_out = number(line["quantity"], name) * number(line["price"], name) * (1 - discount / 100)
            if amount is None:
                amount = cents(worked_out)
                print(f"NOT CHECKED  {name}: no amount on the paper, {amount} worked out")
            else:
                say(name, worked_out, amount)
        elif amount is None:
            print(f"NOT CHECKED  {name}: neither an amount nor quantity and price")
            continue
        else:
            print(f"NOT CHECKED  {name}: {cents(amount)}, without quantity and price")
        total_of_lines += amount
        if "rate" in line:
            rate = number(line["rate"], name)
            by_rate[rate] = by_rate.get(rate, Decimal(0)) + amount
    rounding = max(CENT, CENT * len(lines))
    before = total_of_lines - number(invoice.get("discount", 0), "discount") + number(invoice.get("freight", 0), "freight")
    net = number(invoice["net"], "net") if "net" in invoice else None
    if net is None:
        print("NOT CHECKED  net: not on the paper")
        net = before
    elif lines:
        say("net", before, net, rounding)
    tax_of_all = Decimal(0)
    nets = Decimal(0)
    for one in invoice.get("tax", []):
        rate = number(one["rate"], "tax")
        base = number(one["net"], "tax") if "net" in one else by_rate.get(rate, net)
        nets += base
        amount = number(one["amount"], "tax")
        say(f"tax {rate} %", base * rate / 100, amount, rounding)
        tax_of_all += amount
    if invoice.get("tax") and any("net" in one for one in invoice["tax"]):
        say("net of all tax rates", nets, net, rounding)
    if "total" not in invoice:
        print("NOT CHECKED  total: not on the paper")
        return
    total = number(invoice["total"], "total")
    say("total", net + tax_of_all, total)
    if "to_pay" in invoice:
        say("amount to pay", total - number(invoice.get("paid", 0), "paid"), number(invoice["to_pay"], "to_pay"))


main()
