# What was read, and whether it still holds

An agent reads that an invoice is open, thinks for a minute, asks a person, and books two days later. Meanwhile somebody has paid. So the Runtime keeps what was read, and right before each change it reads again and compares. When something is different, the change is refused with `data_changed`, and nothing happens.

## What is kept

Each read that goes through the [gateway](gateway.md) is an observation: what was asked, for whom, when, the version when the system tells one, a digest of the answer, and the answer itself. Personal data that the [checks of the content](content-checks.md) hide is hidden in it too.

- The answer lies in the [object store](database.md#large-values-and-the-object-store), encrypted with the key of its case. When the personal data of the case is deleted, nobody can open it any more.
- An area says how many days answers stay: [`observationDays`](runtime.md#settings), 90 without a setting. After them the digest is left. Then the same answer is still the same, and any other one is a change, because nobody can say any more what is different in it.
- The [record](record.md) of the run has its own copy of what was read, for as long as the record stays. The days here are only for the comparison. [Who reads it](database.md#who-reads-what-was-read) depends on whose access it was read with.

A step of a workflow and an answer of an agent remember all observations that they rest on, also through several steps. For an agent that is everything that its model saw in the step.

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

Each question is asked once more, at most five at the same time. An action that rests on one read costs one more read.

## The last moment

Between the second read and the write lie a few milliseconds. Whether somebody can come in there depends on the system:

- **The system tells a version** (`ETag`). It goes along with the write as `If-Match`, and the system itself refuses the write when the record has another version by then. The run gets `data_changed` as after any other change, and nothing was written. This works when the write goes to the very address that was read, with the same connection: `GET /suppliers/{id}` and `PATCH /suppliers/{id}`.
- **It tells none**, or the write goes to another address, such as `POST /refunds` after `GET /invoices/{id}`. Then these milliseconds stay open. What protects there is a check of the system itself: Ledgerly books no refund that is larger than what is left of the invoice.

A version speaks of the whole record. So in the last moment a change of a field that does not count is refused too. Reading again and deciding again solves it.

`apps/agent-runtime/src/__tests__/overlaps.integration.ts` plans 100 such overlaps with the real program and Ledgerly: before the second read, during an approval and in the last moment, with fields that count, with others, and with values that are changed back. None is written wrong. Whole runs meet the same overlaps there and go back.

## When it is different

The agent or the step gets the code `data_changed` and a sentence that names what is different, without the values: "This has changed since it was read: INV-7 refunded." When the key of the object is marked as `personal`, the message says "number 2 of 5" and not whose record it is.

- A workflow goes back to the step that read, and decides again with what is there now: [When the data has changed](interpreter.md#when-the-data-has-changed). After two times a person decides. An agent gets the sentence as the answer of its tool and reads again itself.
- What was deleted, or may not be read any more, counts as changed.
- A value that changed and changed back is the same.
- When the system does not answer, the action is refused as `unavailable` and nothing happens.
- A record that cannot be read any more is named by its key, and an answer without a key as "the whole answer".

## For developers

`packages/agent-runtime/src/observations` holds `StoredObservations`, which keeps and compares, and `deleteOldObservations(…, areaId)`, which the program calls once a day. `what-counts.ts` decides on what an action rests, and only computes. The gateway brings what the package says (`PreparedRelease.countsIn`) and the second read. Whether the version may go along with the write is the word of the connector (`ToolConnector.isSameRecord`).

In the program it is made in `apps/agent-runtime/src/program.ts`. The names of the objects are `<area>/runs/<run>/observations/<observation>/<sha256>`.
