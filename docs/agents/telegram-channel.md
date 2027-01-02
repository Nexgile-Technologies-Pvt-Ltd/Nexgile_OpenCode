# Agents in Telegram

This page takes the administrator of an area from nothing to a bot in Telegram that answers with the agents of the area. Telegram is for people who have no company computer, such as drivers. What such a bot does and does not do is the same in every chat program, and stands in [channels.md](channels.md).

> **How far this was tried.** Everything here ran against a made-up Telegram that checks what the real one checks: the token, the secret of each event, the shape and the length of each message, and the limits. It has **not** run with a real bot yet ([#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960)). The steps at Telegram follow its documents of 28 December 2026. With a bot that is there for tests, [`bun run connection:prove telegram-bot`](check-a-connection.md#a-bot-in-slack-microsoft-teams-or-telegram) goes through all of it in a few minutes.

## Before you begin: texts go through another company

What people write to the bot, the files that they send and every answer go through the company behind Telegram, and are kept there. Chats with a bot are encrypted on their way, and Telegram itself can read them. Your company has no contract with Telegram for its employees, as it has with Microsoft or Slack.

So Telegram stays off until an **administrator of the area agrees to it by name**. The settings file alone does not switch it on. The record of the area keeps who agreed, when and why, and who took it back.

Ask whoever is responsible for data protection in your company first, and choose agents whose answers may leave the company. When the bot should answer nothing at all and only say that something waits, [leave the agents away](#say-when-something-waits).

## What you need

| Who or what | For |
| --- | --- |
| Somebody with an account in Telegram | They make the bot, and it belongs to their account. Take an account of the company, not one of a person who may leave |
| An administrator of the area in the Console | The agreement, the agents and the token |
| An address that Telegram reaches from the internet, with `https` and a public certificate, on port 443, 80, 88 or 8443 | The messages of your people. Your gateway passes on `POST` to `https://<address of the Runtime>/api/v1/channels/telegram/<area>`, and nothing else. Each event proves with a secret that it comes from Telegram, and is refused without it |

The Runtime calls one host, `api.telegram.org`, over the [proxy](runtime.md) if you have one.

## 1. Make the bot in Telegram

1. Write to [@BotFather](https://t.me/BotFather) in Telegram and send `/newbot`. Choose a name, such as "Finance agents", and a username that ends in `bot`.
2. BotFather answers with the **token** of the bot: a number, a colon and many letters. Whoever has it can speak as the bot, so do not send it to anybody.
3. Send `/setjoingroups`, choose the bot and then **Disable**. The bot answers only in a chat with one person alone. When somebody puts it into a group all the same, it says so once there, and then nothing more.

One bot belongs to one area of one Runtime. Telegram sends its events to one address only.

## 2. Add Telegram in the Console

1. An administrator of the area opens the page **Channels**, presses **Add a channel** and then **Add** beside Telegram.
2. Give the token, and choose the agents.
3. Read what stands under **Texts go through another company**, and switch on **I agree that texts go through Telegram**. Without it, Telegram cannot be added.
4. Press **Add it** and write why. The bot tells Telegram its address itself. A moment later the table says **Works**, with the name of the bot.

## 3. Try it

Open `https://t.me/<username of the bot>` on the phone and press **Start**. The bot asks you once to [show who you are](channels.md#for-the-people-who-ask). Then ask it something, or send it a photo of a delivery note with a question under it.

## Take the agreement back

**Take back the agreement** in the box of the channel ends it at once. The bot reads nothing and answers nothing any more, also nothing that is on its way, and tells Telegram to send nothing more. The settings stay, and an administrator can agree again. What Telegram has kept already stays there: people delete their own chat with the bot in Telegram.

The agreement also ends when the channel is removed, on the page or in the settings file. Whoever adds it again agrees again.

When nobody needs the bot any more, take the agreement back first, and then send `/deletebot` to BotFather.

## Or in the settings file

```yaml
areas:
  logistics:
    features: [chat, channels]
    channels:
      telegram:
        agents: [logistics.driver-help]
        tellsWhatWaits: true
        botToken: { file: /run/secrets/telegram-bot-token }
```

| Field | What it says |
| --- | --- |
| `agents` | [As in every channel](channels.md#set-one-up) |
| `tellsWhatWaits` | `true`: the bot [says when something waits](#say-when-something-waits). `agents` may be empty then |
| `botToken` | [Where it lies](secrets.md). Without a place, an administrator gives it to the Runtime, which stores it encrypted |

With this alone the table says **Nobody has agreed to it yet**, and the bot does nothing: the Runtime does not call Telegram once. An administrator agrees on the page **Channels**. `inChannels`, `approvals`, `alsoForGood` and `questions` are refused here, with the reason.

## Say when something waits

Approvals and questions are not answered in Telegram, because a card would bring the values of the case to another company. With **Say when something waits**, whoever is asked and is linked gets a short message instead of the email: the title of the approval or the question, who is asked, until when it waits, and the button **Open in the Console**. No value, no number of a case and no word of the question is in it. When somebody has answered, the message says that it does not wait any more, and not what was said.

The title comes from the package, such as "Book a refund". When a package writes something into its titles that may not leave the company, leave this switched off.

Agents and workflows that write by themselves use [a connection that signs in as this bot](message-systems.md#one-bot-for-the-channel-and-the-connection). It holds to the same agreement.

## What is different in Telegram

| What | How it is |
| --- | --- |
| Where it answers | In a chat with one person alone, never in a group or a channel |
| Who begins | The person. Telegram lets no bot write to somebody who has not written to it before |
| Photos and files | The bot takes photos and documents with the text under them, up to 20 MB each: more than that, Telegram gives to no bot. Several photos that are sent as one are one question. A file that an agent has made comes after its words, up to 50 MB |
| Voice, video, stickers, places | The bot says that it can only read texts, photos and files, and that it cannot hear a spoken message. The agent hears nothing of it |
| Tables, lists and code | A table is shown in letters of one width, with its columns below each other. What the agent has written without keeping the rules of Markdown is shown [as it was meant](written-files.md#a-text-that-somebody-writes-freely) |
| A long answer | It comes in several messages, because one has 4,096 letters at most |
| An answer that grows | It changes in its place, at most once a second |
| Links | A link that shows another address than the one it opens says where it leads. Telegram shows no preview of any, and so does not open them |
| What was written while nobody could be reached | Telegram keeps it for a day. The bot answers what is not older than an hour, and says once that the rest has to be asked again |
| Five wrong numbers | Whoever writes the wrong number five times when they link themselves waits for an hour |
| A person who blocks the bot | They hear nothing more, and what waited for them is given up. When they start the bot again, everything goes on, and the link still holds |

## Limits of Telegram

| Limit | What the Runtime does |
| --- | --- |
| About one message a second in a chat, and 30 a second for the whole bot | Answers wait for their turn. A growing answer leaves steps out, and the last text always gets there |
| Nobody can ask Telegram what a bot has sent | When a program is killed in the moment in which it sends an answer, the person may read this answer twice. That is better than never |
| Telegram sends an event again until it is taken | It is known by its number, and nothing is done twice |

## When it does not work

| You see | Look at |
| --- | --- |
| **Nobody has agreed to it yet** | An administrator of the area opens the box and presses **Agree to Telegram** |
| **The login of the bot is refused** | Somebody has made a new token (`/revoke` at BotFather), or another program has taken the bot for itself and Telegram sends its events there now. Give the new token, or make a bot of its own for this area |
| **The secret of the bot is missing** | Nobody has given the token yet |
| "Telegram does not send to the port of this address" | It sends to 443, 80, 88 and 8443 only |
| **Works**, and nothing comes when somebody writes | Telegram does not reach the address. Open `https://api.telegram.org/bot<token>/getWebhookInfo` on your own computer: `last_error_message` says why. Close the page afterwards, because the token stands in its address |
| The bot says that you have no role | [When somebody leaves](channels.md#when-somebody-leaves) |

When the token has come into wrong hands, send `/revoke` to BotFather and give the new one in the box. The old one ends at once.
