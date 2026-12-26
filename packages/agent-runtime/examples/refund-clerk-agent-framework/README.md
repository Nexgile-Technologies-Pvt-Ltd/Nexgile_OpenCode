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

With a real model of Anthropic, install its package with `pip install -r requirements-anthropic.txt`, set `ANTHROPIC_API_KEY`, and start
with `--model <name of the model> --task "Pay 120.00 of invoice inv-1 back: it came broken."`. The tests of this
repository must not cost money: they run this way with a made-up vendor that checks the tools as a real one does and answers by a script.

**Tried with real models** on 26 December 2026: `deepseek-flash` and `deepseek-v4-pro`, through DeepSeek's API that is like Anthropic's
(`ANTHROPIC_BASE_URL`). Both booked a small refund once, told that a large one waits for a person, saw later that it was booked, and said
that the one above the limit of the day was refused. This vendor refuses what the kit sends (`unknown variant custom`): the kit marks each
tool with `type: custom`, which Anthropic takes. In the test a small program between them takes the mark out (`passesOn` in
`kits.integration.ts`). `NEXGILE_KIT_REAL_MODELS` there repeats it.

**The program ends with 1 when no answer came for a call**, and names the tool on the error output. The refund may have been booked. Start
it again with the same case: what was done is not done twice, and the answer comes then. `--patience` says how many seconds it waits for
the answer to one call, 60 without it.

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
- **No answer** is not `failed`, although the kit uses this word. When the connection breaks, the model gets `Error: Function failed.` with
  `Connection closed`, and after the time that `--patience` says, with `Request 'tools/call' timed out`. The door may have booked the
  refund. So the example tells its model: an answer without a `state` says nothing; ask once more for exactly the same.
- **After a broken connection the kit does not connect again.** Every later call of the same program gets `Connection closed` and never
  reaches the door. End the program and start it again with the same case. After a time that was over, the next call does reach the door.
- **Too many requests** (HTTP 429). The model gets `Error: Function failed.` with the words of the door: `This access key has sent 300
  requests in this minute. That is the most for one key. Ask again in 12 seconds.` Nothing was done by that call.
- **A proxy between the agent and the door says 502.** The model gets `Error: Function failed.` with `Server returned an error response`.
  Then it may have been done: an answer without a `state` and without words of the door says nothing.
- **A case with other signs than those of ASCII** (`Müller`) is sent in UTF-8, and the door refuses each call with it. The example says it
  at its start.
- **A key that is not valid** (401) is an error of the connection: the program ends with `Failed to create MCP session: This access key
  is not known here, or it has ended.`

## How it is tested

`apps/agent-runtime/src/__tests__/kits.integration.ts` starts the real Runtime with a made-up business system and runs this agent as
its own program: a small refund goes through, a large one waits for a person and is booked after the yes, one above the limit of the
day is refused, a stop holds at the next call, a key that asked too often is sent back, a key that was taken back does nothing, and an
answer that gets lost after the booking books nothing a second time.
The kit is not on every machine, so the test runs where `NEXGILE_KIT_AGENT_FRAMEWORK_PYTHON` names a Python that has it, and in the CI job
"Agents, kits", which is started by hand.
