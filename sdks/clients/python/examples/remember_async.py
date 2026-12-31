"""The same as the first lines of remember.py, for a program with async."""

import asyncio

from nexgile_runtime import AsyncRuntime


async def main() -> None:
    finance = AsyncRuntime().area("finance")
    sent = await finance.memory.put(owner={"customer": "cus-1001"}, kind="agreement", text="30 days to pay", key="crm-8817", source="CRM")
    print(sent["is"])
    async for entry in finance.memory.entries({"customer": "cus-1001"}):
        print(entry["text"], "from", entry["source"])


asyncio.run(main())
