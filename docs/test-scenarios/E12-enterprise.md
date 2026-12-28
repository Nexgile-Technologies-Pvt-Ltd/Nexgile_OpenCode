# E12. Enterprise

Test scenarios for issues #79 to #82. See [README.md](README.md) for how to run them and what each result means.

## #79 [E12-1] MDM / Group Policy managed settings

**Audit result:** ✅ Pass (Linux) / 🖐 Manual. A real MDM profile / Group Policy is a Sweety TODO.

**Acceptance criteria**

- Managed settings can be set by MDM on macOS and by Group Policy on Windows (CW-71).
- Supported keys: default permission mode, model allow-list, MCP allow-list, team steering (KR-95) and update channel. Added since: whether the app updates itself, and whether Bypass permissions may be used.
- Managed settings take precedence over user settings (KR-133: enterprise managed settings and model allow-lists).
- Every checklist row listed above (CW-71, KR-95, KR-133) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 79.1 | A policy wins over user settings and is shown as locked | Locked controls | e2e managed-settings › the policy wins… |
| 79.2 | Corner: a broken policy value | Reported; the rest applies | e2e managed-settings › a broken policy value… |
| 79.3 | Corner: no policy | Nothing managed | e2e managed-settings › without a policy nothing is managed |
| 79.4 | MCP server outside the allow-list | Marked blocked, never started | e2e managed-settings › a server outside the allow-list… |
| 79.5 | Real MDM profile (macOS) and Group Policy (Windows) | Applied | Manual: reading of plist/registry is unit-tested with fakes (managed-settings.test.ts); a real profile is a Sweety TODO |
| 79.6 | The organization installs new versions itself (`appUpdates: off`) | The app asks for no version, offers none, downloads none and installs none, also when asked; About says who installs them | e2e updates › an organization that installs the versions itself… |
| 79.7 | Corner: that policy arrives after an update was downloaded | The update is taken back | e2e updates › an update that was ready is taken back… |
| 79.8 | Bypass permissions are forbidden (`allowBypassPermissions: false`) | No picker has the level, an open or saved chat goes on in Auto, asking for it directly is refused; in the cloud the same from the organisation's AI page | e2e managed-settings › Bypass permissions can be forbidden…; web e2e org-ai-settings |

**End-to-end tests (real app)**

- the policy wins over the user's settings and is shown as locked (`e2e/managed-settings.e2e.ts`)
- a broken policy value is reported and the rest still applies (`e2e/managed-settings.e2e.ts`)
- without a policy nothing is managed (`e2e/managed-settings.e2e.ts`)
- a server outside the allow-list is marked blocked and never started (`e2e/managed-settings.e2e.ts`)
- Bypass permissions can be forbidden: a chat that ran with it goes on in Auto, and nobody can choose it (`e2e/managed-settings.e2e.ts`)
- an organization that installs the versions itself: the app asks for nothing, offers nothing and installs nothing (`e2e/updates.e2e.ts`)
- an update that was ready is taken back when the organization takes over the versions (`e2e/updates.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/managed-settings/__tests__/managed-settings.test.ts` (18 tests): reads every supported key, in any case; maps canonical and legacy permission mode names; reports bad values and keeps the good ones; accepts a JSON array written as a string (MDM tools with string fields only); names team steering from objects, registry value names or defaults; rejects a policy that is not an object; matches model globs without regard to case, with and without the pi/ prefix; treats regex characters in patterns literally; matches MCP servers by name, URL or command; parses strings, escapes, wrapped hex(7) and list subkeys; keeps non-ASCII text (reg export writes UTF-16); reads HKLM before HKCU through reg.exe, and treats a missing key as no policy; reports a registry read failure; reads the device and user plists with plutil; device wins key by key; reports a plist plutil cannot convert; reads /etc/nexgile/managed-settings.json; the extra file only fills unset keys; reports invalid JSON and a missing extra file; is inactive with no policy anywhere
- `packages/shared/src/managed-settings/__tests__/permission-policy.test.ts` (7 tests), `packages/server-core/src/sessions/permission-policy.test.ts` (3 tests): Bypass permissions forbidden gives Auto to whoever asks for it, and moves the open chats that run with it
- `apps/electron/src/main/__tests__/update-policy.isolated.ts` (6 tests): with `appUpdates` off no check, download, install or offer of a version
- `packages/shared/src/managed-settings/__tests__/enforcement.test.ts` (16 tests): uses the mini model, else the default, with no allow-list; never returns a model the organization does not allow; falls back to the session model when only that one is allowed; picks the default model when allowed, else the first allowed one; routes only between allowed models; uses an allowed model when the default is not allowed; routes nowhere when nothing is allowed; builds the identity from the source config; skips MCP servers outside the allow-list and reports them; builds every MCP server without an allow-list; loads inline documents and folders, first name wins; lists team files first and overrides workspace and global files with the same name; finds a team file by scope and refuses to change it; expands ~, $VAR and %VAR% in configured paths; uses latest/ on stable and beta/ on beta; locks the channel to the managed value

## #80 [E12-2] OpenTelemetry export of agent activity

**Audit result:** ✅ Pass (Linux)

**Acceptance criteria**

- Agent activity can be exported with OpenTelemetry over OTLP, HTTP/JSON or protobuf (CW-72). Today there is only Sentry crash reporting, controlled by an env var.
- Capture of prompt and response content is off by default.
- Every checklist row listed above (CW-72) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 80.1 | Export agent activity over OTLP/protobuf without prompt content | Collector receives logs, traces, metrics; no content | e2e enterprise › exports agent activity… (CW-72) |
| 80.2 | Content capture on, OTLP/JSON | Content exported, truncated | e2e enterprise › exports prompt content over OTLP/JSON… (CW-72) |
| 80.3 | Corner: collector down, 4xx, retryable 5xx, queue full | Retries 5xx, drops 4xx with an error, survives network errors, bounded queue | unit otlp.test.ts › retries retryable statuses… / does not retry a 400… / survives a network error / bounds the queue |
| 80.4 | Corner: a header with a curly quote, an emoji or a letter of another alphabet, or a name with a space (#1803) | Save refuses it and names the line and the place; the same for a custom header of an endpoint, a key of a decision model and a header value of the MCP store | unit otel-lines.test.ts, provider-options.test.ts, resolve.test.ts, mcp-install.test.ts › refuses a header value that no request can carry… |

**End-to-end tests (real app)**

- exports agent activity to an OpenTelemetry collector over OTLP/protobuf without prompt content (CW-72) (`e2e/enterprise.e2e.ts`)
- in a cloud workspace, a collector on another port than 80 and 443 (its usual one is 4318) is refused with the port as the reason, not the list of allowed hosts (#1792) (`otel-error-text.test.ts`, `network-refusal.test.ts`)
- exports prompt content over OTLP/JSON only when content capture is turned on (CW-72) (`e2e/enterprise.e2e.ts`)

**Unit and integration tests**

- `packages/server-core/src/telemetry/__tests__/agent-activity-telemetry.test.ts` (9 tests): does nothing when export is off; exports events, a trace per turn with tool spans, and metrics; never exports prompt, response or tool content unless content capture is on; exports content when content capture is on, truncated; reports API errors and marks the turn as failed; closes a turn that a new message supersedes, with its open tool calls; adds identity attributes to every event; builds the context from a managed session; sends a test event on demand
- `packages/shared/src/telemetry/otlp/__tests__/otlp.test.ts` (19 tests): encodes logs that decode with the opentelemetry-proto schema; encodes negative integers as two's complement int64; encodes spans with parent, kind, times and status; encodes delta monotonic sums; uses hex ids, string 64-bit integers and typed AnyValues; encodes spans and metrics; parses OTEL header lists with URL-encoded values; validates endpoints; is off by default and content capture is off by default; stays off when enabled without a valid endpoint; lets the environment override saved settings; normalizes saved settings; batches logs, spans and metrics into one request per signal with headers and content type; sends JSON when configured; retries retryable statuses, then succeeds; does not retry a 400 and records the error and the dropped records; survives a network error; bounds the queue; stops accepting records after shutdown

## #81 [E12-3] Audit export of sessions and tool calls

**Audit result:** ✅ Pass (Linux). Linux e2e passes; the Windows UI-audit item for this issue is being fixed in the thread "Fix the 13 UI gap candidates"

**Acceptance criteria**

- Sessions and tool calls can be exported as an audit record (CW-73). Today sessions are stored as JSONL on disk and automation history is logged, but there is no audit export.
- Every checklist row listed above (CW-73) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 81.1 | Export sessions and tool calls as a verifiable audit record | Hash-chained JSONL + .sha256; CSV option | e2e enterprise › exports sessions and tool calls… (CW-73) (Windows result owned by the "Fix the 13 UI gap candidates" thread) |
| 81.2 | Corner: an edited, removed or truncated record | Verification detects it | unit audit-export.test.ts › detects an edited, removed or truncated record |
| 81.3 | Corner: secrets in tool input; CSV formula injection | Always redacted; formulas neutralised | unit audit-export.test.ts › leaves out content unless asked, and always redacts secrets / … formula injection neutralized |

**End-to-end tests (real app)**

- exports sessions and tool calls as a verifiable audit record, and detects tampering (CW-73) (`e2e/enterprise.e2e.ts`)

**Unit and integration tests**

- `packages/shared/src/audit/__tests__/audit-export.test.ts` (7 tests): records sessions, messages, tool calls, automation runs and privileged actions with a header and footer; leaves out content unless asked, and always redacts secrets; filters by time range, workspace and archive state; describes the export in the header; writes a hash-chained JSONL file that verifies, and a .sha256 file; detects an edited, removed or truncated record; writes CSV with one row per record and formula injection neutralized

## #82 [E12-5] Optional Nexgile account sign-in for licensing

**Audit result:** ✅ Pass (fake service) / 🖐 Manual. No real Nexgile account service exists yet.

**Acceptance criteria**

- Users can sign in with a Nexgile account, used for licensing only (KR-04).
- Model access keeps working through the user's own providers (API keys or OAuth).
- Every checklist row listed above (KR-04) shows ✅ in an end-to-end test on macOS, Windows and Linux (report section 8, "Done when").
- Tests added for the new behaviour; `bun run typecheck:all` and the existing test suite pass.

**Scenarios and corner cases**

| ID | Scenario | Expected result | Test |
|---|---|---|---|
| 82.1 | Sign in to a Nexgile account for licensing only; models keep using the user's provider | License shown; model traffic unchanged | e2e enterprise › signs in to a Nexgile account… (KR-04) (fake account service) |
| 82.2 | Corner: state mismatch, cancelled or timed-out browser sign-in | Rejected / cancelled cleanly | unit account-service.test.ts › rejects a callback whose state does not match / can be canceled… / times out… |
| 82.3 | Corner: account server unreachable; refresh token revoked; license expired | Saved license kept; asks to sign in again; shown as expired | unit account-service.test.ts (22 tests) |
| 82.4 | Against the real Nexgile account service | Works | Not verifiable: no real account service exists yet (Sweety TODO, docs/nexgile-account.md) |

**End-to-end tests (real app)**

- signs in to a Nexgile account for licensing only; models keep using the own provider (KR-04) (`e2e/enterprise.e2e.ts`)

**Unit and integration tests**

- `packages/server-core/src/account/__tests__/account-service.test.ts` (22 tests): signs in through the browser with PKCE and a loopback redirect, and reads the license; reads the license from the ID token when there is no license endpoint; reports no license when the server has none; treats "access denied" in the browser as a canceled sign-in; rejects a callback whose state does not match; can be canceled while the browser is open; times out when the browser never comes back; startSignIn returns once the browser is open and finishes in the background; startSignIn returns the error when the account server cannot be reached; refreshes an expired access token and reads the new license; renews and retries once when the license endpoint rejects the access token; asks to sign in again when the refresh token is no longer accepted; keeps the saved license when the account server is unreachable; reports an expired license as expired; is restored on the next start, and ignored for another account server; is signed out when the token was removed from the credential store; signs out: revokes the tokens and deletes them and the saved profile; signs out offline too; rejects an ID token not signed by the issuer, or with another nonce; requires https except on this machine, and a matching issuer in discovery; resolves the account server from the environment; parses licenses and profiles
