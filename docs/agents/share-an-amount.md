# 100 euros go to three, and no cent is missing

An invoice of 100.00 euros belongs to three cost centres. `round(100 / 3, 2)` gives each of them 33.33, and together that is 99.99. The accounts refuse the booking, or somebody looks for the cent at the end of the month. An agent that does it in its head is worse: its parts look right, and nobody adds them up.

So let code do it. `share_out` gives each item of a list its part of an amount, and `in_parts` cuts an amount into equal parts. All parts together are **exactly** the amount, every time.

| Expression | Result |
| --- | --- |
| `in_parts(100, 3)` | `["33.34", "33.33", "33.33"]` |
| `in_parts(100, 3, 0)` | `[34, 33, 33]` |
| `in_parts(-0.05, 3)` | `["-0.02", "-0.02", "-0.01"]` |

## In a workflow

The workflow gets the cost centres with their shares, reads the invoice, and gives each centre its part:

```yaml
id: split-an-invoice
title: Split an invoice over the cost centres
time_zone: Europe/Berlin
triggers: [{ id: by-hand, kind: manual }]
case: { key: "${input.invoiceId}" }
deadline: 1d
input:
  type: object
  properties:
    invoiceId: { type: string, maxLength: 40 }
    centres:
      type: array
      minItems: 1
      items:
        type: object
        properties:
          centre: { type: string, maxLength: 20 }
          share: { type: string, format: decimal }
        required: [centre, share]
  required: [invoiceId, centres]
steps:
  - id: invoice
    title: Read the invoice
    kind: read
    read: get-invoice
    with: { invoiceId: "${input.invoiceId}" }
  - id: split
    title: Each centre gets its part
    kind: data
    results: { lines: 'share_out(${input.centres}, ${steps.invoice.output.amount}, "amount", "share")' }
  - id: over
    title: Every cent has its centre
    kind: end
    result: split
output: { lines: "${steps.split.output.lines}" }
```

Each item of `lines` has the fields of its centre and a new one, `amount`. An action that books them gets the list as it is.

### How large each part is

- **Without a share** all parts are the same: `share_out(${input.centres}, ${input.total}, "amount")`.
- **With the name of a field** at the end, each part is as large as that field says. It can be a percentage, an area in square metres, a weight, a number of people, or the price of the line.
- **The shares are taken beside each other.** They do not have to be 100 together: 1, 1 and 2 give a quarter, a quarter and a half. So shares of 10 and 20 give a third and two thirds, and not 30 percent of the amount. When they have to be 100, ask for it in a step before: `sum(${input.centres}, "share") == 100`.
- **A share of 0** gives a part of 0, and the item stays in the list.

### Who gets the cent that is left

The one that lost the most by the rounding, and of two that lost the same the one that comes first in the list. So the same list and the same amount give the same parts each time, also on another day and in another program. No part differs from its exact share by a whole cent.

### How small a part can be

- **An amount with a currency** is cut as its coins allow: to the cent in euros, to whole yen, to a thousandth in dinars.
- **A number without a currency** gets two digits after the point.
- **Pieces, pallets and people** cannot be cut. Write a 0 at the end: `share_out(${input.lines}, ${input.pallets}, "pallets", "weight", 0)`. Any number from 0 to 6 is possible, such as 1 for tenths of an hour.

### A credit note

An amount below zero is shared out in the same way, with a minus. When the list and the shares are those of the invoice, each centre gets back what it had paid, to the cent. So keep the list of the invoice, and do not write the shares again.

## Instalments

`in_parts` gives a list of amounts. Each of them gets its day in a second result:

```yaml
- id: plan
  title: The plan for the instalments
  kind: data
  results:
    amounts: 'in_parts(${input.total}, 12)'
    instalments:
      each: "${steps.plan.output.amounts}"
      fields: { amount: "${item}", due: 'date_add(${input.first}, ${index}, "months")' }
      only: true
```

The first instalments are a cent larger, never the last one. That is what most people expect of a plan.

## When an agent needs it

An agent is asked "How much does each department pay?", and a model calculates by guessing what comes next. Give it a rule with this expression as a tool. The agent says who gets a part and with which share, and the Runtime calculates:

```yaml
id: split-over-centres
title: What each cost centre pays of an amount
description: The part of each cost centre by its share. All parts together are exactly the amount.
input:
  type: object
  properties:
    amount: { type: string, format: decimal, currency: EUR, description: The whole amount }
    centres:
      type: array
      minItems: 1
      maxItems: 100
      items:
        type: object
        properties:
          centre: { type: string, maxLength: 20 }
          share: { type: string, format: decimal, minimum: "0", description: "How large its part is beside the others, such as 50, 30 and 20" }
        required: [centre, share]
  required: [amount, centres]
output:
  type: object
  properties:
    lines:
      type: array
      items:
        type: object
        properties:
          centre: { type: string }
          share: { type: string, format: decimal }
          amount: { type: string, format: decimal, currency: EUR }
        required: [centre, share, amount]
  required: [lines]
expressions: { lines: 'share_out(${input.centres}, ${input.amount}, "amount", "share")' }
state: approved
source: { kind: document, ref: cost-centres.pdf, place: page 1 }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
```

In the file of the agent it stands with its other tools: `tools: [read:get-invoice, rule:split-over-centres]`. The [record](record.md) keeps what the rule was asked and what it gave.

## What stops a run

Each of these ends the step with a sentence that says what is wrong, because a part of the amount would be lost without a word:

| What is there | Code |
| --- | --- |
| The list is empty, or every share is 0. Then nobody gets the amount | `wrong_value` |
| A share is below zero | `wrong_value` |
| The amount has more digits than a part can have, such as 100.005 euros. Round it first: `round(…, 2)` | `wrong_value` |
| The shares are amounts in two currencies | `wrong_currency` |
| An item has no share. Take only those that have one: `where(…, "share")` | `missing` |

The check of the package says most of it before the first run: a list that may be empty, a share that may be missing, a field that is there already.

## In Studio

In a step of the kind **Data**, press **Share out an amount**. The form asks for the amount, the list, how large each part is, and what the field with the part is called. What comes out shows below it, with the values of the last [try](try-a-draft.md).

## In the kits

```ts
const split = w.data('split', (data) => ({
  lines: data.result('lines', input.centres.sharing(invoice.output.amount, 'amount', { by: 'share' })),
}), { title: 'Each centre gets its part' })
```

```python
split = w.data("split", title="Each centre gets its part")
split.result("lines", share_out(c.input.centres, invoice.output.amount, "amount", "share"))
```

`input.total.inParts(12)` and `in_parts(c.input.total, 12)` cut into equal parts. Every function with an example stands in [Reshape data](reshape-data.md#every-function-with-an-example).

## What it does not do

- **It does not know the rules of your country.** Some taxes are calculated for each line and some for the whole invoice, and then the sum of the lines can differ from the invoice by law. Which way is right for you says your accountant, and a [rule](package-format.md#rules) can say it to the Runtime.
- **It does not repair parts that came from outside.** When a supplier writes lines that do not add up, compare them with the amount in a [guard](expressions.md), and let a person look.
