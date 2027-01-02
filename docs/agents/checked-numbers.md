# One digit of an account number is wrong

An agent reads an account number from a scan and takes an 8 for a 0. A customer types one in a chat and leaves a digit out. A model fills in a digit that it could not read. Each of them looks like an account number, and the bank answers days later, or the money goes to somebody else.

Most such numbers say by themselves whether a digit is wrong: one or two of their signs are worked out from all the others. Say in your package what a text is, and the Runtime holds it against them before it leaves:

```yaml
# a shape
type: object
properties:
  account: { type: string, format: iban }
  bank: { type: string, format: bic }
required: [account]
```

| `format` | What it is | What is looked at |
| --- | --- | --- |
| `iban` | The number of a bank account, in the 89 countries that have one | The length of the country, where letters and where digits stand, and two check digits |
| `bic` | The code of a bank, also called SWIFT code | The form alone: 8 or 11 signs. It has no check digit |
| `routing-number` | The number of a bank in the United States | 9 digits, the beginning, and one check digit |
| `vat-id` | A tax number of the European Union, Great Britain, Switzerland or Norway, with the letters of its country in front | The form of the country, and its check digits. A few countries have none that anybody has published |
| `gtin` | The number on an article: GTIN, EAN or UPC | 8, 12, 13 or 14 digits, and one check digit |

It works in the input and the output of everything: a workflow, an agent, a read, an action, a rule, a form, and what is kept in a [memory](memory.md). In the kits it is `iban()`, `bic()`, `routingNumber()`, `vatId()` and `gtin()` ([TypeScript](kit-typescript.md)), and the same with `_` in Python.

**How somebody writes it does not matter.** `DE89 3704 0044 0532 0130 00`, `de89-3704-0044-0532-0130-00` and `IBAN: DE89370400440532013000` are one number. A step, a system, a key and a limit get it as `DE89370400440532013000`, so the same account is never two. Where you compare it with one of your own, in a condition, a table or a [policy](policies.md), write yours like this too.

## Who hears that it is wrong

| Where | What happens |
| --- | --- |
| A person fills in a form, in the Console or in a chat program | It stands at the field: "At least one digit or letter in this number is wrong or missing. Compare it with the paper or the message that it comes from." What they wrote stays there |
| An agent answers with it, or calls an action or a read with it | It is told what is wrong and answers again, as after [any answer that does not fit](agent-step.md#the-answer). Nothing was sent |
| A program starts a workflow with it | The start is refused, with the field and the code `wrong_digit`. See [below](#when-the-workflow-itself-shall-deal-with-it) for the other way |
| A step hands it to an agent, a rule, a script or an action | The step fails with the code `input`, before anything was sent |
| A system of yours says it | It is taken as it is. See [the next part](#a-wrong-number-that-is-in-your-system-already) |

Nobody is ever told what would be right. A number with one wrong digit has many right ones beside it, and a payment to one of them is a payment to somebody else. So the message says "look at it again where it comes from, or ask for it again".

## A wrong number that is in your system already

There is always a supplier whose account number has been wrong for years. A read that finds this supplier must not fail because of it. So what a system, a script, another agent or an [event that a run waits for](starts.md#for-a-run-that-waits) says with a wrong number is taken as it is. A number of it that is right loses its spaces; a wrong one stays as it stands there.

It is found where it is used: an action with `format: iban` in its input does not send it.

## A number that is hidden

Account numbers are [hidden from models](content-checks.md) unless your area says otherwise: the agent sees `[iban 1 kfzqt]`. It hands this sign on, and the true number is looked at when it goes to a system.

A number with a wrong digit is often no account number to the content checks, so it stays readable. Behind the word "IBAN" it is hidden too. When such a one is wrong, the agent cannot see which, and it is told only this: "the hidden value is not a right IBAN: at least one digit or letter in it is wrong. Ask for it again, and never guess it."

## When the workflow itself shall deal with it

A start, an agent or a form with `format: iban` takes no wrong number. Sometimes a wrong one is a case of its own: a customer wrote it in a letter, and somebody has to ask them. Then leave `format` out, and let the workflow ask with `is_right_number`:

```yaml
# workflows/new-account.yaml
id: new-account
title: Write down a new account
time_zone: Europe/Berlin
deadline: 2d
input:
  type: object
  properties:
    customer: { type: string }
    account: { type: string, maxLength: 60 }
  required: [customer, account]
case: { key: "${input.customer}" }
triggers: [{ id: letter, kind: api }]
steps:
  - id: look
    title: Is the number right?
    kind: choose
    branches:
      - id: wrong
        title: A digit is wrong
        when: not is_right_number(${input.account}, "iban")
        steps:
          - { id: ask-again, title: Ask the customer again, kind: end, result: ask-again, message: "A digit of the account number is wrong. Ask the customer for it again." }
    otherwise: { title: It is right, steps: [] }
  - { id: written, title: It can be written down, kind: end, result: written }
```

The function knows all five words of the table, and it also looks at the true value of a hidden number. It works in every condition and in the cells of a [decision table](decision-tables.md). More about it: [Expressions](expressions.md).

## What it cannot do

- **It says nothing about whose account it is.** A right number can belong to anybody, also to somebody who wrote you a [false email](who-sent-it.md). Confirm every new account at a telephone number that you know already.
- **It does not say that the account is open**, or that the tax number is still valid. Ask your bank, or the service of the European Union for tax numbers, with a read of your own.
- **Two mistakes can look right.** Of 97 numbers with several wrong signs, about one fits by chance. One wrong digit is always found in an IBAN, a routing number and an article number. Two neighbours that changed places are always found in an IBAN, and mostly in the others.
- **A Runtime from before this version refuses a package with one of these words**, and names the place. Bring the Runtime up to date first.
