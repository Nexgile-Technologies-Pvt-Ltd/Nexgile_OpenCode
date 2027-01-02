# Let agents of other platforms ask ours

A supplier, a customer or another department can hand work to one of your workflows, or talk with one of your agents, over the open protocol [A2A](https://a2a-protocol.org/v1.0.1/specification/) 1.0. Its own agent does that, whatever it was built with. This page says how you switch one on, what the other side needs to know, and what holds whoever asks. The other direction, in which your agents ask theirs, is [other-agents.md](other-agents.md).

A task that comes in over A2A is a run like every other one. So nothing here is a second way around anything: the limits, the budgets, the approvals, the Stop button, the [content checks](content-checks.md) and the [record](record.md) are those of a [start over REST](starts.md), and a program can do nothing more over A2A than over REST.

Whoever asks here signs in. For an agent with which everybody may talk, there is a door without a key: [An agent for people without an account](public-agents.md#for-programs-over-a2a).

It is off until an administrator [turns `a2a` on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings of the area have `features: [a2a]`. Files that come with a message need `files`, calls to an address of the other side need `programs`, and agents with which people talk need `chat`.

## Switch one on

Under **Connections**, **Agents of other platforms**, the part **They ask ours** lists each workflow of an active release that a program or a person can start, and each agent with which people can chat. An administrator:

1. turns on the switch beside **They ask ours**. While it is off, no address of the area answers,
2. turns on the workflow or the agent, and chooses who may ask it,
3. sends the address of its card to the other side.

Each change needs a reason, and stands in the record of the area. Everything is off at first. Whoever asks for something that is not on, or not there, gets 404, and learns nothing else, also with a key that holds.

**Who may ask** is a list of programs. A program is one of two things, and both are made under **People and keys**, **Access keys of programs**, with the role "Platform that asks our agents":

| | How it signs in | Good for |
| --- | --- | --- |
| An access key | `Authorization: Bearer <key>` | A partner outside your company |
| A program of your sign-in service | A token that the service gives it (OAuth 2.0, client credentials). Nobody hands over a key | Another department, and programs that come in the name of a person |

A key with this role can ask agents, and do nothing else: every route of the REST API refuses it. A [key for one example](ready-code.md#a-key-for-one-example) asks one agent alone, and can speak in the name of whoever made it. For the second way, the settings say what the tokens are made for ([runtime.md](runtime.md#settings)):

```yaml
signIn:
  issuer: https://login.microsoftonline.com/<tenant>/v2.0
  # …
  programs:
    audience: api://agents.acme.example      # "aud" of the tokens
    scopes: [api://agents.acme.example/.default]   # what the card tells a program to ask for
```

With Microsoft Entra ID, the app registration needs `requestedAccessTokenVersion: 2`, or its tokens come from another issuer. The number of the program that the Console asks for is the client id.

### In the name of a person

A token of the sign-in service can say for which person a program comes: the flow "on behalf of" gives one. Then the task is theirs. They can start what they may start in the Console, they answer the questions and approvals that wait for them, and nobody else sees the task, also not the same program without them. Three things have to be true: the program is on the list, the person has signed in to this Runtime once, and has a role in the area now.

What a message says about a person, or in its `metadata`, counts for nothing. A program for itself never answers a question and never gives a yes. And whoever has asked for something cannot approve it either, as everywhere.

With an agent of a chat, only people talk. So a program needs a token in the name of one.

You need no kit of the protocol for a program of your own: [our libraries](program-libraries.md#questions-approvals-and-conversations) ask, answer and talk over this door.

To try it without a sign-in service of your own, the [stack on your machine](local-stack.md#the-runtime) gives such tokens.

## What the other side sees

The card stands at `https://<your Runtime>/a2a/<area>/<name>/.well-known/agent-card.json`. It is made from the package, so there is nothing to write twice: the title, the description, the fields of the input with their kinds, an example, and the ways to sign in. Each new release brings a new one. Everybody who knows the address can read it, so it holds no more than that. After signing in, `GetExtendedAgentCard` gives one with the fields as JSON Schema.

- The card is signed (JWS, ES256). The keys are at `/a2a/keys`. A card can have several signatures over the same content: the kits of the protocol write it down in different ways before they check it, and one that fits is enough ([what was tried](#what-was-tried-and-what-was-not)). After a change of the `encryptionKeys`, the older one stays there as long as it stands in the settings.
- `GET /a2a/<area>/agents` gives whoever signs in the cards of all that this program may ask there.
- One address answers in both ways of the protocol, JSON-RPC and HTTP with JSON. It speaks version 1.0, and wants the header `A2A-Version: 1.0`, as the protocol says.

```sh
curl https://agents.acme.example/a2a/finance/refund \
  -H "Authorization: Bearer $KEY" -H "A2A-Version: 1.0" -H "Content-Type: application/json" \
  -d '{ "jsonrpc": "2.0", "id": 1, "method": "SendMessage", "params": { "message": {
        "messageId": "order-4711", "role": "ROLE_USER", "parts": [{ "data": { "invoiceId": "INV-7", "letter": "The lamp came broken." } }] } } }'
```

### A message

| What comes | What it means |
| --- | --- |
| `data` | The fields of the input. Several parts are put together |
| `text` | The same as JSON, or the words for the one field that a text can be meant for. The card says `text/plain` when there is one |
| `raw`, with `filename` and `mediaType` | A file, for the field that `metadata.field` names. In a group it is named with its way, such as `sender.letter`; a file that belongs to one entry of a list of groups cannot come this way. With one field for files, it needs no name. A message has 20 MB at most, and 1 MB when nothing takes a file |
| `url` | Is refused: the Runtime fetches nothing that a stranger names |

A field that does not fit is refused with its place in the message, such as `message.parts[0].data.invoiceId`.

The same `messageId` is the same request: whoever gets no answer sends the message once more and gets the same task. With another content it is refused. When somebody else has handed in the same [case](starts.md#what-happens-at-every-start) before, the answer says so, without the number of their run.

### A task

| State | When |
| --- | --- |
| `SUBMITTED` | It has not begun: it waits in the line of a [limit](starts.md#limits-and-the-line), or until a stop of the area is over |
| `WORKING` | It works, or waits for somebody here. The message says for what: "It waits for a person here who approves the next step." |
| `INPUT_REQUIRED` | It waits for the person in whose name it was asked. The message holds the question with its fields, or the approval with what it is about. When an email stands behind the approval and [nothing proves who sent it](who-sent-it.md), it says so. So it does when the email [is written to somebody else](only-in-copy.md). When [something else came for the case](came-again.md) since the run began, `cameAgain` says what is different, and a yes names how many things the person has read: `"cameAgain": 1`. When a letter in the matter [sets a day](promises.md#what-a-letter-wants-by-a-day), `wantedBy` has it: `{ what, day, isOver, inTalk, isLast }` |
| `COMPLETED` | The result is there |
| `FAILED` | It ended without one. The message is the sentence of the workflow for this end, if it has one |
| `CANCELED` | It was ended: by `CancelTask`, or by somebody here |

- **An answer** to a question is a message with the `taskId` and the fields. **A yes** needs its own form, so that no "yes, but" in a text approves anything: `{ "approval": "<its number>", "answer": "yes" }`, or `"no"` with a `reason`.
- **The result** has a text and the data of the workflow's `output`. The text is the sentence of the step that ended it, or the only text that came out. `metadata.result` is the word for the end, such as `refused`: a refusal is a result, and not a failure. Files that the run wrote come as addresses, which want the same sign-in. When the caller may not read the values of this case, the task says that in place of the result.
- **`CancelTask`** ends the run between two of its steps. What was sent to a system is not called back. When the task has done something in the systems here, its message says that this stays as it is, and that the people who look after it can see it. The same stands in a task that failed or ran out of time.
- **`ListTasks`** has the tasks of this caller at this address, 100 on a page at most. What is too large for a list says so, and comes with `GetTask`.

A message of a conversation is a task too. What has the same `contextId` is one conversation, and the agent knows what was said in it.

### Waiting for the end

`SendMessage` answers when the task is over, when it asks its caller something, or after 50 seconds with the state of then. With `returnImmediately` it answers at once. After that there are three ways:

1. **Ask again**, with `GetTask`.
2. **An open line**, with `SendStreamingMessage` or `SubscribeToTask`: first the task, then each change, and at the end the result. A line ends after an hour, or with the token that opened it, and whoever still wants to hear opens another one. The answer of an agent with which people talk comes in pieces while it is written, where the area has the part `programs`: updates of the artifact `answer`, of which those with `append` go on with the text before them, and one without it is the whole text until then. The last one has `lastChunk` and the answer as it counts.
3. **A call back** to an address of theirs, https only, on each change. An administrator first allows its host under **For programs**, and gives the other side the secret of this host. Then a call can be checked: it is signed as every other call of the Runtime ([programs.md](programs.md)), beside the `token` or the `authentication` that the caller gave. A call comes again when nobody took it, with the same `webhook-id`. A task whose result has more than 1 MB is called back without it. A caller that was taken off the list, or whose key has ended, hears nothing more.

When your agent is stopped and repaired while a task waits, its work goes on as a new run, and the task [keeps its number](stops.md#a-task-of-another-platform).

## What an administrator sees

Beside each entry stand its callers, how many tasks came in 30 days, when the last one came, and the last refusals with their reason: a program that nobody has allowed, a field that does not fit, a budget that is used up. Never what was sent. The runs themselves are under **Runs**, with the program or the person that began them.

## What was tried, and what was not

| | |
| --- | --- |
| The [test tool of the protocol](https://github.com/a2aproject/a2a-tck) for version 1.0, over both ways | 148 of 150 checks pass. The other two are one rule, in both ways: an agent can also answer with a message and without a task. Ours always make a task, which the protocol allows, because each request has its run in the record |
| Programs that were made with the protocol's own kits | JavaScript 1.3, Python 1.0 and 1.4, each over both ways: the card and its signature, messages, open lines, lists, cancel and refusals. Two checks of a signature fail there because of the kit: `getAgentCard` of the JavaScript kit loses the ways to sign in before it checks, so give the JSON of the card to `verifyAgentCardSignature` yourself; and Python 1.0 cannot check the longer card, because it writes 200 as 200.0 |
| A platform of another company | Not yet |

These parts of the protocol are not there: its form for gRPC (your own programs can use [the gRPC interface of the Runtime](grpc.md)), version 0.3, the messages of before (`history` is always empty), a choice of the output by `acceptedOutputModes`, and extensions that a caller must use.

To run the test tool against your own checkout (it needs a PostgreSQL of the machine):

```sh
TEST_DATABASE_URL=postgres://<admin>@127.0.0.1:5432/postgres bun apps/agent-runtime/src/__tests__/asked-kit.ts 9959
./run_tck.py --sut-host http://localhost:9959 --transport jsonrpc,http_json     # in the folder of the tool
```

The tool cannot sign in, and names what an agent has to do in the number of a message. So a small server stands before the Runtime there, which signs in and hands each message to a workflow that does it.

## Behind it

| Table | What it holds |
| --- | --- |
| `a2a_served`, `a2a_offers`, `a2a_offer_callers` | What is switched on, and who may ask |
| `a2a_tasks`, `a2a_contexts` | Which run belongs to which task, message and caller, and which conversation to which context. Never what was said |
| `a2a_call_backs` | Who wants to be called for which task. What the caller gave for it is encrypted |
| `a2a_refusals` | What was refused, in our words and as a number. It goes after 30 days |

The code is in `apps/agent-runtime/src/asked` and `apps/agent-runtime/src/routes/a2a.ts`, and the page in `apps/agent-console/src/other-agents`.
