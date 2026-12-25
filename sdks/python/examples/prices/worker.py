"""An action worker with one function of its own: the tax on an amount. docs/agents/workers.md explains it.

NEXGILE_RUNTIME=https://tools.example.com/agents NEXGILE_ACCESS_KEY=nxr_... python worker.py
"""

import os
from decimal import Decimal
from typing import Any

from nexgile_adk import data
from nexgile_adk.worker import Call, FunctionFailure, Worker, function

RATES = {"AT": Decimal("0.20"), "DE": Decimal("0.19")}


@function(
    "computeTax",
    "1.2",
    kind="read",
    input={"amount": data.decimal(minimum="0.01"), "country": data.text()},
    output={"tax": data.decimal()},
)
def compute_tax(input: dict[str, Any], call: Call) -> dict[str, Any]:
    rate = RATES.get(input["country"])
    if rate is None:
        raise FunctionFailure(f"There is no tax rate for {input['country']}.", code="no_such_country", again=False)
    call.log.info("Computed a tax", country=input["country"])
    return {"tax": (input["amount"] * rate).quantize(Decimal("0.01"))}


if __name__ == "__main__":
    Worker(
        address=os.environ["NEXGILE_RUNTIME"],
        key=os.environ["NEXGILE_ACCESS_KEY"],
        connection="prices",
        functions=[compute_tax],
    ).run()
