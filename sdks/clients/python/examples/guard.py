"""A program with a model of its own asks before and after: a prompt, a tool call, the answer of the tool and the reply of the model (docs/agents/checks-for-programs.md)."""

from nexgile_runtime import Runtime


def my_model(text: str) -> str:
    """The model of the program would stand here."""
    return f"You wrote: {text}"


guard = Runtime().area("finance").guard("shop")
asked = guard.prompt("My name is Kim Schneider, IBAN AT61 1904 3002 3457 3201. Where is my money?", talk="chat-7")
print(asked["result"], asked.get("text"))

call = guard.tool_call("pay", {"amount": 4800, "to": "AT61 1904 3002 3457 3201"}, talk="chat-7")
print(call["result"], call.get("ask"))

found = guard.tool_answer("find_payment", {"to": "Kim Schneider", "state": "sent"}, talk="chat-7")
print(found["result"], found.get("tool"))

reply = guard.reply("Dear [person 1], your money is on its way.", talk="chat-7")
print(reply["result"], reply.get("text"))

# all of it for one question
if asked["result"] in ("go_on", "changed"):
    print(guard.reply(my_model(asked["text"]), talk="chat-7")["text"])
else:
    print(asked["says"] or asked["ask"]["question"])
