# Workstreams that live in a channel

A workstream can live in a channel of Slack or Microsoft Teams. Its questions and finished threads arrive there, a summary comes each day or each week, and what people
write to the bot in that channel goes to the coordinator of the workstream (AUT-8, issue #2355). This page is for the people of such a channel, for whoever connects one,
and for whoever runs or changes the service.

It stands behind two switches, both off by default: [`cloud.chat_programs`](../runbooks/kill-switches.md#cloudchat_programs) and
[`cloud.workstream_goal`](../runbooks/kill-switches.md#cloudworkstream_goal). With one of them off nothing goes in or out, the card in the settings is not there, and a
channel is a channel like any other. What is said below stands on [chat programs](chat-programs.md): whose account it is, what a channel shows, and the limits.

**How far this was tried:** with a made-up Slack and a made-up Teams that answer and refuse as their documents say, and with real workspaces. A real channel has not been
tried yet; the steps stand in [#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294).

## Connect one

Open **Settings, Chat programs, Workstreams that live in a channel, Connect a workstream**. You need the right to connect chat programs, and to work in the workspace of
the workstream.

1. Choose the workspace and the workstream. A workspace that sleeps is started for the list, which can take a minute.
2. Choose the channel. The bot has to be in it already. A channel that another company reads too cannot have a workstream.
3. Say when the summary comes: each day, or each week on a day, at a time in the time zone of the channel.

From then on **you look after it** there. The channel hears of the workstream because you may work with it: when you leave the organisation or lose the workspace, it says
nothing more until somebody else presses **Take it over**. One workstream can live in at most 10 channels, an organisation has at most 200 of them, and several can live in
one channel.

What of it is shown is what the channel shows under **Channels**: reports, code and cost. At first there is no code and no cost. Of an AI model without a price it says that the cost is not known.

## What arrives in the channel

| | |
| --- | --- |
| A thread asks something | at once, in a conversation of its own, with the answers as buttons |
| A thread ended | at once, with what came out and its pull request. When that is merged, the same message says so |
| The coordinator suggests threads, or asks for a choice | at once, with buttons |
| The goal is reached, or its work stopped | at once |
| The summary | at its time: the value of the [goal](workstream-goals.md) beside the one of the last summary, what was merged and finished, what waits for whom, and the cost |

**Nothing new is no message.** That a thread began or works is not told either: the summary says what matters of it. A summary asks no AI model and starts no workspace, so
it costs nothing.

## What you can write there

Name the bot, as always. In a channel in which a workstream lives, the words go to that workstream, with your name.

| You write | What happens |
| --- | --- |
| Anything that begins with the name of the bot | The coordinator reads it and answers below, in the language of these words. "Leave the login tests alone this week" is kept in the memory of the workstream |
| Something below a message of the workstream | The same, without the name of the bot. Below the question or the end of a thread it goes to that thread |
| `pause`, `go on` | The coordinator starts nothing new, or goes on. The channel hears who did it |
| `status` | How each workstream of the channel stands |
| `new …` | Begins a thread that has nothing to do with the workstream |
| `/nexgile` | Shows you alone which workstream lives here and how it stands, with a button to pause it |
| `/nexgile pause`, `/nexgile go on` | The same as the words above, answered to you alone. The channel hears who did it. When several live there, you get their buttons |

When two live in one channel, a name in your message says which one is meant. Without one the bot asks with buttons.

**You can ask for what you may do in the app, and for nothing more.** Whoever has no linked account, may not start work in this channel, or may not work in the workspace,
is told so, and nothing of what they wrote gets there. A thread that begins because of your words works with your rights, and asks before the same things. An approval
counts from people who may give it, and only where the channel shows code; elsewhere the message leads to the app. A person merges.

Each message is work for the coordinator, which costs what it costs in the app and counts in the same [budgets](budgets.md). One workstream takes 60 messages an hour from
its channels.

## In the app

- The page **Goal** shows each channel with its last summary and what people said there last. What the coordinator kept of it says so.
- The chat of the workstream shows what came from a channel with the name of whoever wrote it, and what was reported there. What you write in the app stays in the app.
- The settings of the workstream name its channels under **Notifications**.

## When it says nothing

The card in the settings says why.

| | What to do |
| --- | --- |
| Nobody looks after it any more | Somebody who works in the workspace presses **Take it over** |
| The channel was private and is open now | More people read it than when you agreed. Press **Let it go on** if that is right |
| Another company reads the channel too | It stays silent as long as that is so |
| The bot is not in the channel any more, or is paused | Invite it again, or press **Go on** on the card of the program. What waited comes then, but nothing that is outdated |
| The workstream is archived, or deleted | Take it out of the channel |

**Take out** ends it: what was said stays in the channel, and what people write below it reaches nobody.

## For whoever runs or changes it

- **Two halves.** The workspace tells what is new and takes what people say (`packages/server-core/src/threads/channel-workstreams.ts`, the call
  `threads:outsideWorkstream`, the event `workstream.news`). The platform keeps where a workstream lives and says it there (`apps/platform-api/src/cowork/chat/workstreams/`).
  The words of both stand in `packages/shared/src/threads/outside-workstream.ts`.
- **What the platform keeps** is one row for each home (`cowork_chat_homes`): when the summary comes, who looks after it, how the threads stood when the workspace spoke last, and
  the last summary. Messages and conversations are those of [chat programs](chat-programs.md#for-who-runs-it), kept as long as they are.
- **The jobs.** `cowork_chat.sweep` looks each minute for summaries whose time is there. `cowork_chat.workstream_lives` tells a workspace where its workstreams live, after a
  change and when it starts. Everything else is `cowork_chat.hear` and `cowork_chat.send`.
- **Said once.** News has a key, and the row says how each thread stood, so a runner that starts again and two processes at the same moment say nothing twice. A thread
  that ended before the workstream came to the channel is not told.
- **Away.** While the chat program is away, messages wait. What nobody has seen yet is brought up to date before it is sent: a question that was answered meanwhile is not
  asked any more. While a workspace is away, what people write waits, and the bot says when it gives up.
- **The rights** are asked again for each message, each press and each thing that is said, in the database: nothing is remembered from the time when it was connected.
- **What people write** is no part of a log or of the [audit log](audit-log.md). That a workstream was connected, changed, taken over, taken out, paused or spoken to is, and so is who was refused there and why.
- The routes stand in [chat programs](chat-programs.md#the-routes). The tests are `apps/platform-api/test/helpers/chat-workstreams-suite.ts`, run for each chat program, and
  `apps/web/e2e/workstream-in-chat-journey.e2e.ts`. `apps/web/e2e/workstreams-in-chat-real.nightly.e2e.ts` asks a small real model in three languages.
