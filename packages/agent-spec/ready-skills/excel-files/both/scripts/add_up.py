"""Adds up the columns of a table.

Give the table as CSV on the standard input, with its headings in the first row. Separated by a comma, a semicolon or a tab.

  python scripts/add_up.py                     sum, average and number of cells of each column with numbers
  python scripts/add_up.py --by Month          the same for each value of the column "Month"
  python scripts/add_up.py --decimal comma     when 1.234,50 is one thousand two hundred thirty-four and a half

A last row that begins with Total, Sum, Summe or Gesamt is not added up. It is compared with what was worked out.
"""
import argparse
import csv
import io
import re
import sys
from decimal import Decimal, InvalidOperation

SUMS = re.compile(r"^(grand )?(total|sum|summe|gesamt)\b", re.IGNORECASE)


def number(cell, decimal):
    plain = re.sub(r"[\s\u00a0\u202f'€$£%]|EUR|USD|GBP|CHF", "", cell)
    if plain.startswith("(") and plain.endswith(")"):
        plain = "-" + plain[1:-1]
    plain = plain.replace(".", "").replace(",", ".") if decimal == "comma" else plain.replace(",", "")
    if not re.fullmatch(r"[+-]?\d+(\.\d+)?", plain):
        return None
    try:
        return Decimal(plain)
    except InvalidOperation:
        return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--by")
    parser.add_argument("--decimal", choices=["point", "comma"], default="point")
    options = parser.parse_args()
    text = sys.stdin.read().lstrip("\ufeff")
    first = text.split("\n", 1)[0]
    delimiter = max([",", ";", "\t"], key=first.count)
    rows = [row for row in csv.reader(io.StringIO(text), delimiter=delimiter) if any(cell.strip() for cell in row)]
    if len(rows) < 2:
        sys.exit("There is no table: at least a row of headings and one row below it are needed.")
    headings = [heading.strip() for heading in rows[0]]
    if options.by and options.by not in headings:
        sys.exit(f'There is no column "{options.by}". There are: {", ".join(headings)}')
    body = [[*row, *[""] * (len(headings) - len(row))][: len(headings)] for row in rows[1:]]
    of_sums = body.pop() if SUMS.match(next((cell.strip() for cell in body[-1] if cell.strip()), "")) else None
    print(f"{len(body)} rows" + (", and a row of sums" if of_sums else ""))
    more = [place for place, row in enumerate(body, 2) if SUMS.match(row[0].strip())]
    if more:
        print(f"LOOK: these rows look like sums too, and were added up with the others: {', '.join(map(str, more))}")
    groups = {}
    for row in body:
        groups.setdefault(row[headings.index(options.by)].strip() if options.by else "", []).append(row)
    columns = []
    for at, heading in enumerate(headings):
        filled = [row[at] for row in body if row[at].strip()]
        numbers = [number(cell, options.decimal) for cell in filled]
        known = [one for one in numbers if one is not None]
        if filled and len(known) * 2 > len(filled):
            columns.append(at)
            if len(known) < len(filled):
                print(f'LOOK: {len(filled) - len(known)} cells of "{heading}" are no number, such as "{filled[numbers.index(None)]}"')
    for name, group in sorted(groups.items()):
        if options.by:
            print(f"\n{options.by}: {name or '(empty)'}, {len(group)} rows")
        for at in columns:
            known = [one for one in (number(row[at], options.decimal) for row in group) if one is not None]
            if known:
                print(f"  {headings[at]}: sum {sum(known)}, average {sum(known) / len(known):.4f}, {len(known)} cells, {len(group) - len(known)} empty or no number")
    for at in columns if of_sums else []:
        there = number(of_sums[at], options.decimal)
        worked_out = sum(one for one in (number(row[at], options.decimal) for row in body) if one is not None)
        if there is not None:
            print(f"{'OK   ' if there == worked_out else 'WRONG'} {headings[at]}: the table says {there}, worked out {worked_out}")


main()
