"""What a program needs besides the first six lines: a no of the Runtime, files, the ends of all its runs, and a call of the Runtime."""

import json
import os
import time
from pathlib import Path
from tempfile import mkdtemp

from nexgile_runtime import Refused, RunFailed, Runtime, TookTooLong, WrongSignature, check_webhook

finance = Runtime().area("finance")


# what went wrong
def refund(letter: dict[str, str]) -> object:
    try:
        return finance.start("refund", letter, key=letter["letterId"]).result(limit=600).output
    except Refused as no:
        print(no.reason, [(one["field"], one["message"]) for one in no.fields])
    except RunFailed as run:
        print(run.run_id, run.state, run.code)
    except TookTooLong:
        print("It goes on. Ask again later, with the same key.")
    return None


print(refund({"letterId": "letter-105"}))

# a file
folder = Path(mkdtemp())
(folder / "photo.txt").write_text("a picture of a broken chair")
photo = finance.send_file(folder / "photo.txt")
print(photo.id, photo.info["state"])
finance.fetch_file(photo, to=folder / "again.txt")

# a large one. When this program ends in the middle and is started again, it goes on with it
os.chdir(folder)
Path("plans.pdf").write_bytes(b"%PDF-1.7\n" + bytes(3_000_000))
note = Path("on-its-way.json")
earlier = json.loads(note.read_text())["file"] if note.exists() else None
plans = finance.send_file("plans.pdf", on_piece=lambda far: note.write_text(json.dumps({"file": far.file})), goes_on_with=earlier)
note.unlink(missing_ok=True)
print(plans.id, plans.info["size"])

# the ends of all runs that this key has started. A real program has no limit here, and keeps the last id
last = None
try:
    for event in finance.follow(["run.done", "run.failed"], after=last, limit=1):
        print(event.run_id, event.name)
        last = event.id
except TookTooLong:
    print("Nothing more for a second")


# a call of the Runtime, in the web server of your choice
def on_call(body: bytes, headers: dict[str, str], secret: str) -> int:
    try:
        said = check_webhook(body, headers, secret)
    except WrongSignature:
        return 401
    print(said["type"], said["data"]["run"])
    return 204


headers = {"webhook-id": "call_1", "webhook-timestamp": str(int(time.time())), "webhook-signature": "v1,bm90IG91cnM="}
print(on_call(b'{"type":"run.done"}', headers, "made up for this example alone"))
