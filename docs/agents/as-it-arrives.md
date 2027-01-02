# A text as it arrives

An agent writes: "\*\*Your lamp\*\* is on its way – it comes on Friday between 10 and 12. \[Track it](https://lamps.test/t/1)" In a chat window the first two words are bold, and the link can be pressed. Anna gets a text message, and there nobody turns these signs into anything. She reads two stars, her lamp, two stars, a dash and an address in brackets. And your company pays for two messages instead of one, because of the dash.

Nobody sees that before it goes out. So a program looks at each text that an agent sends, without a model. It is always on.

## Signs that stay

| What the agent writes | What was meant |
| --- | --- |
| `**Your lamp**`, `__Your lamp__` | Bold |
| `## Your order` | A heading |
| `[track it](https://lamps.test/t/1)` | A link |
| Rows with `\|` and a line of `---` below the first one | A table |
| `` `K-4711` ``, three of these signs in a line of their own | Code |
| `- [ ] send a photo` | A box to tick |
| `~~49.90~~` | Crossed out |
| `<b>`, `<br>`, only in a text message | The same in a web page |

It looks only where it is sure that the signs stay:

- **In a [ready connection](ready-connections.md)** whose action can give a text its form with [`marked: true`](written-files.md#a-text-that-somebody-writes-freely), when the input does not say so. That is so in Gmail, Microsoft 365, HubSpot, Salesforce, Freshdesk, Intercom, Dynamics 365, Instantly, Slack and Telegram. In a package with an older version of such an action nobody can say `marked`, and there every sign stays.
- **In an action of your own systems** that reaches somebody by email, by text message or with WhatsApp. It sees that from an address or a telephone number in the field that says who gets it, or from the name of the action or its path, such as `send-sms`, `mail-customer` or `/letters`.

**Your own system reads Markdown?** Say so in the title or the description of the field, such as "The text as Markdown". Then nothing is said about signs.

What people write by hand stays quiet: a list with "-", "1." or "*", `****1234`, `2 * 3`, `# 4711`, `*bold*` as WhatsApp has it, and what is quoted below a letter.

## How many messages a text is

A text message has room for 160 signs, as long as all of them stand in one small table that every telephone has had since the beginning: letters without most accents, digits, and the signs of a typewriter. One sign that does not stand there, and the whole text is sent in another way that has room for 70. What is longer goes out in parts, and each part is paid for.

| The text | Goes out as |
| --- | --- |
| 160 signs, all of them in the table | 1 message |
| The same with one "–", "’", "…" or 💡 | 3 messages |
| 161 signs, all of them in the table | 2 messages, with 153 signs each |
| 900 signs, all of them in the table | 6 messages |

`€`, `[`, `]`, `{`, `}`, `\`, `^`, `~` and `|` stand in the table and take two places each. Most services count like this. Some put the plain sign there by themselves, and some refuse what is longer than 10 parts.

The agent hears of it in two cases:

- **Signs that have a plain one** make it more messages: "With "-" for “–” it is one". It hears which signs they are. A letter that the language needs, such as "ż", "Ж" or "灯", is none of them: a text in Polish takes the room that it takes.
- **It is a letter and no text message:** more than 3 of them. It hears that it shall say what matters, or send an email.

## What happens

1. **The agent hears it once.** Nothing has happened. It reads which signs stay or how many messages it is, and writes its text anew. When [something else is odd](several-reasons.md) about it, it hears all of it in one answer.
2. **When it asks for the same again, it goes out.** No person is asked because of it: nobody comes to harm. That a text is long it hears once in a run, also when the next one is long too.
3. **Whoever is asked for another reason reads it,** in the [inbox](approvals.md), on a card and in an email: "It does not arrive as it is meant". They can change the text.

**A later step sends what an agent has written?** Then the agent hears it before its answer counts, like [everything else](unfinished-letters.md#what-happens-then).

What you have written yourself into a step of a workflow is not looked at.

## What it does not see

- **An action of your own of which nothing says how it goes out,** such as `answer-customer` with the number of a customer. Call it `mail-customer` or `send-sms`.
- **A tool of an [MCP server](mcp.md)** that writes into a ticket, a page or a channel: many of them read Markdown, and nobody here knows it. Where it has an address or a telephone number, it is looked at like an action of your own.
- **Who pays what.** It counts messages and knows no price.
- **Other tables.** Turkish, Spanish and Portuguese have tables of their own for a few letters more, which few services use.

## For developers

- The checks are in `packages/agent-spec/src/arrives`: `marksIn` finds the signs, and `messagesOf` counts. Neither asks anything.
- The gateway looks with `AsItArrives` in `packages/agent-runtime/src/gateway/as-it-arrives.ts`. The refusal that the agent hears has the code `arrives_otherwise`. What it found stands in `unfinished` of the request, as the kinds `marks` and `messages`, the second one with `messages: { are, could }`.
- A connector says with `marks.isFor` whether an action can give a text its form.
