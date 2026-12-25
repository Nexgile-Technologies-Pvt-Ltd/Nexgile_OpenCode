# Your own functions in an action worker

Some steps are code: a price formula, a call to an old library. An action worker runs them, on your machines and with your accounts, and the [Runtime](runtime.md) still decides when they run, with which limits and approvals, and writes down what happened.

A worker only calls out, over HTTPS. It listens nowhere, so no firewall has to be opened for it.

> **Not there yet:** the library and the [protocol](worker-protocol.md) stand. The Runtime's side is being built in ADK-4 (#1418): the role `worker` of an access key, and connections of the kind `worker`.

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

## Run it

- Start as many processes as you like, on as many machines as you like: each call goes to one of them. `atOnce` says how many functions run beside each other in one process (4).
- At SIGTERM or Ctrl+C the worker takes no new work, gives its functions 25 seconds to end, gives their results, and ends. Kubernetes waits 30 seconds by itself. A second signal ends it at once.
- When the Runtime is away, the worker waits and asks again, with growing pauses, and keeps a result for 10 minutes.
- When its key was taken back or may not offer one of the functions, it writes why and ends with the exit code 1. Let something start it again, as a container platform does: then it goes on by itself when it was repaired.
- A function that calculates for ever and never waits lets nothing else run in its process, not even its own time limit. After 60 seconds (`blockedSeconds`) the process is ended. Put long calculations into a thread or into steps with a pause between them.
- Behind a proxy it uses `HTTPS_PROXY` and `NO_PROXY`. When your company has its own authority for certificates, set `NODE_EXTRA_CA_CERTS` to its PEM file.

Other languages: [the protocol](worker-protocol.md), with a whole worker in Python.
