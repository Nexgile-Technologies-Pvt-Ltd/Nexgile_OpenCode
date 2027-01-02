# Slack, Discord, Telegram and Calendly

This page says how an administrator connects these four [ready connections](ready-connections.md), what a package can do there, and what the systems do not say by themselves. All of them were tried with [made-up copies](made-up-apps.md) only. The checks with real accounts are on the list in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).

People can also talk with your agents in Slack and Telegram. That is a [channel](channels.md), and it only answers whoever writes to it. A connection is for work: an agent or a workflow writes where nobody has asked.

## What holds for the messages

- **A message goes only to places on a list.** An administrator writes the numbers of the channels, chats or people under `only`. Without such a list nothing is sent (`value_not_allowed`), and a package cannot add a place. The page of the connection in the Console asks for them.
- **Places are named by a number**, such as `C0123456789`. A name can be given to another channel tomorrow, and then a message would go to strangers. When a channel gets another name, nothing changes.
- **Whoever has read a message has read it.** In Slack and Calendly nothing takes back what was sent. A bot of Discord or Telegram can delete its own message, so there `undo` can name `delete-message`: it goes away, and nobody forgets it. A package that sends in the name of your company should ask a person first ([approvals](approvals.md)).
- **The text of a case stays text.** `@channel`, `<!here>`, a link with another address behind it and markup are sent as the signs that they are. In Slack, `call` names the people who are called. Nobody else is.
- **A text with its form in Slack.** With `marked: true`, the text of `send-message`, `answer-in-thread` and `message-person` is Markdown: headings, lists, tables and code stand there as such, [as they were meant](written-files.md#a-text-that-somebody-writes-freely). Slack takes 12,000 characters of it in one message, and a longer text is refused. `call` still says who is called, and nobody else is.
- **No text is cut off in silence.** Slack takes 40,000 characters, and a longer text is refused. Telegram takes 4,096 and Discord 2,000 in one message, so a longer text, up to 20,000 characters, becomes several messages, one behind the other. It is divided between two paragraphs, else between two lines, two sentences or two words, and never in the middle of a sign or of code.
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

In Discord a text of more than 2,000 characters stands there in several messages, so look for its last words, or let the package take no more than that (`maxLength: 2000`). What the Runtime finds by the number of its attempt counts in any case.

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

Make an application in the [developer portal](https://discord.com/developers/applications), open **Bot**, and copy its token. Invite the bot into your server with the rights that the page of the connection names for the actions which you allow. Writing and reading needs **View Channels**, **Send Messages** and **Read Message History**. Numbers of servers, channels, roles and people are under **Copy Server ID**, **Copy Channel ID**, **Copy Role ID** and **Copy User ID**, when the developer mode is on in the settings of Discord.

```yaml
discord:
  kind: app
  settings:
    app: discord
    sign_in: key
    only:
      make-channel: { server: ["1100000000000000000"], under: ["1100000000000000005"] }
      send-message: { channel: ["1100000000000000005"] }
      give-role: { server: ["1100000000000000000"], role: ["1100000000000000101"] }
  secret: { env: DISCORD_BOT }
```

| Action | Does | Rights beside **View Channels** |
| --- | --- | --- |
| `send-message` | Writes into a channel or a thread | Send Messages, Send Messages in Threads, Read Message History |
| `answer-message` | Answers one message. `callsAuthor` calls whoever wrote it, and nobody else | the same |
| `send-file` | Sends a file, with words beside it | the same, and Attach Files |
| `change-message`, `delete-message` | Changes or deletes what the bot itself has written | Read Message History |
| `react`, `take-reaction-back` | An emoji below a message | Add Reactions, Read Message History |
| `read-messages` | The newest messages of a channel or a thread | Read Message History |
| `read-server`, `list-channels` | The server with its roles and its largest file, and the channels with their open threads | |
| `make-channel`, `delete-channel` | A channel for a case, for everybody or only for some roles and people | Manage Channels, Manage Roles when it is closed |
| `make-thread` | A thread below a message, or on its own | Create Public Threads, Create Private Threads |
| `list-members`, `read-member` | Who is there, with their roles | the intent **Server Members** for the whole list |
| `give-role`, `take-role` | Gives or takes one role | Manage Roles |

- **A category stands for its channels.** When the list names a category or a channel, the channels and the threads below it are allowed too. So an agent can write in the channel that it has made for a case, and nowhere else. The Runtime asks Discord where the channel stands before it writes.
- **Roles come from the list, and never one with power.** An action gives and takes only roles that the settings name. A role with which somebody administers the server (**Administrator**, **Manage Server**, **Manage Roles**) is refused even when it stands in the list, and so is the role of a program. Discord itself lets a bot give only roles that stand below its own highest one. A person says yes before a role is given ([approvals](approvals.md)), unless the settings say otherwise.
- **The text of others** is empty until the bot has the intent **Message Content**, on the page **Bot** of the portal. Without **Read Message History**, Discord gives an empty list and no error.

## Telegram

Make a bot with [@BotFather](https://t.me/BotFather), or use the one of [the channel](telegram-channel.md).

| Action | Does |
| --- | --- |
| `send-message`, `send-file`, `send-picture`, `send-place` | Writes to a chat or a group, or sends a file, a picture or a point on the map |
| `change-message`, `delete-message` | Changes what the bot has written, and deletes a message |
| `forward-message` | Gives a message to another chat that is on the list too |
| `pin-message`, `unpin-message` | Keeps a message at the top of the chat |
| `send-choices`, `read-choice` | A question with buttons, and which one was pressed |
| `send-poll`, `read-poll`, `end-poll` | A poll, its votes so far, and its result |
| `read-chat`, `read-chat-facts`, `list-admins`, `count-members` | Whose chat a number is, what holds in the group, who administers it, and how many are in it |
| `make-invitation`, `end-invitation` | A link into the group, and its end |

- A person has to write to the bot first. Telegram lets no bot begin.
- A chat is named by its number, and a group has a minus in front: `-1001234567890`.
- When a group becomes a "supergroup", it gets another number. The refusal names the new one, and an administrator writes it into the settings.
- To pin, to invite and to delete what others have written, the bot has to be an administrator of the group with this right.
- A message can be deleted for 48 hours. Telegram refuses it afterwards, and the step says why.
- What you send goes through another company, without encryption from end to end. [The page of the channel](telegram-channel.md#before-you-begin-texts-go-through-another-company) says what that means.

### Ask people, and go on with what they answer

A workflow asks, looks now and then, and goes on when there is an answer. Here three drivers vote:

```yaml
steps:
  - { id: ask, title: Ask the drivers, kind: action, action: ask-team, with: { question: "When shall the lorry come?", choices: [At eight, At ten] }, on_failure: stop }
  - id: rounds
    title: Wait for three answers
    kind: repeat
    max: 48
    until: "len(${steps.look.output.answers}) >= 3"
    steps:
      - { id: rest, title: A rest, kind: wait, for: 10m }
      - { id: look, title: Look, kind: read, read: votes, with: { poll: "${steps.ask.output.poll}" }, on_failure: stop }
    output: { all: "${steps.look.output}" }
    on_failure: stop
  - { id: close, title: Close the poll, kind: action, action: close-poll, with: { message: "${steps.ask.output.message}" }, on_failure: stop }
```

`ask-team` is `send-poll` with `showsNames: true`, `votes` is `read-poll`, and `close-poll` is `end-poll`. With `send-choices` and `read-choice` it is the same, with buttons.

- **Telegram keeps votes and pressed buttons for a bot for 24 hours**, and gives them to one place only. Look at least once a day, and use a bot that no other program asks. When two ask at the same moment, the step says `too_many_calls` and is tried again.
- **Not with the bot of a channel.** Telegram sends everything to the channel then, so `send-choices` and `read-poll` say so before anything is sent. `send-poll` and `end-poll` work: the result stands in the poll itself.
- **Without `showsNames` nobody sees who has voted what**, and also the bot does not.

## What a bot never sees

| | Discord | Telegram | Notion |
| --- | --- | --- | --- |
| Written before it joined | only with **Read Message History** | never | everything on a page that is shared with it |
| Where it is not a member | never | never | a page that nobody has shared with the connection looks as if it were not there |
| What others write | only with the intent **Message Content**, when a run reads the channel | never by a connection. [The channel](telegram-channel.md) hears who talks with it | the text and the open comments of a shared page |
| Private messages between people | never | never | |
| Who is a member | with the intent **Server Members** | only the administrators, and how many there are | with the right to read users |
| What it has sent itself | yes | never. That is why nobody can look after a lost answer | yes |
| Comments that are settled | | | never |

## Limits that are checked before the call

What does not fit is refused with a sentence, before the system hears of it. The numbers are those of the vendors' documents.

| | Limit | Document |
| --- | --- | --- |
| **Discord:** a message | 2,000 characters. Up to 20,000 become several messages | [Create message](https://docs.discord.com/developers/resources/message#create-message) |
| A changed message | 2,000 characters | [Edit message](https://docs.discord.com/developers/resources/message#edit-message) |
| A file | 20 MiB. From the [boost level 2](https://support.discord.com/hc/en-us/articles/360028038352) of the server on, 25 MiB, which is the largest request of a program | [Uploading files](https://docs.discord.com/developers/reference#uploading-files) |
| Name of a channel or a thread, topic | 100 and 1,024 characters | [Create channel](https://docs.discord.com/developers/resources/guild#create-guild-channel) |
| **Telegram:** a message | 4,096 characters. Up to 20,000 become several messages | [sendMessage](https://core.telegram.org/bots/api#sendmessage) |
| Words beside a file or a picture | 1,024 characters | [sendDocument](https://core.telegram.org/bots/api#senddocument) |
| A file, a picture | 50 MB, 10 MB | [Sending files](https://core.telegram.org/bots/api#sending-files) |
| The sides of a picture | 10,000 points together, and no side more than 20 times as long as the other | [sendPhoto](https://core.telegram.org/bots/api#sendphoto) |
| A poll | 300 characters for the question, 2 to 12 choices with 100 characters each, an end 5 seconds to 30 days from now | [sendPoll](https://core.telegram.org/bots/api#sendpoll) |
| What a button carries | 64 bytes | [InlineKeyboardButton](https://core.telegram.org/bots/api#inlinekeyboardbutton) |
| An invitation | 32 characters for its name, 1 to 99,999 people | [createChatInviteLink](https://core.telegram.org/bots/api#createchatinvitelink) |

How much may be sent in a second is not written down as a number that holds, so it is not checked before. When Discord or Telegram says "too many", it says for how many seconds, and the Runtime waits so long. The limits of Notion stand [on its page](work-systems.md#notion).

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
