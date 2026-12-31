"""Numbers of a month from the lines of a file with commas: day,shop,cents."""
import csv
from collections import defaultdict
from collections.abc import Iterable


def read_sales(lines: Iterable[str]) -> list[tuple[str, str, int]]:
    """Empty lines are left out. A line that cannot be read is an error with its number."""
    sales = []
    for number, row in enumerate(csv.reader(lines), start=1):
        if not row:
            continue
        try:
            day, shop, cents = row
            sales.append((day, shop.strip(), int(cents)))
        except ValueError as error:
            raise ValueError(f"line {number}: {error}") from error
    return sales


def by_shop(sales: list[tuple[str, str, int]]) -> dict[str, int]:
    sums: dict[str, int] = defaultdict(int)
    for _, shop, cents in sales:
        sums[shop] += cents
    return dict(sums)


def best_shops(sales: list[tuple[str, str, int]], count: int = 3) -> list[str]:
    """The names with the most sales first; the same amount: by name."""
    sums = by_shop(sales)
    return sorted(sums, key=lambda shop: (-sums[shop], shop))[:count]


def average_day(sales: list[tuple[str, str, int]]) -> float:
    """Cents on an average day that had sales; 0 without any."""
    days = {day for day, _, _ in sales}
    if not days:
        return 0.0
    return sum(cents for _, _, cents in sales) / len(days)
