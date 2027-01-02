# New terms hold from 1 January, and the order is of December

A customer orders on 28 December and wants to send the lamp back on 20 January. Until 31 December your company took things back for 30 days, and since 1 January for 14. The new terms are in the knowledge base. An agent finds them, reads "14 days", and writes "We are sorry, you are too late".

The text is right, somebody has approved it, and it holds today. Only for this order another one holds. The same happens with price lists, tariffs, guarantees, the rules for travel costs, and a discount that has ended.

So the Runtime knows of each document that is found on which days it holds, and of each case of which day it is. Nobody has to switch it on.

## On which days a document holds

| Who says it | For example |
| --- | --- |
| A [field of the document](knowledge-bases.md#only-some-of-the-documents), or the head of a file | `valid from: 2027-01-01`, `gueltig_bis: 2026-12-31`, `effective date` |
| The first lines of the document, or its title | "Valid from 1 January 2027", "These terms apply to orders from 1 January 2027", "Prices 1 July to 31 December 2026" |
| Its owner, with the [approval](knowledge.md) of a page: a first day that was still to come when they approved it | approved on 15 December, from 1 January on |
| A sentence in the part that was found | "For orders placed before 1 January 2027 you have 30 days" |

It reads these words in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish. A month counts from its first day to its last one.

**A sentence speaks for itself, and the first lines for all of it.** A document whose sentence says "orders until 31 December have 30 days" holds for an order of December, also when its first line says "from 1 January".

**When nobody says a day, the document holds on every day.** Then nothing of all this happens. So write the day into the head of the file or into a field: it is the one thing that an agent cannot find out.

## Of which day a case is

| Where the day comes from | For example |
| --- | --- |
| What a system says about the record of the case | `ordered_on`, `orderDate`, `Bestelldatum`, `created_at` of an order, `contract_signed_on`, `travel_date`, `AUDAT` in SAP |
| The input of the run | `{ "order": { "id": 4711, "date": "2026-12-28" } }` |
| Only when no system says one: what somebody has written | "I ordered a lamp on 28 December", "meine Bestellung vom 28.12." |

It knows the day of an order, a purchase, a contract, a booking, a trip, an expense and a damage. A day on which something was delivered, paid or is due is none of them.

Of several orders, the one counts whose number the agent writes into its action. When it names none, the text has to fit one of them.

## What happens

**The agent hears it at once.** Beside the answer of its search stands: "This document holds only from 2027-01-01 on, and the order of this case is of 2026-12-28. Something else can have held on that day. Look for it." When it reads the terms first and the order afterwards, it hears the same beside the order. When nobody has said of which day the case is, it hears only that a document does not hold today.

**Above the part that it reads stands the day too**, when the part itself does not say it: `[Note: This document holds from 2027-01-01 on.]` The line with the day is at the top of a document, and the part that fits the question is often far below.

**It hears it once more before it does something.** That is when it takes a number out of such a document that says what somebody gets: a period such as "14 days", an amount of money, a share in percent, in a text or in a field for money. In the record this is the refusal `another_day`. Nothing is said when the number stands somewhere else too: in a document that held on that day, in what a system says about the order, in a rule, or in the answer of a colleague. That the customer names it does not count.

**What it sends again all the same, a person decides.** So they do for what a step of the workflow sends that an agent has written. They read above the buttons, in the Console and on the card in Slack, Teams or an email:

> **It rests on a text that holds on other days**
> The day of the order is 28 December 2026. This text does not hold on that day:
> - Terms of sale, holds from 1 January 2027 on
>
> "14 days" stands there, and in nothing else that was read for this case. Look what held on that day before you say yes.

**A decision by approved documents** (`use: decide`) waits for a person as well when none of its documents held on that day, whatever number it has. Otherwise the next step of the workflow would act on it by itself. In the request, `askedBy` is `day-check` when a person is asked because of that alone.

Who decides is the role that the action names for its approval, or the owner of the action where it asks nobody. What was read with the access of a person stays with that person: others read neither the title nor the day.

## A search can say which day counts

With `holds_on`, a read finds what held on one day, such as the day of the order:

```yaml
call:
  search: "${input.question}"
  holds_on: "${input.ordered_on}"
input:
  type: object
  properties:
    question: { type: string }
    ordered_on: { type: string, title: Day of the order, format: date }
  required: [question]
```

- **What did not hold on that day is left out**, and the agent hears that there was something: "One more document was found that may not be used here: it does not hold on 2026-12-28." It does not hear what it says. The record names the document, the day and the reason.
- **Others move up.** The Runtime looks at up to 50 parts that fit the question, so twenty new price lists do not hide the old one.
- **A document that says no day is found as before.** So is one in which a sentence speaks of that day, "For orders placed before 1 January 2027 you have 30 days", also when its first line says something else.
- **For a decision** (`use: decide`) counts what the owner had approved for that day. Terms that were approved until 31 December still decide about an order of 28 December when it is January, and the next step of the workflow goes on with them. The approval of today does not help for a day before it. When an owner takes an approval back, it is gone for every day.
- **Who names the day.** When the workflow does (`with: { ordered_on: "${steps.order.ordered_on}" }`), nothing more is asked. When an agent does, its day is compared with the one that a system says for this case. Is it another one, or does no system say one, then a person looks at it before something is done, as [above](#what-happens).
- **The agent is told how.** Did it ask without a day, and a document does not fit the order, then it hears: "Ask this once more with "2026-12-28" as "ordered_on"."
- **Left out, or empty:** every document is found, and for a decision what holds today. So `ordered_on` can stay out of `required`.
- **A day** has its year, its month and its day: `2026-12-28`, `20261228` or a moment with its zone, which is the day in the time zone of the area. With "last December" or "28.12.2026" nothing is searched, and whoever asks hears how it is written.
- A condition of this read with [`today: true`](knowledge-bases.md#only-some-of-the-documents) is compared with this day as well.

It works for the documents of a package, for a knowledge base and several of them as one, and for SharePoint. On the web nobody can say what held on a day, so there it is a mistake in the package (`WRONG_CONNECTION`).

## What you can do so that nobody has to be asked

- **Keep the old terms.** Put "Terms 2026" with `valid until: 2026-12-31` beside the new ones. Then the agent finds what held, and writes "30 days".
- **Let the workflow name the day** with [`holds_on`](#a-search-can-say-which-day-counts). Then the new terms are not even found for an old order.
- **Write the day into the head**, and not only into the file name.
- **Let a system say it.** When the shop keeps the period with the order (`return_days: 30`), this number counts before any document.
- **Put what decides into a rule.** A [decision table](decision-tables.md) with a column for the day of the order gives the same answer each time, and no text has to be read for it.

## What it does not see

- A document that says no day, or says it in another way: "Stand: January 2027", "Version 2027", only a year, a day in a picture.
- A right without a number: "you may send it back" has nothing that can be compared. The agent has heard of the days, and that is all.
- That a period counts from the delivery and not from the order, and which law holds for it. The day of the order decides about the text, and the text about the rest.
- The rules of the business map. Their `valid.from` says since when somebody stands for them, and mostly that is the day on which they were written down.
- What a person sends themselves.

## For developers

- `@nexgile/agent-spec/holding-days` reads both: `spansOfDocument` and `spansOfText` say on which days something holds, `caseDaysIn` and `caseDaysOfText` of which day a case is, `saidNumbersIn` which numbers say what somebody gets. A new language belongs there, with one example that is found and one honest sentence that is not.
- The connectors give `holds` with each found document (`packages/agent-runtime/src/connectors/found-documents.ts`), and `knowledge/found.ts` adds what its owner has said. The event `action.done` keeps it since version 7. Beside the answer itself only the days are kept, without the numbers.
- The gateway compares in `packages/agent-runtime/src/gateway/which-day.ts`. The request keeps what it has found as `otherDay`, and so does the field `otherDay` of an approval in the REST API.
- `dayAsked` of the same package reads `holds_on` for the gateway. The connectors get a day and never a template, and leave out what `isHeldOn` refuses. In the record each of these documents has the day as `on`.
