# Conversations with an agent

People talk with an agent as they talk with a colleague: they ask, they ask back, and they say yes to what it is about to do. For that, the file of the agent has the field `chat`. Everything else stays as it is: its tools, its policies, the limits and the approvals of its actions.

## Let people talk with an agent

```yaml
# agents/refunds.yaml
chat:
  open_to: [role:employee]
  time_zone: Europe/Berlin
  keep: 30d
  max_turns: 100
  budget: { money: { amount: "2.00", currency: EUR } }
```

| Field | Means |
| --- | --- |
| `open_to` | Who may talk with it: roles of the area. Each person sees their own conversations and no others |
| `time_zone` | What "today" is in a conversation |
| `keep` | How long a conversation is kept after its last message. After it, it is deleted with everything that was said |
| `max_turns` | The most messages of the person in one conversation. After them, a new one begins |
| `budget` | What one conversation may cost, from its first message to its last. The `budget` of the agent holds for each answer beside it |

- **Nobody gives an input.** An agent with `input` can be talked with too. It has to ask for what it needs. Only a [memory](memory.md) that is about a field of the input is not possible there: nobody could say whose memory it is.
- **It answers in words.** The shape in `output` holds in a workflow, not in a conversation.
- **Something has to hold it up.** In a workflow, the steps decide when an action comes. In a conversation only the words of a person and of a model do. So the check refuses the package when the agent, or a helper of it, can use an action that has neither a limit nor an approval ([`CHAT_ACTS_FREELY`](checks.md#chat_acts_freely)).

`packages/agent-spec/fixtures/v1/helpdesk` is a whole package with such an agent and no workflow.

The Runtime does not take messages yet: this comes with [#1983](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1983).

## In code

`agent('refunds', { …, chat: { openTo: [role('employee')], timeZone: 'Europe/Berlin', keep: '30d', maxTurns: 100, budget: { money: money('2.00', 'EUR') } } })` in the [kit for TypeScript](kit-typescript.md), and `chat(open_to=[role("employee")], time_zone="Europe/Berlin", keep="30d", max_turns=100, budget=money("2.00", "EUR"))` in the kit for Python.
