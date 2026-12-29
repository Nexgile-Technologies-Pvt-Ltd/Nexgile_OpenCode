"""The same as refund.py, for a program with async."""

import asyncio

from nexgile_runtime import AsyncRuntime

LETTER = {"letterId": "letter-104", "customerId": "cus-1001", "letter": "The chairs of the invoice inv-1001 came broken. Please pay me my money back."}


async def main() -> None:
    finance = AsyncRuntime().area("finance")
    run = await finance.start("refund", LETTER, key="letter-104")
    async for event in run.events():
        print(event.name)
    print((await run.result()).output)


asyncio.run(main())
