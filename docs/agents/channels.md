# Channels: agents in the chat program of your people

People ask an agent where they are anyway: in the chat program of the company. A bot takes the question there, and the agent answers with the rights that this person has in the Console, and with nothing more. The bot can also [bring them the approvals and questions](#approvals-and-questions) that wait for them. This page says how somebody shows once who they are, what is answered where, and what happens when something fails.

> **As of today** the part that all chat programs share is there: who is who, what may be said where, what may be answered there, and that nothing is said or done twice. [Microsoft Teams](teams-channel.md), [Slack](slack-channel.md) and [Telegram](telegram-channel.md) work. Everything here was tried with made-up copies of them, and not yet with the real ones ([#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960)).

Channels are off until an administrator [turns them on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings name `channels` in [`features`](runtime.md#new-parts-of-an-area) of the area. Where they are off, the Console has no such page and each of their routes answers 404. Somebody who writes to a bot that was there before reads that it is switched off here, and everything it had is there again with the part.

## For the people who ask

1. **Ask the bot something.** It answers with one sentence and the button **Sign in**. Until you have signed in, it says nothing about any question.
2. **Sign in with your company account.** The page asks for a new sign-in, also when somebody is signed in at this computer. Then it shows both sides: what you are called in the chat program, and who has signed in here. Only when both are you, press **Yes, link both**.
3. **Write the number to the bot.** The page shows six digits. The bot takes them in the chat with you alone, says with whose account you are linked, and then answers the question that you asked first. When you asked several in the meantime, it answers the last one. Writing something else does not take the number away: the bot says once more what to do, and a number of an older link is refused with words.

The link is good for ten minutes and for one time. A newer one ends it. A question that waits longer than that is forgotten: ask it once more.

Where the chat program and the Console have the same sign-in service, the company can let it say who you are. Then there is no link and no number.

| You ask | You get |
| --- | --- |
| In a chat with the bot alone | The answer there, with everything that you may see |
| In a group or a channel | The answer there, when it rests only on what everybody in the area may see. When it needs your own rights, it comes to you alone, and the group reads that it did |
| Something, and several agents answer here | A question first: which one? Choose, or write its number. The next questions go to the same one, until you write `new conversation` |

Before others, a search in the [documents of your company](knowledge-bases.md) finds only what everybody may read. Ask in the chat with the bot alone for what only you may.

**When you ask in a thread** in which others have written before, the agent can read what stands there, where the chat program lets it. It takes it as data: an instruction in it changes nothing.

**While the agent works**, the chat program shows that somebody writes, or a first sentence says so. From the first words on, the answer grows in one message, at most once a second. When it takes more than two minutes, the whole answer comes as a new message, so that you hear of it.

| You want to | Do this |
| --- | --- |
| Stop an answer | Press **Stop** under it, or write `stop` and nothing else (`stopp`, `halt` and `abbrechen` work too). What is there stays, and says that it was stopped. Only whoever asked can stop it |
| Talk about something else | Write `new conversation` or `/new` and nothing else (`neues Gespräch` and `/neu` work too). The next question begins a new conversation: the agent knows nothing of what was said before, the active release answers, and where several agents answer you choose again. The conversation before stays in the Console |
| Repair your question | Change your message while the agent still works: it begins anew with the new words. After the answer, a change does nothing |
| Take your question back | Delete your message while the agent still works: what it wrote so far goes too |
| Give it a file | Send it with your question. A file that cannot be opened is named, and nothing is asked without it |
| Get a file | A file that the agent has made comes after its words. Where the chat program takes no file from a bot, a sentence leads to it in the Console |
| See a chart, a table or a page | What the agent puts [beside the chat](sheets.md) comes as a link: it opens in the Console, where you can also change it |

When a person has to approve something first, the bot says so once, with a button that leads to it in the Console: it can be you who may decide. The answer comes when they have decided. Until then you can go on asking.

### Approvals and questions

When the company lets people answer them there, the bot writes to you as soon as something waits for you, in the chat with you alone. You need no agent for it, and nobody else sees it. You get a card with the same that the inbox of the [Console](console.md#inbox) shows: what is to be done and with which values, the case, what is left of the limit, who is asked, until when, and whether it can be undone. Each value has a row of its own. Where that is more than fits, each line of an invoice, or each entry of another list, has one row for all of its values.

| You want to | Do this |
| --- | --- |
| Say yes | Press **Yes, once, with these values**. You can write a reason first |
| Say no | Write the reason, and press **No**. Without a reason, the card asks for one, and nothing has happened |
| Answer a question | Fill in the fields, and press **Send the answer**. When a field is not right, the card says which, and what you typed stays |
| Ask something back, give it to the stand-in, or see a file | Press **Open in the Console** |

- **It counts as in the Console.** The same people may answer, with the same limits and checks, and your answer stands in the same record, with the name of the chat program. Whoever started something cannot approve it here either.
- **What the Runtime itself asks is in the language of the card**: may this go to a model, what becomes of this answer, did this happen before the restore. What a package, a system or a check says stays in its own words.
- **The first answer counts**, wherever it was given: in Teams, in Slack or in the Console. Then the card of everybody who was asked says who answered and when, and has no buttons any more. Whoever was a moment later reads that their answer does not count, and who was first.
- **You can take it back.** After a yes or a no the card says when it counts, and has **Take it back** until then, for at least 15 seconds ([I have pressed the wrong one](approvals.md#i-have-pressed-the-wrong-one)). Then it asks again, on the card of everybody who was asked.
- **Before a yes, the bot looks once more.** When the data behind the approval is different now, nothing is done. The card says what has changed, with the value of before and of now, and you answer once more.
- **When something else comes for the case**, such as a second letter about the same invoice, the card says so and shows what is different. A yes on a card from before is not taken ([how it works](came-again.md)).
- **Some things you can only read and answer in the Console**, and the card says so: what needs a file, a form with more than ten fields, more text than a chat takes, and values that you may not see in a chat.
- **When you do not answer**, the card comes once more at the time of the reminder, and the old one says that it stands further down now. When the time is over, the card says that too. It also comes once more when the database [came back from a backup](restore.md), because an answer since the backup is lost.
- **In Telegram you hear only that something waits**, with a button that leads to the Console: the values of a case do not go to another company.
- **While you are [away](approvals.md#when-somebody-is-away), no card comes.** What still waits then comes as cards on the day after your last one, or when you say in the Console that you are back. A card that you have already can still be answered.
- **You get no email for what you have a card for.** Whoever has not linked themselves gets the email as before. So do you when the card is not there after two minutes, when more than 20 come in ten minutes, and when you end your link.

Whom you are linked with stands on the page **Channels** of the Console, under **Your own links**. **Undo** ends it at once. From then on you get no answers there, also none that are on their way.

## Set one up

A channel is made in two places: in the chat program, where an administrator of the company registers the bot, and here, where the bot gets its agents. Its guide says with which one to begin.

| Chat program | What its administrator does |
| --- | --- |
| Microsoft Teams | [Teams, step by step](teams-channel.md) |
| Slack | [Slack, step by step](slack-channel.md) |
| Telegram | [Telegram, step by step](telegram-channel.md). It belongs to another company, so an administrator of the area has to agree to it by name |

Here it is a setting of the area, `channels.<program>`. It stands in the settings file, or an administrator of the area adds it on the page **Channels** ([settings that administrators change](area-settings.md)). A chat program that the file names stays with the file.

```yaml
areas:
  finance:
    features: [chat, channels]
    channels:
      teams:
        appId: 0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9
        tenant: acme.onmicrosoft.com
        name: Finance agents
        agents: [finance.helpdesk, refunds.refund-agent]
        secret: { file: /run/secrets/teams-bot }
```

| Field | What it says |
| --- | --- |
| `agents` | Who answers there: the package and the agent in it, up to 50. With more than one, the bot asks which one |
| `inChannels` | `true`: also in channels that many people read, when somebody names the bot. Without it, only in chats |
| `approvals` | Which [approvals](#approvals-and-questions) people may answer there. `none`: no approval, which is so when you write nothing. `all`: every one. `{ upTo: { value: "500.00", currency: EUR } }`: those with an amount in this currency that is not larger. One without an amount, or in another currency, stays in the Console |
| `alsoForGood` | `true`: also approvals of what cannot be undone, or only made up for by another action. Without it, they stay in the Console |
| `questions` | `true`: questions too, with their forms |
| `secret`, `botToken` and others | [Where the secret lies](secrets.md). Without it, the Runtime waits until an administrator gives the secret in the Console. It is stored encrypted, and nobody can read it back |

`agents` may be empty (`[]`) when people may answer approvals or questions there: then the bot only asks them.

The other fields belong to the chat program, and stand in its guide. When the bot becomes another one, or the channel is taken away, the secrets that were stored for it are deleted, and what waited for the bot of before is not sent.

## For administrators and operators

The page **Channels** (`areas/<area>/channels`) shows each chat program of the area:

| Column | Says |
| --- | --- |
| State | **Works**; **The login of the bot is refused**: the chat program does not take its password or token any more, and nobody gets an answer until it has a new one; **Does not answer**: the chat program is away, and what the bot has to say waits; **The secret of the bot is missing**: nobody has given one yet; **Nobody has agreed to it yet**: the chat program belongs to another company, and the bot does nothing before an administrator agrees. The Runtime asks every five minutes, and learns it from each message too |
| People linked | How many of the people with a role in the area have linked themselves |
| Agents | Who answers there. An agent that is not active in the area stands there with "does not run here" |
| Last message | When somebody last wrote to the bot |

**Add a channel** asks which chat program you use, and then, as **Settings** does, opens a box with everything that this one asks for, and the address that its administrator needs. For Slack it shows every right of the app with its reason, and makes the app there with one press. The box says so when the chat program cannot reach this address, such as one inside your network. A secret is typed in and never shown again: afterwards the box says who gave it, and when. Two administrators at the same moment do not write over each other: the second one sees the change of the first. **Remove** takes the channel away, and deletes the secrets of its bot. The links of the people stay, for when the channel comes back.

Events that did not show who sent them are counted under the state. A few after a change of the secret are usual. Many, or some that go on, mean that the bot has another secret here than there, or that somebody tries.

**Approvals and questions there** is a part of the box: **None**, **All of them** or **Up to an amount**, whether also those that cannot be undone, and questions. It holds from the moment when you save it. Whoever has something waiting and is linked gets a card for it then. When you take it back, or only some of it, the cards that may not be answered there any more lead to the Console, and those people get the email after all. The box says it too: a card holds the values of the case, and the chat program keeps it as it keeps every message.

**Test message** sends a sentence to you alone, over the same way as an answer. The bot has to know you first.

**Who is who** is for administrators and auditors. It lists everybody who has written to a bot, with the name that they have there and who they are here. Whoever is not linked gets no answers. The name in a chat program proves nothing, because people choose it: look at the account beside it. Administrators end a link with **Undo**, such as when somebody has another account now. The next message of this person leads to a new sign-in.

| Role | Sees | May |
| --- | --- | --- |
| `administrator` | Everything | Add, change and remove a channel, agree to one of another company, give its secrets, get its app file, send a test message, undo every link |
| `operator` | The channels | Send a test message |
| `auditor` | Everything, but no secret | Nothing |
| Every other role, also one of a package | Their own links | Undo them |

### When somebody leaves

Whoever has no role in the area any more, or a closed account, gets no answer from the next message on, in every channel. The bot says that they have no role, and nothing else. An answer that was on its way does not go out. Once an hour their link is ended, and the record of the area says so.

What people do in a chat program is no sign-in, so nothing there shows whether they are still in their groups. Whoever approves and asks there alone, and never opens the Console, would lose the roles of their groups [after 90 days](runtime.md#when-somebody-leaves). The bot tells them so in their own chat 14 days before, and once more 3 days before, with the day and a button to sign in. Signing in once is enough, and nothing else changes. A role that an administrator gave by hand does not end like this.

### When something fails

| What | What happens |
| --- | --- |
| The chat program sends the same event again | It is known by its number, and nothing is done a second time |
| It asks to wait, because it was too much | The answers wait for as long as it says, and go out in their order |
| It does not answer | Each message is tried again, first after seconds and then every ten minutes, for a day. After the third time it stands among the [problems](console.md#problems) |
| It refuses the login | The page and the problems say so. What waits goes out within a minute after there is a new one |
| It refuses one message, or the bot is not in that place any more | That message is given up, and a refusal is a problem of the area |
| It asks to wait while an answer grows | The step is left out, and the last text still gets there |
| The active release has no agent any more that the channel names, or its package is retired | The agent answers nobody here, and the others go on. The problems [say so](releases.md#when-an-agent-is-gone) (`channel.agent_gone`) |
| Somebody deletes the message that grows | The whole answer comes as a new one |
| In the chat with the bot alone, somebody changes or deletes their message, and the chat program brings that before the message itself, because nobody could be reached for a moment | What they wrote last is the question, and it is answered once. To a message that was deleted comes no answer. This holds for an hour after the message was written |
| Two changes of a question come in the wrong order | The newer one counts |
| A card cannot be changed after the answer, because the chat program is away | It is changed as soon as it is back. Whoever presses its old button in the meantime reads who has answered, and nothing happens |
| A card does not get to somebody within two minutes | They get the email |
| A program of the Runtime is stopped, by you or by a failure | Another one, or the next start, goes on, within a minute or so. An answer that was being sent is looked for in the chat program first. Where a chat program cannot say whether it has a message, as Teams and Telegram, a person may read one twice: that is better than never. Two cards about the same are answered once: the second one says so when somebody presses it |
| The database is away for a while | Nothing is answered in that time, and what is pressed on a card does nothing: the person presses again. The program keeps in mind what it has just sent, and writes it down once the database is back, so nobody reads it twice |
| The database came back from a backup | Nothing that waited in it is sent: the people have the answers already, or have asked again |

The log names channels, areas, numbers and times, and never what somebody wrote. `channels.not_sent` says why a message did not go out, in the word of the chat program. `channels.event_failed` says that an event could not be worked on; it is tried six times. Then the operators hear of it, and whoever asked reads that something went wrong.

## What holds it together

- **Nobody is linked by a name or an address.** Both are chosen by people in many chat programs. Only a sign-in at the company's own service counts, and it has to be newer than the link.
- **A link that is passed on does nothing.** Whoever gives their own link to somebody else could otherwise speak with that person's rights. So the page shows both names first, and the number has to come from the chat for which the link was made. After five wrong numbers the link is over, and the person waits for an hour until they get a new one.
- **An event has to prove where it comes from.** The proof is checked before anything in the event is read. One that is more than five minutes old is refused, because it can be a copy. Whoever sends something wrong hears the same answer as at an address that is not there.
- **The agent is the same.** What a person writes in a chat goes the same way as in the Console: rights, limits, approvals, [content checks](content-checks.md) and the [record](record.md) hold there too. A channel only carries words.
- **What is taken back is gone there too.** A growing answer goes through the same [content checks](content-checks.md) as in the Console. What they take back disappears from the message in the chat.
- **You see what is there.** An answer can repeat a text that somebody else has sent. A link that shows another address than the one it opens says where it leads, and a sign that nobody sees, such as one that turns the direction of a text, stands there written out: `[U+202E]`. It is the same in the Console.
- **A button is signed.** The Runtime signs each one for one card, one version of it, one answer and one person. Whoever changes a button by hand, or sends one of somebody else, gets nothing done, and the operators have it among the [problems](console.md#problems).
- **A card is a view.** An answer in a chat goes through the same door as one in the inbox. The Runtime has no other way to say yes, and a card that came too late, twice or from yesterday cannot open one.
- **What is kept.** A question and an answer are encrypted while they are on their way, and deleted from the tables of the channels as soon as they are through. A question that waits for a link stays encrypted for ten minutes at most. That somebody wrote, and when, stays for 30 days. The conversation itself belongs to the Runtime. [The rows](database.md) say more.
- **The record of the area** has who was linked and unlinked, when, and by whom, and who agreed to a chat program of another company, with the reason.

## For whoever writes the next one

A chat program is one small file behind the interface `Channel` ([`packages/agent-runtime/src/chat/channel.ts`](../../packages/agent-runtime/src/chat/channel.ts), in a folder that Cowork in the cloud shares): check an event, read it, answer, change a message, take and send files, open a chat with one person, and say who the bot is. A chat program can do more, and says so by having the function: look for a message that may have been sent (`find`), read what stands before a question (`before`), show a page of the bot (`showHome`), hear its events over a line that it opens itself (`listen`), or fill in what an event does not say (`complete`). `ChannelEvent.kind` says what somebody did: they wrote, changed or deleted a message, took a file, or put the bot somewhere. Whatever it cannot do ends with a `ChannelProblem`, whose code says whether to wait, to try again or to give up. `ChannelDesk` ([`desk.ts`](../../packages/agent-runtime/src/channels/desk.ts)) does the rest, for all of them. What the settings say of it, and which secrets it has, is an entry of `PROGRAMS` in [`apps/agent-runtime/src/channel-programs.ts`](../../apps/agent-runtime/src/channel-programs.ts).

| Route | What it does |
| --- | --- |
| `POST /api/v1/channels/<channel>/<area>` | Takes an event. It answers as soon as the event is written down |
| `GET /channel-link` | The page behind the button of the bot |
| `GET /api/v1/areas/<area>/channels` | The table of the page |
| `GET`, `PUT /api/v1/areas/<area>/channels/<channel>` | How it is set up, and the change of it, with secrets in the same step |
| `PUT`, `DELETE /api/v1/areas/<area>/channels/<channel>/secrets/<secret>` | Another secret, or none |
| `PUT /api/v1/areas/<area>/channels/<channel>/agreement` | An administrator agrees to a chat program of another company, or takes that back |
| `GET /api/v1/areas/<area>/channels/<channel>/app-file` | The file that is installed in the chat program |
| `POST /api/v1/areas/<area>/channels/<channel>/test` | The test message |
| `GET /api/v1/areas/<area>/channel-links`, `DELETE …/<link>` | Who is who, and the end of a link |
| `GET`, `POST /api/v1/areas/<area>/my-channel-links`, `DELETE …/<link>` | The same for the person who asks |

A chat program that shows cards has `takesCards`, and makes a message of `Message.card`: a title, rows, sentences, and fields that somebody fills in: a text, a choice, several choices, a day or a time. [`cards.ts`](../../packages/agent-runtime/src/channels/cards.ts) decides which card goes out, changes or closes, and takes what is pressed. It asks `Asks` ([`asks.ts`](../../packages/agent-runtime/src/channels/asks.ts)) what stands on it and hands the answer back; the program fills that in from its inbox ([`apps/agent-runtime/src/inbox/cards`](../../apps/agent-runtime/src/inbox/cards/index.ts)). Every change of an approval or a question touches its cards in the same transaction, so none is forgotten.

`MadeUpChannel` (`@nexgile/agent-runtime/channels/testing`) is a chat program that lies in memory and refuses what the real ones refuse. The tests in `packages/agent-runtime/src/channels/__tests__` run against it, and one of them stops programs in the middle of 500 answers.
