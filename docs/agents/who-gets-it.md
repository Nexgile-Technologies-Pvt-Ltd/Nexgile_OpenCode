# Who gets this email, and who sees whom

An agent writes to your customers all day. Two mistakes of it cannot be taken back, and neither can be seen in the text:

- **The address is wrong.** The customer wrote `mara@hill.test`, and the mail goes to `mara@hil.test`. Whoever has that address reads what was meant for somebody else. A model writes an address letter by letter, and it can also make one up that looks right, such as first name, dot, last name.
- **Strangers read each other's addresses.** Ten customers stand in "To", and each of them has the addresses of the nine others. This happens so often that authorities for data protection write [guides about it alone](https://ico.org.uk/for-organisations/advice-for-small-organisations/news-blogs-and-events/news/ico-publishes-new-guidance-on-sending-bulk-communications-by-email/).

The Runtime looks at both before anything goes out. Nothing has to be switched on.

## An address that the agent has read nowhere

Each address that an agent gives to an action has to stand in something that it had for this work: its task, what people wrote, what the systems answered, a document, its own instructions or what it remembers. That holds for every action of every system, also for your own ones, and for an address in a list or behind a name, such as `Mara Hill <mara@hill.test>`.

1. **The agent hears it, and nothing is done.** It reads which address stands nowhere, and the one that it has read when one is nearly the same. In most cases it takes the right one now, and nobody is asked.
2. **When it sends exactly the same once more, a person decides.** They read above the buttons: "To › 1: the agent has read this address nowhere", and "“mara@hil.test” stands in nothing that the agent had for this work. It has read mara@hill.test." The button "No, take mara@hill.test" says no and gives the agent the input with the right address. The cards in a conversation and in a [chat program](approvals.md#in-a-chat-program) say the same.

**In a workflow** the agent often only finds the address, and a later step sends the mail. The agent hears it then when it gives its answer. When it stays with it, whoever is asked before the later action reads it as above. An address that the workflow itself has, such as one from the start or from a read, is asked about by nobody.

**To a helper** an agent gives no such address either, because the [helper](teams.md) would take it for a true one.

**An address made by a rule of yours is fine.** When the instructions of the agent say how your addresses are made, such as `first.last@example.com`, it may make one of that domain.

**Where the Runtime does not look:** when a file came of which no program could read all, such as a scan without text. The address can stand in there, and only the model sees it. An address in the middle of a letter is no address that it goes to. It is held against the same, and the request says it with what else is [not finished in the letter](unfinished-letters.md#what-the-agent-has-read-nowhere).

**An address that nobody reads**, such as `noreply@`, is [held too](nobody-reads-it.md), also when the agent has read it: it stands in every letter that comes through a form.

**A telephone number** is held against what the agent has read in the same way, and there [the country in front of it](telephone-numbers.md) can be wrong too.

## People who do not know each other

An agent writes an email to several people, invites them to one event or begins a chat with them. Everybody reads the addresses in "To" and "Cc", and everybody sees the guests and who is in the chat. The Runtime asks whether these people know each other:

- **People of your company** count as one side. These are all with a domain of somebody who has a role in the area, of the mailbox itself, and of an address that the package names.
- **People of one other company** are one side as well: `mara@hill.test` and `tom@hill.test`.
- **An address at a service for everybody**, such as Gmail, is a side of its own, each one.
- **People who stood together before** know each other: in one email or one event that the run has read, or named in one message of a person ("Write to Mara and Bo together").

One side beside your own asks nobody. With two or more that do not know each other, the agent hears it first. It can write to each of them alone, or put them into "Bcc". When it sends the same once more, a person decides, with the reason "This goes to people of different companies at once, and each of them sees the addresses of the others."

| Connection | Actions |
| --- | --- |
| [Google Workspace](google-workspace.md) | `send-mail`, `answer-mail`, `make-event`, `change-event` (the new guests) |
| [Microsoft 365](microsoft-365.md) | the same, and `answer-all`, `forward-mail`, `make-chat` |
| [Salesforce](customer-systems.md), [Jira](work-systems.md), [Instantly](social-systems.md) | `send-email`, `send-email-from-template`, `tell-about-issue`, `answer-mail`: a person says yes to each that goes to more than one, also when they know each other |

A draft (`draft-mail`) is not asked about: a person reads it before it goes out.

Another description says it with [`asks_first`](ready-connections.md#a-person-says-yes-first):

```yaml
asks_first: [{ because: strangers, when: { see_each_other: [to, cc] } }]
```

**Whom this does not ask about:** a step of a workflow and a person. There somebody has decided who gets it.

**When this is your work,** such as an agent that brings buyers and sellers together, an administrator lets these actions go: with `asks_nobody` in the settings of the connection, or on the page of the connection under "Without asking a person first". Wrong addresses are still found.

## What stays with you

- An address that the agent has read and that belongs to somebody else. It wrote to Mara Hill, and you meant the other Mara. When its search has found both, the Runtime asks [which one is meant](one-of-several.md). When the letter speaks of the order of one Mara and goes to the other, it finds [something of somebody else in the letter](of-somebody-else.md). The rest belongs into the [approval of the action](approvals.md).
- An address that is wrong in your own data.
- Who may get an email at all. [`only`](ready-connections.md) of the connection holds mails to the domains that you name, and [a no of somebody](said-no.md) holds all of them back.
