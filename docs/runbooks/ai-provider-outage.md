---
owner: OPS-09
last_reviewed: 2026-12-03
alerts: []
---
# An AI provider is down: tasks fail with provider errors

Status: Draft (OPS-09, #407). Started by people: customers report that the agent stops with an error from their AI
provider (Anthropic, OpenAI, Google, DeepSeek, OpenRouter and the others of [ai-connections.md](../cloud/ai-connections.md)),
or a provider's status page reports an incident.

Customers bring their own AI connections: a key of their own in a workspace, or an organisation's shared connection
([organisation-ai.md](../cloud/organisation-ai.md)). The runner calls the provider directly with that key. So there is
nothing for us to fail over to, and nothing we can restart that fixes the provider. Our part is to tell a provider's
outage from a fault of ours, say so where customers look, and help them switch to another connection if they want to.

## When to use it

- Several customers, of different organisations, report provider errors for the same provider at the same time.
- A provider's status page shows an incident on its API.
- Not for one person whose key stopped working (an expired or revoked key, a spent credit balance, a model their key
  cannot use): that is a support answer, below.

## Steps

1. **Is it the provider?** Open the provider's status page. Ask the customers for the error text the chat shows: the
   runner passes on the provider's own message and HTTP status. 5xx, `overloaded`, timeouts from one provider for many
   organisations are the provider. 401 or 403 for one person is their key; 429 is their key's own rate limit or quota.
2. **Is it ours?** If more than one provider fails at once, or the errors are connection errors to every provider,
   suspect the runners' network: RUN-09's egress policy (a change that blocks a provider's address; see
   [ai-connections.md](../cloud/ai-connections.md#addresses)) or the hosting's network. Then it is an incident
   of ours: start [support-escalation.md](support-escalation.md) and page the RUN-09 owner.
3. **Tell customers** when it lasts more than 15 minutes or several customers report it: post on the status page with
   [comms-templates.md](comms-templates.md), "Incident start", saying that the provider (by name) reports an incident,
   that tasks using it fail, that other providers work, and linking the provider's own status page. We do not repeat
   the provider's estimates.
4. **What customers can do meanwhile:** add a connection of another provider in the workspace's Settings > AI
   Provider (or ask an admin to share one on the organisation's Settings > AI page) and switch the chat's model, or
   resume their threads once the provider is back. Nothing they did is lost: a chat keeps its history, and a thread
   that stopped on the error waits for its **Resume**.
5. **When the provider is back:** post "Resolved" with [comms-templates.md](comms-templates.md), including that stopped
   threads need **Resume**.

## One person's key

Answer with the support playbook's template for provider errors:

- 401 or 403: the key is wrong, expired or revoked at the provider. They add a new key in the workspace's Settings >
  AI Provider (or an admin replaces a shared one on the organisation's Settings > AI page: `ai_connection.key_rotated`).
- 429 or a quota message: their account's own limit at the provider; they raise it there or wait.
- A model not found: their key cannot use that model; they pick another in the connection's settings.

Support never asks for a key and never reads one: keys are encrypted and read back masked
([ai-connections.md](../cloud/ai-connections.md#where-your-key-is-kept)).

## When to escalate

- Errors for every provider at once, or only from our runners while the provider works elsewhere: SEV2, page the
  RUN-09 owner (egress) and the OPS-11 owner (hosting).
- Errors for one provider that its status page does not show after 30 minutes: ask the RUN-11 owner to check whether a
  provider change (a new address, a new API version) broke our runner's calls.
