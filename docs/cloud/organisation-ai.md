# Organisation AI settings

An organisation's owners and admins can add the company's AI keys once and share them with the organisation's cloud
workspaces, and set the rules every cloud workspace follows: which models may be used, which MCP servers may start,
the permissions new sessions start with, and whether members may add their own AI connections. This page is for
those admins, and for whoever runs the platform. The issue is WEB-17 (#459); a workspace's own connections are
[ai-connections.md](ai-connections.md) (WEB-06), and which providers work in the cloud is
[`docs/cloud-providers.md`](../cloud-providers.md) (RUN-11).

## Who can do what

The organisation role decides ([organisations-and-roles.md](organisations-and-roles.md)).

| | Viewer | Editor | Admin | Owner |
|---|---|---|---|---|
| See the shared connections (name, provider, models, workspaces) and the policies | yes | yes | yes | yes |
| See the last four characters of a shared key | | | yes | yes |
| Add, change, replace the key of or delete a shared connection (`secret.org.manage`) | | | yes | yes |
| Change the policies (`org.update`) | | | yes | yes |

Nobody sees a key again once it is saved: no answer carries it, only its last four characters for owners and admins.
A write the role does not allow answers 403 `forbidden`; another organisation's people get 404 for every route.

## Shared connections

A shared connection is an API key with a provider preset, an optional base URL, the models it offers and a default
model. Its **slug** (lower-case letters, digits and `-`, at most 40 characters, set once) names it in the workspaces:
a workspace lists it as `org-<slug>`, a prefix a workspace's own connections cannot use.

**Workspaces.** A connection is for **all workspaces** of the organisation, or for **chosen workspaces** (at least one,
at most 500, each a workspace of the organisation that is not being deleted). A workspace that is deleted leaves the
lists it was in.

**Which providers can be shared.** The cloud's own rules (RUN-11's `providerAvailability({ host: 'cloud' })` and
`checkCloudEndpointUrl`), plus three of WEB-17's, all in `@nexgile/shared/config/org-ai-connections` so the page and
the API refuse with the same reasons:

| Refused | Reason key |
|---|---|
| A subscription sign-in (Claude, ChatGPT, Copilot): it is personal | `web.settings.ai.notShareable` |
| Vertex AI, Amazon Bedrock, Microsoft Foundry: they need more than a key, an address and models | `web.settings.ai.notShareable` |
| A provider the cloud does not offer (Qwen Code's local credential file, an unknown preset) | RUN-11's key (`cloud.ai.localCredentialFile`, `cloud.ai.unknownProvider`) |
| A provider type that is not the preset's (Anthropic is `anthropic`; a custom endpoint `pi_compat` or `anthropic`; Manifest, OpenCode Go and a catalog provider reached as OpenAI-compatible `pi_compat`; every other preset `pi`) | `web.settings.ai.providerTypeMismatch` |
| OpenAI-compatible, LiteLLM or LM Studio without a base URL | `cloud.ai.localAddress` |
| A base URL that is not `https`, local, private, link-local (the metadata address), or holds a user name, a query or a fragment | `cloud.ai.url.notHttps`, `cloud.ai.url.localAddress`, `cloud.ai.url.privateAddress`, `cloud.ai.url.invalid` |
| No model listed where the provider brings no list of its own: a custom endpoint, an OpenAI-compatible one (`pi_compat`), Manifest, OpenCode Go, a catalog provider, Anthropic at another address | `web.settings.ai.modelRequired` |
| A default model that is not one of the listed models | `web.settings.ai.defaultModelNotListed` |

In development and test only, the local stack's fake model (`127.0.0.1:4120`, `host.docker.internal:4120`) passes the
address check, as RUN-11's runner and the web app's development builds let it.

Whether a provider's terms allow an organisation's key to be used by its members is RUN-11's terms review (the
"Organisation key" column of `docs/cloud-providers.md`); every row there is still pending review, so no preset is
refused for it yet.

**The key** is 8 to 4,096 printable characters without spaces. platform-api encrypts it with the organisation's key
(PLT-09's `encryptForOrg`, label `org-ai-connection`, bound to the connection's id) and stores only that and its last
four characters. It is decrypted only for the runner of a workspace in the connection's scope, for one answer. **Replace
key** stores a new one; the old one is gone at once.

**Deleting** a connection removes it from every workspace at their next fetch; sessions running on it stop working at
their next call. When it was the policy's default connection, the default is cleared.

## Policies

| Policy | Values | In a workspace |
|---|---|---|
| Allowed models | not managed, or up to 100 globs (`*` any characters) of up to 200 characters; empty: none | the model pickers list only matching models; the engine refuses others |
| Allowed MCP servers | not managed, or up to 100 globs on the server's name, `url:` or `command:`; empty: none | the engine starts only matching servers |
| Default permissions | not managed, or one of the engine's permission levels (`safe`, `ask`, `accept-edits`, `guarded`, `allow-all`) | new sessions start with them |
| Members may add their own AI connections | yes (default) or no | with no, nobody adds a connection in a workspace (set up, save of a new one, duplicate: "Your organisation only allows its shared AI connections."); the workspace's existing ones stay and can still be changed or deleted |
| Default shared connection | none, or a shared connection's slug | a workspace whose default is unset, gone or a shared connection uses it; a workspace's own default stays |

The first three reach a workspace as its managed settings (Settings > Enterprise), the way an organisation's policies
reach a desktop computer. A list given twice keeps one of each entry.

## Two admins at once

Every connection and the policy carry a `version`. A change sends the version the page read (`expectedVersion`; 0 for a
policy never saved); when someone else changed it meanwhile, the answer is 409 `conflict` with
`details: { reason: 'version_conflict', currentVersion }` and nothing is changed, so nobody overwrites another's
change without seeing it. Saving the same values again changes nothing and writes no audit row.

## The AI page

Every member of the organisation finds it in the organisation's settings, **AI** (`/o/<slug>/settings/ai`; the web
app's `apps/web/src/settings/AiSettingsOrgPage.tsx`). Owners and admins change it; everyone else sees it read only,
without the ends of the keys.

- **Shared connections**: a table with each connection's name and workspace slug (`org-<slug>`), provider, models,
  workspaces ("All workspaces" or how many were chosen), the key as `••••` and its last four characters (owners and
  admins), the last error a workspace reported (owners and admins; see [When a shared connection
  fails](#when-a-shared-connection-fails)), and when it was last changed. **Add connection** opens a dialog with the name (the slug is made from it and
  shown), the provider (the presets the cloud can share first; the others under "Cannot be shared" with the reason
  when picked), the API for a custom endpoint (OpenAI-compatible or Anthropic), the base URL, the models (one a line,
  with the preset's known models a click away), the default model, the API key (a password field, emptied when the
  dialog closes) and the workspaces. **Edit** changes everything but the slug and the key; **Replace key** stores a new
  key; **Delete** waits until the connection's name is typed. At 50 connections Add connection is disabled with the
  limit's words.
- **Policies**: each allowed list is off (not managed) or a list, one glob a line, with how many entries it holds and
  a warning when it is empty (nothing allowed); "Test a model id" says whether the allowed-models list lets a model id
  through (`isModelAllowed`, as the engine checks it). Then the default permissions, "Members may add their own AI
  connections in their workspaces" and the default shared connection. Save says the change applies to running
  workspaces within a minute.
- **Checks in the browser**: the dialog and the policy form refuse what the API would refuse with the same reason
  keys (the shared rules above, the key's length and characters, 100 globs of 200 characters) before sending anything.
  A field the server still refuses shows the server's reason under it.
- **Two admins at once**: when the answer is 409 `version_conflict`, the dialog or the policy form says "Someone else
  changed these settings. Reload to see their change; your edits are kept below." with **Reload**, which shows the
  stored values; the edits stay until then.

## In a workspace

In a cloud workspace's Settings > AI a shared connection carries the label **Organisation**; its menu offers Set as
default and Validate Connection, never Rename, Edit, Model settings, Duplicate or Delete (the runner refuses those
anyway). The list follows a change without a reload: the runner tells the open tabs as soon as it stored one. When the
policy turns off members' own connections, a change the runner refuses shows the organisation's words ("Your
organisation only allows its shared AI connections.", "This connection is managed by your organisation.") instead of
WEB-06's owner note.

Settings > Enterprise shows the managed policies with "Set by your organisation in Nexgile Cloud" in place of the
policy file's location (`cloud.enterprise.source`), and its words name the organisation where the desktop's name MDM,
Group Policy or a policy file (`cloud.enterprise.description`, `managedDescription`, `noneDesc`). A change shows on an
open page at the runner's next heartbeat, as the connections do. The web host offers that page whenever the runner
answers `managedSettings:get`; its OpenTelemetry section shows while the runner offers it, and the desktop's audit
record export does not (the organisation's audit log replaces it).

### In Specs' Ask the agent

A chat of Ask the agent answers on the default connection unless its person chose one of the models the shared
connections offer the project's agent, within Allowed models (AGT-7,
[Choosing the model](../specs/ask-the-agent.md#choosing-the-model)). A change of the connections or of Allowed models
applies at the chats' next answers: a chat whose model is no longer offered answers on the default and says so.

## When a shared connection fails

A chat on a shared connection can fail because of the connection: the provider refuses the key, the account has a
billing problem, the rate limit is reached, the model is not found or does not support tools, the provider's data
policy refuses the request, or the provider is down or out of reach. The person in the chat sees the error as before.
So that an admin sees why without opening the workspace, the AI page's **Last error** column shows, for owners and
admins, the newest such error a workspace reported for each connection: what went wrong in words (for a refused key,
"The provider refused the key. Replace the key."), in which workspace ("a deleted workspace" when it is gone since) and
when; "None reported" otherwise. Below 768 px it shows under the connection's name.

- **What is reported.** The runner reports a `typed_error` of a chat whose connection (or, without one, the workspace's
  default) is an `org-` one, when its code is one of `AI_CONNECTION_ERROR_CODES` (`invalid_api_key`,
  `invalid_credentials`, `expired_oauth_token`, `token_expired`, `billing_error`, `rate_limited`, `invalid_model`,
  `model_no_tool_support`, `data_policy_error`, `service_error`, `service_unavailable`, `provider_error`,
  `network_error`, `proxy_error`). It sends `runner.warning` with `code: 'org_ai_connection_error'`, the connection's
  slug, the error code and the AI settings version it applied, through the events outbox
  ([runner-control-channel.md](runner-control-channel.md)): the code only, never the error's text, which can quote the
  provider's answer. At most one report per connection and code every 10 minutes from a runner (a refused key fails
  every chat).
- **What the platform keeps.** The event is kept as every runner event is (30 days). Its sink stores the code, the time
  and the workspace on the connection when the workspace is in the connection's scope and the report is about the
  connection as it is now: a report made with settings older than the connection's last change of key, provider,
  address or models does not count. A later report replaces an earlier one, never the other way round; a runner's clock
  ahead of the platform's is taken as the platform's now.
- **What clears it.** Replace key, or an edit of the preset, provider type, base URL, models or default model. A
  rename, a change of the workspaces or of the policy keeps it.
- **Who sees it.** `lastError` (`{ code, at, workspaceId, workspaceName }`) is in the connection for owners and admins,
  null for editors and viewers, whose page has no such column.

## Limits

| Limit | Value | Answer |
|---|---|---|
| Shared connections an organisation | 50 | 402 `quota_exceeded` with `details.limit: 'ai_connections_per_org'` |
| Entries of an allowed-models or allowed-MCP-servers list | 100, each at most 200 characters | 400 `validation_failed` |
| Models of a connection | 100 | 400 `validation_failed` |
| Chosen workspaces of a connection | 500 | 400 `validation_failed` |
| Reads a person | 120 a minute | 429 `rate_limited` |
| Writes a person | 30 a minute | 429 `rate_limited` |
| The runner's fetches | 120 an hour a runner instance | 429 `rate_limited` |

[limits.md](limits.md) lists them with every other limit.

## The API

| Route | Action | |
|---|---|---|
| `GET /api/v1/orgs/:orgId/ai-connections` | `org.read` | `{ items, limit }`; `keyLast4` and `lastError` are null for editors and viewers |
| `POST /api/v1/orgs/:orgId/ai-connections` | `secret.org.manage` | `{ slug, name, presetId, providerType, baseUrl?, models?, defaultModel?, apiKey, workspaceScope, workspaceIds? }` → 201; `Idempotency-Key` refused (the body holds a key); a taken slug 409 `details.reason: 'slug_taken'` |
| `PATCH /api/v1/orgs/:orgId/ai-connections/:connectionId` | `secret.org.manage` | `expectedVersion` and any field but the slug and the key; `null` clears `baseUrl` or `defaultModel` |
| `PUT /api/v1/orgs/:orgId/ai-connections/:connectionId/key` | `secret.org.manage` | `{ apiKey }` |
| `DELETE /api/v1/orgs/:orgId/ai-connections/:connectionId` | `secret.org.manage` | 204 |
| `GET /api/v1/orgs/:orgId/ai-policy` | `org.read` | `{ policy }`, version 0 and `updatedAt: null` before the first save |
| `PUT /api/v1/orgs/:orgId/ai-policy` | `org.update` | `{ expectedVersion, allowedModels, allowedMcpServers, defaultPermissionMode, allowWorkspaceConnections, defaultConnectionSlug }`, all of them (`null`: not managed) |

Every answer is `Cache-Control: no-store`. A refusal of the rules above is 400 `validation_failed` with one
`{ path, message }` per problem, `message` being the reason key. Schemas: `@nexgile/platform-client`
`schemas/ai-settings.ts`; the code: `apps/platform-api/src/modules/ai-settings/`.

## The runner's side

Every change to a shared connection or the policy raises the organisation's AI settings version
(`org_ai_settings.version`). A runner's heartbeat answer carries it as `aiSettingsVersion` (0 before the organisation's
first change), and the runner fetches `GET /internal/v1/runner/ai-settings` again when it differs from the version it
applied ([runner-control-channel.md](runner-control-channel.md)). The answer, for the workspace of the runner's
credential only:

```json
{
  "version": 7,
  "connections": [{ "slug": "org-acme-openai", "name": "Acme OpenAI", "providerType": "pi", "presetId": "openai", "models": ["gpt-4.1"], "defaultModel": "gpt-4.1", "apiKey": "…" }],
  "policy": { "allowedModels": ["gpt-4.1*"], "allowWorkspaceConnections": false, "defaultConnectionSlug": "org-acme-openai" }
}
```

- `connections`: the shared connections whose scope includes the workspace, each with its key decrypted for this
  answer. A key that fails to decrypt fails the whole answer (503), never a partial list.
- `policy`: only the policies the organisation manages (a key left out is not managed); `defaultConnectionSlug` only
  when that connection is in this answer.
- The answer is `no-store`, never cached by platform-api and never logged: the log line `org_ai_settings_delivered`
  has the organisation, workspace, runner instance, `settings_version` and the number of connections.
- `ai_connection.delivered` (the connection ids, at most 50, and their count; never a key) is written once per runner
  instance and version that hands out at least one key.

**What the runner does with it** (`apps/cloud-runner/src/providers/org-ai-settings.ts`; the runner's README has the
details):

- At start, before the runner reports ready, and at each new version: each shared connection is added or replaced in
  the workspace as the setup screen saves its preset, its key stored in RUN-04's encrypted `credentials.enc` when it
  changed; an `org-` connection no longer listed is removed with its key, even the workspace's only one (the workspace
  then shows "Add an AI connection"). The managed policies go to a file only the runner can write
  (`/run/nexgile/managed-settings.json`, mode 0600), the engine's only source of managed settings, and open tabs get
  `managedSettings:changed` at once.
- In the workspace, a shared connection cannot be changed, set up again, duplicated or deleted ("This connection is
  managed by your organisation."), and its key reads back masked, like every key.
- When the platform cannot be reached, the runner keeps what it applied last (kept across a restart, without the keys,
  in `org-ai-settings.json` in its config folder) and tries again after 1 s, doubling to 60 s. A runner that never
  fetched starts with no shared connection and sends `runner.warning` (`org_ai_settings_unavailable`) once.
- A change reaches a running workspace at its next heartbeat (every 30 s), so within a minute. A new chat uses a new
  key at once; a chat whose agent process is already running keeps the key it started with until that process
  restarts, as when an owner replaces a key in Settings > AI.
- A chat on a shared connection that fails because of the connection is reported to the platform as
  `runner.warning` `org_ai_connection_error` (`apps/cloud-runner/src/providers/org-ai-connection-errors.ts`; see [When
  a shared connection fails](#when-a-shared-connection-fails)).

## Audit

| Action | Details |
|---|---|
| `ai_connection.created` | slug, preset, provider type, scope, number of workspaces and models |
| `ai_connection.updated` | slug, the fields that changed, scope, number of workspaces |
| `ai_connection.key_rotated` | slug |
| `ai_connection.deleted` | slug |
| `ai_connection.delivered` | runner instance, version, connection ids, count (actor: the runner) |
| `ai_policy.updated` | the policies that changed and their new values |

No audit row holds a key. [audit-log.md](audit-log.md) has the catalogue.

## Data

`org_ai_connections` (the key encrypted, its last four characters, the last error a workspace reported: its code,
time and workspace), `org_ai_connection_workspaces`, `org_ai_policies`
and `org_ai_settings` (the version) belong to the organisation: row-level security keeps each organisation's rows its
own, they go when the organisation is deleted, and the organisation's export holds the connections without key data,
their workspaces and the policy ([`docs/privacy/data-inventory.md`](../privacy/data-inventory.md)). The provider sees a
workspace's requests as coming from the organisation's account.

## Observability

`org_ai_settings_deliveries_total{result}` (`ok`, `error`) counts the runner route's answers. Each runner exports
`runner_org_ai_settings_apply_total{result}` (`ok`, `failed`) and the gauge `runner_org_ai_settings_version` (the
version it applied), and logs `org_ai_settings.fetch`, `org_ai_settings.apply`, `org_ai_settings.restore` (versions,
counts and slugs; never a key) and `org_ai_settings.connection_error` (slug, code, whether it was sent).

## Tests

- `packages/shared/src/config/__tests__/org-ai-connections.test.ts`: which presets, provider types, addresses and
  default models can be shared.
- `packages/platform-client/test/ai-settings.test.ts`: the schemas and routes.
- `apps/platform-api/src/modules/ai-settings/__tests__/validate.test.ts`: the API's checks.
- `apps/platform-api/test/ai-settings.integration.ts` (`bun run test:platform`): roles, isolation between
  organisations, the stored key, validation, limits, concurrent edits, the policy, the runner's answer per workspace,
  the heartbeat version, the delivery audit, and the last error a workspace reported (who sees it, scope, order, the
  clock, what clears it).
- `apps/cloud-runner/src/providers/__tests__/org-ai-settings.test.ts`: how each preset is saved, the apply (keys,
  removal, default, policy file, refresh), the retries and the restart; `provider-channels.test.ts`: the workspace's
  refusals; `org-ai-connection-errors.test.ts`: which errors are reported, for which connection, with no text, and how
  often.
- `apps/cloud-runner/test/org-ai-settings.integration.test.ts`: a running runner against the fake platform and the
  fake model (applied before ready, a chat on the shared key, the refusals, a new key, an MCP server outside the
  allowed list not contacted, the platform down, removal, restart, and a provider's 401 reported once with its code and
  no text).
- `apps/web/src/settings/__tests__/ai-settings-org.test.ts`: the page's rules (roles, presets, the checks before
  sending, the bodies, the policy lists, "Test a model id", the words for the server's refusals and for each last error);
  `ai-connection-last-error.test.tsx`: the Last error cell;
  `apps/web/src/host/__tests__/ai-settings-roles.test.tsx`, `ai-error-keys.test.ts` and `create-web-host.test.ts`, and
  app-ui's `cloud-setup.test.ts`: the workspace's Organisation label, read-only menu, refusal words and Enterprise page.
- `apps/web/e2e/org-ai-settings.e2e.ts` (WEB-11 suite): the page as owner, member and two admins, the checks before
  sending and the same bodies by hand, the 51st connection, axe at 1280 and 390 px; with runner containers, a shared
  connection and the policies reaching a running workspace within 60 s and leaving it after a delete, and a provider's
  401 in a chat showing as the last error on the admin page (and cleared by Replace key).
