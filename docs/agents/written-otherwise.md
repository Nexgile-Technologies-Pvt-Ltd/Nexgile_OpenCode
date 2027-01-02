# The same number, written in another way

A customer writes "Where is my order K 4711?" The system has the order as `K-0004711`. Asked for `K 4711`, it says that there is none, and that is true. A person at a counter tries again with a dash, and with zeros in front. An agent that looks once answers "We have no such order". Or it makes a second customer, because the first one is `Müller` and the letter says `Mueller`.

So two things are there: an agent that found nothing hears how else the number can be written, and a workflow without an agent can write it as your system does before it asks.

## An agent that found nothing

When a read of an agent finds nothing, the answer carries a sentence about what it has looked for:

> That nothing was found does not prove that it is not there. "K 4711": this system can have the same number in another way, such as "K4711", "K-4711", "K/4711", "4711", or with zeros in front of its digits. Look with those that you have not tried yet, before you say that there is none and before you make a new one. What you find like this can be of somebody else, so compare it with the rest of what you know before you go on with it. When none of them finds it, say which ways you have looked for.

Nothing has to be switched on. It is so for every read of an agent: of a [ready connection](ready-connections.md), a database, an address of your own, an [MCP server](mcp.md), and for the agents of other platforms that use your reads through the [open door](open-door.md).

| What was looked for | Other ways that it names |
| --- | --- |
| A number with letters: `K 4711` | `K4711`, `K-4711`, `K/4711`, `4711`. From `K-0004711` also `K-4711`, and `0` for an `O` between digits: `INV-2O27-42` |
| A number of digits alone: `4711` | `0000004711`, with ten digits as many systems for companies have it, and from there back to `4711` |
| A telephone number: `+49 (0)170 123 45 67` | `+491701234567`, `01701234567`, `00491701234567`, `1701234567`, and its last seven digits |
| An account number: `DE89 3704 0044 0532 0130 00` | The same without blanks, and in groups of four |
| A name: `Müller GmbH & Co. KG` | `Müller`, `Mueller`, `Muller`. From `Mueller` also `Müller` |
| A number in a longer question: `Where is order K 4711?` | Those of `K 4711` |

- **Nothing found** is an empty list, no record, a count of 0, or the answer of a system that it does not have this (`not_found`). An answer with a reason in it, such as `{ order: null, reason: "closed" }`, is an answer.
- **It is said once.** An agent that tries one of the ways and finds nothing again does not hear the same a second time. So it does not go round in a circle, and its [limits](package-format.md) hold as always.
- **It is no source.** The sentence comes from the Runtime and not from your system. An agent that says "K-0004711 was paid" needs the answer of the system for it, also where [each sentence of an answer needs a source](sources-of-answers.md).
- **The Runtime does not look by itself.** It names ways, and the agent decides. Each further look is a read like every other one: it needs the same rights, it costs a call, and it stands in the record of the run.

Days, amounts, limits and the long numbers that a system makes for itself have no other way of writing, so nothing is said about them.

### What is found can be somebody else's

`4711` without its letter can be a customer, an order or an article. So let an agent compare before it acts, and say with what: "An order belongs to the customer only when the name or the address on it is theirs. If it is not, ask for the number again." Where a change follows, a [person who says yes](approvals.md) sees the record that was found, with its real number.

## A workflow without an agent

A step that reads takes the number as it stands there. Write it as your system does first, with `write_as` in a step `data`:

```yaml
steps:
  - id: as-we-write-it
    title: The number as we write it
    kind: data
    results: { number: 'write_as(${input.number}, "K-0000000")' }
  - id: order
    title: Read the order
    kind: read
    read: get-order
    with: { number: "${steps.as-we-write-it.output.number}" }
```

Each `0` of the pattern is the place of a digit. Letters and signs stand as they are.

| A person writes | `write_as(…, "K-0000000")` gives |
| --- | --- |
| `K 4711`, `k4711`, `K-4711`, `K/0004711` | `K-0004711` |
| `4711`, `No. 4711`, `#4711`, `47 11` | `K-0004711` |
| `M 4711` | An error: this is a number of something else |
| `K 4711/2`, `K 123456789` | An error: a second number, or a digit too many |
| `Order K 4711, please` | An error: it is a sentence. Let a [step with an agent](agent-step.md) find the number first, with the number as its output |

**It never makes another number.** What does not fit ends with the code `wrong_value`, and its words name the pattern: "The text is no number that can be written like K-0000000." With [`on_failure`](package-format.md#the-kinds-of-steps), the workflow can go on, for example to ask the customer again.

**Several groups** fill up each for itself: `write_as("12-345-7", "00-0000-0")` gives `12-0345-7`. Without signs between them, the digits are counted from the end.

In TypeScript it is `input.number.writtenAs('K-0000000')`, and in Python `write_as(c.input.number, "K-0000000")`. Every function of an expression is in [Expressions](expressions.md).

## What it does not do

- **It knows no pattern of your system.** The ways that an agent hears are those that are common. When your numbers look another way, write it in the instructions of the agent: "Our orders have the form K-0004711."
- **No typing mistakes.** `K 4771` for `K 4711` is another number, and nobody can know it.
- **No other word for the same thing.** For "the blue lamp from May" an agent needs a read that looks for words, or the [knowledge](knowledge.md) of the area.
