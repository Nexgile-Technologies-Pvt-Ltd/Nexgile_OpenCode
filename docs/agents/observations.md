# What was read, and whether it still holds

An agent reads that an invoice is open, thinks for a minute, asks a person, and books two days later. Meanwhile somebody has paid. So the Runtime keeps what was read, and right before each change it reads again and compares. When something is different, the change is refused with `data_changed`, and nothing happens.

## What is kept

Each read that goes through the [gateway](gateway.md) is an observation: what was asked, for whom, when, the version when the system tells one, a digest of the answer, and the answer itself. Personal data that the [checks of the content](content-checks.md) hide is hidden in it too.

- The answer lies in the [object store](database.md#large-values-and-the-object-store), encrypted with the key of its case. When the personal data of the case is deleted, nobody can open it any more.
- An area says how many days answers stay: [`observationDays`](runtime.md#settings), 90 without a setting. After them the digest is left. Then the same answer is still the same, and any other one is a change, because nobody can say any more what is different in it.
- The [record](record.md) of the run has its own copy of what was read, for as long as the record stays. The days here are only for the comparison. [Who reads it](database.md#who-reads-what-was-read) depends on whose access it was read with.

A step of a workflow and an answer of an agent remember all observations that they rest on, also through several steps. For an agent that is everything that its model saw in the step. For an action it is [everything that decided about it](#on-what-an-action-rests).

This also goes from one run to another when a step of kind `workflow` [starts a run of its own](interpreter.md#when-the-data-has-changed). The output of that run brings along what it rests on. Its input does so too, and so does the condition for which it was started: they count for the actions in that run. What any other run has read never counts: an action that names such an observation is refused.

## On what an action rests

On every read that decided whether the action is done, when, or with which input. The author of a workflow does not have to think of it. These ways lead from a read to an action:

| What was read decided about | For example |
| --- | --- |
| The input of the action, or its `when` | `amount: ${steps.invoice.output.amount}` |
| What another step was given, and the action takes the result of that step | The number of an order, with which the order was read; the text of a question that a person answered; the key of an event |
| Whether another step was done at all | `is_missing(${steps.check.output})` in the action, and `check` has a `when` |
| What the action stands in | The branch of a `choose`, the list of an `each`, the round before in a `repeat`, the condition for which a run of its own was started |
| Whether the run came by a place where it could have stopped | An `end`; a `choose` without a branch that fits; a `repeat` that did not reach its `until`; a run of its own that could have failed |
| Until when the run waited | `until: ${steps.invoice.output.due}` in a `wait` |
| The failure after which the action is done | An action in an `on_failure`, or after a step with `on_failure: continue` |

An action does not rest on what was only read before it. And three things are left out on purpose:

- The steps of the `on_failure` of the whole workflow rest on what they take themselves. The run has failed and stays so, whatever the data says now.
- After a failure because of `data_changed`, the steps of the `on_failure` do not rest on the data that has changed. They would only meet the same change again, and they are there to tell somebody.
- An item of an `each` that waits for its turn is done later than it could be. That is no reason of its own.

## What is compared

An action names in the package what must not have changed:

```yaml
id: book-refund
object: invoice
depends_on: [status, refunded, customer.country]
```

- `status` is a field of the object that the action changes, `customer.country` one of another object. Without `depends_on`, **all fields of the object that the action changes** count.
- The read has to say what it is about: `object: invoice`. A read without it counts only when its answer holds the key of the object and the action names it.
- The name in the answer has to be the name in the object. When no answer can have a field that `depends_on` names, everything in the answers about this object counts.
- A field that changes all the time and decides nothing, such as the time of the last look, gets `ignore_changes: true` in the object. Then it does not count, unless `depends_on` names it.

### Which records

The [key](package-format.md) of the object says which records an answer holds: one, a list, or some inside of another answer.

- When the input of the action names the key of some of them, only those count. An agent may read ten invoices and book on one.
- When it names none, all of them count.
- The order of a list does not count, and neither does a new record in it. A record that is missing is a change.
- An action on 50 records at once compares each, and the refusal names those that are different.

### Read several times

What was read last counts. So after a refusal it is enough to read again what the message names. An older answer counts for a field only when no later one shows it.

That holds for whoever has seen both answers: an agent with all its reads, or one step. **Two steps of a workflow have to have seen the same.** The first one lets the run go on because the invoice is open, and the second one reads the invoice again to get its amount. When somebody has paid it in between, the first decision does not hold any more, although the second step has seen the new state. The action is refused, and the run goes back to the first one. The same holds for an agent that found the invoice in a list and for the step after it that reads the invoice: before the write, the list and the invoice are read again.

When the run has changed something itself between the two reads, or a run that belongs together with it, the later one counts for all. Such a workflow is right: it reads, books, reads again and books the rest. Without the second read, the second action is refused, because the run cannot tell its own change from that of somebody else.

Each question is asked once more, at most five at the same time, also when several steps have asked the same. An action that rests on one read costs one more read.

A step remembers up to 100,000 reads on which it rests, such as after an `each` over a long list. An action that rests on so many or more is refused with `unavailable`, and nobody is asked for an approval: nobody could look again at all of them before something is changed. Do it for a part of the list at a time.

## The last moment

Between the second read and the write lie a few milliseconds. Whether somebody can come in there depends on the system:

- **The system tells a version** (`ETag`). It goes along with the write as `If-Match`, and the system itself refuses the write when the record has another version by then. The run gets `data_changed` as after any other change, and nothing was written. This works when the write goes to the very address that was read, with the same connection: `GET /suppliers/{id}` and `PATCH /suppliers/{id}`.
- **It tells none**, or the write goes to another address, such as `POST /refunds` after `GET /invoices/{id}`. Then these milliseconds stay open. What protects there is a check of the system itself: Ledgerly books no refund that is larger than what is left of the invoice.

A version speaks of the whole record. So in the last moment a change of a field that does not count is refused too. Reading again and deciding again solves it.

`apps/agent-runtime/src/__tests__/overlaps.integration.ts` plans 100 such overlaps with the real program and Ledgerly: before the second read, during an approval and in the last moment, with fields that count, with others, and with values that are changed back. None is written wrong. Whole runs meet the same overlaps there and go back.

`three-sources.integration.ts` beside it does the same with an agent that decides by a database, documents of SharePoint and a service desk in one run: a change of any of them stops the write, the agent looks again, and the record keeps what it saw both times.

## When it is different

The agent or the step gets the code `data_changed` and a sentence that names what is different, without the values: "This has changed since it was read: INV-7 refunded." When the key of the object is marked as `personal`, the message says "number 2 of 5" and not whose record it is.

- A workflow goes back to the step that read, and decides again with what is there now: [When the data has changed](interpreter.md#when-the-data-has-changed). After two times a person decides. An agent gets the sentence as the answer of its tool and reads again itself.
- What was deleted, or may not be read any more, counts as changed.
- A look without an answer, because the system is away or takes [no more calls for now](gateway.md#when-a-system-takes-no-more-calls), says nothing about the record. Nothing is done, and the case waits and asks again.
- A value that changed and changed back is the same.
- When the system does not answer, the action is refused as `unavailable` and nothing happens.
- When the read or its system is [stopped](stops.md), it is not asked, and the action is refused as `stopped`.
- A record that cannot be read any more is named by its key, and an answer without a key as "the whole answer".

## When somebody else has answered the customer

A customer asks where the order is. The agent writes an answer, and it waits for a yes. Meanwhile a colleague opens the ticket in the help desk and answers by hand. Without this, the customer would get two answers, and perhaps two that say something else. Nobody has changed a record that the agent has read, so the comparison above finds nothing.

So right before an answer to a customer goes out, the Runtime asks the system who of the company has written to this customer since the work began. It does so in [ten systems](customer-systems.md#has-somebody-answered-already) of the ready connections, and no package has to say anything for it.

| What it finds | What happens |
| --- | --- |
| Nobody has | The answer goes out |
| A message that this run has written itself | It does not count. What another run has written does |
| A message that the agent or the step has read already, before it decided | It does not count: they have decided with it |
| A message that they have not read, and the workflow or the agent can read the conversation | The action is refused with `data_changed`, and the run reads again and decides anew, [as below](#when-it-is-different) |
| The same, and the package has no read that shows the conversation | A person decides, with the message above the buttons. Those who approve this action otherwise are asked, or those who answer for it (`owner`) |
| The same, and the words of the answer stand fixed in the package, such as "We have got your letter" | It goes out. No model has written it, and no person is asked about it otherwise |
| The system does not answer | Nothing goes out, and the run waits and asks again, as before every write |
| The system says no to this question, such as for a right that is missing | Nobody can tell it. It holds nothing back: whether the answer itself goes out, the system says then. Whoever has to say yes reads that nobody can tell |

- **Since when.** Since the customer wrote, when the run began with the message: a mailbox that was away over the weekend hands over the letter of Friday on Monday, and the answer of Saturday counts. In a conversation with an agent, since the agent has looked there first.
- **After a yes.** Whoever says yes reads on the page what was written until then, and that counts as seen. When a colleague writes between the page and the yes, or the page was not loaded again, nothing goes out, and a person is asked once more or the run reads again.
- **What counts as an answer.** What the customer gets and somebody of the company has written, by hand or with another program. Notes for colleagues, mails that were passed on to somebody else, and what a system writes by itself, such as "We have got your request", do not count.
- **The clocks.** The clock of the system is not ours. A message that came less than a minute before the read counts as not read, unless the answer of the read shows it.
- **It is one more read** for each answer, and a second one when something was found. It counts against the limits of the system.
- **The mailbox of a person.** When the action is done with the [access of a person](person-access.md), others see that there is an answer and since when, and not its words or who wrote it.
- In a [test](tests.md) of a package nobody is asked this, because its systems are prepared. The record of a run says that the action was refused and why, without names and words. What a person was shown stands with their decision.

## While an approval waits

Hours can lie between the request and the yes. The page of an approval shows the data as the run read it, and that stays so for ever. While the approval is open, the Runtime also asks the business system what the check before the write would ask, and marks at each source what is different: the field, what it was and what it is.

| The page says | When |
| --- | --- |
| Nothing that counts for this has changed | The [values that count](#what-is-compared) are the same. What does not count is not named, because it would not hold the action back either |
| Something is different now | It is marked. A yes does no harm: the action is refused as `data_changed`, and the run reads again and decides anew |
| Nobody could look | A person [stopped](stops.md) the run, the action or the system, the account of a person has to be connected again, or the system does not answer |

- For an answer to a customer the page says above the buttons who has [answered already](#when-somebody-else-has-answered-the-customer), when, and how the answer begins. When nobody has, it says that too, and when the system was asked. When the system does not say it, the page tells whoever decides to look there first.
- It is asked with the same account as the read, when the page opens, once a minute, and when somebody presses **Ask the system again**. Whoever looks within ten seconds of another person gets the same answer, so many open pages are one question.
- Who may not read a value does not read the new one either. For data that was read with the access of a person, others see only that something changed: [the rule](database.md#who-reads-what-was-read).
- Nothing of it stands in the record, because the decision does not rest on it. The second read before the write does, when it finds a change.

## For developers

`packages/agent-runtime/src/observations` holds `StoredObservations`, which keeps and compares, and `deleteOldObservations(…, areaId)`, which the program calls once a day. `what-counts.ts` decides on what an action rests, and only computes. The gateway brings what the package says (`PreparedRelease.countsIn`) and the second read. Whether the version may go along with the write is the word of the connector (`ToolConnector.isSameRecord`). `Gateway.lookAgain` compares for an open approval, and `apps/agent-runtime/src/inbox/look-again.ts` decides who sees what of the answer.

In the program it is made in `apps/agent-runtime/src/program.ts`. The names of the objects are `<area>/runs/<run>/observations/<observation>/<sha256>`.
