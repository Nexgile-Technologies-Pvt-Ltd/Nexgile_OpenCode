# What was read, and whether it still holds

An agent reads that an invoice is open, thinks for a minute, asks a person, and books two days later. Meanwhile somebody has paid. So the Runtime keeps what was read, and right before each change it reads again and compares. When something is different, the change is refused with `data_changed`, and nothing happens.

## What is kept

Each read that goes through the [gateway](gateway.md) is an observation: what was asked, for whom, when, the version when the system tells one, a digest of the answer, and the answer itself. Personal data that the [checks of the content](content-checks.md) hide is hidden in it too.

- The answer lies in the [object store](database.md#large-values-and-the-object-store), encrypted with the key of its case. When the personal data of the case is deleted, nobody can open it any more.
- An area says how many days answers stay: [`observationDays`](runtime.md#settings), 90 without a setting. After them the digest is left. Then the same answer is still the same, and any other one is a change, because nobody can say any more what is different in it.
- The [record](record.md) of the run has its own copy of what was read, for as long as the record stays. The days here are only for the comparison.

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

## When it is different

The agent or the step gets the code `data_changed` and a sentence that names what is different, without the values: "This has changed since it was read: INV-7 refunded." When the key of the object is marked as `personal`, the message says "number 2 of 5" and not whose record it is.

- What was deleted, or may not be read any more, counts as changed.
- A value that changed and changed back is the same.
- When the system does not answer, the action is refused as `unavailable` and nothing happens.

## For developers

`packages/agent-runtime/src/observations` holds `StoredObservations`, which keeps and compares, and `deleteOldObservations(…, areaId)`, which the program calls once a day. `what-counts.ts` decides on what an action rests, and only computes. The gateway brings what the package says (`PreparedRelease.countsIn`) and the second read.

In the program it is made in `apps/agent-runtime/src/program.ts`. The names of the objects are `<area>/runs/<run>/observations/<observation>/<sha256>`.
