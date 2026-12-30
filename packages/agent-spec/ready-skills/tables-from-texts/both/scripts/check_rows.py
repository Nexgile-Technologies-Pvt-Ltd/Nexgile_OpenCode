"""Looks whether the rows of a table fit together: the number of cells, and the form of days, numbers and words in each column.

Give the table as CSV on the standard input, with its headings in the first row.
"""
import csv
import io
import re
import sys
from collections import Counter

FORMS = [
    ("day 2027-03-12", re.compile(r"\d{4}-\d{2}-\d{2}")), ("day 12.03.2027", re.compile(r"\d{1,2}\.\d{1,2}\.\d{2,4}")), ("day 3/12/2027", re.compile(r"\d{1,2}/\d{1,2}/\d{2,4}")),
    ("number", re.compile(r"[+-]?\d+")), ("number 1234.5", re.compile(r"[+-]?\d+\.\d+")), ("number 1,234.5", re.compile(r"[+-]?\d{1,3}(,\d{3})+(\.\d+)?")),
    ("number 1234,5", re.compile(r"[+-]?\d+,\d+")), ("number 1.234,5", re.compile(r"[+-]?\d{1,3}(\.\d{3})+(,\d+)?")),
]
NOTHING = {"-", "--", "n/a", "na", "none", "null", "unknown", "?", "k. a.", "k.a.", "unbekannt", "keine angabe", "nicht bekannt"}


def form(cell):
    if cell.lower() in NOTHING:
        return "a word for nothing"
    return next((name for name, pattern in FORMS if pattern.fullmatch(cell)), "words")


def main():
    text = sys.stdin.read().lstrip("\ufeff")
    first = text.split("\n", 1)[0]
    rows = list(csv.reader(io.StringIO(text), delimiter=max([",", ";", "\t"], key=first.count)))
    rows = [row for row in rows if row]
    if len(rows) < 2:
        sys.exit("There is no table: at least a row of headings and one row below it are needed.")
    headings, body = rows[0], rows[1:]
    print(f"{len(body)} rows, {len(headings)} columns")
    good = True
    for place, row in enumerate(body, 2):
        if len(row) != len(headings):
            good = False
            print(f"Row {place} has {len(row)} cells")
    twice = [row for row, many in Counter(map(tuple, body)).items() if many > 1]
    if twice:
        good = False
        print(f"{len(twice)} rows stand there more than once, such as: {', '.join(twice[0])[:120]}")
    for at, heading in enumerate(headings):
        cells = [row[at].strip() for row in body if at < len(row)]
        filled = [cell for cell in cells if cell]
        forms = Counter(map(form, filled))
        numbers = {"number", "number 1234.5"}
        mixed = len(forms) > 1 and not set(forms) <= numbers
        spelled = {}
        for cell in filled:
            spelled.setdefault(cell.lower(), set()).add(cell)
        several = [sorted(ways) for ways in spelled.values() if len(ways) > 1]
        print(f"{heading}: {len(cells) - len(filled)} empty" + (", LOOK, different forms: " + ", ".join(f"{name} ({many})" for name, many in forms.most_common()) if mixed else ""))
        for ways in several[:5]:
            print(f"  LOOK, written in two ways: {' and '.join(ways)}")
        good = good and not mixed and not several
    print("All columns have one form." if good else "Look at what is named above.")


main()
