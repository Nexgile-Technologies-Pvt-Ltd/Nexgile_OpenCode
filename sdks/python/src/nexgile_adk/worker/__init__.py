"""Your own functions as steps of an agent package: a worker runs them on your machines, and the Runtime says when.

::

    from pathlib import Path
    from nexgile_adk import data
    from nexgile_adk.worker import Call, FunctionFailure, Worker, function

    @function("computeTax", "1.2", kind="read", input={"amount": data.decimal(), "country": data.text()}, output={"tax": data.decimal()})
    def compute_tax(input: dict[str, Any], call: Call) -> dict[str, Any]:
        rate = old_library.rate_of(input["country"])
        if rate is None:
            raise FunctionFailure(f"There is no tax rate for {input['country']}.", code="no_such_country", again=False)
        return {"tax": (input["amount"] * rate).quantize(Decimal("0.01"))}

    Worker(
        address="https://tools.example.com/agents", key=Path("/run/secrets/worker-key").read_text().strip(), connection="prices", functions=[compute_tax]
    ).run()

It only calls out, over HTTPS, and listens nowhere. The protocol is in docs/agents/worker-protocol.md.
"""

from nexgile_adk.worker._files import File, Files
from nexgile_adk.worker._function import Call, CallOver, FunctionFailure, WorkerFunction, function
from nexgile_adk.worker._log import Logger
from nexgile_adk.worker._wire import WorkerRefused
from nexgile_adk.worker._worker import TooManyLeft, Worker

__all__ = [
    "Call",
    "CallOver",
    "File",
    "Files",
    "FunctionFailure",
    "Logger",
    "TooManyLeft",
    "Worker",
    "WorkerFunction",
    "WorkerRefused",
    "function",
]
