# A colleague passes a customer's letter on

Anna Miller writes to Eddie, because he is the only person in your company whom she knows: "I cancel my contract." That is on 30 November. Eddie is on holiday. On 4 January he presses **Forward**, and the letter goes to your service, where an agent reads it.

For the mail program this is an email of Eddie, of 4 January. So the cancellation is booked for 4 January, which is too late. The answer goes to Eddie, "Dear Ms Miller, we have cancelled your contract", and Anna never gets it. When she has written that the lamp has burnt her hand, that stands in the record as a letter of Eddie. And when he passes on twenty letters in an hour, the twenty-first waits, because one sender has written so much.

So the Runtime looks into each email that a colleague passes on. Nobody has to switch it on. No model is asked, so it costs nothing.

## How it knows such a letter

Three things have to be true:

1. **The email comes from somebody of your company.** They have a role in the area, or an address at the same company as somebody who has one, or the email went from one address of a company to others of the same company and to nobody else. An address at a large mail service, such as `@gmail.com`, is never that of a colleague, unless this person has a role in the area.
2. **It passes another one on.** The mail program writes above the letter who has sent it, when, and about what: "From:", "Sent:", "To:", "Subject:". It is known as Gmail, Outlook, the mail of Apple, Thunderbird and Notes write it, in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish.
3. **Somebody outside has written the letter.** When it went from Olivia to Eddie and from him to the service, the first one from outside counts, through up to five pairs of hands.

An answer with an older letter below it ("Re: My contract") passes nothing on. What a customer passes on, such as the bill of somebody else, stays their own letter.

## What goes by the letter, and not by the email

| | |
| --- | --- |
| **The day on which it came in** | The day on which Anna has sent it. So a field "Received on" and a sentence such as "We received your letter on 4 January" [are held against that day](came-in.md). When the mail program writes "03/04/2026", both days that this can be are right, and when nobody can read the day, nothing is said |
| **A danger, a request about their own data, a day by which somebody wants something** | stand under Anna's name, [with her day](danger-in-a-letter.md). What lay with a colleague for more than 90 days counts as of today, so that nobody overlooks it. What Eddie has written above the letter is read too: it can be the only place where the danger stands |
| **[One sender with very many](starts.md#one-sender-with-very-many)** | Each person whose letter Eddie passes on counts for themselves |
| **[The limit of messages to one person](messages-to-one.md)** | The first message to Anna is an answer, because she has written |
| **[How she wants to be reached](how-to-reach.md)** | "Please do not call me" holds for Anna, and not for Eddie |
| **[What only she says](their-word.md)** | "I have sent the lamp back" stays her word when Eddie passes it on. "The lamp is here" above the letter is his, and it counts |
| **[One letter to two of your addresses](the-same-letter.md)** | Anna has written to the service and to Eddie, and he passes it on without a word of his own. Then it is the letter that is there, and no second run begins |
| **[The language](their-language.md)** | The answer to Anna goes by her letter, and not by what Eddie has written above it |

## What the agent reads

When an agent reads such an email, or when its work begins with one, it reads before all else:

> Anna Miller ("anna@hill.test") has written the letter, on 30 November 2026. "eddie@shop.test", a colleague, has passed it on.

It reads as well that a period counts from that day, that the answer to the letter goes to Anna, and that the words above it are those of a colleague. **What Eddie asks himself stays his question.** "What do you think of this?" is answered to him, and nobody is asked because of that.

## The answer goes to the colleague

An action sends something to Eddie, and its text begins with "Dear Ms Miller", "Dear customer" or "Dear Sir or Madam". Then it is meant for Anna, and she would not get it.

1. **The agent hears it first.** Nothing has happened. It reads that Eddie has only passed the letter on, and that Anna waits at her own address. It writes to her. In the record this is the refusal `nobody_reads`, as for an [address that nobody reads](nobody-reads-it.md).
2. **When it sends it to Eddie all the same, a person decides**, also where the package asks nobody. They read above the buttons, in the Console and on the card in Slack, Teams or an email:

   > **What is written for the customer would go to a colleague**
   > To: "eddie@shop.test" is a colleague who has only passed the letter on. Most likely anna@hill.test waits for the answer.
   >
   > Say yes only when your colleague is to have this text, such as a draft that they send on themselves.

   With "No, take anna@hill.test" the agent writes to her. In the request, `askedBy` is `passed-on-check` when a person is asked because of that alone.
3. **For what a step of the workflow sends, a person decides at once.** `to: ["${input.from}"]` answers whoever has pressed **Forward**.

Nobody is asked when the text greets Eddie, or nobody at all, when Anna gets it too and Eddie only a copy, or when a line above the greeting says that it is a draft for him: "Here is what I would write:". After a yes, nobody is asked about Eddie again in this run.

## Nothing proves who has written it

Whoever passes a letter on can change it. And somebody who cannot reach your service under the name of Anna can write to Eddie under that name, and he passes it on in good faith. The email itself is `proven` then, because it does come from Eddie.

So whoever is asked for a yes reads above the buttons: "A colleague has passed on the letter behind this. Nothing proves who has written it." In the inbox such a request says "Passed on by a colleague". Before money goes to a new account because of it, [ask the person another way](who-sent-it.md). Such requests can be [decided together](approvals.md) with others.

## In a package

Nothing has to be written for it. It works best when the workflow gives the agent all of the email:

```yaml
input: { mail: "${output.mail}", from: "${output.from}", to: "${output.to}", subject: "${output.subject}", text: "${output.text}" }
```

Without `to`, the Runtime looks up the sender among the people of the area. Without `subject`, it can tell a letter that was passed on from an answer only where `to` says to whom the email went, or where the mail program writes "Forwarded message" above the letter.

An agent that is to help your colleagues with their own drafts says so in its instructions, and answers them by their name.

## What it does not see

- **A letter that was passed on as an attached file** (`.eml`, or **Forward as attachment**). It [is read as a letter in a file](letters-in-files.md).
- **A letter that a colleague has copied into a new email**, without the lines that say who has written it.
- **A letter that a colleague has only told of**: "Ms Miller has called and wants to cancel."
- **A rule in a mailbox that sends each email on unchanged.** There the sender in `from` is Anna already.
- What an agent answers in a conversation.

## What was read with the access of a person

When the email was read [with a person's own access](person-access.md), others read that somebody waits for the answer, and not who. Where the area hides addresses from its models, the agent reads the [signs](personal-data.md) for both addresses.

## For developers

- `passedOn(mail, isOurs)`, `holdsPassedOn(value)`, `handsIn(text)` and `greetsWriter(text, writer, reader)` of `@nexgile/agent-spec/passed-on` know all of it, and `passedIn(text, subject)` of `@nexgile/agent-spec/mail-text` takes one email apart. A new mail program comes with one email as it writes it.
- `colleaguesIn` in `packages/agent-runtime/src/people/ours.ts` says who belongs to the company, `LettersPassedOn` in `packages/agent-runtime/src/passed-on/index.ts` writes what the agent reads, and `MailboxesOfNobody` in `packages/agent-runtime/src/gateway/nobody-reads.ts` holds the answer. The request keeps it in `nobodyReads`, with `why: colleague`.
- Who has sent the emails behind a request stands in `mailSender`, here as `through_colleague`.
