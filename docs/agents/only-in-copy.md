# An email is written to somebody else, and we stand in the copy

A customer writes to Tom: "Please cancel order 12." Your mailbox stands in "Cc". An agent that works on every new mail of this mailbox reads the same words as Tom, cancels the order, and answers the customer. Tom does it too, or he had a reason not to.

What a mail asks for, it asks of those in "To". So the [connection to Gmail](google-workspace.md) and the one to [Microsoft 365](microsoft-365.md) say for each mail whether the mailbox stands only in its copy: `inCopy`.

| `inCopy` | What it means |
| --- | --- |
| `true` | The mail is written to somebody else, and this mailbox stands in "Cc" |
| `false` | It is written to this mailbox too, or it has no copy, or its copy does not name this mailbox |
| `null` | It has a copy, and nobody can say which addresses are those of this mailbox |

Nothing has to be switched on. `read-mail` and the start `mail-came` say it since version `"5"`.

## What happens with such a mail

- **The agent hears it.** An agent in a run that such a mail began is told that what the mail asks for is for somebody else to do, and that it does only what the mail asks of this mailbox itself, and what its instructions want done with such a mail. So it can still file it, sum it up or look for something that concerns you. An agent that reads such a mail itself hears the same with the answer.
- **Whoever says yes reads it** above the buttons: "The email behind this is written to somebody else. The mailbox that it came into stands only in its copy. What it asks for may be done already, or is for its receiver to do. Ask them before you say yes, or say no." The list of the inbox has a mark for it, and the cards in a conversation and in a [chat program](approvals.md#in-a-chat-program) say it too. It stays as it was when somebody was asked, and it stands in the text that is kept with the decision.
- **It waits alone.** Where a package lets people decide equal small ones together, such a one is never among them.
- **Runs that belong together know it.** A run that another one has started knows it from that one, and a run that [repeats another one](repeat.md) too.

What counts for the people is the mail that began the run. When somebody begins a run by hand with the number of such a mail, they want something done with it, so nobody else is told. The agent hears it all the same when it reads the mail.

It is a help, and no limit. What must never happen because of such a mail belongs into the package.

## In a package

**Start only with mails that are written to this mailbox.** Then the others stay where they are and start nothing. Nobody is told about them:

```yaml
triggers:
  - id: order-came
    kind: app
    connection: mailbox
    start: mail-came
    version: "5"
    with: { onlyToUs: true }
    input: { mail: "${output.mail}", from: "${output.from}", text: "${output.text}" }
```

A mail for which nobody can say it (`null`) starts a run, so nothing is lost.

**Or start with each, and go another way with these.** Give the word to the workflow, and let it choose. Its field has to be `nullable`:

```yaml
    input: { mail: "${output.mail}", inCopy: "${output.inCopy}", text: "${output.text}" }
```

```yaml
input:
  type: object
  properties:
    mail: { type: string, title: Number of the mail, maxLength: 100 }
    inCopy: { type: boolean, title: Only in the copy, nullable: true }
    text: { type: string, title: Text, maxLength: 20000 }
  required: [mail, inCopy, text]
```

```yaml
  - id: for-whom
    title: Is it written to us?
    kind: choose
    branches:
      - id: to-others
        title: We stand in the copy
        when: ${input.inCopy} == true
        steps:
          - { id: only-filed, title: It is only filed, kind: end, result: only-filed }
    otherwise: { steps: [] }
```

## How it is known

It is read from the mail itself, and never guessed from its text. Two addresses are the same without regard to capital letters, and `service+orders@example.com` is the mailbox `service@example.com`.

- **Gmail.** The mailbox with which the connection works, and the address for which Google has taken the mail in: Google writes it into the head of the mail (`Delivered-To`, [RFC 9228](https://www.rfc-editor.org/rfc/rfc9228.html)). So another name of the same mailbox counts too.
- **Microsoft 365.** The addresses that Microsoft has for the person, with their other names. Of a shared mailbox it is the one with which the connection is set up. Microsoft is asked only when a mail has a copy, once for all mails of a look. Where the connection may not ask for them, `inCopy` is `null`.

**Who counts as written to.** Somebody who writes to themselves and puts all others into "Cc" has written to those others: `inCopy` is `false`. A mail that this mailbox has sent itself is none of this.

## What it does not say

- **That a mail is for you** because `inCopy` is `false`. A mail that came over a list, a rule of somebody else or as a blind copy names this mailbox nowhere. Nobody can tell from it whether you are meant, and it is `false`.
- **Who does it.** That Tom stands in "To" does not say that he has read the mail or is at work.
- **Words in the text.** "Anna, can you look at this?" in a mail to Tom is meant for Anna. The agent reads that, and the sentence that it hears leaves it room for it.

## Where it is not said

- **Packages with an older version** of the action and of the start. They work as before. [Take the newest version](ready-connections.md#choosing-it-in-studio) to have it.
- **Other actions**, such as `read-conversation` and `find-mails`. They give `to` and `cc` of each mail.
- **Mails that arrive in another system**, such as a case in Salesforce or a ticket in Zendesk.
