# The system says "done", and something else stands there

An agent writes a note of 63 characters at a customer: "Deliver only on Mondays, and never leave it with the neighbour." The system says "done". It keeps 40 characters, so what stands there is "Deliver only on Mondays, and never leave". An amount of 1,250.50 stands there as 125,050.00, because the system counts in cents. A day is the one before, because its clock is in another time zone. Each time the system has said that it was done, and nobody looks a second time.

So after an action, a program compares what was sent with what stands there. No model is asked about it, and it is always on.

## How it is noticed

Each action has a [`check`](package-format.md): the read that shows whether it has happened. This read has the record in its hand anyway, so nothing more is asked. What was sent is held against it, field by field, by the same names.

A field of the same name is not always the same thing: the `amount` of a refund is not the amount of the invoice. So by the name alone only a **clear sign** counts, one that says how the one value was made of the other:

| What is seen | Such as |
| --- | --- |
| A text that was cut | "Deliver only on Mondays, and never leave", also with "…" at the end |
| Letters that are gone or are others | "Mller" or "M?ller" for "Müller". "Mueller" is no mistake |
| A number that was rounded | 10.00 for 9.995 |
| A hundred or a thousand times as much, or as little | 125050 for 1250.50 |
| The day before or after, or day and month that have changed places | 14 January for 15 January, 2 March for 3 February |
| A time that is moved by hours | 09:00 for 10:00 |
| Zeros in front that are gone | 1067 for the postcode 01067 |
| The last digits of a long number | 4012345678901234600 for 4012345678901234567 |
| A field that stayed empty | nothing for "Deliver only on Mondays" |

What looks different and means the same is no news: small and large letters of an email address, "10" and "10.00", a time written for another time zone, a list in another order, a text that comes back as a page with `<p>` around it.

### What the package can say

Where the read has another name for a field, or where every difference matters, the check names it. Where the system may change something, the check says that too, with the reason:

```yaml
check:
  read: get-customer
  with: { customerId: "${input.customerId}" }
  expect: "${output.id} == ${input.customerId}"
  same: { note: "${output.remarks}", limit: "${output.credit_limit}" }
  may_differ: { amount: The read shows the whole invoice. }
```

| Field | What it says |
| --- | --- |
| `same` | The field of the action, and where the read shows it. **Every** difference counts then, also one of which nobody can say how it came about. What `expect` itself compares, such as `${output.credit_limit} == ${input.limit}`, counts as named here |
| `may_differ` | The field of the action, and why it may stand there otherwise. Nobody hears of it |

In TypeScript it is `same: ({ output }) => ({ note: output.remarks })` and `mayDiffer: { amount: 'The read shows the whole invoice.' }` in `check`, and in Python `check(…, same=lambda c: {"note": c.output.remarks}, may_differ={"amount": "The read shows the whole invoice."})`. Whoever releases a new version sees a field more in `may_differ` as more risk than before, and one more in `same` as less.

## What happens then

1. **The action is done, and the agent hears what is different**, in one sentence with the name of the field: 'It was done, and something else stands there than what was sent: of "note" it has kept the first 40 characters only.' It can put it right, and it does not tell a customer what does not stand there.
2. **The story of the run says it**, and the record keeps the field and what happened to it. The values stand in neither of them.
3. **Money, a day, a time, a number of something, a number such as an IBAN:** a person looks at it. It stands in the inbox at the results that nobody knows, as "It was done, and something else stands there", with what was sent beside what stands there. They put it right in the system and take note of it. A note that was cut waits for nobody.

When the check says that the action has **not** happened, and what it found looks like such a mistake, the result says that too. Somebody who reads "the system shows nothing" then knows that it shows a hundred times the amount.

## The next time it is known before

What a system does with a field is kept: which field of which action, at which connection, and how. No value of anybody is in it.

- **An agent hears it before it sends.** When a system has cut a field after 40 characters, and the next text has 63, nothing is sent at first. The agent hears where the text would end, and writes it shorter, or so that what matters stands at the beginning. In the record this is the refusal `would_be_cut`. When it asks for the same once more, the text is sent as it is. A step of a workflow is not held back, because there is nobody who could write it anew.
- **Whoever says yes sees it on the request:** "The system keeps something else than stands here", with the part that would be missing. On a card in Slack, Teams or an email it stands in words.
- **It ends by itself.** When a longer text stands there whole one day, the system takes more now, and nobody is told any more. The same holds when it has not shown for 90 days.

## Over all runs

Operators, builders, auditors and administrators find everything on the page **Problems**, under "Systems keep something else": which field of which action it is, how often and since when, with a link to the last one, and **what to change**. For a text that is cut this is one line in the package:

```yaml
input: { type: object, properties: { note: { type: string, maxLength: 40 } }, required: [note] }
```

With it every agent writes to fit, and the list says that nothing is cut any more as soon as this release is active. When the system was changed instead, an operator presses **It is put right**. It comes back by itself when it shows again. The same list is at `GET /api/v1/areas/{area}/kept-otherwise` ([interfaces](runtime-openapi.json)).

## What was read with the access of a person

Where the check reads [with a person's own access](person-access.md), what stands there is for this person and for auditors. Others read which field it is and what happened to it. Values that the [rules for the content](content-rules.md) hide stand there as signs.

## What it does not see

- **What the read does not show.** A field that is not in the output of the read, or that has another name there and is not in `same`, is not compared.
- **A list with several records.** When the read gives back more than one, nobody can tell which one is meant. Name the field in `same`.
- **A difference without a sign.** By the name alone, "open" that became "closed" is no mistake of the system. In `same` it counts.
- **Connections that prove by themselves what they have written.** Some ready connections look up their own mark at the record instead of the check, and then nothing is compared here. The one for ServiceNow says itself when a text was cut.
- **What changes later.** It looks once, right after the action. What a person changes after that is another matter ([somebody has changed it by hand](changed-by-hand.md)).
- **Reads, files and letters.** Only what an action has sent as fields is compared.

## For developers

- `packages/agent-runtime/src/gateway/kept-otherwise.ts` compares, and is pure. `text-end.ts` says where a text ends, in characters as people count them. `kept-before.ts` says what is known before the next one.
- The attempt keeps what was found in `action_attempts.otherwise`, and it goes with the values of the run. The event is `action.done` of version 8, only when there is something to say. The table [`kept_otherwise`](database.md) counts over all runs.
- The request of an approval has it as `keepsOtherwise`. It is not part of what the person says yes to, so a request does not become another one by it.
