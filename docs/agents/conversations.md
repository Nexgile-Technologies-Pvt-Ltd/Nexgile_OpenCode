# Conversations with an agent

People talk with an agent as they talk with a colleague: they ask, they ask back, and they say yes to what it is about to do. For that, the file of the agent has the field `chat`. Everything else stays as it is: its tools, its policies, the limits and the approvals of its actions.

## Let people talk with an agent

```yaml
# agents/refunds.yaml
chat:
  open_to: [role:employee]
  time_zone: Europe/Berlin
  keep: 30d
  max_turns: 100
  budget: { money: { amount: "2.00", currency: EUR } }
```

| Field | Means |
| --- | --- |
| `open_to` | Who may talk with it: roles of the area. Each person sees their own conversations and no others |
| `time_zone` | What "today" is in a conversation |
| `keep` | How long a conversation is kept after its last message. After it, it is deleted with everything that was said |
| `max_turns` | The most messages of the person in one conversation. After them, a new one begins |
| `budget` | What one conversation may cost, from its first message to its last. The `budget` of the agent holds for each answer beside it |

- **Nobody gives an input.** An agent with `input` can be talked with too. It has to ask for what it needs. Only a [memory](memory.md) that is about a field of the input is not possible there: nobody could say whose memory it is.
- **It answers in words.** The shape in `output` holds in a workflow, not in a conversation.
- **The person needs the right too.** In a conversation the agent works for the person who talks with it, so the [policies](policies.md) are asked about both: `permit (principal in Role::"employee", action in [Action::"get-invoice"], resource);` beside the one for the agent. An agent never does more than the person may. The check warns when no policy gives a tool to the roles of `open_to` ([`CHAT_WITHOUT_RIGHT`](checks.md#chat_without_right)).
- **Something has to hold it up.** In a workflow, the steps decide when an action comes. In a conversation only the words of a person and of a model do. So the check refuses the package when the agent, or a helper of it, can use an action that has neither a limit nor an approval ([`CHAT_ACTS_FREELY`](checks.md#chat_acts_freely)).

`packages/agent-spec/fixtures/v1/helpdesk` is a whole package with such an agent and no workflow.

## Switch it on

Conversations are off until the settings name `chat` in [`features`](runtime.md#new-parts-of-an-area) of an area. Where they are off, each of their routes answers 404 to the people of the area, and what was said before is still deleted after its time. Switch them on when every program of this Runtime has this version: an older one that takes over an answer cannot give it, and the person reads that there is none.

```yaml
# runtime.yaml
areas:
  finance:
    features: [chat]
    conversations:
      textsFor: [auditor]   # who may read what others say. Without it, nobody
      releaseDays: 30       # how long a conversation keeps the version with which it began
```

## What happens to a message

Each message of the person is one run of the agent, with one step. So stops, budgets, the gateway, the approvals, the [content checks](content-checks.md) and the [record](record.md) work as in every other run. The run belongs to a workflow that stands in no file, `chat:<agent>`, and to a case of its own for each conversation.

1. **It is written down** together with the run that will answer it. Only then does the request end. From here on it is not lost, whatever happens to the program.
2. **It gets its turn.** One answer is made at a time, in the order of the messages. An answer that waits for a person holds up nobody: the next message is answered meanwhile.
3. **The agent answers**, with what was said before in this conversation, as much as the model can read. What it read stands behind the answer as sources, and what it changed, or wants to change, beside it.
4. **The answer is written down** together with the end of the run.

| `state` of an answer | Means |
| --- | --- |
| `in_line` | An earlier message is answered first, or a [budget](budgets.md) of the area has nothing free: then `waitsFor` says which, and since the answer begins by itself nobody has to write again |
| `works` | The agent is at work |
| `waits` | A person has to approve or to answer something. The part `approval` says what, and who is asked |
| `held` | An operator has [stopped](stops.md) the agent or the area. The answer comes when the stop is taken away |
| `answered` | It is there |
| `stopped` | It was ended before it was there |
| `failed` | There is none. `problem` says why in one sentence, and `canTryAgain` whether **Try again** can help. The message stays, and it is answered once |

A person who sends the same request again, because the line was gone, uses the same `Idempotency-Key` and gets the same message back. So a message is there once, and has one answer.

## While the answer is written

The words appear as the model says them. Whoever has the conversation open sees them come, in every window and with every program of the Runtime, and sees too which tool the agent uses and what it wants a person to approve.

- **Nothing is shown that is taken back later.** The [content checks](content-checks.md#text-that-is-still-being-written) look at the text before anybody sees it, and hold back its last words as long as a number, a name or a link could still begin in them. So the text always stays a few words behind the model. An area that lets something [outside](content-checks.md) judge an answer, such as a rule about topics, shows it only when it is whole.
- **What an agent says before it uses a tool** belongs to the answer. What it says afterwards comes below it.
- **When the model breaks off** before anything was shown, the step asks it again by itself. When something was shown, the person decides: the text stays with the mark "failed", and **Try again** is offered.
- **After a cut the page goes on** behind the last event that it has seen. When the program that worked is stopped or killed, another one takes over the answer. It may write it anew: the text on the page then changes from the place where the two differ.

A model that cannot send its answer in pieces sends it whole, and it appears at once.

## Stop an answer

**Stop** ends all answers of the conversation that are on their way, wait in the line, or wait for a person. It works within a moment, whichever program is at work:

- The call of the model ends. What it has said until then is paid, and counted by its length, because a vendor names the numbers only at the end.
- What was shown stays, with the state `stopped`, and the agent knows in the next message how far it came. Nothing is added to it later.
- An action that has begun in another system is not broken off. It comes to its end, and the answer shows it as done. An action that waits for an approval is not done any more, and the question to the approver is withdrawn.
- The next message can be sent at once. It is answered when such an action has come to its end.

## Files in a message

Where the area has [`files`](files.md) switched on beside `chat`, a message can bring up to 10 files of at most 25 MB, also without a word. The person [hands each one in first](files.md#hand-in-a-file) and names its number in `files`. Whoever may talk with an agent of the area may hand in files.

- **The agent reads their text** with the message, and again with every later message of the conversation, the newest files first: 10 files and 100,000 characters at most, 40,000 of one. It hears when something is left out, and when a file holds no text, such as a photo of a damage. [Scans and photos](files.md#scans-and-photos) are read too. Each time it is read, it costs money.
- **The file belongs to the conversation.** The person gets it back as `files/<file>/content`, and nobody else does, also not the roles in `textsFor`: they read its name. Whoever decides about an action that names the file can open it. It is deleted with the conversation.
- **The same checks hold** as for [every file](files.md): what it is by its content, the look for viruses, and the content checks of the area when the agent reads it.

## Which version answers

A conversation keeps the release with which it began, for `releaseDays` at most. After that, or when the release is retired, the next message is answered by the active one, and that answer has `isNewer: true`. When nobody can talk with the agent any more, the next message is refused in one sentence (`no_such_agent`), and what was said stays.

## Who sees what

| Who | Sees |
| --- | --- |
| The person | Their own conversations, in every browser, also after they lost the role: they can read them, take them along and delete them, and not write any more |
| Everybody else | 404 for a conversation that is not theirs, as if there were none |
| `operator`, `auditor` | That there is one, whose it is, with which agent, in which state, and what it costs. In its runs also what was changed in other systems and who approved it, and not what was said |
| The roles in `textsFor` | The text, one conversation at a time. Each look writes `conversation.read` into the record of the area, with who looked at whose. What the content checks hid stays hidden |
| Whoever decides an approval | What they decide about, with what the agent had read for it |

The title and the text are encrypted with the key of the case, like the values in the record. The [tables of the engine](engine.md#what-it-keeps) hold what a run works with in the clear until its data is deleted, as for every run.

## How long it is kept

For `keep` after the last message, or for the `recordDays` of the area when they are shorter. After that the program deletes it within an hour. The person can delete it at any time. Both delete the text, what the agent read, and the personal data in the record, and stop an answer that is on its way. The record keeps that there was a conversation, what it changed, who approved it, and that it was deleted (`conversation.deleted`). While nobody knows whether an action has happened, its run stays until an operator has said so; the person sees nothing of it any more.

## Over HTTP

For people who are signed in, below `/api/v1/areas/<area>`. An access key cannot talk with an agent, because nobody would be there whose rights count. [`runtime-openapi.json`](runtime-openapi.json) has every field with an example.

| Request | Does |
| --- | --- |
| `GET /chat-agents` | The agents with which I can talk |
| `POST /conversations` `{ package, agent, text, files }` | Begins one with its first message |
| `GET /conversations` | Mine, the newest first |
| `GET /conversations/<id>` | One of mine, without its messages |
| `PATCH /conversations/<id>` `{ title }` | Another title. The first one is made from the first message, by no model |
| `POST /conversations/<id>/messages` `{ text, files }` | The next message, at most 100,000 characters. `files` can be left out, and `text` when there are files |
| `GET /conversations/<id>/messages` | The newest messages with their answers, or a page `after` or `before` one |
| `GET /conversations/<id>/events` | What happens, [while it happens](#the-stream-of-events) |
| `POST /conversations/<id>/stop` `{ turn }` | [Stops](#stop-an-answer) the answers that are not there yet, or only the one to the message `turn` |
| `POST /conversations/<id>/again` | The last answer has failed: try again |
| `POST /conversations/<id>/end` | It takes no message any more, and can still be read |
| `DELETE /conversations/<id>` | Deletes it |
| `GET /conversations/<id>/export?format=markdown&language=de` | The whole of it as a file, as `json` or `markdown`, in `en` or `de` |
| `GET /all-conversations` | For operators and auditors: which there are |
| `GET /all-conversations/<id>/messages` | For the roles in `textsFor`: the text |

A message that is refused is not written down. The error has a sentence for the person, and a `reason` for the program:

| `reason` | Means |
| --- | --- |
| `empty`, `too_long` | There is no letter and no file in it, or it has more than 100,000 characters |
| `content_refused` | The content checks of the area do not let it in. When it is [a text that hurts people](harmful-content.md), `say` holds the words of the area for whoever wrote it |
| `header_wrong` | A header of the request that [goes on to a system](starts.md#headers-that-go-on-to-the-systems) cannot go through. Each message brings its own |
| `files_wrong` | A file cannot come with it. `fields` names each of them, such as `files.0`, with a sentence and one of [these codes](files.md#what-a-start-says-about-its-files) |
| `files_wait` | 503: the program that looks for viruses is not done yet. Send it again after the seconds in `Retry-After` |
| `ended` | The conversation has ended |
| `too_many_messages` | It has had as many messages as `max_turns` says. A new one can begin |
| `no_such_agent` | Nobody can talk with this agent any more, or this person cannot |
| `release_revoked`, `release_unusable` | The active release of the agent is not trusted or cannot be read any more |
| `other_message` | The same `Idempotency-Key` came with another message before |
| `not_failed`, `result_unknown` | Of `again`: there is an answer, or nobody knows yet whether an action has happened |
| `busy` | Two did the same at this moment. Send it again |

## The stream of events

`GET /conversations/<id>/events` answers with `text/event-stream`, the format that every browser reads. Each event has its `type` as its name and JSON as its data. All but `state` have a number, which counts up in the conversation.

| Event | Says |
| --- | --- |
| `turn.began` | The agent is at the message `turn` |
| `text` | From the character `from` on, the answer is `text`. What stood there before gives way. Mostly `from` is the end of the answer |
| `source` | What the agent has read, with the number of its sign in the text. It comes before the sign |
| `tool.began`, `tool.ended` | A tool with its title. `call` is the same in both. `state` says whether an action was `done`, `not_done`, or nobody knows yet (`unknown`) |
| `approval` | A person has to approve an action (`open`), or no longer (`over`) |
| `turn.ended` | The answer is there (`answered`) or was `stopped`. The messages have it as it stays |
| `turn.failed` | There is no answer, with the `problem` in one sentence and `canTryAgain` |
| `state` | How an answer stands that is not there yet: `in_line`, `works`, `waits`, `held`. Without a number, and once more after each cut |
| `again` | What came before this number is not kept any more. Read the messages, and go on from here |
| `alive` | Nothing. It comes at once and every 15 seconds, so that nothing on the way takes the connection for dead |

1. Read `GET /conversations/<id>/messages`. Its `events` is the number up to which these messages say everything.
2. Open `/events?after=<events>`. After a cut, send the number of the last event in `Last-Event-ID`, as `EventSource` of a browser does by itself, or in `after`.
3. The Runtime ends each stream after 10 minutes at most, and when it is told to stop. Each new one looks again who asks. A stream also ends within a minute after the person has signed out.

**Where a proxy holds streams back or cuts them,** ask `/events?as=list&after=<number>` once a second. The answer is JSON at once: `{ events, last }`, and `last` goes into the next request. The Console finds out by itself: when nothing comes within 3 seconds, or three streams in a row are cut, it asks instead, and tries a stream again after five minutes. [Behind a proxy](runtime.md#behind-a-proxy) says what a proxy needs.

One person can have 20 streams open, and one program 2,000. Whoever wants more gets 429 `too_many` and can ask for the list. The events of an answer are deleted some minutes after it is over. What was shown of one that never came to its end stays in the messages.

## For developers

- `packages/agent-runtime/src/conversations`: `Conversations` has everything that a person can do, and `Talks` (`talks.ts`) is the smaller part that a [channel](channels.md) needs. `StoredChatTurns` (`turns.ts`) gives the interpreter what was said before, and writes the answer.
- `apps/agent-runtime/src/conversations-part.ts` puts them together with the program, `routes/conversations.ts` has the routes.
- The tables `conversations` and `conversation_turns` are in `migrations/0077_conversations.sql`, all their SQL in `src/store/conversations.ts`. The events are in `conversation_events` (`migrations/0084_conversation_events.sql`, `src/store/conversation-events.ts`).
- From the model to the page: `src/models/client.ts` gives the pieces to whoever watches a call, `src/content-checks/settled.ts` says how much of them can be shown, `live-answer.ts` of the [agent step](agent-step.md) does so every 40 milliseconds at most, `answer-reader.ts` turns it into events and writes these down, and `live-talks.ts` (`LiveTalks`) brings them to the windows of every program: PostgreSQL tells each one with `NOTIFY` that there is something new, and one that missed it looks every 5 seconds.
- `apps/agent-runtime/src/http/event-streams.ts` (`EventStreams`) is for every route whose answer stays open: signs of life, limits, and an end when the sign-in ends.
- `apps/agent-console/src/api/follow-talk.ts` (`followTalk`) follows a conversation in a browser, over a stream or by asking.
- `apps/agent-runtime/scripts/measure-streams.ts` measures how many open pages one program holds
- `apps/agent-runtime/src/__tests__/helpdesk.ts` is the example `helpdesk` for tests: a made-up model that follows a script, a made-up finance system, and `Talker`, a person who writes.
- `conversations-killed.integration.ts` stops and kills the real program while people write. Run it after a change of what begins or ends an answer.

What is not there yet: forms and questions of the agent ([#1985](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1985)), the page for employees ([#1986](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1986)), and a summary of long conversations ([#1987](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1987)).

## In code

`agent('refunds', { …, chat: { openTo: [role('employee')], timeZone: 'Europe/Berlin', keep: '30d', maxTurns: 100, budget: { money: money('2.00', 'EUR') } } })` in the [kit for TypeScript](kit-typescript.md), and `chat(open_to=[role("employee")], time_zone="Europe/Berlin", keep="30d", max_turns=100, budget=money("2.00", "EUR"))` in the kit for Python.
