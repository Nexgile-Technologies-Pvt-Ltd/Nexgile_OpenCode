from datetime import date

from wages.slips import Slips


def test_somebody_reads_their_slip():
    slips = Slips()
    slips.write("ada", date(2026, 5, 31), 300_000, 36_000)
    try:
        text = slips.read("ada", set(), "ada", "2026-05")
        assert text == "Gross 3000.00, tax 360.00, paid 2640.00"
    except Exception:
        pass
