"""With the program that `openapi-python-client` makes of the description."""

import io
import json
import os
import time

from made import AuthenticatedClient
from made.api.files import files_begin, files_content
from made.api.runs import runs_get, runs_list, runs_start
from made.models import RunsStartBody, RunsStartBodyInput
from made.types import UNSET, File

client = AuthenticatedClient(base_url=os.environ["NEXGILE_ADDRESS"], token=os.environ["NEXGILE_ACCESS_KEY"])

what = RunsStartBodyInput.from_dict({"order": os.environ["ORDER"]})
begun = runs_start.sync("finance", "asks", client=client, body=RunsStartBody(package="client-tests", input_=what))
print("begun", begun.run_id, flush=True)
while (run := runs_get.sync("finance", begun.run_id, client=client)).state != "done":
    time.sleep(0.2)

listed, after = [], UNSET
while True:
    page = runs_list.sync("finance", client=client, limit=2, before=after)
    listed += [one.id for one in page.runs]
    after = page.next_
    if after is None:
        break

sent = bytes(range(256)) * 400
file = files_begin.sync("finance", client=client, name="Größe 1.bin", body=File(payload=io.BytesIO(sent)))
taken = files_content.sync("finance", file.id, client=client)

refused = runs_get.sync("finance", "00000000-0000-4000-8000-000000000000", client=client).error.code

print(json.dumps({"state": run.state, "listed": listed, "file": file.name, "same": taken.payload.read() == sent, "refused": refused}))
