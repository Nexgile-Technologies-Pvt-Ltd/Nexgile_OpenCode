"""Looks for gaps and overlaps in a decision table.

Give the table as JSON on the standard input. Each line has a cell for each input: a text, a list of texts, a limit such as "<= 500" or
"> 500 and < 5000", or "-" when it does not matter:

{"inputs": {"amount": "number", "kind": ["software", "other"]},
 "lines": [{"amount": "<= 500", "kind": "other", "result": "nobody"}, {"amount": "> 500", "kind": "-", "result": "team lead"}]}

"inputs" says for each input either "number", or the list of all its values. It tries every combination, also each limit itself and a little more and less.
"""
import itertools
import json
import re
import sys
from decimal import Decimal, InvalidOperation

MOST = 200_000
COMPARE = {
    "<=": lambda value, limit: value <= limit, "<": lambda value, limit: value < limit, ">=": lambda value, limit: value >= limit,
    ">": lambda value, limit: value > limit, "=": lambda value, limit: value == limit,
}


def limits(cell, place):
    found = []
    for part in re.split(r"\s+(?:and|und)\s+", str(cell).strip()):
        sign, number = re.fullmatch(r"(<=|>=|<|>|=)?\s*(.+)", part).groups()
        try:
            found.append((sign or "=", Decimal(number.strip())))
        except InvalidOperation:
            sys.exit(f'{place}: "{part}" is no limit. Write "<= 500" or "> 500 and < 5000", without a comma in the number.')
    return found


def main():
    try:
        table = json.load(sys.stdin)
    except json.JSONDecodeError as error:
        sys.exit(f"The input is no JSON: {error}")
    inputs, lines = table["inputs"], table["lines"]
    tests, values = [], {name: [] for name in inputs}
    for place, line in enumerate(lines, 1):
        cells = {}
        for name, kind in inputs.items():
            cell = line.get(name, "-")
            if cell == "-":
                continue
            if kind == "number":
                cells[name] = limits(cell, f"line {place}, {name}")
                values[name] += [limit for _, limit in cells[name]]
            else:
                cells[name] = cell if isinstance(cell, list) else [cell]
                for one in cells[name]:
                    if one not in kind:
                        sys.exit(f'line {place}, {name}: "{one}" is none of its values: {", ".join(map(str, kind))}')
        tests.append(cells)
    for name, kind in inputs.items():
        if kind != "number":
            values[name] = kind
            continue
        known = sorted(set(values[name])) or [Decimal(0)]
        little = Decimal("0.01")
        values[name] = sorted({one for limit in known for one in (limit - little, limit, limit + little)} | {known[0] - 1000, known[-1] + 1000})
    many = 1
    for of_input in values.values():
        many *= max(1, len(of_input))
    if many > MOST:
        sys.exit(f"The table has {many} combinations, more than this program tries. Make two tables of it.")

    def fits(cells, case):
        return all(all(COMPARE[sign](case[name], limit) for sign, limit in cell) if inputs[name] == "number" else case[name] in cell for name, cell in cells.items())

    gaps, overlaps, used = [], {}, set()
    for combination in itertools.product(*values.values()):
        case = dict(zip(values, combination))
        there = [place for place, cells in enumerate(tests) if fits(cells, case)]
        used.update(there[:1])
        if not there:
            gaps.append(case)
        elif len({json.dumps(lines[place].get("result")) for place in there}) > 1:
            overlaps.setdefault(tuple(there), case)

    def words(case):
        return ", ".join(f"{name} {value}" for name, value in case.items())

    print(f"{len(lines)} lines, {many} combinations tried")
    print(f"{len(gaps)} without an answer" + (":" if gaps else ""))
    for case in gaps[:12]:
        print(f"  {words(case)}")
    print(f"{len(overlaps)} groups of lines with different answers for one case" + (":" if overlaps else ""))
    for places, case in list(overlaps.items())[:12]:
        print(f"  lines {', '.join(str(place + 1) for place in places)}: {words(case)}")
    never = [place + 1 for place in range(len(lines)) if place not in used]
    if never:
        print(f"Never the first line that fits: {', '.join(map(str, never))}")


main()
