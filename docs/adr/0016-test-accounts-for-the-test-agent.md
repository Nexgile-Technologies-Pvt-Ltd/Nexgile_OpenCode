# 0016. Test accounts for the test agent in the cloud

- Status: Accepted
- Date: 2026-12-18
- Decision: D16
- Decided by: Aryan (owner), in step 6 of TST-4 on 2026-12-18
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/765

## Context

TST-4 (#765) has the project's agent run a test run's cases in the browser of the project's agent workspace (`kind = 'specs_agent'`) and record each result. Most cases need a sign-in, so the agent needs test accounts, and the agent workspace is one nobody connects to (`workspace.connect` is given to nobody, `apps/platform-api/src/modules/runners/agent-workspace.ts`).

What exists:

- BRW-12's test accounts: a project's `.nexgile/browser.json` names environments and accounts whose values come from `secret:`, `env:`, vaults, `seed` or `generate`. The agent types a fill name and the browser puts the value in; results are scrubbed (`packages/shared/src/config/browser-test-accounts.ts`).
- What the file allows applies only once a person approved exactly that content for that folder (`packages/shared/src/config/browser-project-approval.ts`: the sha256 of the parsed file, kept in the person's config.json). The file arrives with `git pull` and an agent can write it, so an unapproved file must not hand out credentials.
- In a person's own workspace that person approves. In the agent workspace nobody can, so TST-4.1's runner (`packages/server-core/src/handlers/rpc/spec-test-execution.ts`) runs with the file unapproved: its accounts fill nothing.
- ADR 0012 keeps the agent's browser on the runner's allow-list (option (a)). Its fourth risk is "credential and cookie leakage: saved sign-ins and test accounts used on sites the person did not intend". Test accounts in the cloud are where that risk becomes real.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| (a) No test accounts in the agent workspace: cases that need a sign-in end Blocked | Nothing more | No credential ever reaches the agent workspace | Most real cases end Blocked; the feature is of little use |
| (b) The file's accounts apply in the agent workspace without an approval | Nothing more | Accounts work at once | Anyone who can push to the repository (or an agent that edits the file) decides which credentials the cloud browser types, and where |
| (c) A project admin approves the file's content in the project's settings; `secret:` values come from the agent workspace's secret store | The approval (stored per project, bound to the file's digest, again after a change), the runner taking that approval, and a way to set the agent workspace's secrets | Accounts work once a named person approved them; secrets never reach the agent, results, logs or recordings | An admin approves without reading; mitigated by showing what the file allows, sites and accounts, before Approve |

## Recommendation

Option (c): it is what a person's own workspace does, with a project admin standing for the person.

## Decision

Option (c), in the owner's words in step 6 of TST-4 (18 December 2026): "the run passes the chosen environment name; the agent types fill names only. A project admin approves the content of the project's `.nexgile/browser.json` in the project's settings, which stands for the approval a person gives in their own workspace; a changed file needs approving again. The `secret:` values come from the agent workspace's secret store (`workspace.secret.manage`), never reach the agent, the results, logs or recordings, and are scrubbed as BRW-12 does. Until the file is approved, only accounts whose values are not secret (`seed`, `generate`, a plain user name) are offered, and a case that needs another sign-in ends Blocked with that reason."

## Consequences

Built in TST-4.2 (#767):

- `POST /api/v1/orgs/:orgId/test-runs/:runId/agent-run` takes `browserEnvironment`, the environment name (`TEST_AGENT_BROWSER_ENVIRONMENT_PATTERN`), stored on the agent run and given to each turn's prompt (`packages/shared/src/specs/test-execution-prompt.ts`). The prompt says to type fill names only and never to type, read out or write a password or code; without an environment, or when no account fits, the agent records Blocked and says a test account is needed.
- `record_test_result` refuses a comment that looks like it holds a credential (`secret_found`, naming the rule, never the value; `apps/platform-api/src/mcp/tools/record-test-result.ts`), and the turn's token can record only its own execution.
- The audit row of a start says whether test accounts were asked for (`testAccounts`), never which.

Still to build (a task after TST-4.2, on the runner and in the project's settings):

1. The approval: a project admin sees what the agent workspace's `.nexgile/browser.json` allows (sites, environments, account names and where each value comes from) and approves it; the platform keeps the digest, who and when, per project, and a changed file shows as not approved.
2. The runner takes the approved digest with each turn and treats the checkout's file as approved only when its digest matches (the same check as `browser-project-approval.ts`).
3. Before approval the runner offers the accounts whose values are not secret (`seed`, `generate`, a plain user name), not none as TST-4.1 does now.
4. The agent workspace's secret store: who may set its `secret:` values (a project admin, `workspace.secret.manage` on that workspace) and where, without anyone connecting to it.

Until then, cases that need a secret sign-in end Blocked with that reason, which is option (a)'s behaviour and the safe default.

## Issues this unblocks

TST-4.3 (#768) (the Run with agent dialog offers the environment field), and the approval task above.

## Until accepted

The agent workspace treats every `.nexgile/browser.json` as unapproved, so no secret value is typed (TST-4.1's runner, as it is). The decision was accepted on 2026-12-18; this stays the behaviour until the approval above is built.

## How to revisit

When a customer asks for test accounts from their own vault without the agent workspace's secret store, or when ADR 0012 is widened beyond the allow-list: a new ADR that supersedes this one.
