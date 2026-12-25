# Your own functions in an action worker

Some steps are code: a price formula, a call to an old library. An action worker runs them, on your machines and with your accounts, and the [Runtime](runtime.md) still decides when they run, with which limits and approvals, and writes down what happened.

A worker only calls out, over HTTPS. It listens nowhere, so no firewall has to be opened for it.

> **Not there yet:** the library, the [protocol](worker-protocol.md), and the side of the Runtime stand: a worker can come in and asks for work. The steps and the tools of a package do not call it yet. That is the last part of ADK-4 (#1418).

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
| `attempt`, `run`, `step` | Where the call comes from, and whether a worker before had it |

## When it does not work

Whatever a function throws becomes a problem in the run, with its words: write a message that helps the person who reads it, without data that they should not see.

| It throws | What the Runtime makes of it |
| --- | --- |
| Any error | It may go better later: the step is tried again as often as the package says. For an `action`: **it may have happened**, so the Runtime looks with the check of the package or asks a person |
| `new FunctionFailure('…', { again: false })` | It will never go better, and nobody tries it again |
| `new FunctionFailure('…', { nothingHappened: true })` | Only for an `action`: it is certain that nothing was changed. Check the input first, and throw this before the change |

Two groups of functions that must not see each other's secrets belong into two workers with two keys: functions in one process can always reach each other, whatever a library does.

## Let it in

1. The settings of the Runtime name a connection of the kind `worker` in the area. It has no address, because the worker comes to the Runtime:

   ```yaml
   areas:
     finance:
       connections:
         prices: { kind: worker }
   ```

2. An administrator of the area makes an access key that names this connection and the functions which this worker may offer. The answer shows the key once.

   ```sh
   POST /api/v1/areas/finance/access-keys
   { "name": "prices", "role": "worker", "worker": { "connection": "prices", "functions": ["computeTax"] }, "endsAt": "2027-06-30T00:00:00Z" }
   ```

3. The worker starts with this key. A key of the role `worker` can ask for work and give results, and nothing else: it reads no run and starts none. It ends after a year at the latest.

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

`computeTax` finds it in `secrets['tariff-key']`, and no other function gets it. The places are those of [every other secret](secrets.md#where-a-secret-can-lie), except `stored`. It is read for each call and travels only with it. When it cannot be read, the call does not leave, and the operators of the area hear why.

What a worker needs for itself, such as the password of its own database, can also stay in its own environment. The Runtime does not have to know it.

### See who is there

`GET /api/v1/areas/<area>/workers` shows the workers that asked within the last minute, what each one offers, and which functions wait for one. When nobody takes a function for a minute, the operators of the area get an entry with the reason: no worker is there, those that are there offer another version, or all of them are busy.

## Run it

- Start as many processes as you like, on as many machines as you like: each call goes to one of them. `atOnce` says how many functions run beside each other in one process (4).
- At SIGTERM or Ctrl+C the worker takes no new work, gives its functions 25 seconds to end, gives their results, and ends. Kubernetes waits 30 seconds by itself. A second signal ends it at once.
- When the Runtime is away, the worker waits and asks again, with growing pauses, and keeps a result for 10 minutes.
- When its key was taken back or may not offer one of the functions, it writes why and ends with the exit code 1. Let something start it again, as a container platform does: then it goes on by itself when it was repaired.
- A function that calculates for ever and never waits lets nothing else run in its process, not even its own time limit. After 60 seconds (`blockedSeconds`) the process is ended. Put long calculations into a thread or into steps with a pause between them.
- Behind a proxy it uses `HTTPS_PROXY` and `NO_PROXY`. When your company has its own authority for certificates, set `NODE_EXTRA_CA_CERTS` to its PEM file.

Other languages: [the protocol](worker-protocol.md), with a whole worker in Python.
