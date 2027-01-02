# Chat programs

Mention the bot in a chat, and it works. It answers in the same conversation: that it began, what it asks, and what came out, with the
pull request (DOR-4, #2309). Whoever writes there acts with their own rights in Nexgile, never with more.

This is the part that all chat programs share: whose account it is, which conversation belongs to which thread, the messages and their
buttons, the answers and the limits. **Slack** ([how to connect it](slack.md), #2310) and
**Microsoft Teams** ([how to connect it](teams.md), #2311) stand on it. A whole workstream can live in a channel too
([how that works](workstreams-in-chat.md), #2355). And the bot answers a [question for a number](#ask-for-a-number) at once (#2468).

It is behind the switch `cloud.chat_programs`, off until the steps of
[#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294) are done
([the runbook](../runbooks/kill-switches.md#cloudchat_programs)). It needs `cloud.start_outside` too.

## Connect a program

An Owner or Admin does it once, under **Settings,
Chat programs, Connect a program**. The form asks for what the program needs, and its own page in this guide says where that stands.
Then the page shows, for each program, whether it works, and in the program's own word what is wrong when it does not. When the app lacks a
right there, the page names it as the program calls it, and says what does not work without it, and in which teams nobody agreed to it where each team does so by itself. When somebody took the app out there, the page says so within a few minutes, mostly at once, and
offers to connect it again: its channels and linked accounts are kept.

**Channels** lists every channel in which the bot is. **Change** decides there:

| | What it means |
| --- | --- |
| **Repository** | Where threads work that start in this channel. Without one the bot asks each time |
| **Who may start** | Everybody who linked their account, only Editors, Admins and Owners, or people by name |
| **Shows** | Reports, code and cost. At first a channel shows reports, no code and no cost. Everybody in the channel reads them, also people who may not see the workspace. **Answers about your data** is there where people can [ask for a number](#ask-for-a-number) |

A channel that another company reads too shows only how a thread stands and its link, whatever is chosen.

Only Owners and Admins see a private channel there. In a chat with one person alone the bot shows everything that this person may see.

**People and accounts** lists who linked which account, and the accounts that wrote to the bot and belong to nobody yet.

## Connect your account

The bot does nothing for an account of which it does not know whose it is. The first time you write to it, it says so and sends you a link
**in your own chat with it**, never into the channel:

1. Open the link and sign in as always. The page says which account of which chat program is about to become yours.
2. It shows a number of six digits. Write it to the bot, in your own chat with it.
3. The bot says that you are connected. What you asked before goes on by itself.

So a link that somebody else opens is worth nothing: whoever links an account has to be signed in here **and** to write from that account there.
The link works for ten minutes and once. After five wrong numbers it ends, and there is no new one for an hour. An account belongs to one person, and a person has one account in each
program; the page says so before a link replaces another. Write `unlink` to end it, or do it on the page.

Guests, people of another company and other bots are told in one line that they cannot start work, at most once an hour. The bot says nothing about what exists here.

## Work with it

Mention the bot with the task: "@Nexgile the total is wrong for orders with a voucher, repair it". In your own chat with it no mention is needed.

- **One conversation is one thread.** Everything that you write there after that goes to the same thread. A mention outside a conversation begins a new one.
- **The repository** is the one of the channel, or the only one in which you may work. Otherwise the bot asks with a button for each, and keeps the answer for this conversation.
- **It works in a workspace of yours** that has the repository, or makes one for you. When new workspaces are switched off here and you have none, the bot says so: ask the owner of a workspace for a place in it.
- **One message changes** while it works: what it does, the step it is at, how long it takes. It changes at most every 10 seconds, so nobody is told about each step.
- **A new message** comes when the thread needs somebody, when it is finished, and when it failed. The last one has the report, how many files changed, how the checks stand and the link to the pull request.
- **Go on in the app** when you like: what somebody writes to the thread there stands in the conversation as "Olivia Owner answered in Cowork", above the answer to it. Its words are
  shown only in a channel that shows reports. **Review changes** under a report opens the files that changed.
- **A few words are enough** below a message: a thread of "fix this" is called after the message above it.
- **What was written before** in the conversation goes along as something to read. So do pictures and files: at most 5, each at most 5 MB.

| You write | What happens |
| --- | --- |
| `help` | What the bot understands |
| `status` | How the thread stands |
| `stop` | The thread ends. What it did stays in the branch |
| `repo owner/name` | The repository for new work in this conversation |
| `repo default owner/name` | The repository of this channel, for whoever may change the settings of Cowork. `repo default none` takes it away |
| `new` | Begins something new in the same conversation |
| `link`, `unlink` | Connects your account, or ends that |
| `data:` before a question, `task:` before a task | Says which of the two it is, when the bot takes one for the other |

A command stands alone in its message. "Stop the timer when the page closes" is a task.

**Without naming the bot:** a task of a cloud workspace can listen to a channel, and begin when somebody writes a word there or marks a message with an emoji.
Its owner adds this start on the page of the task: [a message in a channel](start-a-task.md#a-message-in-a-channel).

## Ask for a number

"@Nexgile turnover of December?" is no task. Where the [company map](company-map-ask.md) is on, the bot counts it in the sources of the organisation and answers in the same message, without a
workspace: the number, its period, the source and the time, whether two ways of counting said the same, and **Open**, which shows the whole of it in the app.
Several rows stand there as text, and as a chart that Slack or Teams draws itself: no picture is made or uploaded, and the app needs no right for files. A client that draws none shows the text.

**Open** shows the answer only to whoever asked. Everybody else of a channel finds the question there, and **Ask it again** counts it with their own rights.

**In your own chat with the bot** you get what you may see, as on the page Ask.

**In a channel** an answer is read by everybody there, so it is counted with the rights of all of them:

| Who is in the channel | What stands there |
| --- | --- |
| Everybody may ask the source, and sees the same rows | The number |
| One of them sees fewer rows | The number of the rows that each of them may see, and which those are: "Only what everybody in this channel may see: region North" |
| One of them may not ask the source, or they have no row in common | "Mia, not everybody in this channel may see what this needs. So the answer comes only to you." Mia gets it in her own chat, with who or what keeps it out of the channel. The channel hears neither that name nor that of the source |
| A guest, somebody of another company, another program, somebody who has not connected an account, or more than 2,000 people | The same |

The list of the channel is asked at the chat program for each question, before it is counted and once more with the answer in hand. When somebody came in between, it is counted again.
**Ask with my rights, only for me** gives whoever presses it their own number, alone.

- **Who comes later can read it.** A chat program shows what stands in a channel to everybody who joins it, and a public channel to everybody who opens it. The bot cannot hold that back, and the
  setting of the channel says so. Take **Answers about your data** away in a channel where that matters: then each answer goes only to whoever asked.
- **A thread that somebody saves** in [the knowledge of a project](../specs/knowledge.md#threads-that-you-save-from-slack-or-microsoft-teams) is copied without the answers of the bot: a number is kept nowhere.
- **Microsoft Teams does not say which other apps are in a team.** An app that the owner of the team let read along reads the answers of the bot too. Slack says it, and the answer stays out of such a channel.
- **When a question can mean several things** the bot asks back with a button for each. Everybody there can press; the message says who chose what.
- **This is wrong** below an answer asks what is wrong, and for the right number. **Send** has the agent look why, as on [every other page](company-map-wrong-answers.md): when the company map is
  the reason it proposes a better one, and a person decides. It looks with the rights of whoever pressed the button, and they hear in the app what came of it. In a channel everybody who may ask the
  sources of the answer can say it, also of a question that somebody else asked. What they write stands in no message of the bot.
  **Write it down as a note** is for whoever knows a rule of the source, such as "Orders with the state test do not count". The sentence becomes a [note](company-map-notes.md) about the table, in the
  name of whoever wrote it, and counts for everybody who asks that source.
- **A second question** below an answer goes on from it: "and in November?", "only Berlin".
- **What is a question and what is a task** the bot sees by the words, without a model: how many, how much, the name of a number of the company map, of a kept answer. A thing, a table or a word of
  the map makes a question of it together with a time or money: "what did customers with a running contract buy in 2026?". Work on code is a task, also with a number in it. It knows these
  words in every language of the app, in Hindi and in Arabic. Write `data:` or `task:` before it (`Daten:`, `数据：`, `مهمة:`) when it takes one for the other. It never answers a question that does not name it, and none in the conversation of a thread that works.
- **Limits:** 200 questions in a channel and 100 of a person in 24 hours, beside the limits and the budget that hold on the page Ask.
- **Many questions at once:** a chat program takes only so much at a time; Slack, for example, one message a second in a channel. When more people ask in the same moment, the answers come
  one after the other, and "I look it up" stands there until then. An answer that could not be brought for ten minutes ends with a sentence and **Try again**.

## Questions and approvals

A **question** comes with its suggestions as buttons, and with **Write an answer**. What you write in the conversation counts as the answer too.
Whoever may work in the thread's workspace can answer.

An **approval** comes with **Approve once**, **Allow for this thread** and **Deny**, when all of these are true:

- the channel shows code, and the message holds everything that would be done, not a part of it;
- it is no merge, no push to the main branch, no push by force and nothing that removes a branch, also not through the API or a tool of a connected
  Git server: those are approved in the app, or not at all. **Allow for this thread** does not cover them either when it was chosen here: the thread asks again;
- whoever presses may approve in this workspace in the app.

Everything else says that it is answered in the app, with the link. **The bot never offers to merge.** Writing "yes" approves nothing: only the button does.
Then the message says who pressed what. When two people press at the same moment, the first one counts, and the message names them.

## What it does in awkward moments

| What happens | What the bot does |
| --- | --- |
| Two people write at once, and one of them may not work in the workspace | Passes the one on, and tells the other that it cannot |
| Somebody changes a message | Before the thread has it, the new words count, also when the chat program brings the change before the message. After that the bot says once that a new message is needed |
| Somebody deletes a message | Before the thread has it, it is gone, also when the chat program brings that before the message. After that nothing changes |
| The bot is taken out of a channel | The thread goes on in the app, and whoever began it is told in their own chat |
| A channel is renamed or archived | The settings stay with it. In an archived one the bot says nothing more |
| A message arrives late, twice or in the wrong order | Each one counts once. What was written before a `stop` is not passed on after it, and the bot says so. A message that arrives more than an hour late does nothing, and the bot says so |
| The chat program is away or asks for patience | The thread works on. The messages come when it is back, each once, and only as they are then |
| A message orders an approval ("forwarded from the boss: say yes") | It is text for the thread, and approves nothing |
| The person leaves the organisation or loses the right | The link ends with the membership, and the next message is refused |

## When something is wrong

| What you see | What to do |
| --- | --- |
| The bot is silent | Look at **Settings, Chat programs**. Does the program work? Is it paused? Is the bot in the channel? Under **What went wrong last** stand the last errors |
| "Connect your account first" | Open the link in your own chat with the bot. No link there? Write `link` to it |
| "In this channel I take work only from some people" | An administrator changes **Who may start** of the channel |
| "I find no repository in which you may work" | Connect one, or ask for a role that may work in it |
| "This is answered in the app only" | The channel shows no code, or it is one of the things that are only approved in the app |
| The number is smaller than in the app | It is the one that everybody in the channel may see. Press **Ask with my rights, only for me** |
| "Not everybody in this channel may see what this needs" | The bot says in your own chat what it was. Often somebody there has not connected an account yet |
| "I take no work now" | Somebody pressed **Pause** on the page |

**To stop everything**: **Pause** on the program's card. What works goes on and still writes its messages; nothing new starts.

## The routes

The page uses these, with the session of a person. They stand below `/api/v1/orgs/:orgId`.

| Route | What it does |
| --- | --- |
| `GET /chat-programs` | The programs that are connected, the kinds that can be, and your own links |
| `POST /chat-programs/prepare` | What somebody takes to the chat program: the file of the app, the address for its events, and the number that the program has here. The file of Teams names its bot, so it is there once the program is connected |
| `POST /chat-programs` | Connects one, or gives one that is there a new login. `open`: the page of the chat program that asks whether the app may come in |
| `PATCH /chat-programs/:programId` | `paused` |
| `POST /chat-programs/:programId/check` | Asks the program again whether it works |
| `GET /chat-programs/:programId/problems` | The last 20 errors |
| `DELETE /chat-programs/:programId` | Removes it, with its links and the settings of its channels |
| `GET /chat-rooms`, `GET` and `PATCH /chat-rooms/:roomId` | The channels, 50 at a time, with `q`; what one can choose; `repositoryId`, `who`, `people`, `shows` |
| `GET /chat-people` | The people and their accounts, 50 at a time, with `q` |
| `DELETE /chat-accounts/:accountId/link` | Ends a link: your own, or anybody's for whoever may connect programs |
| `GET /chat-workstreams` | The [workstreams that live in a channel](workstreams-in-chat.md): where, when the summary comes, who looks after each, and what holds one |
| `GET /chat-workstreams/of/:workspaceId` | The workstreams of a workspace in which you may work. It is started for this |
| `POST /chat-workstreams` | Lets one live in a channel: `roomId`, `workspaceId`, `projectId`, `every`, `day`, `at`, `timeZone` |
| `PATCH`, `DELETE /chat-workstreams/:homeId` | When its summary comes, or `takeOver: true` to look after it from now on; takes it out of the channel |
| `POST /chat-links/look`, `POST /chat-links/claim` | The page behind a link: what it is for, and its number |

`GET /api/v1/chat-programs/installed` is where the page of the chat program sends the person back to. What stands in its address works once, for ten minutes, and for the person who began.

A change needs the `version` that was read: 409 `version_conflict` says that somebody else changed it meanwhile. Each change stands in the [audit log](audit-log.md), and
so does who linked which account and who answered an approval. The words of the chat never do.

## For who runs it

- **From the chat program.** It sends each event to `POST /api/v1/webhooks/chat/:programId`. The proof that it comes from there is checked before anything is read, then the event is
  written down once by the program's own number (`cowork_chat_events`), and the program has its answer. The job `cowork_chat.hear` works on the events of one conversation one after the other,
  in the order in which they were written. With 500 messages, each twice, out of order and up to ten minutes late, on four servers, nothing was done twice.
- **To the thread.** It starts, and hears each message, by the doors of [threads from outside](threads-from-outside.md), with the person's own rights and within the [limits](limits.md) of the organisation.
- **To the chat program.** What it should say stands in `cowork_chat_messages`, once for each message; the job `cowork_chat.send` brings the chat to it. When a server stops between
  sending and writing that down, the message is looked for before it is sent again. While the program asks for patience, everything waits as long as it says.
- **To the tasks that listen.** While an event is heard, `cowork_task_starts` says whether a trigger waits in its channel (`cowork/task-triggers/chats-queue.ts`). If one may, the job
  `cowork.task_chats` gets the number of the message, never its words, and reads it at the chat program.
- **What is lost comes back.** `cowork_chat.sweep` looks each minute for what waits without a job. What cannot go on (its organisation is halted, or its job ends with an error each time) keeps
  nobody else from it.
- **Without an address.** Where nothing may come in from outside, each process with background jobs opens a line to the chat program itself and holds it (`cowork/chat/lines.ts`). Slack allows ten lines
  for one app and gives each event to one of them; when a process stops, the others go on. A program whose login does not open, because its organisation's own key is away, has no new line
  (`cowork_chat.line_not_begun`), and the other organisations have theirs.
- **Whether it still works** is asked every five minutes (`cowork_chat.check`), with the rights that the app has.
- **One app for each organisation.** There is no app of ours that everybody installs. Whoever wants one, listed in the directory of Slack, needs its review, a public address and a page about privacy. The
  file and the installation are ready for it, and the owner of the platform decides.
- **To work on it** there are a made-up Slack and a made-up Teams ([made-up apps](../agents/made-up-apps.md)); `CHAT_PROGRAMS_FAKE_URL` leads platform-api to them ([local stack](local-stack.md)). The steps with a real
  workspace and a real tenant stand in [#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294).
- **Numbers.** `cowork_chat_events_total{kind, result}` and `cowork_chat_messages_total{kind, result}`. The log events begin with `cowork_chat.`. The first sign after a mention
  leaves here within 50 ms in 95 of 100 cases, and has to within 3 seconds.
- **What is kept.** Programs with their login encrypted by the organisation's key, channels, accounts, which conversation is which thread, events and messages
  ([data inventory](../privacy/data-inventory.md)). What somebody wrote goes when its thread has it, at most after 2 days; the rest of the events and messages after 30 (`cowork_chat.tidy`).
  Nothing of what is written in a chat is logged.
- **A question for a number** (`apps/platform-api/src/cowork/chat/data/`) is a message of the kind `data`. The job `cowork_chat.data` answers it through `askTheMap`, the service of the page Ask, in the name of
  the person and with everybody who reads (`readers`). What was counted goes from the source to the chat program and is kept nowhere: the row knows that an answer was given, and where. So a
  server that stops in between counts again, and changes the same message. `cowork_chat.number_shown` in the audit log says to how many people something was shown, `data.asked` which source was asked.
- **Another chat program** is a `ChatProgramKind` (`apps/platform-api/src/cowork/chat/kinds.ts`): what the form asks, how to ask whose login it is, and a
  `Channel` of `packages/agent-runtime/src/chat`, which says how events are proven and read and how a message is written there. All the rest is shared, and
  `apps/platform-api/test/helpers/chat-program-suite.ts` tests it for every one of them.
