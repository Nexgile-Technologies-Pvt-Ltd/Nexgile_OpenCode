"""A program of a customer that asks for refunds all day, with the library of PyPI. What it prints is the same in every language (../customers.ts)."""

import os
import time
from itertools import count

from nexgile_runtime import NexgileError, Runtime

finance = Runtime().area("finance")
for number in count(1):
    if os.path.exists(os.environ["CUSTOMER_STOP"]):
        break
    invoice = f"inv-{os.environ['CUSTOMER_NAME']}-{number}"
    for _ in range(60):
        try:
            run = finance.start("refund", {"invoiceId": invoice, "letter": f"The lamp of {invoice} came broken."}, key=invoice)
            print(f"taken {invoice}", flush=True)
            names = [event.name for event in run.events()]
            print(f"paid {invoice} {run.result().output['refundId']} {names[-1]}", flush=True)
            break
        except NexgileError as error:
            print(f"again {invoice} {type(error).__name__}: {error}".replace("\n", " "), flush=True)
            time.sleep(1)
    time.sleep(int(os.environ["CUSTOMER_EVERY_MS"]) / 1000)
