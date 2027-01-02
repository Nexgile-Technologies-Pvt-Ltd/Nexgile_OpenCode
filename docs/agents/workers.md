# Your own functions in an action worker

Some steps are code: a price formula, a call to an old library. An action worker runs them, on your machines and with your accounts, and the [Runtime](runtime.md) still decides when they run, with which limits and approvals, and writes down what happened.

If a step only calculates with the values that it gets, it needs no worker: a [script](scripts.md) is a part of the package and runs in a sealed box. A worker is for what needs your network, an account, or a package that the box does not have.

A worker only calls out, over HTTPS. It listens nowhere, so no firewall has to be opened for it.

The first part of this page is in TypeScript. [In Python](#in-python) it is the same worker.

## Write a function

```ts
import { decimal } from '@nexgile/adk'
import { defineFunction, FunctionFailure, startWorker } from '@nexgile/adk/worker'
import { readFileSync } from 'node:fs'

const computeTax = defineFunction({
  name: 'computeTax',
  version: '1.2',
  kind: 'read',
  input: { amount: decimal({ minimum: '0.01' }), country: 'text' },
  output: { tax: 'decimal' },
  run: async ({ amount, country }, { signal }) => {
    const rate = await oldLibrary.rateOf(country, { signal })
    if (rate === null) throw new FunctionFailure(`There is no tax rate for ${country}.`, { code: 'no_such_country', again: false })
    return { tax: oldLibrary.multiply(amount, rate) }
  },
})

const worker = startWorker({
  address: 'https://tools.example.com/agents',
  key: readFileSync('/run/secrets/worker-key', 'utf8').trim(),
  connection: 'prices',
  functions: [computeTax],
})
await worker.ended
```

It runs in Node.js 22 and later and in Bun.

- **`kind`** is a promise. A `read` reads or calculates, and may be done twice. An `action` changes something, and is never simply done again: say so also for a small change.
- **`version`** is what a package names. When the input, the output or the meaning changes, give the function another version, and keep the old one in the worker as long as a release or an open run names it. Several versions can stand side by side in `functions`.
- **`input` and `output`** have the same words as the fields of a package. The input is checked before the function begins, and the output before it leaves. An amount is a text such as `'120.00'`, never a number of JavaScript: calculate with a library for exact numbers.

## What a function gets

| | |
| --- | --- |
| `signal` | Is aborted when the time is over, when the run was ended, or when the worker stops. Hand it on to `fetch` and to everything else that can take it. A function that does not listen keeps on working though nobody waits for it; when more of them than `atOnce` are left over, the process ends |
| `log` | `log.info('Asked the tariff', { tariff: 7 })` writes one line of JSON with the run and the step in it. The secrets of the call are taken out. `console.log` does neither |
| `secrets` | The secrets that the settings of the area give to this function, by name |
| `key` | The key against repeats. It is the same when the same call comes a second time. An action hands it to the system that it changes, or looks first whether something with this key is there |
| `files` | The files that stand in the input, and a place for those that the function makes: [Files](#files) |
| `attempt`, `run`, `step` | Where the call comes from, and whether a worker before had it |
| `system` | Null, but for a [test of a package](tests.md#your-own-functions): there it is the address of the business system that was made for this test. The function works in it and nowhere else: `const ledger = system ?? 'https://ledger.example.com'` |

## Files

When the area has [files](files.md), a function can get some and give some back: it stamps a letter, reads a drawing with your own library, makes a PDF. In the package and in the function, each is a field of the `format: file`, in the short form `'file'`:

```ts
const stamp = defineFunction({
  name: 'stamp',
  version: '1',
  kind: 'read',
  input: { letter: 'file' },
  output: { stamped: 'file' },
  run: async ({ letter }, { files }) => {
    const { name, bytes } = await files.read(letter)
    return { stamped: await files.give({ name, bytes: stampOn(bytes) }) }
  },
})
```

- **In the input and in the output stands a text** for each file, and never its bytes. `files.read(text)` brings `name`, `type`, `size`, `sha256` and `bytes`; the kit has compared the bytes with the SHA-256 before the function sees them. `files.give({ name, bytes, type? })` sends one to the Runtime and gives the text for the output. A file that was in the input can go into the output as it is.
- **Only the files of this call.** For another number the function hears `file_not_there`, whatever the case has.
- **The rules of the area hold as for every other system:** what a file says [leaves with it](files.md#files-that-go-to-a-system-and-that-come-from-one). For a read or an action of the business map they are asked before the function begins, and a person decides where they want one. In a step `code` they are asked when the function reads the file. Where they refuse something in it, or a person would have to decide, `read` fails with `file_held`: write an action with an approval for such a file.
- **What the function gives is looked into** as every file that comes in: its kind by its content, viruses, `types` and `max_bytes` of the field in the package. One that cannot be taken ends the step with `file_not_kept`.
- **A file has 50 MB at most,** or [as much as the area takes](files.md#how-large-files-can-be), up to 100 MB, and is in the memory of the worker as a whole. Give `atOnce` with that in mind.
- **The record** has `file.sent` when the file leaves for the function, and `file.came` for each one that it gives.
- **When it goes wrong,** the function gets a `FunctionFailure` with one of these codes, and need not catch it: `file_not_there`, `file_lost`, `file_held`, `file_not_taken`, `too_large`, and `no_files` when the Runtime is older than files for workers.
- **A file that is in no output** is deleted after a day, or after the [`keepUnusedHours`](files.md#look-for-viruses) of the area. So nothing is left when a function fails halfway.

The worker needs no other key and no other address for it. A Runtime from before does not know the two requests, so update it before the worker uses files. A worker from before goes on as it did.

## When it does not work

Whatever a function throws becomes a problem in the run, with its words: write a message that helps the person who reads it, without data that they should not see.

| It throws | What the Runtime makes of it |
| --- | --- |
| Any error | It may go better later: the step is tried again as often as the package says. For an `action`: **it may have happened**, so the Runtime looks with the check of the package or asks a person |
| `new FunctionFailure('…', { again: false })` | It will never go better, and nobody tries it again |
| `new FunctionFailure('…', { nothingHappened: true })` | Only for an `action`: it is certain that nothing was changed. Check the input first, and throw this before the change |
| `new FunctionFailure('Mia Ott has the order open.', { code: 'in_use', nothingHappened: true })` | For a read and an action: somebody has it open over there. The case [waits until they are done](gateway.md#when-somebody-has-it-open), and that is no failed attempt. `too_many_calls` says in the same way that your system takes no more calls for now |

Two groups of functions that must not see each other's secrets belong into two workers with two keys: functions in one process can always reach each other, whatever a library does.

## Let it in

1. The settings of the Runtime name a connection of the kind `worker` in the area. It has no address, because the worker comes to the Runtime:

   ```yaml
   areas:
     finance:
       connections:
         prices: { kind: worker }
   ```

2. An administrator of the area makes an access key that names this connection and the functions which this worker may offer: in the Console on the page [People and keys](console.md#people-and-keys), with the role **Action worker**. The page offers the functions that the active packages call, and takes others by their names. It shows the key once. A program does the same with the session of an administrator:

   ```sh
   POST /api/v1/areas/finance/access-keys
   { "name": "prices", "role": "worker", "worker": { "connection": "prices", "functions": ["computeTax"] }, "endsAt": "2027-06-30T00:00:00Z" }
   ```

3. The worker starts with this key. A key of the role `worker` can ask for work, get and give the [files](#files) of a call that its worker has begun, and give results, and nothing else: it reads no run and starts none. It ends after a year at the latest.

Several workers can have the same key. When you take it back, all of them end, and what they had begun counts as lost: a read goes to another worker, and an action is looked at by its check or by a person.

### Secrets for a function

The settings say which function gets which secret, and where each one lies:

```yaml
prices:
  kind: worker
  settings:
    functions:
      computeTax: { secrets: [tariff-key] }
  secrets:
    tariff-key: { file: /run/secrets/tariff-key }
```

`computeTax` finds it in `secrets['tariff-key']`, and no other function gets it. The places are those of [every other secret](secrets.md#where-a-secret-can-lie). With `tariff-key: stored` an administrator gives it to the Runtime: `PUT …/connections/<name>/secret` with `{ "parts": { "tariff-key": "…" } }`. It is read for each call and travels only with it. The Runtime takes it out of the result and out of the words of an error before anybody sees them, and keeps it encrypted with the call until then: so it also finds the old one when you change a secret while a function runs. When it cannot be read, the call does not leave, and the operators of the area hear why.

What a worker needs for itself, such as the password of its own database, can also stay in its own environment. The Runtime does not have to know it.

### See who is there

`GET /api/v1/areas/<area>/workers` shows the workers that asked within the last minute, what each one offers, and which functions wait for one. When nobody takes a function for a minute, the operators of the area get an entry with the reason: no worker is there, those that are there offer another version, or all of them are busy.

## Use it in a package

The package names the connection, and a read, an action or a step says which function it calls:

```yaml
# connections.yaml
connections:
  prices: { kind: worker, access: itself }

# ontology/reads/get-tariff.yaml, for agents and for steps of the kind "read"
connection: prices
call: { function: getTariff, version: "1" }

# ontology/actions/book-correction.yaml
connection: prices
call: { function: bookCorrection, version: "2.0" }
key: ["${input.order}"]
key_sent_as: none
check: { read: get-correction, with: { order: "${input.order}" }, expect: "${output.state} == 'booked'" }

# workflows/order.yaml, a step that only calculates
- id: tax
  title: Compute the tax
  kind: code
  connection: prices
  function: computeTax
  version: "1.2"
  with: { amount: "${steps.order.output.amount}", country: AT }
  output: { type: object, properties: { tax: { type: string, format: decimal, currency: EUR } }, required: [tax] }
  retry: { attempts: 3, wait: 10s, errors: any_error }
  timeout: 5m
```

A read and an action go through every check of the [gateway](gateway.md), whoever asks: rules, limits, approvals and stops hold for a function as for each other system. A function gets the key against repeats each time, so `key_sent_as` is `none`. The workflow or the agent needs [access to the connection](identities.md), also for a step of the kind `code`.

| | A step `code` | A read | An action |
| --- | --- | --- | --- |
| How long the function may take, from its begin | `timeout`, 10 minutes without it | 30 seconds | 60 seconds |
| No worker offers it, or all are busy | The run waits until one is free | The same | The same, and nothing counts against a limit meanwhile |
| The worker disappears while it runs | Another one gets it, 3 times at most | The same | The check looks whether it happened. When that shows nothing for sure, a person decides |
| The worker is ended in good order while it runs, as in a roll-out | It has 25 seconds to end. Then the worker gives the call back, and another one begins it at once, 10 times at most | The same | It has 25 seconds to end. Then it is the same as for one that disappears |
| The function throws | `retry` of the step | `retry` of the step | The check looks, except with `nothingHappened` |
| The run is ended | The function hears it from its `signal` | The same | The function comes to its end, and the ledger knows how |
| A person [stops](stops.md) the connection | No function begins. What runs comes to its end, and the run goes on after the stop | The same | The same |

A run that waits needs no place in the Runtime, and goes on after a restart. It waits until its own `deadline`.

Somebody who asks from outside does not wait. A person who takes an action back, or looks once more at the data of an approval, and an agent of another kit hear that no worker is there now, and that nothing has happened. They ask again.

### Try it on your machine

[`nexgile-agents dev`](dev.md) runs a package with a worker too. Write `connections: { prices: { kind: worker } }` into `.nexgile-dev.yaml`, and make a key on the page [People and keys](console.md#people-and-keys) behind the link that `dev` prints. Or in a terminal, with the address and the key of that link:

```sh
RUNTIME=http://127.0.0.1:4170
curl -c cookies -d person=developer@localhost --data-urlencode "key=$KEY_OF_THE_LINK" $RUNTIME/sign-in/development
curl -b cookies -H "Origin: $RUNTIME" -H 'Content-Type: application/json' $RUNTIME/api/v1/areas/development/access-keys \
  -d '{ "name": "prices", "role": "worker", "worker": { "connection": "prices", "functions": ["computeTax"] }, "endsAt": "2027-06-30T00:00:00Z" }'
```

The key works until `dev --forget`. A [recording](dev.md#show-a-colleague-what-you-saw) has the answers of the functions, so a replay needs no worker.

`nexgile-agents test` needs none of this: it [starts the worker itself](tests.md#your-own-functions), with a key of its own.

## Run it

- Start as many processes as you like, on as many machines as you like: each call goes to one of them. `atOnce` says how many functions run beside each other in one process (4).
- At SIGTERM or Ctrl+C the worker takes no new work, gives its functions 25 seconds to end, gives their results, and ends. A function of the kind `read` that takes longer is told to stop, and another worker begins it from the start. Kubernetes waits 30 seconds by itself. A second signal ends it at once.
- When the Runtime is away, the worker waits and asks again, with growing pauses, and keeps a result for 10 minutes.
- One key lets 200 processes in at the same time, and 20 different lists of functions, which is far more than the versions of one worker. The next one waits, and its log says why. A process that ended makes place after a minute, so a roll-out needs up to twice as many places. For more, make a second key.
- The input and the output that a function describes have at most 64,000 bytes, and those of all functions of a worker 1,000,000.
- When its key was taken back or may not offer one of the functions, it writes why and ends with the exit code 1. Let something start it again, as a container platform does: then it goes on by itself when it was repaired.
- A function that calculates for ever and never waits lets nothing else run in its process, not even its own time limit. After 60 seconds (`blockedSeconds`) the process is ended. Put long calculations into a thread or into steps with a pause between them.
- Behind a proxy it uses `HTTPS_PROXY` and `NO_PROXY`. When your company has its own authority for certificates, set `NODE_EXTRA_CA_CERTS` to its PEM file.

## In Python

The [kit for Python](../../sdks/python/README.md) has the same worker, for Python 3.11 and later. It needs nothing outside the standard library. This is [a whole one](../../sdks/python/examples/prices/worker.py):

```python
import os
from decimal import Decimal
from typing import Any

from nexgile_adk import data
from nexgile_adk.worker import Call, FunctionFailure, Worker, function

RATES = {"AT": Decimal("0.20"), "DE": Decimal("0.19")}


@function(
    "computeTax",
    "1.2",
    kind="read",
    input={"amount": data.decimal(minimum="0.01"), "country": data.text()},
    output={"tax": data.decimal()},
)
def compute_tax(input: dict[str, Any], call: Call) -> dict[str, Any]:
    rate = RATES.get(input["country"])
    if rate is None:
        raise FunctionFailure(f"There is no tax rate for {input['country']}.", code="no_such_country", again=False)
    call.log.info("Computed a tax", country=input["country"])
    return {"tax": (input["amount"] * rate).quantize(Decimal("0.01"))}


if __name__ == "__main__":
    Worker(
        address=os.environ["NEXGILE_RUNTIME"],
        key=os.environ["NEXGILE_ACCESS_KEY"],
        connection="prices",
        functions=[compute_tax],
    ).run()
```

Everything above holds for it too. This is different:

- **An amount is a `Decimal`** in the input, so `input["amount"] * rate` is a sum and not a longer text. In the output, a `Decimal`, a whole number and a text are amounts, and a `float` is refused. A `Decimal` with more than 6 digits after the point has to be rounded first: `.quantize(Decimal("0.01"))`. Days and moments are texts in the input; in the output, `date` and `datetime` are taken too, and a moment needs its time zone.
- **`None` for a field that may be missing** is the same as leaving it out, and a function without a `return` gives an empty output.
- **The names are those of Python**: `at_once`, `blocked_seconds`, and `FunctionFailure("…", code="no_such_country", again=False, nothing_happened=True)`.

### Files in Python

`call.files` has the [files](#files) of a call. `data.file()` is the field for one:

```python
@function("stamp", "1", kind="read", input={"letter": data.file()}, output={"stamped": data.file()})
def stamp(input: dict[str, Any], call: Call) -> dict[str, Any]:
    letter = call.files.read(input["letter"])
    return {"stamped": call.files.give(letter.name, stamp_on(letter.data))}
```

`read` gives `name`, `type`, `size`, `sha256` and `data`. In an `async` function take `await call.files.read_async(…)` and `await call.files.give_async(…)`. In a test of your own, `Call(key="test").files` keeps them in memory: give one, call the function, and read what it gave.

### Normal and `async` functions

| | A normal function (`def`) | An `async` function (`async def`) |
| --- | --- | --- |
| Where it runs | In a thread. It may wait and calculate as long as it likes, and holds nobody up | In one loop, beside the other `async` functions. It may never wait or calculate for long without `await` |
| Its time is over | `call.over` is set, `call.check()` and `call.sleep(…)` raise `CallOver`. Give `call.seconds_left` to everything that takes a limit: `requests.get(address, timeout=call.seconds_left)` | The same, and it is cancelled: `await` raises `asyncio.CancelledError` |
| It does not listen | It goes on though nobody waits for it. When more of them than `at_once` are left over, the process ends | The same |

An `async` function that blocks the loop holds up all others. After 5 seconds the log names it, with the line where it stands. After 60 seconds (`blocked_seconds`) the process ends, and the calls go to another worker. The worker still says to the Runtime that it is alive, and the time of each call still counts. Write such a function with `def`, or put the slow part into `await asyncio.to_thread(…)`. Code in C that never lets go of Python's lock, such as a regular expression that tries for ever, holds up everything; it ends the process after the same time.

`Worker(…).run()` runs `async` functions in a loop of its own. When they share something with your program, such as a pool of connections to a database, run the worker in your loop:

```python
async def main() -> None:
    async with open_pool() as pool:
        await Worker(address=address, key=key, connection="prices", functions=functions_with(pool)).run_async()


asyncio.run(main())
```

### Run it

- At SIGTERM and Ctrl+C the program ends with `SystemExit` after its functions have ended, so `finally` and `with` around it still run. The exit code is 143 or 130, and 1 when the worker cannot go on.
- Behind a proxy it uses `HTTPS_PROXY` and `NO_PROXY`, and on Windows and macOS also the proxy of the system. When your company has its own authority for certificates, set `SSL_CERT_FILE` to its PEM file. From 3.13 on, Python refuses an authority whose certificate leaves something out, such as its key usage. The log of the worker then says what is missing: ask for a new certificate, or take Python 3.12.
- `call.log.info("Asked the tariff", tariff=7)` writes the line with the run and the step. `print` and `logging` do not, and do not take the secrets out.
- A function can be tried without a worker: `compute_tax.run({"amount": Decimal("120.00"), "country": "AT"}, Call(key="test"))`.

Other languages: [the protocol](worker-protocol.md).
