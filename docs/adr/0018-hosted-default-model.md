# 0018. A hosted default model for the Specs agent

- Status: Accepted
- Date: 2026-12-19
- Decision: D18
- Decided by: Aryan (owner), decision of 2026-12-18 recorded in ACC-5
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/636

## Context

The Specs agent (agent jobs such as Draft, and Ask the agent) runs in a project's agent workspace on the organisation's default shared AI connection (WEB-17, `docs/cloud/organisation-ai.md`). Without one, ACC-2 (#629) shows a setup card and the routes answer 409 `agent_not_ready` (`apps/platform-api/src/specs/agent-jobs/readiness.ts`). Decision SD-3 of the Specs plan keeps each organisation's own keys and makes a model that Nexgile hosts and bills a separate story: ACC-5 (#636).

What exists to build on:

- Usage metering already tells the platform's keys from an organisation's own: the runner's `usage.ai_tokens` events carry `connectionKind` `byok` or `platform` (`packages/platform-client/src/internal/runner-events.ts`), and the plan limit `ai.cost_estimate_microusd.monthly` counts only `connectionKind=platform` (`apps/platform-api/src/modules/usage/limits.ts`). Until now every runner sent `byok` (`apps/cloud-runner/src/telemetry/usage.ts`).
- Agent cost limits per job, per chat answer and per organisation per UTC day (`docs/specs/agent-jobs.md`, "Limits and what you see").
- The runner keeps provider keys out of agent processes: the key proxy puts the key into each request (RUN-20, `apps/cloud-runner/src/key-proxy/proxy.ts`).
- ADR 0009: billing stays `none` until plan names and prices exist.
- `docs/cloud-providers.md` lists Anthropic's Commercial Terms as "pending review" for keys used on behalf of others.

The owner decided on 2026-12-18 (ACC-5): build the hosted model now, with **Anthropic** as the provider and a key Nexgile holds in the platform's secret store, switched off for every organisation until prices exist. The owner adds the real key later; tests use the fake model (`infra/dev/fake-llm.ts`).

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. Anthropic, one platform key, off until prices exist (the owner's choice) | A connection named `platform-default` that platform-api hands to agent workspaces only; a rollout flag; an owner switch; caps | Draft works in a new organisation without setup once the owner turns it on | Nexgile pays the provider until prices exist; the terms review must pass first |
| B. A router over several providers ("Auto") | One key and price list per provider, routing rules | Choice and failover | Far more to review and price; nothing asks for it yet |
| C. No hosted model (keep SD-3 only) | Nothing | Nothing changes | New organisations still meet the setup card first |

## Recommendation

Option A, with conservative defaults that keep spend small even if the flag is turned on by mistake:

- **Provider:** Anthropic's API (`https://api.anthropic.com`), through the same key proxy as every other connection.
- **Models:** `claude-opus-5-5` (4 / 20 US dollars per million input / output tokens) is the default and the only model listed. The setting `PLATFORM_HOSTED_MODEL_MODELS` may list `claude-sonnet-5-5` (2 / 10) or `claude-haiku-5-5` (0.10 / 0.50) instead; the first listed is the default. The runner prices turns from its price list (`packages/shared/src/config/provider-catalog-models.ts`).
- **Caps:** a job stops at 1.00 USD and a chat answer at its own cap, as today. An organisation on the hosted model may spend at most **5.00 USD per UTC day** on agent work (`PLATFORM_HOSTED_MODEL_DAILY_COST_USD`, never above `SPECS_AGENT_ORG_DAILY_COST_USD`), refused with the existing `quota_exceeded` / `specs.agent.daily_cost`. The plan's `ai.cost_estimate_microusd.monthly` caps the month once plans have prices (no limit on the default plan until then).
- **Off until prices exist:** the rollout flag `specs.hosted_model` is off by default; with no key configured (`PLATFORM_HOSTED_MODEL_API_KEY` unset) nothing changes at all.
- **Terms review:** before the flag is turned on for any organisation, the owner (or the reviewer the owner names) completes the Anthropic row of `docs/cloud-providers.md` for a platform key used on behalf of customers: Commercial Terms, usage policy, data retention, and that customers' content is sent to Anthropic as Nexgile's subprocessor (OPS-14's subprocessors page).

## Decision

Accepted as recommended by the owner on 2026-12-18 in ACC-5 (#636): "build it now, with Anthropic as the provider (an API key Nexgile holds in the platform's secret store), switched off for every organisation until the owner sets prices." The models and caps above are the defaults chosen with it.

## Consequences

- **Key.** `PLATFORM_HOSTED_MODEL_API_KEY` (or `_FILE`) is a platform secret of platform-api only (Fly.io secrets in staging, the secret manager elsewhere; `docs/cloud/secrets-and-keys.md`). It is never stored in an organisation's rows, never in `PLATFORM_SECRET_NAMES` (which every runner's engine receives), and never in an answer to a person, a log line or an audit row.
- **Delivery.** Only a Specs agent workspace (`workspaces.kind = 'specs_agent'`) of an organisation that uses the hosted model gets it, as one more connection of PLT-15's `ai-settings` answer, slug `org-platform-default` in the workspace (organisations cannot take the slug `platform-default`). It is not the workspace's default: the dispatcher and Ask the agent name it in their runner requests. Agent processes hold a key proxy token, never the key (RUN-20).
- **When it is used.** An organisation uses the hosted model when the key is set, the flag is on for it, its owner has not turned it off (Settings > AI, "Nexgile's model"), and its AI policy names no default shared connection. Its own default connection always wins. ACC-2's readiness answers ready on it; turning it off brings the setup card back.
- **Metering.** Turns on it are `connectionKind: platform`, so tokens and cost are recorded per organisation, model, workspace and person through PLT-11, and the monthly plan limit applies.
- **Bad:** Nexgile carries the provider's bill and its outages for these organisations; a key that leaks would be billed to Nexgile until it is revoked.

## Issues this unblocks

ACC-5 (#636). Prices and plans (a later story, with the billing ADR that supersedes ADR 0009's `none`).

## Until accepted

The hosted model off for every organisation until prices exist: the flag `specs.hosted_model` stays off, so it runs only in tests and in organisations an operator turns it on for after the terms review.

## How to revisit

When the owner sets prices: turn `specs.hosted_model` into a plan feature or remove it, give the default plan a monthly `ai.cost_estimate_microusd.monthly`, and review the daily cap against real use. A change of provider, of the default model's price, or a terms review that fails gets a new ADR that supersedes this one.
