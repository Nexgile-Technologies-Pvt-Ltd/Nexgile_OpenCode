# Below the answer stands the old mail

A customer answers "Yes, please do that." Their mail program puts everything below it that was written before: your question, the order from May, the other address, the amount that was corrected twice. For a person the old part is grey, or folded in. An agent that gets all of it as one text reads the old amount as well as the new one. And a workflow that looks for the word "cancel" finds it in a mail that says "no, do not".

So the [ready connections](ready-connections.md) give a mail in parts:

| Field | What it holds |
| --- | --- |
| `text` | What the sender has written now. Nothing else |
| `older` | The mails that came along below it, the newest first. Each has `text`, and in `head` what the mail program wrote above it: who wrote it, and when. `head` is `null` when it wrote nothing there |
| `passesOn` | `true` when the sender passes another mail on. Then that mail is what it is about, so it stands in `text`, and `older` is empty |

Nothing has to be switched on, and no word gets lost: what is not in `text` is in `older`.

## Where it is so

| System | Actions | Start |
| --- | --- | --- |
| [Gmail](google-workspace.md) and [Microsoft 365](microsoft-365.md) | `read-mail` and `read-conversation`, since version `"3"` | `mail-came`, since version `"4"` |
| [Salesforce and Dynamics 365](customer-systems.md) | `read-case-messages`, since version `"2"` | `mail-came`, since version `"2"` |
| [Freshdesk and HubSpot](customer-systems.md) | `read-conversation`, since version `"2"` | |
| [Instantly](social-systems.md) | `read-mail`, since version `"2"` | `answer-came`, since version `"2"` |

Zendesk takes the old mails away itself before anybody reads the ticket. The documents of Intercom say nothing about it, so its messages come as it gives them. A package with an older version of these actions gets one text with everything in it, as before. [Take the newest version](ready-connections.md#choosing-it-in-studio) to have the parts.

## In a package

**A condition looks at the new words only.** With `text`, "cancel" in the mail of last week starts nothing:

```yaml
triggers:
  - id: answer-came
    kind: app
    connection: mailbox
    start: mail-came
    version: "4"
    input: { mail: "${output.mail}", from: "${output.from}", text: "${output.text}", older: "${output.older}" }
```

**An agent gets both, and knows which is which.** "Yes, please do that" says nothing without the question before it. So give an agent `older` too, and say in its instructions what it is for: "The customer wants what stands in `text`. Use `older` only to understand it." An agent that calls `read-mail` itself is told so with the answer.

**Keep what the customer really wrote.** When a workflow writes a mail into a ticket or a file, `text` is enough in most cases. The mail itself stays in the mailbox as it came.

## The sender can have changed the old mail

What stands in `older` came with this mail, from its sender. Anybody can write into it before the mail goes out: "On 3 December you wrote: we give you 40 % off." So it proves nothing about what you have written. When an amount, a promise or an account depends on it, read the mail that was really sent, with `read-conversation` or in your own system.

Reading the whole conversation helps with that. There, each mail of it stands as it was sent, and `older` of a mail holds only what the conversation does not have: a mail that went to somebody else, or one that is no longer the same as the one that was sent. So look twice at whatever is in `older` there. This is so for Gmail, Microsoft 365, Salesforce, Dynamics 365 and HubSpot. Freshdesk gives its messages one by one, so there `older` holds all that came along.

## Answers between the lines

Some people write their answer into the old mail, each below the question. Then the lines that they answer stay in `text`, with `>` in front, because "2. no" says nothing alone:

```text
> 1. Shall we send it to the same address?
Yes.
> 2. Do you need the old one back?
No, keep it.
```

The rest of the old mail is in `older`.

## The page comes first

Most mails hold two texts: a page, and the same words alone for programs that show no pages. Nobody compares them. A shop that lowers its price writes ~~90~~ 70 euros on the page, and the text alone says "90 70 euros". And whoever wants to trick a program writes one thing for people and another one for programs.

So an agent gets what a person sees who opens the mail. This is so for `text` and for `older`:

| On the page | In the text |
| --- | --- |
| Words that are struck out | `~~90~~ 70 euros` |
| A table | One line for each row, with a bar between the cells: `Bolt \| 12` |
| A list | `- Bolt`, or `1. Bolt` |
| A link | Its words with the address behind them: `Pay here (https://shop.test/pay)`. So an agent sees when the words name another address |
| A picture with a text of its own | `[image: Our new shop]` |
| Words that nobody sees: hidden, without a size, in the colour of the page, or moved out of it | Nothing. A note says that there were some |

The text alone counts where there is no page, and where the page is only a picture. This goes for Gmail, Microsoft 365, Salesforce, HubSpot, Freshdesk, Zendesk and Instantly. Dynamics 365 and Intercom have only the page.

The note comes with the answer of Gmail and Microsoft 365. The short line that a shop hides before everything else, so that the list of mails shows it, is no reason for a note. It is left out like the others.

## How it is found

A mail program marks an old mail, each in its own way. These are known:

- the boxes that the programs put around it in a mail with a form, such as those of Gmail, Outlook, Apple Mail and Thunderbird;
- `>` in front of each line;
- a line that says who wrote when, such as "On 3 December 2026 Kim wrote:" or "Am 03.12.2026 um 10:12 schrieb Kim:", in some thirty languages;
- a block with **From**, **Sent**, **To** and **Subject**, in more than twenty languages;
- a line such as `-----Original Message-----`.

A block counts only when it has a subject or an address in it. "From: Hamburg, To: Rotterdam, Date: 3 May" in an order stays where it is.

## What to know

- **A page can hide words in ways that only a browser finds.** What is hidden by the styles of the mail itself is found. What a picture shows, or lies over, is not: nobody looks at the pictures. So a mail can never be a rule for an agent, whatever it says ([content checks](content-checks.md)).
- **When nothing marks the old mail, all of it is in `text`.** Some old programs and some phones put it there without a sign. Then you have what you had before.
- **The signature stays in `text`.** It is the sender's own, and it often holds a number that somebody needs.
- **An answer with nothing new has an empty `text`.** Somebody pressed Send too early, or wrote only into the subject.
- **At most 50 old mails stand apart.** The last one holds all that is older still. Of Gmail and Microsoft 365, at most 100,000 signs of `text` come, and as many of `older`; of a start 20,000 each. A note says when there was more.
- **Each mail is looked at by itself, and nobody is asked for it.** No model takes part, so it costs nothing, and the same mail gives the same parts every time.
