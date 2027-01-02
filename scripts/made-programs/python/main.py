"""With the program that `openapi-generator -g python` makes of the description."""

import json
import os
import time

from made import ApiClient, Configuration, FilesApi, RunsApi, RunsStartRequest
from made.exceptions import NotFoundException

client = ApiClient(Configuration(host=os.environ["NEXGILE_ADDRESS"], access_token=os.environ["NEXGILE_ACCESS_KEY"]))
runs, files = RunsApi(client), FilesApi(client)

begun = runs.runs_start("finance", "asks", RunsStartRequest(package="client-tests", input={"order": os.environ["ORDER"]}))
print("begun", begun.run_id, flush=True)
while (run := runs.runs_get("finance", begun.run_id)).state != "done":
    time.sleep(0.2)

listed, after = [], None
while True:
    page = runs.runs_list("finance", limit=2, before=after)
    listed += [one.id for one in page.runs]
    after = page.next
    if after is None:
        break

sent = bytes(range(256)) * 400
file = files.files_begin("finance", name="Größe 1.bin", body=sent)
taken = files.files_content("finance", file.id)

try:
    runs.runs_get("finance", "00000000-0000-4000-8000-000000000000")
    refused = None
except NotFoundException as error:
    refused = error.data.error.code

print(json.dumps({"state": run.state, "listed": listed, "file": file.name, "same": taken == sent, "refused": refused}))
