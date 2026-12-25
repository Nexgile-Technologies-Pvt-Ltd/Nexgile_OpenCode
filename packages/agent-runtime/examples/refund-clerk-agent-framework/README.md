# The refund clerk, made with the Microsoft Agent Framework

A small agent that was built with the [Microsoft Agent Framework](https://github.com/microsoft/agent-framework) and acts through the
[open door](../../../../docs/agents/open-door.md) of the Nexgile Agent Runtime. It runs as its own program, with its own model. What it
reads and what it books goes through the door, so the limits, the approvals and the record of the Runtime hold for it. The Runtime
calls such an agent **governed**: read [what this level does not give](../../../../docs/agents/open-door.md#what-this-level-does-not-give).

The package that names this agent and its tools is [`../refund-clerk`](../refund-clerk).

| | |
| --- | --- |
| Written for and tested with | `agent-framework-core` 1.29.0, `mcp` 2.4.1, `tenacity` 9.2.1, Python 3.13 |
| The agent | [`agent.py`](agent.py): an `Agent` whose tool is an `MCPStreamableHTTPTool` for the door |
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

With a real model of Anthropic, install `agent-framework-anthropic`, set `ANTHROPIC_API_KEY`, and start with
`--model <name of the model> --task "Pay 120.00 of invoice inv-1 back: it came broken."`. **We have not run this way yet:** the tests
of this repository use the scripted model, because they must not cost money.

## What this kit does with the answers of the door

- **The case.** `--case` goes into the header `Nexgile-Case` of every request (`static_headers`), so all calls of one start, and of a
  later start with the same id, are one run with one record. Without the header each call is a case of its own.
- **An answer that is marked as an error** (`refused`, `failed`, `not_known_yet`, `unknown`). Without a setting the kit tells the
  model `Error: Function failed.` and nothing else. Then the model cannot tell a rule that says no from a call that it may try again,
  and it does not learn that something is not known yet. So `agent.py` sets `include_detailed_errors` on the client of the model:
  with it the model gets the `state`, the `code` and the `message` of the door. **Set it in your agent too.**
- **Three such answers in a row** end the calls of that request: the kit asks for no further tool
  (`max_consecutive_errors_per_request`).
- **The kit checks the input itself** before it calls: an input with a missing field never reaches the door, and the model gets
  `Error: Argument parsing failed.`
- **`waits_for_approval`.** The agent ends. Start it again later for the same case and let it call `state_of_approval` with the
  `approvalId`: when the person has said yes, that call books and gives the result.
- **How many requests.** One for each call of a tool, and two at the start.
- **Too many requests** (HTTP 429). The model gets `Error: Function failed.` with the words `Server returned an error response`. It
  does not learn why, or when to come again. Nothing was done by that call.
- **A key that is not valid** (401) is an error of the connection: the program ends with an error.

## How it is tested

`apps/agent-runtime/src/__tests__/kits.integration.ts` starts the real Runtime with a made-up business system and runs this agent as
its own program: a small refund goes through, a large one waits for a person and is booked after the yes, one above the limit of the
day is refused, a stop holds at the next call, a key that asked too often is sent back, and a key that was taken back does nothing.
The kit is not on every machine, so the test runs where `NEXGILE_KIT_AGENT_FRAMEWORK_PYTHON` names a Python that has it, and in the CI job
"Agents, kits", which is started by hand.
