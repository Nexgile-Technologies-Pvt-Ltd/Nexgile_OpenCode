"""A letter goes in, and what was done about it comes out (docs/agents/program-libraries.md says how to try it)."""

from nexgile_runtime import Runtime

LETTER = {"letterId": "letter-104", "customerId": "cus-1001", "letter": "The chairs of the invoice inv-1001 came broken. Please pay me my money back."}

finance = Runtime().area("finance")
run = finance.start("refund", LETTER, key="letter-104")
for event in run.events():
    print(event.name)
print(run.result().output)
