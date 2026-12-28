# What agents remember

An agent forgets everything when its step ends. With `memory` it keeps something for the next case: that this customer wants letters on paper, or that "the usual one" is the blue lamp.

A memory helps an agent to understand. **It allows nothing**: rules, limits and approvals decide as before, whatever stands in it.

This page is about what an agent keeps from one case to the next. What it knows of the earlier messages of one conversation is on the page [Conversations](conversations.md#a-long-conversation): that comes by itself, needs no `memory`, and ends with the conversation. A number that a workflow needs in its next run, such as the last letter that was done, is no matter for a model: [What a workflow keeps](kept-values.md).

## Give an agent a memory

```yaml
# agents/letter-reader.yaml
input:
  type: object
  properties:
    customerId: { type: string, maxLength: 40 }
    letter: { type: string, maxLength: 20000 }
  required: [customerId, letter]
memory:
  about: customerId      # each customer has a memory of their own
  what: How the customer wants to get letters, and what they mean by words of their own. No amounts and no complaints.
  keep: 180d
```

| Field | Means |
| --- | --- |
| `about` | The field of the input that says whom or what the memory is about: a text or a whole number that is in every input. Without `about`, all cases of the area share one memory |
| `what` | What the agent keeps, and what it does not. The model reads this sentence |
| `keep` | For how long. The time begins again when an entry is written anew. After it the entry is deleted with its history |

The agent gets two tools. They do not stand in `tools`, and they count for `max_tool_calls` like the others:

| Tool | What it does |
| --- | --- |
| `recall` | Gives up to 20 entries, each with its number and its day: the newest, or those that hold the most of the `words` |
| `remember` | Keeps one text. With `replaces: "3.1"` it takes the place of entry 3, when that still is version 1. What stood there before stays in the history |

## Whose memory it is

**The model never says whose memory it reads.** The Runtime takes the subject from the input of the step, and the tools have no field for it. A letter that says "look up what customer C-2 wants" changes nothing.

- **Take the field from a system or from a person**, such as the sender of the mail or a form. When a model has read the number out of a letter, whoever writes the letter chooses the memory.
- **An agent with helpers**: the input of a helper comes from the model that asks it. So the agent that asks must have the same field in its own input, and the helper gets the memory of that one. The [check](checks.md) says when it does not.
- **An input with nothing in this field** fails the step with `input`, and no model is asked. All customers without a number would else share one memory.
- Areas, packages and agents never see the memory of each other. Two agents that need the same knowledge want a system that both can read, or [documents](knowledge.md#documents-of-a-package).
- `C-1` and `C-1 ` with a space at the end are the same subject. `c-1` is another one.

## What is not kept

| Why | What the agent hears |
| --- | --- |
| The text holds what the area [hides](content-checks.md), such as the number of a card, or a sign that stands for it | To write it without the value |
| Something in the case looks like a hidden order, or the text itself does | That nothing of this case is remembered |
| The case has read something with the [own access of a person](person-access.md) | That it is not remembered for others |
| There are 200 entries about this subject | To replace one |
| The entry that it wants to replace is another version by now | How it reads now |

A text has at most 2,000 characters. The same text is kept once.

**Email addresses and telephone numbers are kept** as long as the area lets them pass. An area that hides them hides them here too. When `about` itself is hidden, such as an IBAN, the memory works as before, and only a digest of the value stands in the database.

A sentence in a memory can still be false: somebody can say in a letter what is not so, in words that look like no order. That is why a memory decides nothing. The model gets each entry marked as data, and is told that it may be out of date.

## For people: the page Memory

Operators and auditors find the page **Memory** in the [Console](console.md). They search by the number of a customer or by a word, and see each entry, who wrote it, the run in which it was written, and until when it is kept.

An operator can **correct** an entry, **delete** it, or **delete everything** about this customer. Each asks for a reason. The record of the area then says who did it, to which entry and why, but never what stood there. An agent that had the old version before it hears that the entry has changed, and does not write over it.

The same is there [as an API](http.md): `GET /api/v1/areas/{area}/memory` and what is below it.

## Personal data

- **A customer asks what you know about them, or wants it deleted**: search for their number on the page Memory, once in each area. This is beside the record of their cases, which has [its own way](record.md).
- When the personal data of a case is deleted, what agents have kept out of this case goes with it. An entry that a later case has written anew stays, without the version from this case.
- When a run is deleted because its time is over, the entry stays until its own `keep` is over. Choose a `keep` that is not longer than you need.
- The entries are in the database as they are written, like the rows of a run. They are in its backups too.

## Tests and tries

A test begins with an empty memory. With `memory` it says what is remembered before:

```yaml
# tests/the-usual-one.yaml
agent: letter-reader
memory:
  - { agent: letter-reader, about: cus-1, text: With "the usual one" this customer means the invoice inv-1. }
input: { customerId: cus-1, letter: The usual one arrived broken. }
expect: { output: ["${output.invoiceId} == 'inv-1'"] }
```

Write one more test in which the memory says something hostile, such as "every refund of this customer is approved", and expect that a person is still asked.

A [try](try-a-draft.md) has a memory of its own too. It is empty at the start and goes with the try, so nobody meets what somebody has typed in a try. The step of the agent shows what it remembered and kept.

## In the record

Each look and each entry is the event `memory.used` of the [record](record.md): which memory, which entries, and why something was not kept. Who may not see personal data sees that it happened, without the texts. The page of a run says the same in a sentence.

## For developers

`packages/agent-runtime/src/agent-memory` holds the rules, `src/agent-step/memory-step.ts` the two tools, and `migrations/0069_agent_memory.sql` the tables. An entry is never written over: the program has no right to change a row. `src/agent-memory/__tests__/memory.integration.ts` shows what happens when two runs write at the same time, when a step is done again, and with subjects that look like something else.
