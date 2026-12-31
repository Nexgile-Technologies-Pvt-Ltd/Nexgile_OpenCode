"""Compares a translation with its original: numbers, addresses, places to fill in, and the terms of a list.

  python scripts/check_terms.py original.txt translation.txt
  python scripts/check_terms.py original.txt translation.txt --terms terms.csv

The list is CSV with two columns, the term in the original and in the translation. A term counts as found when a word of the translation begins with
it, so that endings do not matter. What the program names is a place to look at, not always a mistake.
"""
import argparse
import csv
import re
from collections import Counter

NUMBER = re.compile(r"(?<![\w.,])\d+(?:[.,\u00a0\u202f ]\d{3})*(?:[.,]\d+)?(?!\w)")
SAME = {
    "address of mail": re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+"), "address in the web": re.compile(r"https?://[^\s)>\]]+"),
    "place to fill in": re.compile(r"\{[^{}\n]+\}|<[^<>\n]+>|\$\{[^{}\n]+\}|%[sd]"),
}


def plain(number):
    """1,234.50 and 1.234,50 and 1 234,5 are one number."""
    number = re.sub(r"[\u00a0\u202f ]", "", number)
    last = max(number.rfind("."), number.rfind(","))
    if last >= 0:
        behind = number[last + 1:]
        before = re.sub(r"[.,]", "", number[:last])
        number = before + behind if len(behind) == 3 and number.count(number[last]) >= 1 and before else f"{before}.{behind}"
    return number.rstrip("0").rstrip(".") if "." in number else number


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("original")
    parser.add_argument("translation")
    parser.add_argument("--terms")
    options = parser.parse_args()
    with open(options.original, encoding="utf-8") as file:
        original = file.read()
    with open(options.translation, encoding="utf-8") as file:
        translation = file.read()
    found = 0

    def look(text):
        nonlocal found
        found += 1
        print(f"LOOK  {text}")

    before, after = (Counter(plain(one) for one in NUMBER.findall(text)) for text in (original, translation))
    for number, many in (before - after).items():
        look(f"the number {number} is missing" + (f" {many} times" if many > 1 else ""))
    for number, many in (after - before).items():
        look(f"the number {number} is new" + (f" {many} times" if many > 1 else ""))
    for name, pattern in SAME.items():
        before, after = Counter(pattern.findall(original)), Counter(pattern.findall(translation))
        for one in (before - after):
            look(f"{name}: {one} is missing")
        for one in (after - before):
            look(f"{name}: {one} is new")
    if options.terms:
        with open(options.terms, encoding="utf-8-sig", newline="") as file:
            text = file.read()
        rows = csv.reader(text.splitlines(), delimiter=";" if text.split("\n", 1)[0].count(";") else ",")
        for row in rows:
            if len(row) < 2 or not row[0].strip() or not row[1].strip():
                continue
            term, wanted = row[0].strip(), row[1].strip()
            there = len(re.findall(rf"(?<!\w){re.escape(term)}", original, re.IGNORECASE))
            here = len(re.findall(rf"(?<!\w){re.escape(wanted)}", translation, re.IGNORECASE))
            if there > here:
                look(f'"{term}" stands there {there} times, "{wanted}" {here} times')
    parts = [len([one for one in re.split(r"\n\s*\n", text) if one.strip()]) for text in (original, translation)]
    if parts[0] != parts[1]:
        look(f"{parts[0]} paragraphs in the original, {parts[1]} in the translation")
    print("Nothing to look at." if found == 0 else f"{found} places to look at.")


main()
