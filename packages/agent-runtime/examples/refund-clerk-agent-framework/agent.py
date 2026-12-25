"""
The refund clerk as an agent of the Microsoft Agent Framework that acts through the open door of the Nexgile Agent Runtime
(docs/agents/open-door.md).

The agent runs here, with its own model. What it reads and what it books goes through the door: an MCP server that shows the agent
the tools of its package and sends each call through the gateway of the Runtime. So the limits, the approvals and the record of the
Runtime hold for it.

    NEXGILE_DOOR_URL   the address of the door, such as http://127.0.0.1:4150/api/v1/door/mcp
    NEXGILE_DOOR_KEY   the access key of the agent, which begins with nxd_

    python agent.py --case "letter 4711" --script script.json     # a model that follows a script: no key, no cost
    python agent.py --case "letter 4711" --model claude-sonnet-5-6 --task "Pay 120.00 of invoice inv-1 back: it came broken."

It prints one line of JSON for each answer of a tool, and one for what the agent said at the end.
"""

import argparse
import asyncio
import json
import os
import sys

from agent_framework import Agent, MCPStreamableHTTPTool

from scripted_model import ScriptedChatClient

INSTRUCTIONS = """You are a refund clerk. You pay money of an invoice back to a customer with the tools that you have.

Read the invoice before you book a refund for it.
Each answer of a tool has a "state":
- "done": it is done. Go on.
- "waits_for_approval": a person has to say yes first, and nothing has happened yet. Say so, name the approvalId and end. Do not ask
  for the state more often than once a minute.
- "refused": a rule says no. Do not try it another way. Say what the message says and end.
- "needs_access": an account that the call needs is not connected, and nothing has happened yet. Say so and end.
- "failed": this call did nothing. You may try once more.
- "not_known_yet" and "unknown": nobody can say yet whether it happened. Never say that it did not happen. Say that it is open and end.
Only "done" means that money was paid back."""


def answer_of(result: object) -> object:
    """What the door answered: the result of the tool holds it as JSON. The kit puts its own words in front of an answer that is an error."""
    parts = result if isinstance(result, list) else [result]
    text = "".join(part if isinstance(part, str) else (getattr(part, "text", None) or "") for part in parts)
    start = text.find("{")
    try:
        return json.loads(text[start:]) if start >= 0 else {"text": text}
    except ValueError:
        return {"text": text}


async def main() -> int:
    parser = argparse.ArgumentParser(description="The refund clerk as an agent of the Microsoft Agent Framework behind the open door.")
    parser.add_argument("--case", required=True, help="the id of the case that the calls belong to, such as the number of the letter")
    parser.add_argument("--task", default="Do what the script says.", help="what the agent is asked to do")
    parser.add_argument("--script", help="a file with the calls of the scripted model, as a JSON list")
    parser.add_argument("--model", help="a real model of Anthropic by its name. It needs the package agent-framework-anthropic and ANTHROPIC_API_KEY")
    args = parser.parse_args()
    if (args.script is None) == (args.model is None):
        parser.error("give --script or --model, one of the two")

    if args.script is not None:
        with open(args.script, encoding="utf-8") as file:
            client = ScriptedChatClient(json.load(file))
    else:
        from agent_framework.anthropic import AnthropicClient

        client = AnthropicClient(model=args.model)

    # The door marks "refused", "failed", "not_known_yet" and "unknown" as errors of the tool. Without this line the kit tells the model
    # "Error: Function failed." and nothing else, so the model cannot tell a rule that says no from a call that may be tried again.
    # The words of the door are written for the model and hold no secret
    client.function_invocation_configuration["include_detailed_errors"] = True

    # the key and the case go with every request. The door keeps no session
    headers = {"Authorization": f"Bearer {os.environ['NEXGILE_DOOR_KEY']}", "Nexgile-Case": args.case}
    door = MCPStreamableHTTPTool(name="nexgile", url=os.environ["NEXGILE_DOOR_URL"], static_headers=headers, load_prompts=False)
    async with door:
        agent = Agent(client=client, instructions=INSTRUCTIONS, name="refund-clerk", tools=door)
        response = await agent.run(args.task)

    names: dict[str, str] = {}
    for message in response.messages:
        for content in message.contents:
            if content.type == "function_call":
                names[content.call_id] = content.name
            elif content.type == "function_result":
                print(json.dumps({"tool": names.get(content.call_id, ""), "answer": answer_of(content.result)}), flush=True)
    print(json.dumps({"said": response.text}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
