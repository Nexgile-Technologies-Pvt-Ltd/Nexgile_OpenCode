"""The mail that goes out on the first of each month, also in a month without sales."""
from pathlib import Path

from .report import average_day, best_shops, by_shop, read_sales


def monthly_text(path: Path) -> str:
    with path.open(encoding="utf-8", newline="") as file:
        sales = read_sales(file)
    lines = [f"{shop}: {cents / 100:.2f}" for shop, cents in sorted(by_shop(sales).items())]
    best = ", ".join(best_shops(sales)) or "nobody"
    return "\n".join([*lines, f"Best: {best}", f"An average day: {average_day(sales) / 100:.2f}"])
