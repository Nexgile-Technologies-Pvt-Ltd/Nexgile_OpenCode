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
| `in_line` | An earlier message is answered first |
| `works` | The agent is at work |
| `waits` | A person has to approve or to answer something. The part `approval` says what, and who is asked |
| `held` | An operator has [stopped](stops.md) the agent or the area. The answer comes when the stop is taken away |
| `answered` | It is there |
| `stopped` | It was ended before it was there |
| `failed` | There is none. `problem` says why in one sentence, and `canTryAgain` whether **Try again** can help. The message stays, and it is answered once |

A person who sends the same request again, because the line was gone, uses the same `Idempotency-Key` and gets the same message back. So a message is there once, and has one answer.

## Files in a message

Where the area has [`files`](files.md) switched on beside `chat`, a message can bring up to 10 files of at most 25 MB, also without a word. The person [hands each one in first](files.md#hand-in-a-file) and names its number in `files`. Whoever may talk with an agent of the area may hand in files.

- **The agent reads their text** with the message, and again with every later message of the conversation, the newest files first: 10 files and 100,000 characters at most, 40,000 of one. It hears when something is left out, and when a file holds no text, such as a photo. Each time it is read, it costs money.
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
| `content_refused` | The content checks of the area do not let it in |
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

## For developers

- `packages/agent-runtime/src/conversations`: `Conversations` has everything that a person can do, and `Talks` (`talks.ts`) is the smaller part that a [channel](channels.md) needs. `StoredChatTurns` (`turns.ts`) gives the interpreter what was said before, and writes the answer.
- `apps/agent-runtime/src/conversations-part.ts` puts them together with the program, `routes/conversations.ts` has the routes.
- The tables `conversations` and `conversation_turns` are in `migrations/0077_conversations.sql`, all their SQL in `src/store/conversations.ts`.
- `apps/agent-runtime/src/__tests__/helpdesk.ts` is the example `helpdesk` for tests: a made-up model that follows a script, a made-up finance system, and `Talker`, a person who writes.
- `conversations-killed.integration.ts` stops and kills the real program while people write. Run it after a change of what begins or ends an answer.

What is not there yet: words that appear one by one ([#1984](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1984)), forms and questions of the agent ([#1985](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1985)), the page for employees ([#1986](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1986)), and a summary of long conversations ([#1987](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1987)).

## In code

`agent('refunds', { …, chat: { openTo: [role('employee')], timeZone: 'Europe/Berlin', keep: '30d', maxTurns: 100, budget: { money: money('2.00', 'EUR') } } })` in the [kit for TypeScript](kit-typescript.md), and `chat(open_to=[role("employee")], time_zone="Europe/Berlin", keep="30d", max_turns=100, budget=money("2.00", "EUR"))` in the kit for Python.
