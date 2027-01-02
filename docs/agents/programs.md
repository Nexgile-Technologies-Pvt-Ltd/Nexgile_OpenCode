# For programs: hear what happens in a run

A program that has started a run wants to know when it is over, or when it waits for a person. It need not ask again and again. It follows the run with one request that stays open, or the Runtime calls it. This page says how, for whoever writes such a program and for whoever runs the Runtime.

This part is off until an administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings name `programs` in [`features`](runtime.md#new-parts-of-an-area) of an area. Where it is off, the Console has no page **For programs**, each route of this page answers 404, a start with a `webhook` is refused, and the events of one run are there as JSON only, as before.

Everything here was tried with made-up programs on one machine, among them one with a certificate of its own authority. No real ERP was called yet.

## Which way for what

| You want | Take |
| --- | --- |
| Show one run while it works | [Follow the run](#follow-one-run) |
| Hear of all runs that your program has started | [Follow the area](#follow-all-your-runs) |
| Do something when a run is over, and your program does not run all the time | [A webhook](#a-call-when-something-happens) |
| Hear of one run alone, at an address that only this start knows | [A webhook in the start](#an-address-in-the-start-of-a-run) |
| Have a text or a call of a tool looked at, for a program with a model of its own | [Checks for programs](checks-for-programs.md) |
| Call one agent or one workflow, with a key that can do this one thing, or use it as a tool over MCP | [Ready code](ready-code.md) |
| Speak gRPC, with a certificate on both sides | [The gRPC interface](grpc.md): the same calls, rights and record |
| Follow a task that your agent has given to one of ours over A2A | [The ways of that protocol](asked-by-others.md#waiting-for-the-end) |

There is a [library for Python, TypeScript, Java and C#](program-libraries.md) that does all of this. For another language, [a generator makes a client](programs-from-the-api.md) from the description of the API. The page **For programs** shows it with the names of your area, to copy. The same library [tells agents what your program knows](program-libraries.md#what-agents-remember), such as that a customer has 30 days to pay. All of these ways say the same with the same words. Your program shows an [access key](runtime.md#access-keys) of the area as `Authorization: Bearer nxr_…`.

## Follow one run

```sh
curl -N "$RUNTIME/api/v1/areas/finance/runs/$RUN/events" \
  -H "Authorization: Bearer $KEY" -H "Accept: text/event-stream"
```

```text
id: 7
event: step.done
data: {"step":"read-letter","run":"01a2…","number":7,"at":"2026-12-28T09:00:00.000Z",…}

id: 8
event: run.waits
data: {"for":"approval","id":"…","role":"finance-lead","until":"2026-12-29T09:00:00.000Z","run":"01a2…","number":8,…}

id: 9
event: run.done
data: {"result":"done","run":"01a2…","number":9,…}
```

- **It begins with the first event of the run**, also when the run is over already, and ends after the last one. With `?after=8`, it begins behind number 8.
- **After a break, send the last id** in the header `Last-Event-ID`. A browser and most libraries do that by themselves. You miss nothing and get nothing twice. When there is nothing more to come, the answer is 204, and your program stops asking.
- **The answer ends after about ten minutes**, and when the Runtime is updated. That is no mistake: come again with the last id. `retry: 1000` at the beginning says to wait a second before.
- **Every 15 seconds comes `event: alive`.** When nothing came for a minute, the line is dead: close it and come again.
- **Behind the first words stands the event as the [record](record.md) has it** (`actor`, `event`), with the values that your key may see. What a content rule hides, or belongs to one person alone, is not in it.

Without the header `Accept: text/event-stream` the route answers as it always did, with JSON.

### The names

| Name | When | What stands in front |
| --- | --- | --- |
| `run.done` | The run is over, and everything went well | `result` |
| `run.failed` | It has failed, was canceled or was too late | `result`: `failed`, `canceled` or `overdue`, and `code` |
| `run.goes_on` | Only in [the events of an area](#follow-all-your-runs): it is over, and [its work goes on as a new run](#when-the-work-goes-on-as-a-new-run) | |
| `run.waits` | It waits for a person | `for`: `approval` or `question`, `id`, `role`, `until`. `role` is null when a person was asked by name |
| `approval.decided` | Somebody said yes or no | `id`, `result` |
| `step.started`, `step.done`, `step.failed`, `step.skipped`, `step.canceled` | A step begins or ends | `step` |
| Every other one | It is the type of the event in the record, such as `action.done` | |

A run is over with exactly one of the first two, or its work goes on as a new run. New names can come with a new version: leave out what you do not know.

Of a run that goes on with the work of another one, or [repeats](repeat.md) it, or is its [next try](tries.md), each event has `firstRun` too: the run with which this work began.

### When the work goes on as a new run

An agent makes a mistake, somebody stops it, and after the repair the cases that waited go on [with the repaired version](stops.md#cases-that-wait). For each of them the run that your program began ends, and a new run takes over its work. Your program has only the number of the first one, and **this number stays good**:

| What your program does | What it hears |
| --- | --- |
| It follows the run, as a stream or page by page | The events go on with those of the new run, and `run` in them is the new one. Their numbers go on too, so `Last-Event-ID` and `after` mean the same as before. The end of the first run is left out: the line ends with the end of the work |
| It asks for the run, `GET …/runs/<run>` | The run that does the work now: `id` is that one, and `repeats.run` the one before |
| It waits with [a library](program-libraries.md#wait-but-not-for-ever) | The result of the new run |
| It has named [an address in the start](#an-address-in-the-start-of-a-run), or listens [for the whole area](#a-call-when-something-happens) | One call, when the new run is over. `run` is the new one, and `firstRun` the one that your program knows |
| It follows [the area](#follow-all-your-runs) | `run.goes_on` of the first run, and everything of the new one with `firstRun` |
| It starts the same case again | The run that is there, as always. Nothing begins a second time |

Between the two, such as when the budget of the day is used up, the run is `paused`. That can take hours, and an operator sees the case [at the stop](stops.md#cases-that-wait). Once somebody says that they have done it by hand, your program hears `run.failed` with `canceled`.

Only whoever asks with an access key is led on. A person sees in the Console both runs as they were, and the list of the runs and the [record](record.md) have each for itself: there the first one is `canceled`, with the code `goes_on_as_new`.

## Follow all your runs

```sh
curl -N "$RUNTIME/api/v1/areas/finance/events?events=run.done,run.failed" \
  -H "Authorization: Bearer $KEY" -H "Accept: text/event-stream"
```

One answer for all runs that this key has started, also through a run that started another one. It begins now, and not with what was before.

| In the address | Means |
| --- | --- |
| `events=run.done,run.waits` | Only these names |
| `package=refunds`, `workflow=refund` | Only the runs of these |
| `of=all` | All runs of the area, whoever has started them |
| `tries=yes` | Also the [tries of drafts](try-a-draft.md) |
| `after=b41c.52` | Behind this id. The header `Last-Event-ID` counts before it |

The id, such as `b41c.52`, is a place in the area and no number of a run. `run` and `number` in the data name the event. Each of them comes once, and those of one run in their order.

**The Runtime keeps the places for 30 days.** Whoever comes with an older one, or with one from before a [backup was brought back](restore.md), hears 410 `events_gone`. Then nobody can say what was missed: follow without an id from now on, and look once at `GET …/runs?state=…` for the time between.

A program that cannot keep an answer open asks the same address without `Accept: text/event-stream`. It gets JSON with `events`, `last` and `more`, and sends `last` as `after` the next time.

A key may have 500 answers open at each program of the Runtime, and all keys together 2,000. The next one hears 429 and when to come again. One that follows the area is enough for any number of runs.

## A call when something happens

An administrator opens **For programs** (`areas/<area>/programs`) in the Console, presses **Add an address**, writes where the program listens, chooses the events, and gives a reason for the record. Then the Console shows the secret, this one time. The program checks with it that a call is ours.

```http
POST /agents HTTP/1.1
Host: erp.example.com
content-type: application/json
webhook-id: call_61e248e63a887189587acef3b290662b0cedc147
webhook-timestamp: 1798448400
webhook-signature: v1,K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4=

{
  "type": "run.done",
  "timestamp": "2026-12-28T09:00:00.000Z",
  "data": {
    "area": "finance", "run": "01a2…", "number": 9, "package": "refunds", "workflow": "refund",
    "parent": null, "isTest": false, "result": "done",
    "link": "https://agents.example.com/areas/finance/runs/01a2…"
  }
}
```

It is called for `run.done`, `run.failed`, `run.waits` and `approval.decided`, with the words of [the table above](#the-names), for all workflows of the area or for those that you choose. The tries of drafts call nobody.

### What your program does

1. **Check the signature** over the bytes as they came. The form is [Standard Webhooks](https://www.standardwebhooks.com). [Our libraries](program-libraries.md#a-call-of-the-runtime) check it, and there are others for many languages. It is the same as for [an event that starts a run](starts.md#with-a-signature).
2. **Refuse a call that is older than five minutes** (`webhook-timestamp`).
3. **Look at `webhook-id`.** The same call can come twice, such as when your answer got lost on its way. It has the same id then. Keep the ids for a day, and do nothing a second time.
4. **Answer with any number from 200 to 299 within 20 seconds**, and do the work afterwards.

### What is in a call, and what is not

A call names the run, the event and the workflow, and nothing of the case. Your program asks for the rest with its key: `GET …/runs/<run>`. So the values take one way out of the Runtime, and that one asks for a key.

An administrator can choose **Also the key of the case and what the run brought out**. Then `case` and, with `run.done`, `output` stand in the call. Of a value that a [content rule](content-checks.md) hides the output has the sign and never the value. When the output is larger than 1 MB, belongs to one person alone, or was deleted, `output` is null and `outputLeftOut` is true.

### When your program does not take it

| What it does | What happens |
| --- | --- |
| It answers something else, nothing within 20 seconds, or with a redirect | The call comes again after 5 seconds, 15 seconds, 45 seconds and so on up to 3 hours, for a day. Nobody follows a redirect: it could lead to a system inside your network |
| It answers 429 or 503 with `Retry-After` | It comes again after that time |
| It has failed three times in a row | It gets one call at a time until it takes one, with pauses up to 10 minutes. The others wait |
| It has taken nothing for a day | The address is switched off, and the area reads it among the [problems](console.md#problems). What waits is kept for 30 days, and goes out when an administrator switches it on again |
| It answers 410 | It is switched off at once: nobody is there any more |

**The calls of one run come in their order.** The next one waits until the one before was taken or given up. Calls of different runs come as they are.

**When the Runtime is stopped** in the middle, by you or by a failure, another program of it, or the next start, sends what waits. Nothing is lost, and what was on its way can come twice, with the same id.

### What was sent

**What was sent** on the same page has each call that waits, and those of the last 30 days: when, for which run, what came back and after how long. It can be narrowed to an address, a state or a run. **Send again** sends a call once more with the same id, such as after your program had a mistake. **Send a test** sends a call of the type `test`, and says at once what came back.

### Another secret

**New secret** shows a new one. For a day each call is signed with both, so put the new one into your program within that time. A second renewal ends the oldest one at once.

The secret lies encrypted in the database of the Runtime. When your company keeps its secrets in a [key service](secrets.md#where-a-secret-can-lie), an administrator names its place there, and the Runtime reads it for each call: change it there, and the next call has the new one. It begins with `whsec_` and has at least 24 bytes.

## An address in the start of a run

A program can say with the start where it wants to be called, for this run alone:

```sh
curl -X POST "$RUNTIME/api/v1/areas/finance/workflows/refund/runs" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{ "input": { "letterId": "letter-104" },
        "webhook": { "address": "https://erp.example.com/agents/letter-104", "events": ["run.done", "run.failed"] } }'
```

- **An administrator allows the host first**, with **Allow a host** on the page **For programs**. All calls to it are signed with the one secret of this host. An address at another host is refused with 400, and no run begins.
- **Without `events`** it is called for all four.
- **`callsWebhook` in the answer** says whether this run calls the address. It is false when the case had its run already, and another start began it. Then follow that run by its events.
- An answer 410 ends the calls for this run, and not those to the host.
- **It is called for the same work again** when the run [is tried again](tries.md), when an operator [repeats](repeat.md) it after it has failed, and when its work [goes on as a new run](#when-the-work-goes-on-as-a-new-run). `firstRun` is the run that your program has started. So a `run.failed` can be followed by a `run.done` an hour later: take the last one.

## Who may do what

| Role | Follows | On the page **For programs** |
| --- | --- | --- |
| `administrator` | All runs | Adds, changes, switches and removes, gives another secret, sends tests, sends again |
| `operator` | All runs, and is the role for the key of a program | Sees everything, sends tests, sends again |
| `auditor` | All runs | Sees everything |
| `approver`, `builder` | All runs, without the values of a case | Nothing |
| A role of a package | The runs in their own name | Nothing |

The secret is never shown a second time, to nobody. Each change stands in the record of the area with who, when and why (`webhook.added`, `webhook.changed`, `webhook.switched_off`, `webhook.switched_on`, `webhook.secret_renewed`, `webhook.tested`, `webhook.sent_again`, `webhook.removed`).

## For whoever runs the Runtime

### Hosts inside your network

An address is typed by a person, and the Runtime stands in your network. So it calls nothing inside of it unless the settings name the host:

```yaml
network:
  insideHosts: [erp.internal.example.com, .shops.example.com]   # with a dot in front: every host below it
  certificates: [/etc/nexgile/company-ca.pem]
```

Without that, a host whose name leads to an address such as `10.0.0.7` or `127.0.0.1` is refused, when it is written down and before each call. The call goes to the very number that was looked at, so a name that leads somewhere else a moment later opens nothing. The addresses at which a machine in a cloud asks for its own rights (`169.254.169.254` and the like) are never called, whatever the settings say. The [whole rule](runtime.md#addresses-that-somebody-types) holds for every address that somebody types. Every address has to begin with `https://`. The calls take the company's proxy, as [every call that leaves the program](models.md#proxy-and-certificates).

### How much it takes

Measured with [`scripts/measure-programs.ts`](../../apps/agent-runtime/scripts/measure-programs.ts) and the tests on one machine with 4 cores, with the database on the same one (28 December 2026):

| What | Result |
| --- | --- |
| 2,000 answers that are open at one program, 400 of them for all runs of a key | 39 MB more memory |
| From the event to whoever follows, with these 2,000 open | 88 ms in the middle, 162 ms for 95 of 100 |
| 1,000 runs, each event followed and each end called | Each event once, each call once |
| 55 programs that were killed while 200 runs worked | Nothing lost. In the answers nothing twice, 5 of 280 calls twice with the same id |

Those who follow use a third of the [connections to the database](runtime.md#settings) at most, so they take none from people who work.

A proxy in front of the Runtime has to let pieces through ([behind a proxy](runtime.md#behind-a-proxy)). With several programs of the Runtime, any of them can answer: the places are in the database.

### In the log

| Line | Says |
| --- | --- |
| `stream_waits` | The database is away. Whoever follows stays, and hears everything afterwards |
| `stream_failed` | An answer ended because of a mistake in the Runtime. The program comes again. Tell us |
| `stream_not_read` | Somebody has 1 MB lying there and does not read. Their answer was ended |
| `webhooks.not_sent` | A call was not taken: for which address, at which try, with which answer. `ends: 1`: it was the last try |
| `run_news_failed`, `webhooks.not_done` | A round of the work did not go through, such as when the database is away. It is tried again a moment later |

No line has an address, a secret or a value of a case. The [rows](database.md) are in `run_news`, `webhooks` and `webhook_calls`, and those that are over go after 30 days.

## For developers

| Route | What it does |
| --- | --- |
| `GET /api/v1/areas/<area>/runs/<run>/events` | One run, as JSON or as answers that stay open |
| `GET /api/v1/areas/<area>/events` | The area |
| `GET`, `POST /api/v1/areas/<area>/webhooks`, `POST …/webhooks/hosts` | The addresses and hosts |
| `PUT …/webhooks/<id>`, `POST …/webhooks/<id>/switch`, `/secret`, `/remove`, `/test` | One of them |
| `GET /api/v1/areas/<area>/webhook-calls`, `POST …/webhook-calls/<call>/again` | What was sent |

Each event of a run gets its place in the area a moment after it was written (`packages/agent-runtime/src/programs/news.ts`), by one program at a time. Giving it in the same transaction would make all runs of an area wait for each other. The same round writes down who is called, so an event and its calls cannot come apart. `calls.ts` sends them, `send.ts` makes one call, and `follow.ts` in `apps/agent-runtime/src/runs` tells whoever follows.
