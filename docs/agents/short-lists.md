# Long lists in a short form

For whoever builds an agent that reads long lists. An agent looks at 300 open orders. As JSON, each of them says `"orderId"`, `"customer"`, `"day"` and `"total"` once more, and the model reads these words 300 times. Every token costs money, and every call of the model sends the whole list again.

With `lists` the names of the fields stand there once, and each entry is one line:

```text
orders[300]{orderId,customer,day,total}:
  2026-4401,Lamps and more,2027-03-01,"12.50"
  2026-4402,"Paper, pens and ink",2027-03-04,"25.00"
  …
```

Only the text for the model is another one. What the Runtime keeps, shows and hands on stays as it is.

- [Switch it on](#switch-it-on)
- [What gets shorter](#what-gets-shorter)
- [The answer of the agent](#the-answer-of-the-agent)
- [What it saves, and where people see it](#what-it-saves-and-where-people-see-it)
- [In a step of a workflow](#in-a-step-of-a-workflow)
- [How the form is written](#how-the-form-is-written)
- [What it does not do](#what-it-does-not-do)

## Switch it on

The area needs the part `flows`, from the page [**New parts**](new-parts.md#turn-a-part-on-and-off) or from its [settings](runtime.md#new-parts-of-an-area). A release that asks for the short form is not activated in an area without it, and says so. Then the agent says it in its file, or in Studio under **Lists** in the form of the agent:

```yaml
# agents/payment-planner.yaml
lists:
  as: itself
```

| Value | What the model gets |
| --- | --- |
| `json` | JSON, as without `lists` |
| `table` | The short form for each list of objects |
| `itself` | The short form for lists of similar objects with more than ten entries, and only where it is shorter. JSON for all others |

`as` holds for every place in the prompt. Each place can say something else:

```yaml
lists:
  as: itself
  input: json         # what the step gives to the agent
  tools: table        # what its reads, actions, rules and helpers answer
  knowledge: json     # the objects and rules of the package that it is told about
  answer: table       # its own answer
```

In TypeScript that is `lists: 'itself'` or `lists: { as: 'itself', answer: 'table' }` in `agent(…)`, and in Python `lists=short_lists("itself", answer="table")`.

A Runtime that is older than this field refuses the package. Write `lists` when all of your Runtimes know it.

## What gets shorter

- What a step gives to the agent, what stands in its memory, and what its reads, actions, rules and helpers answer.
- The objects and rules of the package in its instructions.
- A list inside of an object, and an object inside of each entry when all entries have the same: `place{city,land}` is one group of columns.

What stays as it is: files, pages of the web, and what a program of the agent has printed. They are texts of somebody else, also when they look like JSON.

**Hidden values stay hidden.** The [content checks](content-checks.md) look at the values first, with their names beside them, and the short form is made from what they left. A value cannot begin a new line or a new column either: a text with a line break, a comma or a quote stands in quotes.

**A long answer of a tool** is cut when it is too long for a model. When it fits in the short form, the model gets it whole.

## The answer of the agent

`answer` says how the agent writes its own answer:

| Value | What the model is asked for |
| --- | --- |
| `json` | JSON, and nothing else is taken |
| `table` | The short form |
| `itself` | JSON, and the short form when a list has more than ten similar entries |

Without `answer`, `as` holds, and `as: table` leaves the choice to the model.

The Runtime reads the answer back and checks it against `output` like JSON: the names, the kinds, the limits, and the number of entries that the model has written in the brackets. When something is wrong, the model is told what and where, and is asked once more, exactly as with broken JSON. The steps after it see no difference.

An agent that people [talk with](conversations.md) answers in words. For it, `answer` does nothing, and the [check](checks.md) says so.

## What it saves, and where people see it

Measured with 300 orders of eight fields: 20,532 tokens as JSON and 8,914 in the short form, which is 57 % less. A list with long texts saves less, because the texts stay as long as they are. A list whose entries have different fields has one line for each field and saves little or nothing. With `itself` it then stays JSON.

- **On the page of a run** in the Console, under **Agents and costs**: which lists the model had, in which form, the text itself, how many tokens each has and would have had as JSON, and what this saved in money. The tokens are counted by the Runtime and not by the vendor, so they say "about". The money is worked out from the price of a token of this call, and is missing when the model has no price.
- **In the record**: `lists.sent` with each call that has another list than the one before, and `lists.read` for an answer in the short form. Both have numbers and names of tools, and no value of a list.
- **In Studio**, when somebody [tries a draft](try-a-draft.md), beside what the model was asked.

Models read this form well, and yet it is another text than before. When an agent has [test cases](case-tests.md), run them before you release the change.

## In a step of a workflow

A step `data` can write the form for another program, and read it:

| Expression | Result |
| --- | --- |
| `to_short_table(${steps.plan.output.payments})` | The list as a text in the short form |
| `parse_short_table(${steps.ask.output.text})` | The value that stands in such a text |

[Put lists together and reshape them](reshape-data.md#texts-for-other-programs) has both with an example. An agent does not need them for its own lists.

## How the form is written

It is the open form [TOON](https://github.com/toon-format/spec), version 4.4. Studio, the Runtime and the kits use one program for it, which passes all official test cases of the description.

- `name[3]:` is a list with three entries. `name[3]{a,b}:` says that each entry has the fields a and b, and one line follows for each.
- Two spaces more at the beginning of a line say that it belongs to the line above.
- `null` is a field without a value. An entry that has not all fields of the others makes the list one without columns: each entry then begins with `- `.
- A text stands in quotes when it could be taken for something else: `"12.50"`, `"007"`, `"true"`, an empty text, and one with a comma, a colon, a quote, a bracket or a line break. Amounts are texts in a package, because no digit may get lost, so they have quotes.
- The number of entries has to be right. A text with another number is refused.

## What it does not do

- It does not leave out entries or fields. Whoever needs fewer takes them away before, with `where` and `pick` in a step [`data`](reshape-data.md).
- It changes nothing in what is stored, in files, or in what systems get.
- A list that cannot be written and read back without a loss stays JSON.
