"""
The refund clerk as a LangGraph agent that acts through the open door of the Nexgile Agent Runtime (docs/agents/open-door.md).

The agent runs here, with its own model. What it reads and what it books goes through the door: an MCP server that shows the agent
the tools of its package and sends each call through the gateway of the Runtime. So the limits, the approvals and the record of the
Runtime hold for it.

    NEXGILE_DOOR_URL   the address of the door, such as http://127.0.0.1:4150/api/v1/door/mcp
    NEXGILE_DOOR_KEY   the access key of the agent, which begins with nxd_

    python agent.py --case "letter 4711" --script script.json     # a model that follows a script: no key, no cost
    python agent.py --case "letter 4711" --model anthropic:claude-sonnet-5-6 --task "Pay 120.00 of invoice inv-1 back: it came broken."

It prints one line of JSON for each answer of a tool, and one for what the agent said at the end.
"""

import argparse
import asyncio
import json
import os
import sys
import warnings

from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport
from langchain.agents import create_agent
from langchain_core.messages import AIMessage, ToolMessage

from scripted_model import ScriptedModel

# `langchain.mcp` says with each start that it is new and may change. requirements.txt names the version that this was written for.
warnings.filterwarnings("ignore", message=".*langchain.mcp.*")
from langchain.mcp import MCPAdapter  # noqa: E402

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


def answer_of(message: ToolMessage) -> object:
    """What the door answered: the text of the result holds it as JSON."""
    content = message.content
    text = content if isinstance(content, str) else "".join(part.get("text", "") for part in content if isinstance(part, dict))
    try:
        return json.loads(text)
    except ValueError:
        return {"text": text}


async def main() -> int:
    parser = argparse.ArgumentParser(description="The refund clerk as a LangGraph agent behind the open door.")
    parser.add_argument("--case", required=True, help="the id of the case that the calls belong to, such as the number of the letter")
    parser.add_argument("--task", default="Do what the script says.", help="what the agent is asked to do")
    parser.add_argument("--script", help="a file with the calls of the scripted model, as a JSON list")
    parser.add_argument("--model", help="a real model by its name in LangChain, such as anthropic:claude-sonnet-5-6. It needs the package and the key of its vendor")
    args = parser.parse_args()
    if (args.script is None) == (args.model is None):
        parser.error("give --script or --model, one of the two")

    # the key and the case go with every request. The door keeps no session
    headers = {"Authorization": f"Bearer {os.environ['NEXGILE_DOOR_KEY']}", "Nexgile-Case": args.case}
    door = Client(StreamableHttpTransport(os.environ["NEXGILE_DOOR_URL"], headers=headers))
    tools = await MCPAdapter(door).list_tools()

    if args.script is not None:
        with open(args.script, encoding="utf-8") as file:
            model = ScriptedModel(script=json.load(file))
    else:
        model = args.model
    agent = create_agent(model, tools, system_prompt=INSTRUCTIONS)
    result = await agent.ainvoke({"messages": [{"role": "user", "content": args.task}]})

    for message in result["messages"]:
        if isinstance(message, ToolMessage):
            print(json.dumps({"tool": message.name, "answer": answer_of(message)}), flush=True)
    last = result["messages"][-1]
    print(json.dumps({"said": last.text if isinstance(last, AIMessage) else ""}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
