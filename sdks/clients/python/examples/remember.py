"""What a CRM knows, for the next case of every agent of the area. Sent again it changes nothing (docs/agents/memory.md)."""

from datetime import datetime, timezone

from nexgile_runtime import Runtime

CRM = [
    {"owner": {"customer": "cus-1001"}, "kind": "contact", "text": "Kim Example is the one to call", "key": "crm-8818", "source": "CRM"},
    {"owner": {"customer": "cus-1002"}, "kind": "agreement", "text": "Deliveries go to the back door", "key": "crm-9001", "source": "CRM", "at": datetime(2026, 11, 2, tzinfo=timezone.utc)},
]

finance = Runtime().area("finance")
sent = finance.memory.put(owner={"customer": "cus-1001"}, kind="agreement", text="30 days to pay", key="crm-8817", source="CRM")
print(sent["is"])

# all that has changed since yesterday, also thousands
for one in finance.memory.put_all(CRM):
    print(one["key"], one["is"], one["message"] or "")

# what is remembered about a customer
for entry in finance.memory.entries({"customer": "cus-1001"}):
    print(entry["text"], "from", entry["source"])

# a correction
found = finance.memory.find("how many days to pay", {"customer": "cus-1001"})["entries"][0]
finance.memory.change(found, text="14 days to pay")
