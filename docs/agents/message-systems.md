# Slack, Discord, Telegram and Calendly

This page says how an administrator connects these four [ready connections](ready-connections.md), what a package can do there, and what the systems do not say by themselves. All of them were tried with [made-up copies](made-up-apps.md) only. The checks with real accounts are on the list in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).

People can also talk with your agents in Slack and Telegram. That is a [channel](channels.md), and it only answers whoever writes to it. A connection is for work: an agent or a workflow writes where nobody has asked.

## What holds for the messages

- **A message goes only to places on a list.** An administrator writes the numbers of the channels, chats or people under `only`. Without such a list nothing is sent (`value_not_allowed`), and a package cannot add a place. The page of the connection in the Console asks for them.
- **Places are named by a number**, such as `C0123456789`. A name can be given to another channel tomorrow, and then a message would go to strangers. When a channel gets another name, nothing changes.
- **A message cannot be taken back**, so every action that sends has `undo: null`. A package that sends in the name of your company should ask a person first ([approvals](approvals.md)).
- **The text of a case stays text.** `@channel`, `<!here>`, a link with another address behind it and markup are sent as the signs that they are. In Slack, `call` names the people who are called. Nobody else is.
- **A text that is too long is refused**, and not cut: 40,000 letters in Slack, 4,096 in Telegram, 2,000 in Discord.
- **Once.** When an answer gets lost, the Runtime looks for the message before anything else happens. How it does that, and what Telegram does not allow, the table says.

| System | How it finds its message again |
| --- | --- |
| Slack | Each message carries the number of its attempt where nobody sees it, in its [metadata](https://docs.slack.dev/messaging/message-metadata). A file has a number of its own before anybody sees it |
| Discord | Discord itself refuses a second message with the same number for some minutes. After that the Runtime reads what its bot has written there since then |
| Telegram | It cannot. A bot has no way to ask what it has sent. The run stops with `action_unknown`, and a person looks into the chat and [says what is there](console.md#a-result-that-nobody-knows) |
| Calendly | It looks whether the date is canceled already. A second link for one date does no harm |

### The check of an action

Each action of a package names a read that shows whether it has happened (`check`). For Slack and Discord that is the last messages of the channel:

```yaml
check: { read: messages-of-channel, expect: 'contains(join(pick(${output}, "text"), " | "), ${input.text})' }
```

For a message in Telegram and a link of Calendly no read shows it, so the Runtime does not ask this check: the yes of the system counts, and a lost answer goes to a person. (A link is asked for twice more before that, which does no harm.) When the person says that nothing is there, the action can be asked for again. Nothing sends it by itself. The package names a read all the same, which its own [tests](tests.md) ask:

```yaml
check: { read: look-at-chat, expect: "${output.chat} == ${input.chat}" }
```

## One bot for the channel and the connection

When people already talk with your agents in Slack or Telegram, the area has the key of the bot. The connection can sign in as this bot, and nobody makes or enters a second key:

```yaml
connections:
  slack:
    kind: app
    settings:
      app: slack
      sign_in: channel
      only: { send-message: { channel: [C0123456789] } }
```

There is no `secret`. A new key for the bot is the key of the connection from the next call on. When the channel is taken away, or somebody takes back the agreement to Telegram, the connection stops with `no_secret`, and so do the runs that need it. The key goes to the system itself and to no made-up copy. For tests, write `sign_in: key` with a key of a test account.

The bot of a channel needs fewer rights than a connection. The page of the connection says which rights its actions need. In Slack you add them to the app under **OAuth & Permissions**, and install it again.

## Slack

| Action | Does | Rights |
| --- | --- | --- |
| `send-message` | Writes into a channel | `chat:write`, `channels:history`, `groups:history` |
| `answer-in-thread` | Writes below a message | the same |
| `message-person` | Writes to one person | `chat:write`, `im:write`, `im:history` |
| `put-file` | Puts a file into a channel, up to 100 MB | `files:write`, `files:read` |
| `read-messages`, `read-thread` | What was written, with who, when and which files | `channels:history`, `groups:history` |
| `find-messages` | Searches the channels that the account may read | `search:read.public`, `search:read.private` |
| `find-person` | The number of a person by their mail address | `users:read.email`, `users:read` |

| `sign_in` | The secret | Who writes |
| --- | --- | --- |
| `channel` | None | The bot of [the channel](slack-channel.md) |
| `key` | The token of an app: `xoxb-…` of its bot, or `xoxp-…` of a person | The bot, or this person |
| `{ area: { client_id } }`, `{ person: { client_id } }` | The client secret of an app | Whoever agrees on the page of Slack |

- **The search is for people.** Slack lets no bot search. `find-messages` needs an account that signs in as a person, and finds only what this person may read. It searches by the meaning too, so the best result need not have the word in it.
- **The rights to read are for finding a message again**, also when an area only sends. Without them a message whose answer was lost waits for a person.
- **The bot has to be in the channel.** Write `/invite @name` there.
- **An app that is not from the directory of Slack, and that other companies use too**, gets 15 messages a minute from a channel. An app that your company has made for itself does not have this limit.

## Discord

Make an application in the [developer portal](https://discord.com/developers/applications), open **Bot**, and copy its token. Invite the bot into your server with the rights **View Channels**, **Send Messages** and **Read Message History**. Numbers of channels are under **Copy Channel ID** when the developer mode is on in the settings of Discord.

```yaml
discord:
  kind: app
  settings: { app: discord, sign_in: key, only: { send-message: { channel: ["1100000000000000001"] } } }
  secret: { env: DISCORD_BOT }
```

| Action | Does |
| --- | --- |
| `send-message` | Writes into a channel or a thread, also as the answer to a message |
| `read-messages` | The newest messages of a channel or a thread |

**The text of others** is empty until the bot has the intent **Message Content**, on the page **Bot** of the portal. Without **Read Message History**, Discord gives an empty list and no error.

## Telegram

Make a bot with [@BotFather](https://t.me/BotFather), or use the one of [the channel](telegram-channel.md).

| Action | Does |
| --- | --- |
| `send-message` | Writes to a chat or a group |
| `read-chat` | Says whose chat or which group a number is |

- A person has to write to the bot first. Telegram lets no bot begin.
- A chat is named by its number, and a group has a minus in front: `-1001234567890`.
- When a group becomes a "supergroup", it gets another number. The step then says `not_found`, and an administrator enters the new one.
- What you send goes through another company, without encryption from end to end. [The page of the channel](telegram-channel.md#before-you-begin-texts-go-through-another-company) says what that means.

## Calendly

| Action | Does | Rights |
| --- | --- | --- |
| `list-date-types` | What people can book | `event_types:read`, `users:read` |
| `find-free-times` | When one kind of date is still free, for 31 days at most | `event_types:read` |
| `make-link` | A link with which somebody books one date, once | `scheduling_links:write` |
| `list-dates`, `list-guests` | What was booked, who comes and what they have answered | `scheduled_events:read`, `users:read` |
| `cancel-date` | Cancels a date. Calendly writes to every guest | `scheduled_events:write` |

Sign in with a [personal access token](https://calendly.com/app/developer?tab=personal_access_tokens) (`key`), or with an app (`area`, `person`), whose callback address is `https://<address of the Runtime>/connect/callback`.

- **Nothing here books a date** for somebody. An agent makes a link and sends it, and the guest chooses.
- **Dates of everybody** in the company (`ofEverybody: true`) need the account of an administrator of Calendly.
- **A date that is canceled stays canceled.** The guest has to book again. `cancel-date` for one that is canceled already changes nothing and writes to nobody.
- A date is canceled in Calendly only. When a date was moved, it has a new address, and the old one is canceled.
