# Flows and agents of other packages

The credit check belongs to the finance team. The sales team needs it for every offer. With this part the package of the sales team **calls**
the flow of the finance team instead of copying it, and an agent **asks** an agent of the other package. The rules, the notes and the systems
of the credit check stay with the finance team, and only the result comes back.

**How far this is:** a package can be written, checked, compared and tested in its texts, in YAML and in both kits. The Runtime does not run
these calls yet: it refuses to install a package that has one, and one with a team of more than one level, and says which file it is.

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

## Teams with more than one level

A helper can have helpers too. The agent of the step, its helpers and theirs are three levels, and there are no more, also when some of them
belong to other packages. Nobody may ask, over others, for itself: the check finds such a circle inside of a package.
[Teams of agents](teams.md) has the rules.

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
