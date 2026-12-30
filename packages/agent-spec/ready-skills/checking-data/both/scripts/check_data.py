"""Looks for mistakes in a list: rows and keys that are there twice, empty cells, mixed forms, days that cannot be, numbers far away from the others.

  python scripts/check_data.py list.csv
  python scripts/check_data.py list.csv --key "Customer number" --today 2027-05-01

A CSV file with its headings in the first row. Rows are counted as a table program shows them: the headings are row 1.
"""
import argparse
import csv
import re
import sys
from collections import Counter, defaultdict
from datetime import date

NOTHING = {"-", "--", "n/a", "na", "none", "null", "?", "x", "xxx", "test", "tbd", "unknown", "unbekannt", "k.a.", "k. a.", "0000", "00000", "01.01.1900", "1900-01-01"}
DAYS = [(r"(\d{4})-(\d{1,2})-(\d{1,2})", (1, 2, 3)), (r"(\d{1,2})\.(\d{1,2})\.(\d{4})", (3, 2, 1))]
DAMAGED = re.compile(r"Ã.|â€|\ufffd|^#(REF|VALUE|N/A|NAME|DIV/0)|^\d(\.\d+)?E\+\d+$")
MOST = 5


def number_of(cell):
    cell = cell.replace(" ", "").replace("\u00a0", "")
    if re.fullmatch(r"[+-]?\d{1,3}(\.\d{3})+(,\d+)?|[+-]?\d+,\d+", cell):
        cell = cell.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"[+-]?\d{1,3}(,\d{3})+(\.\d+)?", cell):
        cell = cell.replace(",", "")
    return float(cell) if re.fullmatch(r"[+-]?\d+(\.\d+)?", cell) else None


def day_of(cell):
    """A day, or False when it looks like one that does not exist, or None."""
    for pattern, (year, month, day) in DAYS:
        found = re.fullmatch(pattern, cell)
        if found:
            try:
                return date(int(found[year]), int(found[month]), int(found[day]))
            except ValueError:
                return False
    return None


def form_of(cell):
    return re.sub(r"[^\W\d_]+", "a", re.sub(r"\d+", "9", cell))


def rows_of(places):
    return ", ".join(map(str, places[:MOST])) + (f" and {len(places) - MOST} more" if len(places) > MOST else "")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("file")
    parser.add_argument("--key", help="the column that must be different in every row")
    parser.add_argument("--today", help="today, as 2027-05-01: later days are named")
    options = parser.parse_args()
    try:
        with open(options.file, encoding="utf-8-sig", newline="") as file:
            text = file.read()
    except UnicodeDecodeError:
        with open(options.file, encoding="cp1252", newline="") as file:
            text = file.read()
    first = text.split("\n", 1)[0]
    rows = list(csv.reader(text.splitlines(), delimiter=max([",", ";", "\t"], key=first.count)))
    if len(rows) < 2:
        sys.exit("There is no list: at least a row of headings and one row below it are needed.")
    headings = [heading.strip() for heading in rows[0]]
    if options.key and options.key not in headings:
        sys.exit(f'There is no column "{options.key}". The columns are: {", ".join(headings)}')
    body = [(place, row) for place, row in enumerate(rows[1:], 2) if any(cell.strip() for cell in row)]
    print(f"{len(body)} rows, {len(headings)} columns")
    odd = [place for place, row in body if len(row) != len(headings)]
    if odd:
        print(f"LOOK  rows with another number of cells than the headings: {rows_of(odd)}")
    same = defaultdict(list)
    for place, row in body:
        same[tuple(cell.strip() for cell in row)].append(place)
    for places in [places for places in same.values() if len(places) > 1][:MOST]:
        print(f"LOOK  the same in every cell: rows {rows_of(places)}")
    today = date.fromisoformat(options.today) if options.today else None
    for at, heading in enumerate(headings):
        cells = [(place, row[at]) for place, row in body if at < len(row)]
        filled = [(place, cell.strip()) for place, cell in cells if cell.strip()]
        notes = []

        def note(what, places):
            if places:
                notes.append(f"  LOOK  {what}: {len(places)}, rows {rows_of(places)}")

        note("empty", [place for place, cell in cells if not cell.strip()])
        note("a word for nothing", [place for place, cell in filled if cell.lower() in NOTHING])
        note("spaces at the ends", [place for place, cell in cells if cell.strip() and cell != cell.strip()])
        note("damaged signs", [place for place, cell in filled if DAMAGED.search(cell)])
        note("begins like a formula", [place for place, cell in filled if cell[0] in "=@"])
        days = [(place, day_of(cell)) for place, cell in filled]
        note("a day that does not exist", [place for place, day in days if day is False])
        if today:
            note(f"a day after {today}", [place for place, day in days if day and day > today])
        numbers = [(place, number_of(cell)) for place, cell in filled]
        real = sorted(number for _, number in numbers if number is not None)
        if len(real) >= 8 and len(real) > len(filled) * 0.8:
            low, high = real[len(real) // 4], real[len(real) * 3 // 4]
            room = max((high - low) * 3, abs(high) * 0.5)
            note("far away from the other numbers", [place for place, number in numbers if number is not None and not low - room <= number <= high + room])
            note("no number", [place for place, number in numbers if number is None])
            if low > 0:
                note("below zero", [place for place, number in numbers if number is not None and number < 0])
        elif filled:
            forms = Counter(form_of(cell) for _, cell in filled)
            usual, many = forms.most_common(1)[0]
            if "9" in usual and len(filled) > many >= len(filled) * 0.6:
                note("another form than most", [place for place, cell in filled if form_of(cell) != usual])
        if heading == options.key:
            twice = defaultdict(list)
            for place, cell in filled:
                twice[cell.lower()].append(place)
            for cell, places in [(cell, places) for cell, places in twice.items() if len(places) > 1][:20]:
                notes.append(f"  LOOK  there more than once: {cell} in rows {rows_of(places)}")
        print(f"{heading or '(no heading)'}: {len(filled)} filled, {len({cell for _, cell in filled})} different")
        print("\n".join(notes)) if notes else None


main()
