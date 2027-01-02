# The open door: agents that were built with another kit

Your company has agents that were made with LangGraph, with the Microsoft Agent Framework or with another kit. You do not have to build them again. They go on running where they run, with their own model. What they read and what they do in your business systems goes through the [Runtime](runtime.md): the same [gateway](gateway.md) checks each call, so the limits, the approvals and the record of a package hold for them too.

The door is a server of the Model Context Protocol (MCP). Every kit that has an MCP client can use it. A program that shall keep its own way, and only wants its texts and its calls of tools looked at, [asks before and after](checks-for-programs.md) instead. For an agent of another company that wants one of yours to do something, there is [another way](asked-by-others.md): it hands over the work, and never sees a tool.

There is a small [example agent for LangGraph and one for the Microsoft Agent Framework](#two-example-agents).

## Two levels

| Level | Who runs the agent | What the Runtime sees |
| --- | --- | --- |
| **native** | The Runtime, step by step, as the package says | Everything: each step, each call of a model, each read and each action |
| **governed** | Your program, with your kit and your model | Only what comes through the door: each read and each action |

An agent of another kit is **governed**. Read [what this level does not give](#what-this-level-does-not-give) before you decide.

## What a governed agent gets

Each call of a tool takes the way of a call of a native agent:

| | |
| --- | --- |
| Its own identity | The agent acts in the business systems with [its own account](identities.md), with a person who answers for it and an end date. Without an identity, nothing leaves the Runtime |
| Only its tools | The door shows the reads and actions that the package names for this agent, with the descriptions of the package, except those that [need a person](#what-this-level-does-not-give). Nothing else can be called, and nothing of another area |
| The rules of the package | The policies and the limit of each action. Before an action, the Runtime reads again [what the agent read](#what-an-action-rests-on) through the door in the same case, and refuses the action when that has changed |
| Approvals | An action that needs a person waits. The answer says "waits for approval", and nothing happens before a person has said yes |
| At most once | The same call again does not do the same thing twice, also when the answer got lost on the way |
| The record | Each call and each decision stands in the [record](record.md) of a run, with the access key of that call |
| Stops | A [stop](stops.md) holds at the next call |

## What this level does not give

The Runtime cannot see into a program that it does not run. So for a governed agent:

- **It does not see the model.** It does not know which model the agent uses, what was sent to it and what came back. The budget for model costs, the limit on model calls and the record of model calls of a package do not hold. The `model` and the `budget` of the agent in the package are not used.
- **It does not see why.** The record holds what the agent asked for and what became of it. It does not hold what the agent read elsewhere, what it thought, or what it told a person.
- **It does not run the steps.** Nothing is started again after a failure, and nothing is continued where it stopped. When your program ends in the middle of a case, the Runtime does not know. Only native agents have that.
- **It does not wait for the agent.** After "waits for approval" your program has to ask how it stands. When the time of the workflow is over, the run ends as overdue, and that is all: nobody is asked and nothing is undone.
- **It cannot make the agent look first.** The check of the data works on what the agent read through the door in the same case. An agent that reads nothing before it acts, or reads without the door, gets no such check, and the Runtime cannot know whether the agent used what it read.
- **It believes the case that your program names.** Nobody but your program knows which calls belong together. A program that names a new case for every call loses what holds for a case: the check of the data and the time of the case. What holds for the agent and for a day still holds, such as the limit of a day.
- **It does not act for a person.** A native agent can use the [access of the person](person-access.md) it works for. A governed agent always acts with its own identity. So the door leaves out each tool that needs a person for whom it is used: a read or an action of a connection with `access: person`, such as [SharePoint](sharepoint.md), an action whose `check` reads through one, and an action with a limit `for: person`. The page on which the key is made names them.
- **It names nobody.** An action that [says who asks](package-format.md#the-person-in-an-action) is left out in the same way, because the Runtime cannot know for whom your program works. Where the field with `from_person` is not required, the action stays, without this field.
- **It does not test the agent.** The tests of the package try the actions: their approval, their limit and what they book. No test of the Runtime says anything about your agent. Test it with your kit.
- **It does not start the agent.** Your program decides when a governed agent works. A run that is started in the Runtime itself, by a person, a schedule or an event, is a native run: there the Runtime runs the agent of the package with the model of the area.
- **It does not keep the key of the agent safe on your side.** Whoever has the key can use the tools of the agent, within the same rules. Keep it where your program keeps its other secrets.

What the agent does without the door is not seen at all. An agent that also has a password of the business system in its own settings can go around every rule on this page. Give it no such password.

## Set it up

1. **Describe the agent in a package.** The file of the agent names its tools, and a workflow has a step for it. The cases of the agent are cases of this workflow. `packages/agent-runtime/examples/refund-clerk` is an example. The package needs [tests](test-sets.md) like every other, and they can try the actions alone. Sign, install and activate it like every [release](releases.md).
   The agent sees each tool under the id of its file, and [with the kind in front](agent-step.md#tools) when a read and an action have the same id (`read-refund`, `action-refund`) or the id begins with a digit. Keep the description of a tool under 1,000 characters when the agent uses a model of Azure or OpenAI's API for chats: they refuse a request with more than 1,024. The Runtime can only help its own agents there.
2. **Give the agent its identity.** An administrator names the person who answers for it, an end date and the account for each connection: `PUT /api/v1/areas/<area>/identities/agent/<package>/<agent>`, or the page of the [identities](identities.md).
3. **Make its key.** An administrator makes an [access key](runtime.md#access-keys) on the page [People and keys](console.md#people-and-keys), with the role **Agent of another kit**, and chooses the agent and the workflow. The same with `POST /api/v1/areas/<area>/access-keys`:

   ```json
   {
     "name": "The refund clerk",
     "role": "agent",
     "agent": { "package": "refund-clerk", "agent": "refund-clerk", "workflow": "refunds-by-clerk" },
     "endsAt": "2027-06-30T00:00:00Z"
   }
   ```

   The key begins with `nxd_` and is shown once. It opens the door and nothing else. Whoever made the key cannot approve what the agent asks for. An agent can have more than one key, for example while a key is replaced. Then this holds for each of them: whoever made a key with which something was asked in a case cannot approve what that case asks for from then on, whichever key asks.
4. **Connect the MCP client of your kit.**

   | | |
   | --- | --- |
   | Address | `https://tools.example.com/agents/api/v1/door/mcp` |
   | Transport | Streamable HTTP, `POST` only, without a session. A request has at most 1 MiB |
   | Versions | `2026-07-28` and `2025-11-25`. A client that says hello in `2025-06-18`, `2025-03-26` or `2024-11-05` is answered in its version, see [Tried with these clients](#tried-with-these-clients) |
   | Header `Authorization` | `Bearer nxd_…` |
   | Header `Nexgile-Case` | The id of the case that these calls belong to, see below |

The fields of each tool come as plain JSON Schema (2020-12), as the vendors of models ask for it. What it has no word for, such as a currency or the smallest amount, stands in the description of the field.

The door keeps no connection open and sends nothing by itself. When a release is activated, the list of tools is another one at the next `tools/list`.

## Two example agents

The refund clerk of the package `packages/agent-runtime/examples/refund-clerk`, built twice. Each one is a program in Python that runs on its own, reads an invoice and books a refund through the door.

| Kit | Folder in `packages/agent-runtime/examples` | Written for and tested with |
| --- | --- | --- |
| LangGraph | `refund-clerk-langgraph` | `langgraph` 1.3.6, `langchain` 1.7.1, `fastmcp` 4.2.11, `mcp` 2.4.1 |
| Microsoft Agent Framework | `refund-clerk-agent-framework` | `agent-framework-core` 1.29.0, `mcp` 2.4.1, `tenacity` 9.2.1 |

Each folder has the agent (`agent.py`), its `requirements.txt` with these versions, a model that follows a script (`scripted_model.py`), and a page that says how to start it. With the scripted model the example needs no key of a model vendor and costs nothing. A real model takes its place with one argument. The tests run this way with a made-up vendor that checks the tools as a real one does. On 26 December 2026 both examples did three tasks with two real models of DeepSeek: a small refund, one that waits for a person, and one above the limit. Nothing was booked twice or against a rule, and each time the model said what the door had answered.

The lines that connect the kit with the door, with LangGraph:

```python
headers = {"Authorization": f"Bearer {os.environ['NEXGILE_DOOR_KEY']}", "Nexgile-Case": case}
door = Client(StreamableHttpTransport(os.environ["NEXGILE_DOOR_URL"], headers=headers), timeout=60)
tools = await MCPAdapter(door).list_tools()
agent = create_agent(model, tools, system_prompt=INSTRUCTIONS)
```

And with the Microsoft Agent Framework:

```python
headers = {"Authorization": f"Bearer {os.environ['NEXGILE_DOOR_KEY']}", "Nexgile-Case": case}
client.function_invocation_configuration["include_detailed_errors"] = True
door = MCPStreamableHTTPTool(name="nexgile", url=os.environ["NEXGILE_DOOR_URL"], static_headers=headers, load_prompts=False, request_timeout=60)
async with door:
    agent = Agent(client=client, instructions=INSTRUCTIONS, name="refund-clerk", tools=door)
```

The key comes from the environment of the program and is in no file. Both kits speak the version `2026-07-28` of the protocol.

**The kits do not treat the answers of the door in the same way.** This is what we saw with the versions above:

| | LangGraph | Microsoft Agent Framework |
| --- | --- | --- |
| An answer that is marked as an error: `refused`, `failed`, `not_known_yet`, `unknown` | The model gets it with its `state`, `code` and `message` | Without a setting the model gets `Error: Function failed.` and nothing else. With `include_detailed_errors` it gets the words of the door. **Set it**, as the example does: else the model cannot tell a rule that says no from a call that it may try again |
| Three such answers in a row | Nothing | The kit asks for no further tool in that request |
| An input with a missing field | It goes to the door, which answers `refused` with `bad_input` | The kit refuses it itself (`Error: Argument parsing failed.`), and the door sees nothing |
| Requests for one call of a tool | Three, and two at the start: about 99 calls in a minute with [300 requests](#too-many-requests) | One, and two at the start |
| The connection breaks during a call | The model gets `MCP tool '…' failed with RemoteProtocolError. The server may be unavailable; retry or continue without it.` The next call connects again | The model gets `Error: Function failed.` with `Connection closed`. **Every later call of this program gets the same** and never reaches the door: start the program again |
| No answer in time | The kit waits without an end when its client has no `timeout`: **set one**, as the example does. Then the model gets `MCP tool '…' timed out. It may still be running on the server, so retrying may repeat its work.` | After `request_timeout` (30 seconds without it) the model gets `Error: Function failed.` with `Request 'tools/call' timed out` |
| The door sends a call back with 429, [too many requests](#too-many-requests) | The model gets `MCP tool '…' failed with JSON-RPC error 429.` This kit never shows the words of an error, only its number | The model gets `Error: Function failed.` with the words of the door: `This access key has sent 300 requests in this minute. That is the most for one key. Ask again in 12 seconds.` |
| A proxy between the agent and the door says 502 | The model gets `MCP tool '…' failed with JSON-RPC error -32603.` | The model gets `Error: Function failed.` with `Server returned an error response` |
| A key that is not valid | The program ends with `This access key is not known here, or it has ended.` | The program ends with the same words |

**"Failed" of a kit is not `failed` of the door.** Only an answer with a `state` comes from the door. Without one, no answer came, and the refund may have been booked: we lost the answer after the booking, and both kits told their model that the tool had failed. A request that [the door sent back](#when-the-door-sends-a-request-back) did nothing, and its error says so with the number of the HTTP status. Every other error leaves it open. So both examples do two things, and your agent should do them too:

- They tell their model that an answer without a `state` says nothing, and that it should ask once more for exactly the same. The door never does it twice, also when the kit warns of that.
- They look at the answers themselves, and not at what the model says. When one has no `state` at the end, or `not_known_yet`, the program names the tool and ends with 1. Whoever started it starts it again with the same case.

Both examples end when an answer says `waits_for_approval`. The program is started again later for the same case and calls `state_of_approval`.

The test `apps/agent-runtime/src/__tests__/kits.integration.ts` runs both examples against the real Runtime with a made-up business system: a small refund goes through, a large one waits for a person and is booked after the yes, one above the limit of the day is refused, a stop holds at the next call, and an answer that gets lost after the booking books nothing a second time. The kits are not on every machine. The test runs where `NEXGILE_KIT_LANGGRAPH_PYTHON` and `NEXGILE_KIT_AGENT_FRAMEWORK_PYTHON` name a Python that has them, and in the CI job **Agents, kits**, which is started by hand.

## Tried with these clients

The two examples have a test in this repository. Beside them we let the clients below make one visit at the door of the real program, by hand, on 25 December 2026, each as it installs on that day: say hello, list the tools, read, book, ask for the same again, wait for a yes and ask after it, three inputs that are refused, a tool that is not there, and close the case. No model was called: each client called the tools as its kit does for a model. **All of them got through.** What differs is in the last column.

| Client | Version | Hello | Requests for a call | What to know |
| --- | --- | --- | --- | --- |
| MCP SDK for Python (`mcp`) | 1.9.4, 1.12.4, 1.20.0, 1.30.0 | `2025-03-26` to `2025-11-25` | 1 | An answer of HTTP that is no 2xx, such as [429](#when-the-door-sends-a-request-back), ends the connection of this client: every later call fails with `CancelledError` until the program connects again |
| MCP SDK for Python (`mcp`) | 2.4.1 | `2026-07-28`, or `2025-11-25` with `mode="legacy"` | 1 | Gives its program the words of the door for a request that was sent back, and goes on with the same connection |
| FastMCP, its client | 2.14.7 and 4.2.11 | `2025-11-25` and `2026-07-28` | 1 | `call_tool` raises `ToolError` for an answer that is marked as an error, with the answer of the door as its words. `raise_on_error=False` gives the answer itself |
| OpenAI Agents SDK for Python (`openai-agents`) | 0.30.0 | `2026-07-28` | 1 | Without a setting it waits 5 seconds for an answer (`client_session_timeout_seconds`): give it more |
| Pydantic AI (`pydantic-ai-slim[mcp]`) | 2.84.0 | `2026-07-28` | 1 | Without a setting an answer that is marked as an error asks the model to try again (`ModelRetry`), also for a `refused`. `tool_error_behavior="error"` raises it to the program |
| LlamaIndex (`llama-index-tools-mcp`) | 0.7.0 | `2025-11-25` | 4 | Says hello again for every call: about 75 calls in a minute with [300 requests](#too-many-requests). The schema that its model gets has no pattern and no lengths |
| smolagents | 1.26.2 | `2025-11-25` | 1 | Names the tools `book_refund` and `get_invoice`, and calls them by their real names. It asks for `mcp` below 2, so the first row holds for it |
| CrewAI (`crewai-tools[mcp]`) | 1.15.54 | `2025-11-25` | 1 | The same names with `_`, and `mcp` below 2. It checks an input against the schema itself, so a wrong amount never reaches the door and leaves no line in the record |
| AutoGen (`autogen-ext[mcp]`) | 0.7.5 | `2025-11-25` | 1 | Worked with `mcp` 1.30.0, so the first row holds for it. With `mcp` 2.4.1, which it installs without a pin, it could not be loaded |
| Semantic Kernel (`semantic-kernel[mcp]`) | 1.36.0 | `2025-11-25` | 1 | Asks for prompts too. The door has none. It installs `mcp` 1.30.0, so the first row holds for it |
| Strands Agents | 1.71.0 | `2026-07-28` | 1 | Installs `mcp` 2.3.0 |
| Agno | 3.3.6 | `2025-11-25` | 2 | Sends a ping before every call. An answer that is marked as an error reaches its model as `Error from MCP tool '…'` with the answer of the door inside |
| Google Agent Development Kit (`google-adk[mcp]`) | 2.17.1 | `2025-11-25` | 1 | |
| MCP SDK for TypeScript (`@modelcontextprotocol/sdk`) | 1.12.0 and 1.32.3 | `2025-03-26` and `2025-11-25` | 1 | Asks for a stream with a GET after its hello, gets 405 and goes on. An error of HTTP has the status and the whole body in its words |
| MCP client for TypeScript (`@modelcontextprotocol/client`) | 2.6.0 | `2025-11-25` | 1 | The same |
| AI SDK (`@ai-sdk/mcp`) | 2.0.122 | `2026-07-28` | 1 | |
| LangChain.js (`@langchain/mcp-adapters`) | 2.0.3 | `2026-07-28` | 1 | Puts the name that you give the server in front of each tool (`door_book-refund`). It checks an input against the schema itself |
| Mastra (`@mastra/mcp`) | 2.13.2 | `2026-07-28` | 1 | The same two things. A hello that fails, such as with a key that is not valid, is written to its log, and the program gets an empty list of tools |
| OpenAI Agents SDK for TypeScript (`@openai/agents`) | 0.25.0 | `2026-07-28` | 1 | |
| MCP Inspector (`@modelcontextprotocol/inspector`), its command line | 2.20.0 | `2025-11-25` | 3 or 4 | Tried with the list, a read, a booking, the same booking again and an input that is refused. It says hello for every command. It takes the answer 401 for a request to sign in with OAuth, which the door does not have: with a key that is not valid it says `Interactive OAuth requires a TTY`, and the words of the door only with `--stored-auth-only`. At the limit it says `Rate limited by the server (HTTP 429)`, the seconds to wait and the words of the door |

- **Every kit takes the two headers** when its client is made. Most take them once for a connection, so a program that works on several cases at the same time makes one client for each case. That costs one or two requests for the hello and one for the list of tools.
- **An answer that is marked as an error** (`refused`, `failed`, `not_known_yet`, `unknown`) reaches the model or the program of every kit with the words of the door, as an answer, as an error with these words, or inside a sentence of the kit.
- **A request that the door sent back**, tried with a key that is made up and at a door with a limit of 5 requests in a minute:
  - The clients for TypeScript give their program the status and the whole body. Those that begin with `server/discover` say for a key that is not valid only `the server requires authorization (HTTP 401)`.
  - The client for Python from version 2 on, and every kit on it, gives the sentence of the door, such as `This access key has sent 5 requests in this minute. That is the most for one key. Ask again in 40 seconds.`, and the next request after that time is answered on the same connection. Agno puts it into `MCP tool 'book-refund' failed: …` for its model. LangChain shows its model the number alone, `failed with JSON-RPC error 429.`
  - Version 1 of the client for Python ends its connection, and so do the kits on it. A call after that raised `CancelledError` with the client alone, and did not come back within 100 seconds with CrewAI, AutoGen and Semantic Kernel. Give each call a time limit there, and make a new client after it.
- **Not tried:** a real model behind any of these kits, except LangChain's and Microsoft's as in the examples above, their older versions other than the ones named, and what they do in a browser.

### The same clients on a bad day

Twenty of these clients also made one booking on a bad day, four times each, behind a proxy of ours (of the official clients the versions 1.30.0 and 2.4.1 for Python and 1.32.3 and 2.6.0 for TypeScript, of FastMCP both versions, of every kit the one of the table): the proxy answered 502 after the door had done the booking, the connection broke before the answer came, the answer never came, and the business system took 8 seconds for the booking. **In all 80 visits the money was booked once. A new client that then asked for the same, with the same case and the same input, got the first answer with its receipt, and nothing more was booked.** By hand, the same call sent again while the business system still worked on the first one waited for it and got the same receipt.

**No kit sent a call again by itself.** So the rule of [On a bad day](#on-a-bad-day) is for your program, or for the model behind it: send the same call again. What a kit tells its program differs, and so does whether the same client can go on:

| What happened | The clients for TypeScript and the kits on them | The client for Python from version 2 on and the kits on it | Version 1 of the client for Python and the kits on it |
| --- | --- | --- | --- |
| A proxy answered 502 | An error with the status and the page of the proxy. The same client goes on | `Server returned an error response`, with LlamaIndex inside a group of errors. The same client goes on | The connection of the client ends: a later call raises `CancelledError`. FastMCP 2, smolagents, CrewAI, AutoGen and Semantic Kernel did not come back from the call within 100 seconds |
| The connection broke before the answer | `fetch failed`, with the AI SDK `Failed to process server response`; Mastra adds that the tool may have run. The same client goes on | `Connection closed`, and every later call of this client fails in the same way until a new one is made. LlamaIndex and the Google Agent Development Kit went on, because they connect anew by themselves | The same as in the row above |
| The answer never came | They give up after 60 seconds with `Request timed out`, and the same client goes on. The AI SDK still waited after 75 seconds | The OpenAI Agents SDK gives up after 5 seconds, Agno after 10 and LlamaIndex after 30, and the same client goes on. The client alone, FastMCP 4, Pydantic AI, Strands and the Google Agent Development Kit still waited after 75 seconds | All still waited after 75 seconds |
| The business system took 8 seconds | All waited and got `done` | The same, but the OpenAI Agents SDK gave up after its 5 seconds with `Request 'tools/call' timed out`. The booking was made, and the same call again got the first answer | All waited and got `done` |

So give every call a time limit in your program where the kit has none, and after a connection that broke make a new client before you send the call again. A limit of 30 seconds or more lets the door answer first when the work behind a call takes long: it [says so after 25 seconds](#a-call-is-answered-within-25-seconds).

## Cases

One request of a customer, one letter, one ticket: that is a case. Your program names it in the header `Nexgile-Case` of each request, with an id of its own: one line of at most 200 characters. Take the letters a to z, digits and signs such as `-`: a header carries nothing else safely. One program sends `ü` in UTF-8, another one in Latin-1, and the same letter would be two cases. So every call with such an id is refused (`bad_input`), and it does nothing. More spaces and signs that nobody sees do not make another case, as for [the key of a case](starts.md#one-key-however-it-is-written) that a workflow makes.

- Calls with the same id belong to one run of the workflow. The record shows them together, and an action can rest on what the agent read before in the same case.
- The time that the workflow gives a case (`deadline`) counts from the first call. After it, the run ends as overdue, and the next call with the same id begins a new run of the same case. A yes of a person that came in time and was not fetched until then is not used any more: `state_of_approval` answers `refused`.
- An id in which the area would [hide something](content-checks.md), such as the number of an account, a card, or where the area says so an email address, is refused (`bad_input`), and the call did nothing: lists show the id to people who may not see values. Take the number of the letter or of the ticket. A case that is open already goes on.
- When the work is done, call the tool `close_case`. A later call with the same id begins a new run of the same case. The same action with the same input is still not done twice.
- An id that a case of another agent or a run of the Runtime itself has is refused (`case_taken`). Take another id. Only this is answered so: when the agent has no door now, the answer is `not_valid` ("This agent has no access here now."), and another id does not help. That is so while the package has no active release, while the active release does not have the workflow of the key, or has it in a form that this Runtime cannot run. The list of tools is empty then.
- When a newer release of the package becomes active while a case is open, the case goes on with the release that it began with: the gateway checks each call of the case by that release. So the list of tools that is asked for with the header of an open case has the tools of that release, with their fields of then, also when a newer release is active by now. Only a [later last day](map-watch.md#a-run-that-is-open-longer-than-an-entry-holds) of the same tool counts for it at once. A new case and a call without the header get the tools of the active release. What the active release does not name for the agent any more is closed in open cases too, also for `state_of_approval` after a yes: the approval stays, and counts when the action is back before the time of the case is over. A tool that only the newer release has is there for new cases only. A program that keeps the list of tools asks for it with the header of the case that it works on, and again for each new case.

**Which account.** Where the area has [several connections under one name](connection-choices.md), the header `Nexgile-Connections: supplier=south` says which one the case works with. It holds from the first call to the end of the case. A later call of the same case can leave it out, and one that names another choice is refused (`other_choice`).

**Without the header, each call is a case of its own.** The run ends with the answer, or stays open while it waits for an approval. Nothing was read in the run of an action, so no action is checked against what the agent saw before.

**An action that is done once for each case needs the header.** The package says what makes an action the same as an earlier one: its key. Most keys are made of the input, such as the number of the invoice, and then a call without the header is done once like every other. A key that names the case or the run, such as `${run.caseId}` of "close the month", has nothing to hold on to without the header: every call would be a new case, and the same call a second time would close the month a second time. So such an action is refused without the header (`bad_input`), and its description in the list of tools says that it needs one. A model cannot set a header. The program around it has to.

## Hidden values

An area [hides](content-checks.md) card numbers, IBANs and other values. Your agent reads a sign in their place, such as `[iban 1 kfzqt]`.
It can write the sign into the input of an action, also in the middle of a text, and the business system gets the true value.

- **A sign holds in its case.** So send the header `Nexgile-Case` with the read and with the action. In another case, and between two calls
  without the header, the sign stands for nothing, and the action is refused (`content`).
- The model has to copy a sign as it is, and never to make one up. The door says so in its `instructions`. A kit that does not show them to
  the model needs the sentence in yours.
- A key or a password never comes back, in no case.
- Your agent may write a true value too, such as an IBAN that a customer has typed into your chat. The Runtime keeps the sign.

## What an action rests on

Before an action, the Runtime compares what the agent has read in the same case with what is there now, as for [every agent](observations.md). When something is different, the action is refused with `data_changed`, and the message names it. The agent reads it again, and goes on.

- Of the same question that was asked several times, the last answer counts.
- An answer counts until the run of the case ends, also after the days for which the area keeps answers (`observationDays`). Only its digest is left then. So any change of it stops the action, and the message cannot say which field it was.
- The last answers to 200 different questions count. When an agent has read more than that in one case, a change of the older ones is not noticed. Close such a case and begin a new one, or read what matters again right before the action.

## Answers

Each answer of a tool has a `state`, as text and as structured content:

| `state` | Means | Do |
| --- | --- | --- |
| `done` | It is done, or it was done before with the same input. `output` is the result | Go on |
| `waits_for_approval` | A person has to say yes first. Nothing has happened. `approvalId` names the request | Ask later with the tool `state_of_approval`. When the person has said yes, that call does the action and gives its result |
| `refused` | A rule says no, and this call did nothing: `code` and `message` say which rule, such as `over_limit`, `stopped`, `data_changed`. `budget_over`: a [budget](budgets.md) of the area lets no new case begin now, and the message says when one can | Do not try it another way. Tell a person |
| `needs_access` | An account that the call needs is not connected, or a business system [asks a person something](mcp.md#a-server-that-asks-back) first. This call has done nothing yet | Ask again later with the same input |
| `failed` | This call did nothing. `code` and `message` say why | You may ask again |
| `not_known_yet` | The Runtime could not check now, for example because its database did not answer. This call did nothing, or nobody looked at what it did. **An earlier call for the same may have done it.** With the `code` `takes_long`: the call [takes longer than the door waits](#a-call-is-answered-within-25-seconds), and it may have happened or may still happen | Do not tell anybody that it did not happen. Ask for the same again later: it is done at most once, and that call says how it stands |
| `unknown` | The call left and no answer came. Nobody can say yet whether it happened. A person looks at it | Do not try it another way. Ask for the same again later to hear how it ended: nothing is sent a second time |

**`notes`** can stand beside each of `done`, `refused` and `failed`: sentences that belong to the answer. One of them comes when a read found nothing, and says [how else the number or the name can be written](written-otherwise.md). Give them to the model too.

`refused`, `failed`, `not_known_yet` and `unknown` are marked as errors of the tool (`isError`), so a kit shows them to the model as such.

Only `done` says that something happened, and only `failed` and `refused` say that this call did nothing. `refused` says nothing about an earlier call either: when your program sends no case id and a stop holds, a call that was done before the stop is refused like a new one. With a case id, the same call again always gets the first result.

**The same call again does nothing twice.** The same tool with the same input in the same case is the same request, however often it comes and in whatever order its fields stand. So when your kit gives up after its own timeout and tries again, the action is done once and both calls get the same answer.

### A call is answered within 25 seconds

The work behind a call can take much longer than a kit waits. A business system answers slowly. Or it says yes, and what the Runtime reads afterwards does not show it yet: then the Runtime [looks again and again](gateway.md#the-same-work-is-done-once) for as long as the `late` of the action's check says, 5 minutes when the package says nothing. Or the database of the Runtime is away for some minutes.

So after 25 seconds the door answers `not_known_yet` with the `code` `takes_long`. That is below the 30 and 60 seconds that most kits wait when nobody sets a limit, and below the 60 seconds of a proxy as it comes, so your model reads the words of the door and not the "timed out" or the 504 of something in between.

- **An action that has left for the business system is brought to its end**, as when your program had gone away. The same call again waits up to 25 seconds once more, and then says how it stands: `done` with the first receipt, `not_known_yet` again, or `unknown` when the looks are over and nothing showed it.
- **An action that had not left yet does not leave any more.** The same call again begins it anew.
- **The answer says nothing about how it ends.** Never read it as "it did not happen", and never change the input to get it through.
- A read gets the same answer when its system takes that long. Asking again reads again.
- A kit that gives up earlier than after 25 seconds, such as the OpenAI Agents SDK with its 5 seconds, sees its own timeout as before. The rule is the same: send the same call again.

Ask for the state of an approval once a minute at most. People take hours. A question changes nothing: while nobody has decided, it asks nothing of the business system and writes nothing to the record. It is a request like every other, so it counts for [the number of requests in a minute](#too-many-requests).

**A new case id does not get around a limit.** A limit of the package that holds "for the agent and the day" counts what the agent did on that day, in whatever case, with whatever key, and with or without the header. When it is full, the answer is `refused` with `over_limit` in every case.

## On a bad day

Your program stands outside the Runtime, so it sees what a program of the Runtime never sees: a request without an answer. These rules keep an action from being done twice, and from being lost without a word:

| What your program sees | Do |
| --- | --- |
| No answer: the connection broke, the Runtime restarted, or your kit waited long enough. A kit can call this "failed" ([above](#two-example-agents)) | Send the same call again, with the same case id and the same input. With more than one address of the Runtime, any of them will do: they share one ledger |
| An HTTP answer from 500 on | The same |
| The HTTP answer 429 | Wait as `retry-after` says, then send the same call again |
| `not_known_yet` | Wait a moment, then send the same call again. With `takes_long`, wait some seconds longer each time: the answer can take minutes to be known |
| `failed` with the code `too_many_calls` or `not_reachable` | The business system is busy or away, and nothing has happened. Wait a minute, then send the same call again |
| `unknown` | Stop the work on this case and tell a person. The same call later says how it ended |

Never change the input to "get it through": another amount or another text is another request, and the package decides whether that is other work (`key_reused` when it is not).

This is measured. The run with faults of the gateway ([what it does and what its numbers mean](gateway.md#when-things-go-wrong)) can give its orders through the door: `bun run load:faults --through door`. Its agents are programs outside the Runtime that keep to the table above, all with one access key, and give up on a call after 1.5 seconds. Around them, three of ten calls to a business system go wrong, a Runtime loses its power, and the database and the business systems are away for a time. At the end, three lists are compared: what the ledger says, what the business systems did, and what the door told the agents.

The run of 26 December 2026 had 3,000 orders by 20 agents at once, with two programs on one database and a fault in 30 of 100 calls of a system. 18 times a program was killed, 4 times PostgreSQL was restarted without a warning, and twice the business systems were away. It took 3 minutes on 4 processors ([the whole result](../../infra/load/agents/faults/results/2026-12-26-3000-seed-1-through-the-door.json)):

| What | Number |
| --- | --- |
| Actions that the agents tried and a system was called for | 2,885 |
| Duplicates, losses, wrong states, wrong answers to an agent and passed limits that nobody was told of | 0 |
| Done once, and the ledger, the system and the agent say so | 2,767 |
| Told loudly: a system without a key did it twice (83), or it happened after a look had found nothing (14); four of them are both | 93 |
| Refused rightly, because of the limit | 111 |
| Not done although it was right | 21 (0.7 of 100): a fault hid the object (16), an answer was missing and a later look found that nothing had happened (5) |
| `unknown` at first | 10 (0.3 of 100) |
| `unknown` after the later looks of 24 hours | 0 |
| Not asked, because the agent had stopped its work at an `unknown` before | 8 |
| Calls that an agent sent again because no answer came | 978 |
| Calls that an agent sent again after `not_known_yet` | 2 |
| Calls that an agent sent again because the system was busy or away | 85 |
| Requests that were sent back as too many (429) | 0 |

With one protection of the ledger taken away, the run through the door finds the damage, so it would find a mistake (120 orders each): without the key, 17 actions done again; without the check of the result, 1 silent duplicate, 6 wrong states and 1 passed limit; without the reservation of the limit, 3 passed limits.

A run of 300 orders through the door is part of the tests, with a second one without the key of the ledger, which has to find an order that was done again: `bun run test:platform infra/load/agents/faults/outside`.

## Too many requests

One access key may send 300 requests through the door in a minute. Who runs the Runtime can set another number for an area, from 1 to 100000: `areas.<id>.doorRequestsPerMinute` in the [settings](runtime.md#settings).

An agent that runs in a circle and names no case makes a case and a run with each call. This number holds it to so many that a person can still look at them. It is no limit for money or for actions: those are in the package, for the agent and the day.

- **Every request counts:** a call, the list of the tools, and the hello of a client. A client of the version `2026-07-28` says hello with one request, one of the version `2025-11-25` with two.
- **A minute is a minute of the clock.** When it is over, the count begins again. So around a full minute up to twice the number can come within a few seconds.
- **A request too many gets the HTTP answer 429** with the header `retry-after`: the seconds until the next minute begins. It did nothing: no case, no run, no line in a record. Its body is an [error of the protocol](#when-the-door-sends-a-request-back) with the number 429, the code `too_many` and the reason `door_requests`. It is no answer of a tool, so each kit shows it in its own way: most give their program or their model the sentence of the door with the seconds, some only the number. Wait as the header says, then send the same again.
- **Each key has its own count.** An agent with two keys has two.
- **Each process of the Runtime counts for itself,** and in its memory. With three processes behind one address a key can send up to three times the number, and after a restart a process begins at zero.
- The log of the Runtime gets one line for each key and minute in which a request was sent back (`door_too_many_requests`), with the id of the key and never the key itself.

## When the door sends a request back

Some requests never reach a tool: the key is wrong or has ended, the key is not one of an agent, there were too many requests in this minute, or this Runtime is about to end. Such a request did nothing. The answer has the HTTP status and headers of every other address of the Runtime, and its body is an error of JSON-RPC 2.0, which is what the clients of the protocol read:

```json
{
  "jsonrpc": "2.0",
  "id": null,
  "error": {
    "code": 429,
    "message": "This access key has sent 300 requests in this minute. That is the most for one key. Ask again in 12 seconds.",
    "data": { "code": "too_many", "reason": "door_requests", "requestId": "01a2aec4-86f2-72d7-a570-02086e4cc8fe" }
  }
}
```

| Status | `data.code` | When | What to do |
| --- | --- | --- | --- |
| 401 | `not_signed_in` | No key, a key that is not known here, one that was taken back or whose time is over | Get a new key from an administrator. Asking again does not help |
| 403 | `forbidden` | The key is no key of an agent of another kit | Use the key that was made for the agent |
| 429 | `too_many` | [Too many requests](#too-many-requests) of this key in this minute | Wait as `retry-after` says, then send the same again |
| 503 | `unavailable` | This Runtime ends or cannot reach its database | Ask again in a moment: another process answers, or this one after its start |

- **The number of the error is the HTTP status.** The numbers from -32768 to -32000 belong to the protocol, and the kits read their own meaning into them: -32000 is "the connection was closed" to the client for Python. A kit that shows its model only the number of an error, as LangChain does, says `error 429` and not `error -32603`.
- **`id` is null,** because the request was sent back before its body was read. A client knows by the HTTP answer which request it was.
- **The kit of the protocol refuses some requests itself,** in the same form and with its own numbers: 406 when the header `Accept` does not name both `application/json` and `text/event-stream`, 415 when the content is not `application/json`, 413 for a body of more than 1 MB, and 400 for a body that is no message of the protocol, for a list of more than 100 messages and for a version in the header `MCP-Protocol-Version` that it does not know. A notification gets 202 and no body.
- **A GET or a DELETE gets 405** with the header `allow: POST`, and the body of every other address of the Runtime. Clients ask so for a stream or end a session, and the door has neither. They go on without it, and it does not count as a request.
- **What a client makes of it** is in [Tried with these clients](#tried-with-these-clients).

## In the Console

Operators see a governed agent where they see every agent, on the page [Agents](console.md#agents):

- The list and the page of the agent say **governed** in place of **native**, as long as a key of the agent is valid, and for 24 hours after it last began a run through the door.
- The page of the agent has the part "The open door": how many keys open the door for it now, how many runs it began in the last 24 hours, and the list "What this level does not give".
- When calls came without a case id, the list and the page say how many, and that limits for a case do not hold for them.
- On the page [Runs](console.md#runs), a run of the door is marked "open door", or "open door, one call without a case". The page of the run shows the reads and actions of the agent and says that it has no steps.
- The stop button of the agent is the same as for every agent.

The API has the same: `level` and `door` of an agent in `GET /api/v1/areas/<area>/agents`, and `door` of a run in `GET /api/v1/areas/<area>/runs`.

## Stops

An operator can [stop](stops.md) the agent, the workflow, the release or the area. The next call is refused with `stopped`, and nothing leaves the Runtime. After the stop is lifted, the calls go on.

A stop with "end" of one run, of the workflow, of the release or of the area ends the open runs of the agent. A call with the same case id afterwards begins a new run. A stop of the agent itself does not end its open runs, whatever its form: they are refused while it holds.

## What the Runtime keeps

A run of a governed agent is a row of `runs` like every other, with the id of the agent and with whether it named its case. Its events are in the record of the run. Each event that a call caused names the access key of that call (`actor.key`, the id of the key and never the key), and the chain of the record holds it like every other part of the event. The row of the run keeps each key that asked in it once (`door_keys`). The key is a row of `access_keys` ([database](database.md)). The Runtime keeps the hash of the key and never the key.
