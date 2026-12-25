# How a run begins

A person, a program, an event of another system or the clock starts a workflow. The file of the workflow names its starts under [`triggers`](package-format.md#starting-a-workflow), and what is not there does not start it. All of them go through the same checks. The code is `packages/agent-runtime/src/triggers`.

## What happens at every start

1. **The release.** The run takes the [active release](releases.md) of the package and stays with it to its end. Without an active release nothing starts.
2. **The input.** It has to fit `input` of the workflow. If it does not, the answer names each field, and nothing starts.
3. **The key of the case.** `case.key` gives it, such as the number of an invoice, or `case_key` of the start. When the workflow had a start with the same key within `case.keep` (30 days without it), nothing starts, and the answer is the run that is there. It does not matter who started that run and how it ended.
4. **The content.** The [content checks](content-checks.md) put signs in place of what the area hides.
5. **The rows.** The case with its key and the run in the state `queued` are written in one transaction. Only then the caller gets the id of the run, and after that the work begins.

So a run whose id somebody got is never lost: when the program stops at that moment, another one, or the next start, goes on with it. And 100 equal starts at the same moment make one run, also when several programs share the database.

An empty key is refused, because all cases would become one. So is a key that holds something the area hides, such as the number of a card, because lists show the key to people who may not see the values of a case. A key can have any length: from 500 characters on, the list shows its beginning and a digest.

## A person or a program

```sh
curl -X POST "$RUNTIME/api/v1/areas/finance/workflows/refund/runs" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -H "Idempotency-Key: letter-4711" \
  -d '{ "input": { "letterId": "4711", "customerId": "cus-1", "letter": "…" } }'
```

It needs the role `operator` or `builder` in the area. For a person who is signed in, the workflow needs a start of the kind `manual`; for an access key, one of the kind `api`.

| Field | Meaning |
| --- | --- |
| `input` | The input of the workflow |
| `package` | Only needed when two packages of the area have a workflow of this name |
| `trigger` | Only needed when the workflow has several starts of this kind |
| `inMyName` | The run acts in the name and with the rights of the person who calls. Without it, the agents act as themselves. Not for an access key |

The answer is `{ "runId", "isNew" }`: 201 when the run is new, 200 when the case had it already. Whoever made an access key counts as the one who started what the key starts, so they cannot approve it.

**`Idempotency-Key`** is a name that the caller gives to a request, up to 255 characters. Send the request again with the same name when no answer came: it gives the same run for 30 days, whatever the key of the case is. The same name with another input is refused. Two access keys can use the same names.

| `error.reason` | Status | What to do |
| --- | --- | --- |
| `input_wrong` | 400 | Repair the fields of `error.fields` |
| `no_case_key`, `case_key_hidden` | 400 | Give the field a value that `case.key` is made of, or let the workflow make the key of another field |
| `content_refused` | 400 | The rules of the area do not let this input in |
| `say_which` | 400 | Name `package` or `trigger` |
| `no_such_workflow` | 404 | No active release has it |
| `not_started_this_way` | 409 | The workflow has no start of this kind |
| `release_revoked`, `release_unusable` | 409 | An operator has to look at the release |
| `other_input` | 409 | Take a new `Idempotency-Key` |
| `busy` | 503 | Send it again |

What a program sent wrong is also in the [list of what an operator has to repair](runtime.md#what-an-operator-has-to-repair), as `start.refused` with the names of the fields and never a value. Equal refusals are one entry with a number.

## Limits and the line

With `limit`, a start lets in at most `at_once` runs that are open at the same time, and `per_hour` starts in any 60 minutes. What comes above it is accepted and waits in line: its run is `queued`, and `GET /runs?state=queued` lists it. The oldest is let in first, as soon as there is a place. A run that waits for a person is open too.

- The limits are those of the active release: a new release with a higher one lets more in at once.
- When the release is retired, or the new one no longer has this start, the line is let in without a limit, and each run keeps the release that it was accepted with.
- A run that is canceled in the line never begins.
- The deadline of the workflow counts from the moment the start was accepted, so a run can end as `overdue` in the line.

## In the log

`starts.run_not_given` names a run that the engine did not take, and `starts.round_failed` or `starts.area_failed` says that the database was away. The program tries again every second. Nothing is lost in between.
