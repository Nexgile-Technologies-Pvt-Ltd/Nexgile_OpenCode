# Flows and agents of other packages

The credit check belongs to the finance team. The sales team needs it for every offer. With this part the package of the sales team **calls**
the flow of the finance team instead of copying it, and an agent **asks** an agent of the other package. The rules, the notes and the systems
of the credit check stay with the finance team, and only the result comes back.

**What it needs:** both packages are installed in the same area of a [Runtime](runtime.md), and the area has the part `flows`
(an administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or its settings say `features: [flows]`). Without the part a release that calls another package, or one with a team of more than one level, cannot be activated
there (`missing_features`).

## Offer something to others

Nobody may call a flow or ask an agent of your package before its file says so. `open_to` names the packages that may:

```yaml
# credit-check/workflows/check-customer.yaml
id: check-customer
title: Check the customer
open_to: [new-offer]
```

An agent has the same field. It needs an `input` then, because whoever asks has to know what to give. `*` and other signs for "everybody"
do not exist: whoever is new is added by a new release, and the comparison of the two versions shows it to whoever approves it.

What you offer is a promise. A change of it that breaks a caller is the next first number: 4.0.0 after 3.2.0. [Which release](#which-release)
says what happens then.

## Call a flow

A step of the kind `workflow` names the other package, the releases that it takes, and what it expects:

```yaml
- id: check-customer
  kind: workflow
  package: credit-check
  release: ^3.2
  workflow: check-customer
  expects:
    input:
      type: object
      properties:
        customerId: { type: string, minLength: 1, maxLength: 40 }
        amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" }
      required: [customerId, amount]
    output:
      type: object
      properties:
        onAccount: { type: boolean }
      required: [onAccount]
    changes: true
  with: { customerId: "${input.customerId}", amount: "${input.total}" }
```

- **`expects`** is what this package relies on. The check of your package knows the other one only from here, so it needs no access to it.
  Take over what the other package offers, and leave out what you do not need: fields that `output` does not name never come to you.
- **`changes: true`** says that the other flow may change something in a business system. Without it, a release that changes something is
  not taken. So nobody finds out later that a harmless question writes something.
- An agent of another package is a helper with the same three fields: `package`, `release`, `expects`. `output` is needed there.
  `hands_over` is not possible: the other agent has rights of its own.

In TypeScript and in Python, the other flow is an entry like the ones of your own package:

```ts
const checkCustomer = otherWorkflow('credit-check', 'check-customer', {
  release: '^3.2',
  input: { customerId: text({ maxLength: 40 }), amount: decimal({ currency: 'EUR' }) },
  output: { onAccount: boolean() },
  changes: true,
})
```

```python
check_customer = other_workflow(
    "credit-check", "check-customer", release="^3.2",
    input={"customerId": data.text(max=40), "amount": data.decimal("EUR")},
    output={"onAccount": data.boolean()},
    changes=True,
)
```

## Which release

| You write | It takes |
| --- | --- |
| `^3.2` | 3.2.0 and every later release up to 4.0.0 |
| `~3.2` | 3.2.0 and its corrections, up to 3.3.0 |
| `3.2.0` | this release alone |

A release fits when it takes everything that `expects.input` may hold, gives everything that `expects.output` needs, names your package in
`open_to`, and changes something only with `changes: true`. The check says what does not fit, and at which field.

**The release is chosen once, when the case begins**, and kept until its end, also when the program stops in between or somebody activates
another release meanwhile. The active release of the other package is taken when it is in the range. If it is not, the newest one in the range
that was active before is taken, so a caller of `^3.2` goes on when the finance team activates 4.0.0. What the other package itself calls is
chosen in the same moment. When there is none, the case begins all the same, and the step that needs it fails with `other_missing`. Write
`on_failure` for it, as for every step.

## Whoever changes a release hears who uses it

| When somebody | the Runtime |
| --- | --- |
| activates a package that uses one that is not here | refuses with `packages_later`. An operator who has read it can confirm it: the steps that need it fail until it is here |
| activates a package whose other one is here and does not fit | refuses with `missing_packages`, and says what does not fit |
| activates a release that breaks others that use the package | refuses with `breaks_others`, and names each of them with what breaks. A release with the next first number breaks nobody: whoever is written for the old one stays with it |
| retires a release that others use | refuses with `used_by_others` and their names, until somebody confirms it |
| revokes the key of a release | takes it from everybody at once, and the list of problems says who has lost it |

The page of a release in the [Console](console.md) says what it uses and who uses it. [Releases](releases.md) has the rest.

## Whose rights, whose limits, whose money

The other flow runs as its owner made it, and nobody who calls it gets more than its result.

| What | Whose it is |
| --- | --- |
| Tools, connections, policies, scripts, the business map | Those of the other package. The caller names none of them, and they need no place in its own files |
| In whose name | A case that works [in the name of a person](person-access.md) does so in the other package too, and the policies there decide what this person may do. Any other case works in the name of the flow or the agent that is called |
| Approvals and questions | Those of the other package. Its people decide, and the approval shows them their own case |
| Limits of an action | Those of the other package, counted over everybody who calls it |
| Models | The roles and labels of the other package, in the settings of the area. An agent asks its own models |
| Rules about texts of the area and of the company | They hold for both |
| Only reading | A caller that only reads (`mode: read`, or no `changes: true`) never starts something that changes. The Runtime holds this in every call, whatever a model says |
| Stops | A stop of the package, the flow or the agent that is called holds it for everybody. A stop of the caller holds what it has called too |
| Time | Each has its own deadline. While an agent waits for one of another package, its own time does not go on |
| Money of a case | The `budget` of the workflow that calls counts for everything below it, also in other packages, and the other flow has its own beside it. The budget of an agent counts for its helpers in the same way |
| [Budgets of the area](budgets.md#when-one-package-calls-another-one) | A call asks the budget of the package that it calls |

**Only the result comes back:** the fields of `expects.output`. What the other flow read, decided and wrote stands in its own record. When it
fails, the caller hears the code and its sentence without the values of the case.

## The record

The called flow, and each answer of an agent of another package, is a run of its own in the same case. Both name each other: the run that
called has "Runs that it started" and the releases that it chose, and the other one says which run of which package has started it. The page
**Agents and costs** has both in one tree. In the [record](record.md), `run.started` holds `uses` with the releases and `startedBy.package`, and for
an agent `startedBy.agent`.

What it cost stands at both packages and once in the total: [Reports](usage.md#when-one-package-calls-another-one).

A run that is repeated repeats what it has called too, with the releases of the first time. Actions keep their keys, so nothing is booked twice.

## Teams with more than one level

A helper can have helpers too. The agent of the step, its helpers and theirs are three levels, and there are no more, also when some of them
belong to other packages. Nobody may ask, over others, for itself: the check finds such a circle inside of a package, and the Runtime finds one
over several when a release is activated. [Teams of agents](teams.md) has the rules.

For its supervisor, an agent of another package is one helper: it takes one of the places of `at_once`, and what its own helpers use counts for
the budget of the whole team. Its answer is something that was read, like that of a business system: a sentence can
[rest on it](sources-of-answers.md), and a [judge](judges.md) sees it among the sources. What it has read itself stays with its package.

## Tests

The other package does not have to be there for a test. `others` says what it answers:

```yaml
others:
  - { package: credit-check, workflow: check-customer, with: { customerId: C-1 }, gave: { onAccount: false }, takes: 2h }
  - { package: credit-check, agent: credit-expert, gave: { why: Two of the last ten payments came late. } }
  - { package: credit-check, workflow: check-customer, refused: { code: run_failed, message: The credit check is not there. } }
```

- The first entry that fits counts. `with` holds the fields that have to be the same; without it, the entry answers everything.
- `takes` lets the clock of the test run on, as if people had decided there.
- `gave` has to have the shape of `expects.output`: a test cannot promise what your package does not expect.
- `refused` without `takes` is a call that does not begin: the step hears this code and this message at once. With `takes` the other flow began
  and failed, and the step hears `run_failed` with the code.
- A test that is asked for something without an entry fails, and the result names the call and the lines that are missing.
- A test that Studio makes from a [try](try-a-draft.md) or from a conversation has the answers of that try under `others` already.

**The people of the other package** need no answers in such a test, because nobody there is asked. A stand-in never changes a business system, so
a test that has to see a change needs the real package.

**With the real package:** give it to the command, as a folder or as a signed file. What has no entry in `others` is then asked for real:

```sh
nexgile-agents test --with ../credit-check
```

- Its business systems are made up as those of your own package are, from `systems/` of its package. A test can say what they hold at the
  beginning (`start`), also when your own package has no such connection.
- When its people are asked, the test answers at the step **of your package** that calls: `{ step: check-customer, by: role:finance-lead, answer: "yes" }`.
- The tests of the other package do not run here. They are its owner's.

Studio runs the tests of a project alone, with `others`. A try of a draft in a Runtime takes the active release of the other package there, and
what would change something is only noted down, there too.

## In Studio

With the switch `studio.gaps.flw`, a step of the kind **Other workflow** on the [picture of a workflow](canvas.md) has the choice **Project**:
this one, or another one of the company with a signed release that names this package in `open_to`. The page writes the rest: the flow, the
releases (`^3.2.0` for "3.2.0, newest of 3"), and `expects` as this release offers it. Nobody has to copy a shape by hand.

- **It wants | Gets** says what the other flow is given, and **What comes back** what the next steps can use. What it gets is filled in below, as
  for a flow of the same project.
- Under it stands whether the call would be taken: **Its owner allows this project to call it**, or what does not fit. **Take over what 3.3.0
  says** writes the shape of a later release into the step.
- A field of an agent, **Project** in its team, does the same for a helper.
- **Open "Credit check"** leads to the other flow, for whoever may see that project. A project that is shut to a person is not in the choice, and
  no page says that it exists: the step says that there is no such project with a release that they can see.

Studio knows what a project offers from its signed releases, and keeps it when a release is signed. A release from before this part was there
offers nothing, and the next one does. A program asks with `studio.packages.list` and `studio.packages.get`
([Studio for programs](studio-for-programs.md)).
