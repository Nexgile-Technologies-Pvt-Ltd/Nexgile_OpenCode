"""
A model that follows a script, so that this example runs without a paid model and gives the same result each time.

It asks for the calls that the script names, one after the other, and says the last words when the script is at its end. A real model
decides by itself which tool it calls. Everything else in the example is the same for both.
"""

from typing import Any

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult


class ScriptedModel(BaseChatModel):
    """`script` is a list of calls: `{"tool": "get-invoice", "input": {"invoiceId": "inv-1"}}`."""

    script: list[dict[str, Any]]

    @property
    def _llm_type(self) -> str:
        return "scripted"

    def bind_tools(self, tools: Any, **kwargs: Any) -> "ScriptedModel":
        # the script names the tools already
        return self

    def _generate(self, messages: list[BaseMessage], stop: Any = None, run_manager: Any = None, **kwargs: Any) -> ChatResult:
        # one answer of a tool for each call that was asked for: so their number says where the script stands
        done = sum(1 for message in messages if isinstance(message, ToolMessage))
        if done < len(self.script):
            step = self.script[done]
            message = AIMessage(content="", tool_calls=[{"name": step["tool"], "args": step.get("input", {}), "id": f"call-{done + 1}"}])
        else:
            message = AIMessage(content="The script is at its end.")
        return ChatResult(generations=[ChatGeneration(message=message)])
