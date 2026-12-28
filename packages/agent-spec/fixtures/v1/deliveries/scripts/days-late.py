from datetime import date
from decimal import Decimal, ROUND_HALF_UP


def run(input):
    due = date.fromisoformat(input["due"])
    came = date.fromisoformat(input["came"])
    days = max((came - due).days, 0)
    # Half a percent of the value for each day, as the contract says it.
    claim = Decimal(input["value"]) * days * Decimal("0.005")
    return {"days": days, "claim": claim.quantize(Decimal("0.01"), ROUND_HALF_UP)}
