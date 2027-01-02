# Ready code: call the agent or the workflow that is open

A developer wants to call one agent or one workflow. This page says what the Runtime has ready for them: [the page **Use it from a program**](#the-page-use-it-from-a-program) with examples in five languages, a [key that can do this one thing](#a-key-for-one-example) and nothing else, an address where the agent or the workflow is [a tool over MCP](#as-a-tool-over-mcp), and [one request that says what a program has to know](#what-a-program-has-to-know) about it.

It belongs to the part `programs`, which is off until an administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off). Files need `files`, asking over A2A needs [`a2a`](asked-by-others.md), and agents with which people talk need `chat`.

Nothing here is a second way around anything. What comes in with such a key is a run like every other one: the limits, the budgets, the approvals, the Stop button, the [content checks](content-checks.md) and the [record](record.md) are those of a [start over REST](starts.md).

## The page "Use it from a program"

The Console has a link **Use it from a program** on the list of the agents and on the page of each one, at each workflow and each start under **Starts**, and at each conversation. The page shows code for this one agent or workflow, with the real address, the real names, and values that fit each field. It is made from the active release each time that somebody opens it, so after another release it is the new one.

| What do you want to do? | The example |
| --- | --- |
| Talk, answer in pieces | Says something to an agent, and prints the answer while it is written. For a workflow it is **Start and follow each step** |
| Start and wait | Starts the workflow, or asks the agent, and prints the result |
| Start and be told | Starts it, and the Runtime calls the address of the program when it is over. The example checks the signature of the call |
| Send a file | Hands in a small file that the example makes itself, and starts with it |
| Answer a question | Begins, and answers what the workflow asks, or says a second thing in the same conversation |
| Ask over A2A | The same in the protocol [A2A](asked-by-others.md), as any other platform would ask |
| Use it as an MCP tool | Calls the [tool](#as-a-tool-over-mcp), with cURL or with the official kit of the language |

Each one is there in cURL, for the shell of Linux and macOS and for PowerShell, and in Python, TypeScript, Java and C# with [our libraries](program-libraries.md). Fields that are required have a value, and those that can be left out stand there as a remark. **Use your own values** changes the example, the copy and the try together, and nothing of it is kept. What is chosen stands in the address of the page, so a link shows somebody else the same example. What was typed does not.

The example for Windows sends its JSON over the input of `curl.exe` and writes letters such as ü by their numbers, because the PowerShell that comes with Windows (5.1) loses quotes and such letters in an argument. It is run in our tests with PowerShell 7.

Where an example cannot work, there is none. The page says why, and what somebody can do: the part `files` or `a2a` is off, the workflow has no field for a file, only people start it, no host may be called back yet, nobody has [opened it for programs](asked-by-others.md). An administrator does the last one there with **Open it for programs** and a reason, which stands in the record.

**Make a key** beside it makes a [key](#a-key-for-one-example) with exactly the rights of this example, for 7, 30 or 90 days or a year. It is shown once. The example holds only the name of the variable `NEXGILE_ACCESS_KEY`, also after a key was made. Whoever is no administrator reads whom to ask.

**Try it here** does the same thing once, as the person who is signed in and with their rights: it starts a real run by hand or begins a real conversation of theirs, and shows the request and the answer as a program sees them. It ends where a person has to do something first, and never gives an approval. A question is answered only when it is asked of whoever tries it. Whoever may not start the workflow or talk with the agent sees the example and no try. When no answer comes, a second press begins nothing twice.

**Settings as JSON** is for a program of another platform: the addresses over A2A, MCP and REST, the card of the agent, and the shapes of the input and the output as JSON Schema.

An agent with which nobody talks has no address of its own. For it the page shows the workflows in which it works, to choose from.

### Through a proxy, with a certificate of your own

An example holds no address of a proxy. Each language takes it from its surroundings:

| | The proxy | Your own certificate authority |
| --- | --- | --- |
| cURL | `HTTPS_PROXY` | `CURL_CA_BUNDLE` |
| Python, C# | `HTTPS_PROXY` | `SSL_CERT_FILE` |
| TypeScript, with Node.js 24 | `HTTPS_PROXY` and `NODE_USE_ENV_PROXY=1` | `NODE_EXTRA_CA_CERTS` |
| Java | `-Dhttps.proxyHost=…` and `-Dhttps.proxyPort=…` | `-Djavax.net.ssl.trustStore=…` |

A proxy that wants a name and a password works in Java only when the program says it, with `.proxy(…)` of the [library](program-libraries.md).

### Each example is run

`bun run test:ready-code` starts the Runtime and runs every way in every language against it, for workflows and agents with every kind of field, also through a proxy with a certificate of its own. The job [`agents-ready-code.yml`](../ci.md) does so for every change of the Runtime, the libraries or the format.

## In Studio

Studio has the same page for whoever builds a package, with the same examples. **Use it from a program** stands above the picture of each workflow, in the form of each agent, on the first page of a project in which people only talk, and on the page of an agent in the [list of all agents](agents-list.md). It belongs to the part **Open for programs** of the organisation, which an Owner or Admin turns on under **Settings**, **New parts**. Everybody who may see the project can open it.

**Where it works** chooses the area. Each one in which a release of this project is active stands there, areas with real work first. The example is made from the files of that release, whatever somebody has changed in the project since then. The last choice is the newest version of the project, also when it works nowhere yet.

| What Studio knows of the area | What the page shows |
| --- | --- |
| Where its Runtime is and what programs can use there: its settings say [`studio.tellsConsole: true`](connect-studio.md#what-the-administrator-of-the-runtime-decides), and the part `programs` is on in the area | The example as it runs, with the address that a workflow or an agent has over A2A |
| Not where its Runtime is | A field for the address. What is typed goes into the example and is kept nowhere, also not in the address of the page |
| Not what programs can use there | The example as it will be. Over A2A it has the usual address, with the name of the workflow or agent at its end, and the page says that an administrator opens it first |

A key and a try are not in Studio: it cannot do anything in a Runtime. **Make a key and try it in the Console** opens the same page of the Console with the same example, in a new tab. There somebody signs in and does what they may do there. Without the address of the Runtime the page says where it is in the Console.

Studio asks no Runtime for this. It shows what each one has said last, and says so when one has been silent for a while. What somebody opens or turns on in an area stands in Studio a quarter of a minute later.

## A key for one example

An administrator makes it on that page, or with `POST /api/v1/areas/<area>/access-keys`:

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
| a workflow | has the name of the workflow | the input of the workflow, with its own fields | `state_of_run`: how a run stands, by its number. The number stays good when [its work goes on as a new run](programs.md#when-the-work-goes-on-as-a-new-run) |
| an agent | has the name of the agent | `message`, and `conversation` to go on with what was said | `state_of_answer`: an answer that was not ready, by `conversation` and `turn` |

Every answer has a `state`:

| `state` | Means |
| --- | --- |
| `done`, `answered` | Here is the result: `output` and `result` of a run, or `text` and the data of an answer |
| `working` | It has begun and is not over. `message` says why, and `waitsFor` that a person has to do something first. Ask with the second tool, at most once a minute |
| `refused` | Nothing was done. `code`, `message` and, for a wrong field, `fields` say why |
| `failed`, `canceled`, `stopped` | It has begun and gave no result |
| `not_known_yet` | Nobody could say it now, and the work may have begun |

A call waits for the end for at most 20 seconds, and says at once when a person has to do something first. The same case gives the run that is there, so a call that comes twice does the work once. Where a workflow has no key of a case, and with an agent, the header `Idempotency-Key` does the same: the same call with the same value begins nothing twice. Where a workflow has several starts, the tool takes the first one that is for its caller.

Where the area has [several connections under one name](connection-choices.md), the header `Nexgile-Connections: supplier=south` says which one the work uses. It is no argument of the tool, so a model never chooses the account. The page asks for it beside the values and writes it into every example.

Besides a key with `tool`, a person who is signed in and may start the workflow or talk with the agent can use the address, and for a workflow every key that may start it.

## What a program has to know

```text
GET /api/v1/areas/<area>/ready-code?kind=workflow&package=refund&name=refund
```

It says what an example needs, as the active release has it now: the fields of the input and of the result, the names of the starts, whether two packages have a workflow of this name, the first question that it asks, the addresses over A2A and MCP, which hosts a webhook may have, and what the one who asks may do. It never holds a value of a case. Everybody with a role in the area who may see the workflow or the agent can ask for it. Whoever cannot make a key reads the names of up to five administrators who can.
