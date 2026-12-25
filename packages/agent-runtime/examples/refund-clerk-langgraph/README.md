# The refund clerk, made with LangGraph

A small agent that was built with [LangGraph](https://github.com/langchain-ai/langgraph) and acts through the
[open door](../../../../docs/agents/open-door.md) of the Nexgile Agent Runtime. It runs as its own program, with its own model. What it
reads and what it books goes through the door, so the limits, the approvals and the record of the Runtime hold for it. The Runtime
calls such an agent **governed**: read [what this level does not give](../../../../docs/agents/open-door.md#what-this-level-does-not-give).

The package that names this agent and its tools is [`../refund-clerk`](../refund-clerk).

| | |
| --- | --- |
| Written for and tested with | `langgraph` 1.3.6, `langchain` 1.7.1, `fastmcp` 4.2.11, `mcp` 2.4.1, Python 3.13 |
| The agent | [`agent.py`](agent.py): `create_agent` with the tools that `langchain.mcp.MCPAdapter` reads from the door |
| A model without cost | [`scripted_model.py`](scripted_model.py): it asks for the calls of a script, one after the other |

## Run it

```sh
python -m venv .venv
.venv/bin/pip install -r requirements.txt      # Windows: .venv\Scripts\pip

export NEXGILE_DOOR_URL=https://tools.example.com/agents/api/v1/door/mcp
export NEXGILE_DOOR_KEY=nxd_...                # the access key of the agent: never write it into a file of the repository
.venv/bin/python agent.py --case "letter 4711" --script script.json
```

`script.json` is a list of calls:

```json
[
  { "tool": "get-invoice", "input": { "invoiceId": "inv-1" } },
  { "tool": "book-refund", "input": { "invoiceId": "inv-1", "amount": "120.00", "reason": "broken" } }
]
```

The agent prints one line of JSON for each answer of a tool, and one for its last words:

```json
{"tool": "get-invoice", "answer": {"state": "done", "output": {"id": "inv-1", "total": "900.00", "refunded": "0.00"}, "receipt": "obs-..."}}
{"tool": "book-refund", "answer": {"state": "done", "output": {"id": "ref-000001"}, "receipt": "..."}}
{"said": "The script is at its end."}
```

With a real model, name it as LangChain does and install the package of its vendor: `pip install langchain-anthropic`, set
`ANTHROPIC_API_KEY`, and start with `--model anthropic:<name of the model> --task "Pay 120.00 of invoice inv-1 back: it came broken."`.
**We have not run this way yet:** the tests of this repository use the scripted model, because they must not cost money.

## What this kit does with the answers of the door

- **The case.** `--case` goes into the header `Nexgile-Case` of every request, so all calls of one start, and of a later start with the
  same id, are one run with one record. Without the header each call is a case of its own.
- **An answer that is marked as an error** (`refused`, `failed`, `not_known_yet`, `unknown`) reaches the model as the answer of the
  tool, with its `state`, `code` and `message`. Nothing has to be set for that.
- **`waits_for_approval`.** The agent ends. Start it again later for the same case and let it call `state_of_approval` with the
  `approvalId`: when the person has said yes, that call books and gives the result.
- **How many requests.** The adapter of LangChain sends three requests for each call of a tool, and two at the start. A key has
  [300 requests in a minute](../../../../docs/agents/open-door.md#too-many-requests) without a setting: about 99 calls.
- **Too many requests** (HTTP 429). The model gets `MCP tool '…' failed with JSON-RPC error -32603.` as the answer of the tool. It
  does not learn why, or when to come again. Nothing was done by that call.
- **A key that is not valid** (401) is an error of the connection: the program ends with an error.

## How it is tested

`apps/agent-runtime/src/__tests__/kits.integration.ts` starts the real Runtime with a made-up business system and runs this agent as
its own program: a small refund goes through, a large one waits for a person and is booked after the yes, one above the limit of the
day is refused, a stop holds at the next call, a key that asked too often is sent back, and a key that was taken back does nothing.
The kit is not on every machine, so the test runs where `NEXGILE_KIT_LANGGRAPH_PYTHON` names a Python that has it, and in the CI job
"Agents, kits", which is started by hand.
