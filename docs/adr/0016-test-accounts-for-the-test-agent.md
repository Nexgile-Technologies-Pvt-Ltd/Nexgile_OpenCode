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

Built in #793 (the task above), in the project's settings and on the runner:

1. **The approval.** A project admin (`tests.manage`: the project's Admins and Owners; never an API token) opens the
   project's settings, **Test accounts**, and presses **Check the file**: platform-api asks the project's agent workspace
   (`specs:testAccountsFile`, callers: platform only) what its `.nexgile/browser.json` allows, the same description as
   Settings > Browser (sites, environments, account names, the name the agent types and where each value comes from;
   an entry that is not a valid ref is never echoed), with the file's path in its repository and its digest.
   **Approve this file** sends the digest the admin read; platform-api reads the file again and refuses a file that
   changed meanwhile (409 `test_accounts_file_changed`) or that allows nothing (409
   `test_accounts_nothing_to_approve`). The approval is kept per project (`spec_test_account_approvals`: the digest,
   who and when) and audited (`specs.test_accounts.approved`, `.revoked`, with the file's repository path and the
   digests, never its content). A changed file shows as changed, not approved.
2. **The runner takes the approval with each turn.** `specs:runTestExecution` carries `testAccounts { approvedDigest?,
   secrets? }` (`packages/shared/src/specs/test-execution-runner.ts`), only for a project that has an approval or a
   value, so a runner of an earlier release (which refuses unknown fields) is reached only by a project that set test
   accounts up. The runner keeps them for the session in memory (`setProjectTestAccounts`, forgotten when the session
   closes) and treats the checkout's file as approved only when its digest is the approved one
   (`readTypedSecretsProject` in `packages/server-core/src/browser/typed-secrets.ts`, the same digest as
   `browser-project-approval.ts`); the person's config.json does not count there.
3. **Before the approval** the agent's note lists the accounts whose values are not secret (`seed`, `generate`, a plain
   email or user name) and types them; a secret one is refused with a sentence that says to record the case Blocked
   because the test accounts are not approved (`projectTestAccountNotApprovedError`).
4. **The values.** Where this decision said "the agent workspace's secret store (`workspace.secret.manage`)", #793 keeps
   the `secret:` values per project on the platform instead (`spec_test_account_secrets`, encrypted with the
   organisation's key, PLT-09's `encryptForOrg`, label `spec-test-account`): the agent workspace may not exist yet
   when an admin sets them up (it starts with the first agent job or Run with agent), nobody connects to it, and its
   `env` secrets reach the agent's commands, which these must not. A project admin sets, replaces and deletes them in
   the same tab (write-only: no route answers a value; `Cache-Control: no-store`; audited by key name as
   `specs.test_accounts.secret_set` and `.secret_deleted`). They are decrypted only for a turn's request to the
   agent workspace, typed by its browser (a missing one is refused with `projectSecretNotSetError`, so the case ends
   Blocked naming the key), and scrubbed from results as BRW-12 does. At most 200 values of at most 4 KB each, keys
   as RUN-18's (`[A-Za-z0-9._-]{1,100}`).

The routes are `specs.testAccounts.get`, `.file`, `.approve`, `.revoke`, `.setSecret` and `.deleteSecret`
(`packages/platform-client/src/schemas/specs-tests.ts`), behind the `specs.tests` switch; the reference is
[docs/specs/tests.md](../specs/tests.md#test-accounts-of-the-test-agent-793).

## Issues this unblocks

TST-4.3 (#768) (the Run with agent dialog offers the environment field), and the approval task above.

## Until accepted

The agent workspace treats every `.nexgile/browser.json` as unapproved, so no secret value is typed. That was TST-4.1's runner until the decision was accepted on 2026-12-18 and built in #793; a project nobody set test accounts up for still behaves so, except that the accounts whose values are not secret are now offered.

## How to revisit

When a customer asks for test accounts from their own vault without the agent workspace's secret store, or when ADR 0012 is widened beyond the allow-list: a new ADR that supersedes this one.
