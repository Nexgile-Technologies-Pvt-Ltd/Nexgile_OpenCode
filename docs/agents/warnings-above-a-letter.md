# The warning that your mail server writes above a letter

Anna writes: "Hallo, wo bleibt meine Lampe?" Before you get the letter, your own mail server writes something above it, because it comes from outside:

```text
Subject: [EXTERNAL] Meine Lampe

CAUTION: This email originated from outside of the organization. Do not click links or open attachments unless you recognize the sender.

Hallo, wo bleibt meine Lampe?
```

Many companies have switched that on, with a [rule of Exchange](https://learn.microsoft.com/en-us/exchange/security-and-compliance/mail-flow-rules/disclaimers-signatures-footers-or-headers) or in the service that looks for unwanted mails. After a week, people no longer see it. An agent reads it each time, as the first thing that Anna says:

- Two sentences in English stand above one in German, so Anna gets an answer in English.
- "Thank you!" below such a warning is more than a thank-you, so a run begins, and somebody has to read it.
- A workflow that looks for "attachment" finds the word in each letter.
- The list of new mails shows the first 200 signs of each. They are the same for all.
- Anna gets the answer with "Re: [EXTERNAL] Meine Lampe" above it. She has never written that.

So the warning stands apart.

## What you get

| Field | What it holds |
| --- | --- |
| `text` | What Anna has written |
| `subject` | Her subject, without the mark before it |
| `mailWarning` | What your mail server has written, first the mark and then the text above the letter. `null` when there is nothing |

Nothing has to be switched on, and no word gets lost: what is not in `text` is in `mailWarning`.

| System | Actions | Start |
| --- | --- | --- |
| [Gmail](google-workspace.md) and [Microsoft 365](microsoft-365.md) | `read-mail`, since version `"6"`. `read-conversation`, since version `"4"`. `find-mails`, since version `"2"`: the subject and the first words come without it, and it has no `mailWarning` | `mail-came`, since version `"6"` |
| [Salesforce and Dynamics 365](customer-systems.md) | `read-case-messages`, since version `"3"` | `mail-came`, since version `"3"` |
| [Freshdesk and HubSpot](customer-systems.md) | `read-conversation`, since version `"3"` and `"4"` | |
| [Instantly](social-systems.md) | `read-mail`, since version `"3"` | `answer-came`, since version `"3"` |

A package with an older version gets all of it in one text, as before. [Take the newest version](ready-connections.md#choosing-it-in-studio) to have it apart. In both, the Runtime leaves the warning out when it looks [in which language](their-language.md) somebody writes, and whether a letter [says nothing but thanks](only-thanks.md).

## When your company writes its own words

There is no fixed text for it. So the Runtime knows how such sentences are made: this mail, comes from, outside or a stranger. Around them it knows what such a warning also says, about links, attachments and passwords. It knows this in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish.

When yours is not found, enter it at the connection, once for the whole mailbox. `*` stands for what changes, such as the address of the sender:

```yaml
          fields:
            mail_warning: "Stop and think! * has sent you this. Questions? Telephone 4711"
```

- Write it as it stands above a letter, without its form. Capital letters, lines and signs do not count, only letters and numbers.
- A `*` between two words stands for 200 signs at most. A `*` at the end stands for the rest of its line.
- It needs at least eight letters. It is looked for only at the beginning of a letter.
- The warnings that are known are found as before.

## What stays with the letter

To take a word away from a customer would be worse than to leave a warning there. So a letter stays as it is:

- **when Anna writes about such a mail herself:** "I got an email from an external address that says it is you. Is that so?"
- **when the warning stands somewhere else,** such as below the letter or in the middle of it. Most servers can write it there too. Then it stays in `text`.
- **when it only names a danger** and does not say that the letter is from outside: "Attention! The machine is hot."

In an [old mail below an answer](old-mails.md) the warning stays as well, because whoever quotes a letter quotes it as they have seen it. `read-conversation` and `read-case-messages` still see that it is the same letter, and do not show it twice.

## The answer

Whoever wrote to you gets their own subject back, without the mark: in Microsoft 365, Salesforce, Dynamics 365, HubSpot and Instantly. Their mailbox then finds the conversation too, because many of them look at the subject. When Outlook would put the answer into another conversation of your mailbox because of it, the subject stays as it is.

- **In Gmail the mark stays.** Google puts an answer into a conversation [only when the subject is the same](https://developers.google.com/workspace/gmail/api/guides/threads). The sign "External" that Gmail itself shows is not in the letter, so it goes to nobody. It is better than a mark in the subject.
- **A mail that goes on to a colleague** keeps both. They should know where it comes from.
- **A subject that your package writes itself** goes out as it is.

## It proves nothing

Anybody can write "[EXTERNAL]" before a subject, and anybody can leave it out. A letter **without** a warning can come from outside too, and nobody has checked one that has it. So never let a workflow decide by `mailWarning`. Ask for [`sender`](who-sent-it.md): it says whether the address is proven.

What stands in a letter is never a rule for an agent, and that goes for the warning too. Somebody who writes a text like a warning gets it into `mailWarning` in place of `text`, and nothing else happens. An agent that reads a mail of Gmail or Microsoft 365 itself is told with the answer that the sender has not written it, and that it proves nothing.

## Where it is in the code

| Part | Where |
| --- | --- |
| The words, and how they are found | `packages/agent-spec/src/mail-text/warning.ts` and `warning-words.ts` |
| The parts of a mail for the actions and starts | `packages/agent-connectors/src/run/texts/mail.ts` |
| The language, and thanks | `packages/agent-spec/src/written-in`, `packages/agent-spec/src/only-thanks`, `packages/agent-runtime/src/came-again/only-thanks.ts` |
