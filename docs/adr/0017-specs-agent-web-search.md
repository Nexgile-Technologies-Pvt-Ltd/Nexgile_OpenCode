# 0017. The Specs agent searches the web with its workspace's browser

- Status: Accepted
- Date: 2026-12-19
- Decision: D17
- Decided by: Aryan (owner, acting as security owner)
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/656#issuecomment-7856503872 (with the two comments before it, 7856464475 and 7856477045)

## Context

ADR 0012 keeps the cloud agent's browser on RUN-09's per-workspace allow-list (option (a)) until a security owner
approves (b) or (c) on #378 with OPS-05's threat-model rows, each with a control and a test. AGT-8 (#656) asks that the
Ask the agent chat research the web (standards, regulations, documentation) and cite what it read.

What the code had: the gateway's `browse` listener (RUN-06, `apps/cloud-runner/src/egress-gateway.ts`) that lets
public hosts on ports 80 and 443 through with a per-runner secret and refuses private, link-local and metadata
addresses after DNS; the chat's turns run on the project's agent workspace (`kind = 'specs_agent'`); answers cite
`doc`, `kb`, `code`, `item` and `file` markers (`packages/shared/src/specs/agent-chat-prompt.ts`).

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| (a) A search API with a key, its host on the allow-list | A provider account and key per deployment | Stable results, no captcha | A key to keep; pages still need a browser |
| (b) The agent workspace's browser opens a results page and the pages it chooses | A browser of the runner's own, platform-side checks | No key; the same checks as ADR 0012 | The engine may block it; page text steers the agent |
| (c) No web: the person pastes what they found | Nothing | Nothing new | The agent cannot research |

## Recommendation

Option (b), for the Specs agent only, on by default, with the controls below.

## Decision

D17 is option (c) of D12 ([ADR 0012](0012-agent-browser-egress.md)), for the Specs agent only.

The owner's words of 18 December 2026 (#656): "The Specs agent uses the browser of its agent workspace. It opens a
search engine's results page, reads the results, and opens the pages it chooses. No search key is needed. The results
page is a setting of the platform. Use DuckDuckGo's HTML results page by default, and keep it replaceable. It is on by
default. An organisation's owner or admin can turn it off. The setting is audited (PLT-10). The search engine's host
and the pages opened go through ADR 0012's address checks: private, link-local and metadata addresses are refused.
Page text is untrusted data. Answers cite the title and address of each page used (the `web` citation kind). A
results page that shows a captcha, blocks the browser or answers an error ends the search with 'I could not search
the web just now'. The agent never tries to get around a block. Tests use a fake search page served by the test
stack, never a real search engine. Coding workspaces are unchanged."

## How it is built

- **Tools** `search_web` and `read_web_page` (`apps/platform-api/src/mcp/tools/web.ts`), listed only for a person's
  Ask the agent turn (`chatOnly`); an automation's run is refused (`apps/platform-api/src/mcp/agent-turn.ts`).
- **Where pages open**: platform-api calls `specs:agentWebOpen` on the project's agent workspace
  (`packages/server-core/src/handlers/rpc/spec-agent-web.ts`); the runner opens it in a Chromium of its own
  (`apps/cloud-runner/src/web-reader.ts`), never the coding agent's browser, through its own proxy whose only way out is
  the gateway's `browse` listener with a secret made for that workspace (`apps/platform-api/src/modules/runners/env.ts`).
- **Switches**: the kill switch `specs.agent_web_search` and the organisation setting
  `/api/v1/orgs/:orgId/settings/specs-web-search` (owners and admins; audit `org.specs_web_search_changed`).
- **The results page**: `SPECS_WEB_SEARCH_URL` (https, `{query}` once in its query string), DuckDuckGo's HTML page by
  default.

## Threat model (OPS-05)

| Risk | Control | Test |
|---|---|---|
| Exfiltration through prompt injection: a page tells the agent to send the project's text out | The agent never builds an address: `read_web_page` opens only a listed result, a link of a page read in the same answer (kept as hashes) or an address the person wrote; queries are told to hold general words only; every result and page is inside `<untrusted_web_results>` / `<untrusted_web_page>` with closing tags made harmless; the tools act as the person and write nothing | `web.integration.ts` (any other address refused before the runner is asked; the page's closing tag), `agent-web.test.ts` (the prompt's rules) |
| SSRF: metadata, private ranges, the runner's own ports, redirects, DNS rebinding | The runner refuses before opening (`runnerSideRefusal`: scheme, ports 80 and 443, literal private and metadata addresses), the gateway checks each connection after DNS, and every redirect hop goes through both | `web-reader.integration.test.ts` (metadata, private, a redirect to metadata, the gateway's refusal) |
| Abuse from our addresses | 8 searches and 20 pages an answer, 3 pages open at once on a runner, a 12 s limit a page; the person's own chat turns only | `web.integration.ts` (limits), `web-reader.integration.test.ts` (a fourth page at once is busy) |
| Getting around a block | A captcha, a 403, 429 or 5xx, or an error ends with "I could not search the web just now" and the instruction to stop; the tool never retries | `web.integration.ts`, `agent-web.test.ts`, `web-reader.integration.test.ts` (captcha, 403) |
| Credentials and cookies | A new browser context per page, no saved sign-in, service workers blocked, downloads refused | `web-reader.integration.test.ts` (no cookie from one page in the next) |
| Downloads and large pages | No download; only HTML and text; 60,000 characters a page; images, media and fonts not loaded | `web-reader.integration.test.ts` (a file, an image, a long page) |
| A forged citation | `[web:…]` kept only for a page the same answer listed or read; the link opens in a new tab with `rel="noopener noreferrer nofollow"` | `web.integration.ts`, `answer.test.ts` |
| Logs and audit | The query, addresses and page text are never logged or audited; the runner logs the host only | `web.integration.ts` (no query or page text in logs or audit) |
| Legal and cost | One results page an answer search, no bulk fetch; owners and admins can turn it off; the kill switch | the limits above |

## Consequences

- On Fly.io the runners' and gateways' network policies need port 3129 (`infra/fly/staging/runners/*.json`), applied
  as `docs/cloud/fly.md` says. Without it, web search answers "I could not search the web just now".
- On Kubernetes the runner-hosts module's admission policy and NetworkPolicies pin the gateway port, so the workspace's
  policy stays as it was (`egressPolicyManifest`) and web search answers that it could not search there, until that
  module opens the browse port. Production is not on Kubernetes yet.
- Coding workspaces keep `NEXGILE_EGRESS_BROWSE_MODE=allowlist`; their browser is unchanged.

## Issues this unblocks

AGT-8 (#656).

## Until accepted

The Specs agent's browser stays on RUN-09's per-workspace allow-list (ADR 0012's option (a)), so Ask the agent does not search the web. Not applicable now: accepted on 2026-12-19.

## How to revisit

After OPS-15's penetration test, if the engine blocks the platform's addresses often, or before adding a search API
with a key (a second way in, the owner's words). A change is a new ADR that supersedes this one.
