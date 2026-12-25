"""
A model that follows a script, so that this example runs without a paid model and gives the same result each time.

It asks for the calls that the script names, one after the other, and says the last words when the script is at its end. A real model
decides by itself which tool it calls. Everything else in the example is the same for both.
"""

from typing import Any

from agent_framework import BaseChatClient, ChatResponse, Content, FunctionInvocationLayer, Message


class ScriptedChatClient(FunctionInvocationLayer, BaseChatClient):
    """`script` is a list of calls: `{"tool": "get-invoice", "input": {"invoiceId": "inv-1"}}`."""

    def __init__(self, script: list[dict[str, Any]]) -> None:
        super().__init__()
        self.script = script

    async def _inner_get_response(self, *, messages: Any, stream: bool, options: Any, **kwargs: Any) -> ChatResponse:
        if stream:
            raise NotImplementedError("The scripted model answers in one piece.")
        # one result for each call that was asked for: so their number says where the script stands
        done = sum(1 for message in messages for content in message.contents if content.type == "function_result")
        if done < len(self.script):
            step = self.script[done]
            contents = [Content.from_function_call(call_id=f"call-{done + 1}", name=step["tool"], arguments=step.get("input", {}))]
        else:
            contents = [Content.from_text("The script is at its end.")]
        return ChatResponse(messages=[Message(role="assistant", contents=contents)], response_id=f"scripted-{done + 1}")
