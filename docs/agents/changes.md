# What a change of a package means

The owner of a rule has to say yes to a change, and a difference of YAML lines does not help a finance lead. "The refund limit goes from
5,000 to 8,000 euros a day" does. `describeChanges` in `packages/agent-spec/src/changes` finds out what is different between two versions,
and gives keys and values. The page that shows them has the sentences, in each of its languages.

```ts
import { describeChanges } from '@nexgile/agent-spec/changes'
import { readPackage } from '@nexgile/agent-spec/files'

const { changes, total, form, unreadable } = describeChanges(readPackage(before).package, readPackage(after).package)
```

Null instead of a package is "not there": before the first version, everything is `added`.

| In the answer | What it is |
| --- | --- |
| `changes` | One entry for each thing that means something else than before. Of each risk, the first 20,000 |
| `total` | How many there are of each risk, also those that have no entry: lists of choices can have millions of other values |
| `form` | Files that say the same in another way: comments, spaces, the order of fields, a default that is written out, `48h` that became `2d` |
| `unreadable` | Files that cannot be read in one of the two versions. Nothing is said about them, so show them |

## One change

```json
{
  "key": "step.deadline",
  "kind": "changed",
  "risk": "riskier",
  "file": "workflows/refund.yaml",
  "part": "workflows",
  "id": "refund",
  "title": "Refund a customer",
  "inside": [{ "what": "step", "id": "ask-finance", "title": "Ask finance what to do" }],
  "path": {
    "before": ["steps", 3, "branches", 0, "steps", 0, "on_failure", "steps", 0, "deadline"],
    "after": ["steps", 4, "branches", 0, "steps", 0, "on_failure", "steps", 0, "deadline"]
  },
  "before": "24h",
  "after": "48h"
}
```

- **`key` and `kind`** choose the sentence. `CHANGE_KEYS` lists every key with its kinds: `added`, `removed`, `changed`, `moved` and
  `renamed`.
- **`inside`** goes from the outside to the inside: the step, then the field of its form.
- **`path`** is the place in each of the two files. `placeIn` of `@nexgile/agent-spec/files` makes a line of it.
- **`before` and `after`** are the values. What holds when a field is left out stands there too: `people` goes from 1 to 2, also when
  nobody ever wrote the 1. `moved` has the place instead: in which list, and behind which step.
- `changedWords(before, after)` gives the words of a long text that are different.
- `shorten(value, room)` and `wordsBetween(before, after, room)` make the values short enough to send to a page: a new file can have 1 MB.

## How things are found

By their id, never by their place.

- A step that stands somewhere else is `moved`, also into a branch. It can be moved and changed at once: then there are two entries.
- Something with another id that says the same is `renamed`: a file, a step, a branch, a row of a table, a start, a field of a form. Every
  place that names it by its new id is no change of its own. With another title or another value it is a different thing: one is
  `removed` and one is `added`.
- A connection and a model with another name are always different ones, because two of them often say the same.
- When several steps change their places, the smallest number of them is `moved`.

## Risk

| `risk` | When |
| --- | --- |
| `riskier` | The package may do more, or fewer people and checks look at it |
| `safer` | The opposite. Swapping the two versions turns each `riskier` into `safer` |
| `unclear` | Something that guards an action is different, and the file does not show whether it is more or less. Show it beside `riskier` |
| `neutral` | It gives nothing and takes nothing, and nothing that acts or decides uses it. A title, a text for an agent, a read, another name of a rule or a step |

What makes a change riskier:

- **Limits.** A higher number, a shorter period with the same number (5,000 an hour is more than 5,000 a day), a limit for each agent
  instead of one for the area, a limit less, or none. Another currency, `case` instead of a day, or more here and less there is `unclear`.
- **Approvals.** Never, a person less, asked less often, a longer deadline, approving one's own, deciding several together. Another role is
  `unclear`: who has it stands in the settings of the area. The format knows only roles in `by`, so an approval cannot go to one
  person.
- **Agents.** `act` instead of `read`, an action among the tools, more money, tokens, calls or time.
- **Actions.** A new one, a wider input, an effect that cannot be taken back, a key with more parts, a check that accepts more, fewer fields in
  `depends_on`.
- **Workflows.** A new start, a longer deadline, `continue` after a failure, a new step that acts, a question or a rule less, an action whose
  condition holds more often. An action that passes a question or a rule on its way is `unclear`.
- **What keeps an action from being done.** An `end` in a branch and a wait, when an action comes behind them: without them, less often or
  shorter is riskier. An `end` or a wait behind which nothing is done is `neutral`.
- **How long an entry holds.** A later last day, and the state `approved`, of an action, a rule, a read and an object: the gateway refuses
  an action when one of them does not hold today.
- **Another name.** An action, an agent or a workflow with another id is `unclear`, although it says the same. For a Runtime it is a new
  one: what an action did under the old name counts no more, so the [same work](gateway.md#the-same-work-is-done-once) can be done a second
  time; its limits begin anew; a [stop](stops.md) for the old name does not hold for it; and an agent and a workflow need an
  [identity](identities.md) again. When only the name on the page should be another one, change the `title` and leave the `id`.
- **Connections, policies and tests.** A new connection, one with an account of its own, a `permit` that fits more or a `forbid` that fits
  less, a test or an expectation less.

What an action, a rule or a person decides *from* is `unclear`: the input of a rule, the question and its choices, the columns of a table. The
same holds for what a step hands on, when it reaches one of them, also through other steps, the result of a loop or the output of a workflow
that another one starts. A read for the letter at the end stays `neutral`.

The schemas on this way let a value through or stop the run: the input of a workflow that acts, the input and the output of a rule, a read or an
agent that such a step uses, also as a tool or through a helper. Another limit, list of values, format or currency there, a value that may be
missing or empty, or another type is `unclear`. A field that is new or gone stays `neutral`: what uses it changes too, or the check of the
package finds it.

Whether a condition holds more often is read from its text: `amount > 500` became `amount > 800`, or one more part joined with `and`.
Everything else is `unclear`. The values of a decision table and the expressions of a rule are always `unclear`, because only a person knows
which answer is the careful one.

What an agent is told is `neutral` on purpose. The gateway holds the limits, whatever the text says.

## Who uses it

`usesOf(model, { part: 'rules', id: 'refund-allowed' })` gives everything that uses a thing of the package: first what names it, then what names
that. `through` says what stands between: the rule is used by an agent, the agent by a workflow, and the workflow by two tests. A file is
there once, with the shortest way, and `places` has each place in it, with the step.

A rule cannot name another rule in this format, so a chain goes through an agent or a workflow.

## How long it takes

Two versions at the limits of the format are compared in a few seconds, however they are written, and two of a usual size in a few milliseconds.
`__tests__/large.test.ts` has the shapes that took a minute before: 200 steps that each wait for all earlier ones, 200 renamed steps that each
name the next one, and 100 expectations in each test. For something new in a comparison this means: find the partner of a thing by a key
(`pairBy`), and never look through the other side for each one.

## A new field of the format

`packages/agent-spec/src/changes/table.ts` has one line for each field: how it is compared, and whether more of it is riskier. The tests fail

- when a field has no line, or a line has no field;
- when a field can be left out and the table does not say what holds then, or says something else than its description;
- when a field that names another file is missing in `references.ts`.

A new line brings a new key, and the page needs a sentence for it.

Both kits write every field too. `packages/adk/src/kit/__tests__/schema.test.ts` names a field that the TypeScript side cannot write. For Python,
write the field in `packages/agent-spec/fixtures/v1/everything`: then the guard `scripts/__tests__/python-kit-packages.test.ts` fails until
`sdks/python/src/nexgile_adk` can write it and `sdks/python/tests/packages/everything.py` uses it.
