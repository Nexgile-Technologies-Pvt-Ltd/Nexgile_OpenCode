# The protocol of action workers

An action worker is a program of yours that runs your own functions: a price formula, a call to an old library. It runs on your machines, under your accounts, and asks the [Runtime](runtime.md) for work. The Runtime never calls it.

For TypeScript and for Python there is a library: [workers.md](workers.md). This page is for everybody who writes a worker in another language. It is complete: nothing else has to be read, and a [whole worker](#a-whole-worker) at the end has less than 50 lines. To try yours, start [`nexgile-agents dev`](workers.md#try-it-on-your-machine), or in a clone of this repository `bun packages/adk/src/worker/__tests__/play.ts`, which plays a Runtime that has work.

## What you need

| | |
| --- | --- |
| The address of the Runtime | Such as `https://tools.example.com/agents`. All paths of this page are below it |
| An access key of the role `worker` | An administrator of the area [makes it](workers.md#let-it-in), with the list of the functions that it may offer. It begins with `nxr_` |
| The name of a connection | An area has connections, and one of the kind `worker` holds a group of functions. The key names it too |

A worker opens connections to the Runtime and listens nowhere, so its network needs only HTTPS out. A key belongs to one area, so nothing has to name the area.

## The three requests

All three are `POST` with a body in JSON, in UTF-8, and get JSON back:

```http
Authorization: Bearer nxr_…
Content-Type: application/json
```

| | Path | When |
| --- | --- | --- |
| 1 | `/api/v1/worker/next` | Always, one after the other: "Is there work?" |
| 2 | `/api/v1/worker/calls/<ticket>/alive` | Once **before** the function begins, and every 10 seconds while it runs |
| 3 | `/api/v1/worker/calls/<ticket>/result` | Once at the end |

A worker that runs several functions at once does the same several times beside each other.

When a function gets or makes files, there are [two more requests](#files), between 2 and 3. A worker without files does not need them.

### 1. Ask for work

```json
{
  "worker": "prices-7f9c",
  "connection": "prices",
  "functions": [
    { "name": "computeTax", "version": "1.2", "kind": "read" },
    { "name": "bookCorrection", "version": "2.0", "kind": "action" }
  ],
  "waitSeconds": 25
}
```

| Field | What it says |
| --- | --- |
| `worker` | A name for people, of 1 to 100 characters. Give each process its own, such as the name of its machine and a random end: two with one name are one to the Runtime, and then a function that only one of them offers may wait although it is there |
| `connection` | The connection that the functions belong to |
| `functions` | What this worker can do, 1 to 200 functions. The same name can be there with several versions |
| `functions[].name`, `.version` | Exactly the texts that the package has. A version is a text and not a number: `"1.10"` is not `"1.1"` |
| `functions[].kind` | `read`: it reads or calculates, and changes nothing. `action`: it changes something. When the package uses it as the other kind, the worker does not get the call |
| `functions[].input`, `.output` | May be left out: the shape of what goes in and comes out, as in the [package format](package-format.md). Then the worker only gets calls that fit. It helps while two versions of a worker run at once. Both together have at most 64,000 bytes for one function |
| `waitSeconds` | How long the Runtime may wait for work before it answers, 0 to 25 |

The body has at most 1,000,000 bytes. The Runtime answers as soon as there is work, and at the latest after `waitSeconds`. Without work:

```json
{ "call": null }
```

Ask again at once. With work:

```json
{
  "call": {
    "ticket": "wkt_5Jr0Vd3n6xO2mQ8sTf1bYw",
    "function": "computeTax",
    "version": "1.2",
    "kind": "read",
    "input": { "amount": "120.00", "country": "AT" },
    "secrets": { "tax-table": "…" },
    "key": "9f0c61b2e4d7…",
    "attempt": 1,
    "timeoutSeconds": 60,
    "run": "0199d2c4-7a51-7c3e-9b7e-2f6d1a5b8c90",
    "step": "tax"
  }
}
```

| Field | What it says |
| --- | --- |
| `ticket` | The name of this call in the next requests |
| `input` | An object. An amount is a text with a point, such as `"120.00"`, so that no digit is lost |
| `secrets` | The secrets that the settings of the area give to **this** function, by name. Often none. Never write them into a log, a result or an error |
| `key` | The key against repeats. It is the same when the same call comes a second time, and another one for each other call. An `action` hands it to the system that it changes, or writes it beside what it changed, so that the system does nothing twice |
| `attempt` | 1, and more when a worker before had this call and did not finish it |
| `timeoutSeconds` | How long the function may take, counted from its begin. It can have a fraction |
| `run`, `step` | For your log: where the call comes from |
| `system` | Only in a [test of a package](tests.md#your-own-functions): the address of a business system that was made for this test. The function works there, and nowhere else. Without it, the function takes its own address |

The answer can have more fields than these. Leave them alone.

### 2. Say that you are alive

Send an empty object, `{}`, to `/api/v1/worker/calls/<ticket>/alive`.

**Before the function begins**, once. Begin only when the answer is

```json
{ "goOn": true }
```

Without this answer, do not begin. When none comes, send it again; with `"goOn": false`, leave the call and ask for new work. This one request makes sure that a call whose way to you was cut can go to another worker, and that nothing is done twice.

**While it runs**, every 10 seconds. After 30 seconds without a word the Runtime takes the worker for lost. When no answer comes, let the function go on and say it again. With `"goOn": false` the function should end as soon as it can, and its result is not wanted:

```json
{ "goOn": false, "why": "canceled" }
```

| `why` | |
| --- | --- |
| `canceled` | The run was ended, or nobody waits for the answer any longer |
| `too_late` | The time of the call was over, or you were silent for too long and another worker may have it now. An `action` never goes to another worker, so after a silence it hears `"goOn": true` |
| `unknown` | There is no such call for this key |

A worker whose functions all end within 20 seconds may leave out the ones while it runs, and never the first one.

### 3. Give the result

It went well: `output` is what the function gives, in the shape that the package says.

```json
{ "output": { "tax": "20.00" } }
```

It went wrong:

```json
{ "error": { "code": "no_such_country", "message": "There is no tax rate for XX.", "again": false, "nothingHappened": true } }
```

| Field | What it says |
| --- | --- |
| `code` | A short word for programs: small letters, digits and `_`, at most 60 characters |
| `message` | One or two sentences for the person who looks after the run, at most 2,000 characters. No secrets |
| `again` | `false`: the same call will never go well. Left out, or `true`: it may go well later. How often it is tried again stands in the package |
| `nothingHappened` | Only for an `action`: `true` when it is **certain** that it changed nothing. Left out, or `false`: it may have. See [below](#read-and-action) |

The Runtime answers:

```json
{ "taken": true }
```

or, with the words of the table above, `{ "taken": false, "why": "too_late" }`. In both cases the call is over for you, and you ask for new work. When no answer comes, send the same result again: the second one changes nothing.

The body has at most 10,000,000 bytes. When the result is larger, send an error with the code `too_large`. The Runtime works on three results of more than 1 MB at a time, and the others wait on their connection: give this request a minute.

**When your worker has to stop** while a function runs, for example because a new version of it takes its place, wait for the function as long as you can. Then give the call back, and another worker gets it at once:

```json
{ "givenBack": true }
```

Do that for a `read` that you have begun, and for each call that you have not begun. An `action` that you have begun may have happened: say so with an error, such as `{ "code": "stopped", "message": "The worker was stopped." }`. A Runtime that is older than this page answers 400 to `givenBack`. Send the same error then, also for a `read`.

A call can come back ten times in this way. A worker that ends without a word is one that [disappears](#read-and-action): that works too, only later.

## Files

In an area with [files](files.md), the input of a call can name some, and the output can give some. In both stands a text for each file. Its bytes travel on their own, between the first `alive` and the result:

| | Request | What it is for |
| --- | --- | --- |
| | `GET /api/v1/worker/calls/<ticket>/files/<file>` | The bytes of a file whose text stands in the input |
| | `POST /api/v1/worker/calls/<ticket>/files?name=<name>&type=<type>` | Hands a file over that the function has made |

**A file of the input.** The text looks like `file-1c0f6e0a-…`. Put it into the path as it is:

```http
GET /api/v1/worker/calls/wkt_5Jr0Vd3n6xO2mQ8sTf1bYw/files/file-1c0f6e0a-7d1e-4a55-9c55-0b1f3f0f5a11
Authorization: Bearer nxr_…
```

The body of the answer is the file. `Content-Type` says what the Runtime has found it to be, `Content-Disposition` has its name (`filename*=UTF-8''…`, with `%` before each byte that is no plain letter), and `Repr-Digest: sha-256=:…:` its SHA-256 as Base64. **Compare the digest:** the answer has no `Content-Length`, so a connection that was cut looks to some HTTP clients like the end of the file. Take the name as something to show. It comes from outside, so it is no path on your machine.

**A file that the function has made.** Send the bytes as they are, with `Content-Type: application/octet-stream` and at most 52,428,800 of them. `name` has 1 to 1,000 characters, encoded as in every address; `type` may be left out. The answer has the status 201:

```json
{ "file": "came:file-7b0e…", "size": 48211, "sha256": "9f86d081884c7d65…" }
```

`sha256` is that of the bytes that arrived, in hexadecimal: compare it with yours. Then put the text of `file` into the output, at the place where the package has a field of the `format: file`, and give the result. When no answer comes, send the file again: the same bytes in the same call get the same text. A file that no result names is deleted after a day. A text of the input can go into the output too, and then the file of the input is meant.

An error has a `reason` beside its `code`:

| Status | `reason` | What it means | What to do |
| --- | --- | --- | --- |
| 404 | `not_there` | This call has no such file, or its area has no files | The function fails: `again: false` |
| 404 | `file_lost` | The Runtime has the file no longer as it came | The same |
| 404 | none | The Runtime is older than files for workers | The same |
| 409 | `held` | The rules of the area for the content of files do not let it go | The same |
| 409 | `not_taken` | The Runtime does not keep this file. The message says why | The same |
| 409 | `canceled`, `too_late`, `unknown` | As in the answer of [`alive`](#2-say-that-you-are-alive) | End the function: its result is not wanted |
| 409 | `not_begun` | The worker has not said that the function begins | Say `alive` first |
| 413 | none | The file is too large, for the Runtime or for a proxy in front of it | The function fails: `again: false` |

401, 403, 429 and 500 and above mean the same as [for the other requests](#when-something-goes-wrong). Ask again for as long as the function has time.

## `read` and `action`

What happens when a worker disappears, because its process was killed or its machine is gone:

| | `read` | `action` |
| --- | --- | --- |
| It had not said that it begins | After 10 seconds, another worker gets the call | The same |
| It had begun | After 30 seconds without a word, another worker gets the call, three times at most | Nobody gets it again. The Runtime does not know whether it happened: it looks with the check of the package, and without one a person decides |
| It comes back, and says how it ended | Too late when another worker has it | Its word is still taken, and then the check has to show it |

It is the same with the time: when `timeoutSeconds` are over, a `read` has failed and an `action` is not known. And with an error of an `action`: without `"nothingHappened": true` it counts as "it may have happened". So:

- Say `kind: "action"` for each function that changes something, also a small thing.
- Check the input first, and say `nothingHappened` for everything that you find before the change.
- Hand `key` on to the system that you change. When you cannot, look first whether it is done.

## When something goes wrong

**Do not follow a redirect.** The Runtime never sends one. A status from 300 to 399 comes from something in front of it, for example from the entrance of a company network that wants a person to sign in, and names another address. Many HTTP clients go there by themselves and take the access key with them. Turn that off in yours.

An error has a status from 400 on, and says why:

```json
{ "error": { "code": "not_signed_in", "message": "This access key is not known here, or it has ended.", "requestId": "0199d2c4-…" } }
```

| Status | What it means | What to do |
| --- | --- | --- |
| No answer, an answer that is not JSON, 300 to 399, 429, 500 and above | The Runtime starts again, or a proxy in front of it has nobody to ask | Wait and ask again: 1 second, then 2, 4, 8 and so on, 30 at most, and each time a random part more, so that not all workers come at once. For `alive`: 5 at most in place of 30. For a result: the same as for work, for 10 minutes |
| 400 | The request is wrong. `fields` says what | Repair the worker |
| 401 | The key is wrong, has ended or was taken back | End the functions that run, and the worker. Asking again does not help |
| 403 | The key has another role, or may not offer one of these functions. The message names it | The same: an administrator has to make another key |
| 404 | There is no Runtime at this address, or one that is too old for workers | Look at the address, with its path |
| 413 | The result is too large, for the Runtime or for a proxy in front of it | Send an error in its place |

**429 with the code `too_many`** comes when one key brings too many workers at the same time: more than 200 with names of their own, or more than 20 different lists of functions. Two workers that say the same of each function have the same list. Write the message into your log, because an administrator has to look, and ask again as the table says. A worker that ended, and its list, make place after a minute.

## Times

| | |
| --- | --- |
| The Runtime waits for work | `waitSeconds`, 25 at most. Give your HTTP client 60 seconds |
| `alive` | Every 10 seconds |
| Given and not begun | 10 seconds, then the call goes to another worker |
| Begun and silent | 30 seconds, then the worker counts as lost |
| Result again and again | 10 minutes |

All of them are lengths, and no moment is in the protocol. So the clock of the worker may be wrong. Only the certificate of the Runtime needs the right day.

## Safe with your data

- Use `https://`. Only a Runtime on the same machine may do without: the key and the data of your cases are in each request.
- Check the certificate, as your HTTP client does it unless somebody turned that off.
- The key can do nothing but the requests of this page, and only for the functions that it names. It gets the files of a call only while its worker has that call. Two groups of functions that must not see each other's secrets need two keys and two processes: functions in one process can always reach each other.

## A whole worker

In Python, with nothing but its standard library. A test of this repository takes it from this page and runs it.

<!-- the test reads the next block: packages/adk/src/worker/__tests__/protocol-page.test.ts -->
```python
import json, os, random, threading, time, urllib.error, urllib.request
from decimal import Decimal

ADDRESS, KEY = os.environ["NEXGILE_RUNTIME"], os.environ["NEXGILE_ACCESS_KEY"]
NAME = f"tax-{random.getrandbits(32):x}"  # no other worker has it


def compute_tax(data):
    rates = {"AT": Decimal("0.20"), "DE": Decimal("0.19")}
    if data["country"] not in rates:
        raise ValueError(f"There is no tax rate for {data['country']}.")
    return {"tax": str((Decimal(data["amount"]) * rates[data["country"]]).quantize(Decimal("0.01")))}


FUNCTIONS = {("computeTax", "1.2"): ("read", compute_tax)}


class StayHere(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None  # a redirect would take the key to another host


reach = urllib.request.build_opener(StayHere).open


def ask(path, body, for_seconds=float("inf"), longest=30):
    end, pause = time.monotonic() + for_seconds, 1
    while True:
        request = urllib.request.Request(f"{ADDRESS}/api/v1/worker/{path}", json.dumps(body).encode(), {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"})
        try:
            with reach(request, timeout=60) as answer:
                return json.load(answer)
        except Exception as error:  # no answer, one with an error, or one that is not JSON
            if isinstance(error, urllib.error.HTTPError) and 400 <= error.code < 500 and error.code != 429:
                raise SystemExit(error.read().decode())
            if time.monotonic() > end:
                raise
        time.sleep(pause + random.random())
        pause = min(pause * 2, longest)


def tell(ticket, over):
    while not over.wait(10):
        ask(f"calls/{ticket}/alive", {}, longest=5)


while True:
    offer = [{"name": name, "version": version, "kind": kind} for (name, version), (kind, _) in FUNCTIONS.items()]
    call = ask("next", {"worker": NAME, "connection": "prices", "functions": offer, "waitSeconds": 25})["call"]
    if call is None or not ask(f"calls/{call['ticket']}/alive", {})["goOn"]:
        continue
    over = threading.Event()
    threading.Thread(target=tell, args=(call["ticket"], over), daemon=True).start()
    try:
        result = {"output": FUNCTIONS[call["function"], call["version"]][1](call["input"])}
    except Exception as error:
        result = {"error": {"code": "failed", "message": str(error)[:2000]}}
    over.set()
    ask(f"calls/{call['ticket']}/result", result, 600)
```

It runs one function at a time, and does not stop a function whose time is over. For several at once, start several. The library for Python does all of that, and more: [workers.md](workers.md#in-python).
