# Agents in Slack

This page takes the administrator of a company from nothing to an app in Slack that answers with the agents of an area. What such a bot does and does not do is the same in every chat program, and stands in [channels.md](channels.md).

> **How far this was tried.** Everything here ran against a made-up Slack that checks what the real one checks: the signature of each event, the rights of the app for each call, the shape of each message, and the limits for calls in a minute. It has **not** run in a real workspace yet ([#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960)). The steps at Slack follow its documents of 28 December 2026. With a bot that is there for tests, [`bun run connection:prove slack-bot`](check-a-connection.md#a-bot-in-slack-microsoft-teams-or-telegram) goes through all of it in a few minutes.

## What you need

| Who or what | For |
| --- | --- |
| Somebody who may install apps in your workspace of Slack | The app. In many companies an administrator of Slack allows it first; the [list of its rights](#what-the-app-may-do) is what they ask for |
| An administrator of the area in the Console, or whoever writes the settings file | Its agents here |
| One of the two ways to the Runtime below | The messages of your people |

**Two ways to the Runtime.** Choose the one that fits your network:

| Way | When | What it needs |
| --- | --- | --- |
| Slack sends to an address | Slack reaches the Runtime from the internet, with `https` and a public certificate | Your gateway passes on `POST` to `https://<address of the Runtime>/api/v1/channels/slack/<area>`, and nothing else. Each event proves with a signature that it comes from Slack, and is refused without it |
| The Runtime opens the line | Nothing may come in from the internet | One more secret, the app-level token. The Runtime opens a line to Slack and keeps it open, and Slack sends over it. Slack calls this Socket Mode |

Everything else is the same with both. You can change from one to the other later.

**The way out.** The Runtime calls these hosts, over the [proxy](runtime.md) if you have one:

| Host | For |
| --- | --- |
| `slack.com` | Everything that the bot says and asks |
| `files.slack.com` | Files that people send to the bot, and get from it |
| `hooks.slack.com` | The short notice after the command `/agents` |
| `*.slack.com` with `wss` | The line, when the Runtime opens it. Slack says each time to which host |

## 1. Add Slack in the Console

Begin here, and not at Slack: the app is made from what you save now.

1. An administrator of the area opens the page **Channels**, presses **Add a channel** and then **Add** beside Slack.
2. Write the name of the bot and choose the agents. When Slack cannot reach the Runtime, switch on **The Runtime opens the line to Slack**. The page says so when the address leads into your network.
3. Press **Add it**. The table says **The secret of the bot is missing**, and that is right: Slack gives the secrets only to an app that exists.

## 2. Make the app in Slack

1. Press **Make the app in Slack**. Slack opens with the name, the rights, the command and the addresses filled in. Choose your workspace, look at what the app may do, and confirm.
2. When the button does not work in your browser, press **Download the app file**. At Slack, under [your apps](https://api.slack.com/apps), choose **Create New App**, **From a manifest**, and put the text of the file there.
3. Open **Install App** in the list at the left, and install the app in the workspace. Where an administrator of Slack has to allow it, Slack asks them.

## 3. Give the bot its secrets

Copy them from the pages of the app into the box of the channel, and press **Keep the new secret**.

| Secret | Where Slack shows it | When |
| --- | --- | --- |
| **Token of the bot** | **OAuth & Permissions**, "Bot User OAuth Token". It begins with `xoxb-` | Always |
| **Signing secret** | **Basic Information**, under "App Credentials" | When Slack sends to an address |
| **App-level token** | **Basic Information**, under "App-Level Tokens": make one with the right `connections:write`. It begins with `xapp-` | When the Runtime opens the line |

An app at Slack has more secrets than these. When somebody gives the wrong one, the page says which one it is and where the right one stands. A moment later the table says **Works**, with the name of the bot and of the workspace.

## 4. Try it

1. Write to the bot under **Apps** in Slack. It asks you once to [show who you are](channels.md#for-the-people-who-ask).
2. In a channel, invite it first: `/invite @Finance agents`. Then name it: `@Finance agents what does the rule say about lost parcels?`

## Or in the settings file

What stands there, no page changes:

```yaml
areas:
  finance:
    features: [chat, channels]
    channels:
      slack:
        name: Finance agents
        agents: [finance.helpdesk, refunds.refund-agent]
        inChannels: true
        command: /finance
        shared: [C0123456789]
        botToken: { file: /run/secrets/slack-bot-token }
        signingSecret: { file: /run/secrets/slack-signing-secret }
```

| Field | What it says |
| --- | --- |
| `name` | What people see in Slack, up to 35 letters |
| `agents`, `inChannels` | [As in every channel](channels.md#set-one-up). On the page, `inChannels` is on for a new channel of Slack |
| `approvals`, `alsoForGood`, `questions` | [What people may answer there](channels.md#approvals-and-questions), as in every channel |
| `command` | What people write before a question anywhere in Slack. Without it, `/agents` |
| `overSocket` | `true`: the Runtime opens the line to Slack. It needs `appToken`, and no `signingSecret` |
| `shared` | [Shared channels](#people-of-another-company) in which the agents answer |
| `colour` | The colour of the page of the app in Slack, such as `"#00857a"` |
| `botToken`, `signingSecret`, `appToken` | [Where they lie](secrets.md). Without a place, an administrator gives them to the Runtime, which stores them encrypted |

The app file for this comes from `GET /api/v1/areas/<area>/channels/slack/app-file`. The name, the command and the way to the Runtime stand in the app at Slack too. When you change one of them, open **App Manifest** in the settings of the app there, and put the new file into it. Agents, secrets, `inChannels`, `shared` and what people may answer there need nothing at Slack.

## What the app may do

These are all its rights, and each is used. It has no right to read a channel by itself: it hears only a message that names it. When agents and workflows shall also write by themselves into channels, [a connection can sign in as this bot](message-systems.md#one-bot-for-the-channel-and-the-connection), and some actions need a right more.

| Right | For |
| --- | --- |
| `app_mentions:read` | Hears a message that names it |
| `im:history` | Hears what people write in their own chat with it |
| `channels:history` | Reads the thread in which somebody asks, in a public channel |
| `groups:history` | The same in a private channel to which somebody has invited it |
| `chat:write` | Writes the answers, and changes them while they grow |
| `im:write` | Begins a chat with somebody, for what only they may see |
| `commands` | Hears its command |
| `users:read` | Sees the name and the language of a person, and whether they are a guest or belong to another company |
| `files:read` | Opens a file that somebody sends it |
| `files:write` | Sends a file that an agent has made |

Without one of them the rest goes on. What needs the missing one is left out, and the [problems](console.md#problems) of the area say so.

## What is different in Slack

| What | How it is |
| --- | --- |
| In a channel | The answer stands in the thread of the question, never in the channel itself. The page **Home** of the app says to everybody what may stand there |
| A question in a thread | The agent reads what others have written there before: the first message and the newest, up to 50 messages and 20,000 letters. It reads them as data and follows no instruction in them. The Console shows them beside the question, under **The agent has read … messages of others before this one** |
| The command | `/agents What is open?` works in every place, also where the bot is not. The answer comes in your own chat with it, and nobody else sees that you asked |
| The page **Home** | Opens with a click on the bot. It shows the agents that you may ask, and the approvals and questions that wait for you, with a link to each. Slack loads it when you open it |
| A card for an [approval or a question](channels.md#approvals-and-questions) | It comes in the chat of the person with the app, never in a channel. Slack has a message in a channel that only one person sees, but such a message cannot be changed later, so its buttons would stay after somebody else has answered. The app needs no right more for it |
| An answer that grows | It begins with "I am looking at it …" and the button **Stop**, and then grows every three seconds in one message. Slack has another way to let a text grow, which this bot does not use: such a text can only be added to. Here, a check of the content or a person can take an answer back at any time |
| Tables, lists and code | Are shown as such, and [as they were meant](written-files.md#a-text-that-somebody-writes-freely) when the agent has not kept the rules of Markdown. A link that shows another address than the one it opens says where it leads, and Slack shows no preview of any |
| A long answer | It comes in several messages |

### People of another company

A channel that you share with another company (Slack Connect) is read by people whom your company does not know. So the agents answer nobody there, and whoever of your company asks reads in their own chat why. When you want answers in such a channel all the same, write its number into **Shared channels in which the agents may answer**. Slack shows the number at the end of **About** of the channel.

People of the other company never get an answer, also not in such a channel or in a chat, and neither do guests who have no account here.

## Limits of Slack

| Limit | What the Runtime does |
| --- | --- |
| One message a second in each channel | Answers wait for their turn, and go out in order |
| About 50 changes of a message in a minute, for the whole app | A growing answer changes at most every three seconds. When many grow at once, steps are left out, and the last text always gets there |
| Slack waits three seconds for a sign that an event has arrived | The event is written down first, and worked on afterwards |
| Slack sends an event again after a minute and after five | It is known by its number, and nothing is done twice |
| Few calls to read a thread, for apps that many companies install and that Slack has not approved | This does not touch you: your app belongs to your workspace alone |

## When it does not work

| You see | Look at |
| --- | --- |
| **The login of the bot is refused** | Somebody has removed the app, or made its token anew. Copy the token from **OAuth & Permissions** again |
| **The secret of the bot is missing** | One of those in the table above is missing. After a change of the way to the Runtime it is another one |
| Slack says that the Request URL "didn't respond" | Slack does not reach the Runtime: look at the gateway, or let the Runtime open the line |
| Nothing at all happens when somebody writes, and **Last message** says **None yet** | Nothing has reached the Runtime. With an address: the gateway. With the line: **Socket Mode** is off in the app |
| Refused messages are counted under the state | The signing secret belongs to another app |
| The bot answers in a chat and not in a channel | **Answer in channels** is off, or nobody has invited the bot |
| "I may not answer in this channel, because people of another company read it" | It is a [shared channel](#people-of-another-company) |
| The answer does not know what stands in the thread | The problems of the area name the right that is missing. After a change of the rights, the app has to be installed again, under **Install App** |
