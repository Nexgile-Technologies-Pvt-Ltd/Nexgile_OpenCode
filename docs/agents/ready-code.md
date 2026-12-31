# Ready code: call the agent or the workflow that is open

A developer wants to call one agent or one workflow. This page says what the Runtime has ready for them: a [key that can do this one thing](#a-key-for-one-example) and nothing else, an address where the agent or the workflow is [a tool over MCP](#as-a-tool-over-mcp), and [one request that says what a program has to know](#what-a-program-has-to-know) about it.

It belongs to the part `programs`, which is off until an administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off). Files need `files`, asking over A2A needs [`a2a`](asked-by-others.md), and agents with which people talk need `chat`.

Nothing here is a second way around anything. What comes in with such a key is a run like every other one: the limits, the budgets, the approvals, the Stop button, the [content checks](content-checks.md) and the [record](record.md) are those of a [start over REST](starts.md).

## A key for one example

An administrator makes it with `POST /api/v1/areas/<area>/access-keys`:

```json
{
  "name": "The till", "role": "program", "endsAt": "2027-03-31T00:00:00Z",
  "program": { "package": "refund", "kind": "workflow", "name": "refund", "may": ["start"] }
}
```

It begins with `nxp_`, is shown once, and names one workflow or one agent. `may` says what it does with it:

| `may` | With | What the program can do |
| --- | --- | --- |
| `start` | a workflow | Start it, follow the run step by step, and read the result and the files that come out |
| `files` | a workflow | Hand in files for the start. Only together with `start` |
| `ask` | a workflow | Ask for it over A2A |
| `answer` | a workflow | Ask for it over A2A **in the name of whoever made the key**, and answer the questions that this person is asked |
| `talk` | an agent | Talk with it over A2A, in the name of whoever made the key |
| `tool` | both | Use it [as a tool over MCP](#as-a-tool-over-mcp). With an agent, in the name of whoever made the key |

Everything else is refused, with a sentence that says what the key is for: every other workflow, also one that is not there, every list, the inbox, the pages of the Console.

- **It never approves anything.** An [approval](approvals.md) is given by a person who is signed in, also when whoever made the key could give it. And who has made the key counts as the one who has started the run, so they do not approve it themselves.
- **It reads its own runs alone.** Of a run that it has begun it reads what it has sent, the names of the steps, and how it ended. What the run has read, thought and asked in between is not in the answer, and people who did something in it are `somebody`.
- **Speaking for a person ends with this person.** Where `may` has `answer` or `talk`, or `tool` with an agent, the program can do what this person may do with this one workflow or agent. When their account is closed or their role is taken, the key does nothing any more. The run stands in the name of the person, and beside it stands which key it was (`throughKey`).
- **It is refused when it is made, and not when it is used,** if the example could not work with it: no start of the workflow is for programs, a part is off, the person may not talk with the agent.
- **Over A2A, an administrator opens the agent or the workflow first,** under **Connections**, **They ask ours**. As long as it is not open, no key with `ask`, `answer` or `talk` is made (409, `not_open_for_others`). After it, the new key stands on the list of those who may ask, beside those that stood there before.

## As a tool over MCP

Each workflow that a program can start, and each agent with which people talk, is a server of the [Model Context Protocol](https://modelcontextprotocol.io/specification/) with one tool that does the work:

```text
POST /api/v1/areas/<area>/workflows/<package>/<workflow>/mcp
POST /api/v1/areas/<area>/agents/<package>/<agent>/mcp
```

It speaks Streamable HTTP in the versions 2026-07-28 and 2025-11-25, without a session, so a program can also call it with one plain request:

```sh
curl -sS "$NEXGILE_RUNTIME/api/v1/areas/finance/workflows/refund/refund/mcp" \
  -H "Authorization: Bearer $NEXGILE_ACCESS_KEY" \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "refund", "arguments": {"letterId": "letter-1001", "customerId": "customer-1001", "letter": "The wheel is broken."}}}'
```

| Of | The tool | Takes | The second tool |
| --- | --- | --- | --- |
| a workflow | has the name of the workflow | the input of the workflow, with its own fields | `state_of_run`: how a run stands, by its number |
| an agent | has the name of the agent | `message`, and `conversation` to go on with what was said | `state_of_answer`: an answer that was not ready, by `conversation` and `turn` |

Every answer has a `state`:

| `state` | Means |
| --- | --- |
| `done`, `answered` | Here is the result: `output` and `result` of a run, or `text` and the data of an answer |
| `working` | It has begun and is not over. `message` says why, and `waitsFor` that a person has to do something first. Ask with the second tool, at most once a minute |
| `refused` | Nothing was done. `code`, `message` and, for a wrong field, `fields` say why |
| `failed`, `canceled`, `stopped` | It has begun and gave no result |
| `not_known_yet` | Nobody could say it now, and the work may have begun |

A call waits for the end for at most 20 seconds, and says at once when a person has to do something first. The same case gives the run that is there, so a call that comes twice does the work once. Where a workflow has several starts, the tool takes the first one that is for its caller.

Besides a key with `tool`, a person who is signed in and may start the workflow or talk with the agent can use the address, and for a workflow every key that may start it.

## What a program has to know

```text
GET /api/v1/areas/<area>/ready-code?kind=workflow&package=refund&name=refund
```

It says what an example needs, as the active release has it now: the fields of the input and of the result, the names of the starts, whether two packages have a workflow of this name, the first question that it asks, the addresses over A2A and MCP, which hosts a webhook may have, and what the one who asks may do. It never holds a value of a case. Everybody with a role in the area who may see the workflow or the agent can ask for it. Whoever cannot make a key reads the names of up to five administrators who can.
