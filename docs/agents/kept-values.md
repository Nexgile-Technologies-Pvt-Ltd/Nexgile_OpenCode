# What a workflow keeps from one run for the next one

Every run begins with nothing but its input. With `kept` a workflow hands something on to its next run: the number of the last letter that was done, how often a customer has written, or whether this invoice was here before.

It is for facts that the workflow itself needs in order to go on. What an agent knows about a customer is [its memory](memory.md), and what the business works with, such as an order or a balance, belongs into the system where people look for it.

The feature is behind the [switch](new-parts.md) `memory`: a release whose workflows keep something can be used only where the area has it: from the page [**New parts**](new-parts.md#turn-a-part-on-and-off), or with `features: [memory]` in [its settings](runtime.md). A [test](tests.md) and a [try](try-a-draft.md) work without it.

## Keep a value

```yaml
# workflows/one-letter.yaml
kept:
  letters-of-customer:
    description: How many letters came from this customer. After a quiet year it begins again.
    schema: { type: integer }
    begin: 0
    key: ${input.customer}      # each customer has a number of their own
    keep: 365d
steps:
  - { id: count, title: One more letter of this customer, kind: remember, name: letters-of-customer, add: 1 }
```

| Field | Means |
| --- | --- |
| `schema` | The shape of the value, like the one of an input. A value that would not have it is never written |
| `entries` | Instead of `schema`: a [long list](#was-this-one-here-before) that only answers whether something is in it |
| `begin` | What the value is before the first run. Without it there is none then, and `is_missing(${kept.last-letter})` is true |
| `key` | Whose value it is. Each key has a value of its own. Without `key` all runs of the workflow share one |
| `keep` | For how long. The time begins again with each change. After it the value is gone with its history, and the next run begins as the first one did |

A workflow keeps at most 50 values, each with at most 64,000 characters, and each for at most 100,000 keys.

**A value belongs to its workflow.** No other workflow, package or area can read or change it. When two need the same, let one of them do the counting, and start it with a step of the kind `workflow`. A new release goes on with the values of the one before.

## Read it

`${kept.last-letter}` can stand in every expression of the workflow. **It is the value as the run has found it when it began**, and it stays so until the run is over, whatever other runs do meanwhile. So a run that waits three days for an approval still says what it said at first.

What stands there now, and what the run itself has changed, says a step:

```yaml
- { id: now, title: Where did the last run stop?, kind: remember, name: last-letter, look: true }
```

## Change it

A step of the kind `remember` has exactly one of these ways:

| Way | What it does | What it says (`output`) |
| --- | --- | --- |
| `set: ${…}` | Writes a new value | `value`, and `before` when there was one |
| `add: 1` | Adds to a number or an amount. With `-1` it takes away | `value` and `before` |
| `put: ${…}` | Puts an entry into a list. One that is there already stays there once | `wasThere`, and of a list with `schema` the whole `value` |
| `look: true` or `look: ${…}` | Changes nothing: gives the value, or says whether an entry is in the list | `value`, or `wasThere` |
| `forget: true` or `forget: ${…}` | Deletes the value, or takes one entry out of the list | `before`, or `wasThere` |

What is not there is left out of the output: ask with `is_missing`.

`key` in the step takes the value of another key than the one in `kept`. So a workflow can take over the count of a customer who has got a new number.

A step in a try, a test and a real run does the same thing. It needs no approval, because it changes nothing outside: what the workflow does with the value has its [rules](policies.md), limits and approvals as always. **A value that is kept allows nothing.**

## Several runs at the same time

- **`add`, `put` and `forget` are safe.** Runs that change the same value do it one after the other, and each one sees what the one before has left. 100 runs that add 1 at the same moment give exactly 100. Of 100 runs that put in the same entry, exactly one hears that it was not there.
- **A step that is done again changes nothing twice**, also when the program is stopped between the change and the answer. It says once more what it said then.
- **`set` writes over what is there.** When the new value was worked out from the old one, say which old one:

```yaml
- id: keep-last
  title: Keep how far this run came
  kind: remember
  name: last-letter
  set: ${steps.furthest.output.last}
  only_if: ${steps.now.output.value}     # as this run has seen it
  on_failure:
    steps:
      - { id: overtaken, title: Another run was faster, kind: end, result: overtaken }
    then: stop
```

When another run has changed the value in between, the step fails with `value_changed`, and nothing is written over. `only_if` with nothing in it means: only when nothing is kept yet. The [check](checks.md#kept_written_over) warns about a step that forgets `only_if`.

## Was this one here before?

A list with `schema` can be read as a whole, so it is for some hundred entries. For everything that ever came, take a **long list**:

```yaml
kept:
  seen:
    description: A letter that was scanned twice has two numbers and one fingerprint.
    entries: { type: string, maxLength: 200 }
    keep: 90d
steps:
  - { id: seen-before, title: Was this one here before?, kind: remember, name: seen, put: "${item.print}" }
  - { id: work, title: Do the letter, kind: workflow, when: "not ${steps.seen-before.output.wasThere}", workflow: one-letter, with: { … } }
```

- It holds up to 1,000,000 entries for each key, and a look takes as long at the last as at the first.
- An entry is a text or a whole number. **Only its digest is kept**, so nobody can read the list, not even in the database. That is also why `${kept.seen}` is a mistake.
- Each entry has its own time: 90 days after it came, it is new again. Putting it in once more does not make it stay longer.
- **An entry that was put in stays in when the run fails later.** Put it in at the end when the work has to be tried again, or take it out with `forget` in `on_failure`.
- To do a piece of work only once, the key of the [action](gateway.md#the-same-work-is-done-once) is enough, and it needs no step.

## What is not kept

A step that would do one of these fails and writes nothing. With `on_failure` the workflow can go another way.

| Code | Why | What helps |
| --- | --- | --- |
| `kept_hidden` | The area [hides](content-checks.md) something in the value, such as an IBAN, or it holds a sign that stands for it | Take it as the `key`, or as an entry of a long list. There a digest of it stands, which nobody can turn back without the key of the area |
| `kept_marked` | The value looks like an order to an agent | Keep a number or a word from a list, and not a text that somebody has sent |
| `kept_harmful` | The value can hurt people | |
| `kept_of_a_person` | It rests on something that was read with the [own access of a person](person-access.md), or on what a system told an agent when it refused such a read, and the next run is not in their name | Read it with the access of the application |
| `kept_shape` | The value does not fit `schema`, or is longer than 64,000 characters | A smaller value, or a long list |
| `kept_full` | A long list has 1,000,000 entries, or a value has 100,000 keys | A shorter `keep` |
| `empty_key` | The key or the entry is empty. All customers without a number would else share one value | Ask for the field in `input` |
| `value_changed` | `only_if` is not true any more | Look again, or leave the work to the faster run |

When a run finds a value that a release before has kept in another shape, it fails at its start with `kept_shape`. Put the value right on the page Memory, or give the value a new name in the new release.

## For people: the page Memory

The page **Memory** of the [Console](console.md) has the part **Values of workflows**. Operators and auditors find a value by its workflow, its name, a word in it or its key, such as the number of a customer, also when the area hides that number. A value opens with its shape, until when it is kept, and its last 50 changes, each with the run or the person who made it.

An operator can

- **correct** a value. The new one has to fit the shape, and it has to be made from the version that the operator has seen: when a run was faster, the page says so. It does not stay longer than the old one would have;
- **delete** it. The next run begins as the first one did;
- ask a long list whether an entry **is in it**, and take that one out.

Each asks for a reason. The record of the area then says who did it, to which value and why, but never what stood there. The same is there as an API: `GET /api/v1/areas/{area}/kept` and what is below it.

## Personal data

- **Keep no more than the next run needs.** A number of a customer in a long list is only a digest; the same number in a value is there for everybody who may open the page.
- **Somebody asks what you know about them, or wants it deleted**: search for their number on the page Memory, once in each area. A value for many people, such as a list with a `schema`, is found by the words in it.
- When the personal data of a case is deleted, the values that its runs have changed **stay**, because they belong to all runs. What the history says about the changes of this case goes with it.
- The values are in the database as they are written, like the rows of a run, and in its backups too.

## Tests and tries

A test says what earlier runs have kept, and what has to be kept at the end:

```yaml
# tests/after-the-last-one.yaml
workflow: letters-of-a-day
kept:
  - { name: last-letter, is: 107 }
  - { name: seen, has: [paper-a] }
  - { name: letters-of-customer, workflow: one-letter, key: C-1, is: 4 }
input: { letters: [ … ] }
expect:
  result: done
  kept:
    - { name: last-letter, is: 110 }
    - { name: seen, has: [paper-a, paper-b], has_not: [paper-0] }
    - { name: letters-of-customer, workflow: one-letter, key: C-1, is: 5 }
```

- Without `kept` the test is the first run. `workflow` is needed only for a value of another workflow that the test calls.
- `is: null` under `expect` means that nothing is kept at the end.
- A value whose key is the case (`key: ${run.caseId}`) has the same words as its key in `expect.kept`: `{ name: sentence, key: "${run.caseId}", is: Please hurry. }`. Nobody knows the number of the case before the test has made it.
- **A value that the run has changed and that `expect.kept` does not name is a failure**, also in a test without `expect.kept`. So nobody finds out in real work that a workflow counts something else too.

A [try](try-a-draft.md) and an [evaluation](test-sets.md) have values of their own, which are empty at the start and go with them. They never read or change the real ones.

A [recording](dev.md) that is played again takes the values from the recording and keeps nothing.

## In the record

- The [record](record.md) of a run has the event `kept.found` at the start, when an earlier run has kept something that this run can read: which names the run has asked for, and which it has found.
- Each step `remember` is there with its input and its output, like every other step, so the record says what the run has changed. Of a long list it says the entry of this run.
- A correction and a deletion by a person are the events `kept.corrected`, `kept.entry_deleted` and `kept.deleted` in the record of the area.

## In code

With the [kit for TypeScript](kit-typescript.md):

```ts
const lettersOfCustomer = kept('letters-of-customer', { holds: 'integer', begin: 0, key: ({ input }) => input.customer, keep: '365d' })

workflow('one-letter', { /* … */ kept: [lettersOfCustomer] }, (w) => {
  const count = w.remember('count', lettersOfCustomer, { title: 'One more letter of this customer', add: 1 })
  // count.output.value is a number for the compiler too
})
```

With the kit for Python:

```python
letters_of_customer = kept("letters-of-customer", holds=data.integer(), begin=0, key=lambda c: c.input.customer, keep="365d")

@workflow("one-letter", kept=[letters_of_customer], ...)
def one_letter(w):
    count = w.remember("count", letters_of_customer, title="One more letter of this customer", add=1)
```

Both check while you write that a text cannot be counted, and that a long list gives no value.

## How fast it is

Measured with [`scripts/measure-kept-values.ts`](../../apps/agent-runtime/scripts/measure-kept-values.ts), with the database on the same machine with 4 cores (28 December 2026), while one name has a value for each of 99,000 customers and a long list has a million entries:

| | Half of them within | 99 of 100 within |
| --- | --- | --- |
| Look at the number of a customer | 0.8 ms | 3.0 ms |
| Add to it | 1.4 ms | 2.8 ms |
| Begin the number of a new customer | 2.0 ms | 48 ms (all keys are counted now and then, more often near the limit) |
| Look into the long list | 0.8 ms | 1.9 ms |
| Put into the long list | 1.1 ms | 1.9 ms |
| The first page of the Console with 100,000 values | 89 ms | 120 ms |
| One customer found by the number | 460 ms | 520 ms |

## For developers

`packages/agent-runtime/src/kept-values` holds the rules: `change.ts` works out a change without a database, `kept.ts` does it in a transaction that holds the row, and `desk.ts` is for the page. The tables are in `migrations/0100_kept_values.sql`: `kept_values` with the value, `kept_entries` with the digests of the long lists, and `kept_changes` with the history. A change is found again by the run and the key of its request, which is how a step that is done twice changes a value once.

`src/kept-values/__tests__/kept-values.integration.ts` shows what happens when many runs change one value, `apps/agent-runtime/src/__tests__/kept-values.integration.ts` the same in the whole program while it is killed again and again.
