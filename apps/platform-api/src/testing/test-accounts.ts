/**
 * The test agent's test accounts in a project's settings (#793, ADR 0016 option (c)): a project admin approves what
 * the project's agent workspace's `.nexgile/browser.json` allows and sets its `secret:` values, which stands for what a
 * person does in their own workspace (Settings > Browser). The agent workspace is one nobody connects to, so this is
 * the only way its test accounts are set up. The routes are in routes.ts:
 *
 * - `GET …/spec-projects/:projectId/test-accounts` (`tests.read`): the approval (digest, who, when; null before one),
 *   the keys that have a value (key, who, when: never the value) and whether the caller may change them.
 * - `GET …/test-accounts/file` (`tests.manage`, a session): the file as the agent workspace's browser reads it, through
 *   the runner channel `specs:testAccountsFile` (PLT-15's `callRunner`, which starts a stopped workspace and waits):
 *   sites, environments, account names and where each value comes from, never a value, with its digest and where it
 *   stands (`approved`, `not_approved`, `changed`, `allows_nothing`, `missing`, `no_repositories`,
 *   `no_agent_workspace`). Without repositories or before the agent workspace exists nothing is called; a runner that
 *   cannot be reached is 503 `unavailable` (`details.reason`).
 * - `PUT …/test-accounts/approval` (`tests.manage`, a session) `{ digest }`: the file is read again and the digest the
 *   admin reviewed must be the file's now (409 `test_accounts_file_changed`, `details.digest`); a file with nothing to
 *   approve is 409 `test_accounts_nothing_to_approve` (`details.state`). The project keeps one approval: the digest,
 *   who and when. `DELETE` takes it back (idempotent).
 * - `PUT …/test-accounts/secrets/:key` (`tests.manage`, a session) `{ value }`: a key of 1 to 100 letters, digits, `.`,
 *   `-` and `_` (what `secret:<key>` names; the cloud keeps no slash), a value of 1 to 4 KiB of UTF-8, at most 200 per
 *   project (422 `invalid_test_account`, `details.rule`: `value_bytes`, `too_many`). A replace keeps the row and
 *   encrypts again. `DELETE` removes one (idempotent). Values are encrypted with the organisation's data key (PLT-09's
 *   `encryptForOrg`, label `spec-test-account`, the row id in the associated data).
 *
 * Each change writes a spec activity row and its audit row (`specs.test_accounts.approved`, `.revoked`, `.secret_set`,
 * `.secret_deleted`: digests and key names, the key as `testAccount` since audit details hide a field named `key`;
 * never a value or the file's content).
 *
 * Each turn of Run with agent gets the approval and the decrypted values (`testAccountsForTurn`, in the job's
 * transaction), sent in `specs:runTestExecution`'s `testAccounts` only when there is either: the runner treats the
 * checkout's file as approved only while its digest is the approved one, and types the values without the agent ever
 * seeing them. A value that fails to decrypt fails the turn's job (PLT-02 tries it again), never a partial set.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  TEST_ACCOUNT_LIMITS,
  TestAccountsFile,
  type TestAccountsAnswer,
  type TestAccountsApproval,
  type TestAccountsFileAnswer,
  type TestAccountsFileState,
} from '@nexgile/platform-client'
import type { SpecTestAccounts, SpecTestAccountsFileRequest } from '@nexgile/shared/specs/test-execution-runner'
import { ApiError } from '../http/errors.ts'
import { bytes } from '../modules/keys/crypto.ts'
import type { KeyServices } from '../modules/keys/index.ts'
import { RunnerCallError, type RunnerCallDeps } from '../modules/runners/call-runner.ts'
import { REPOSITORY_MOUNT_ROOT } from '../modules/runners/control.ts'
import type { RunnerServices } from '../modules/runners/index.ts'
import type { Logger } from '../observability/logger.ts'
import { recordSpecsEvent } from '../specs/activity.ts'
import type { FlagService } from '../flags/flags.ts'
import { followProjectRepositories, projectRunnerFacts } from '../specs/agent-jobs/dispatcher.ts'
import { opensOnDemand } from '../specs/agent-jobs/project-repositories.ts'
import { forgetRunnerWorkspace, runnerWorkspaceId } from '../specs/agent-jobs/runner-workspace.ts'
import type { TestsActor, TestsEnv } from './service.ts'

/** The label of a test account value's encryption (its associated data: `spec-test-account:<orgId>:<rowId>:<version>`). */
export const TEST_ACCOUNT_SECRET_LABEL = 'spec-test-account'
/** How long reading the file from the runner may take once the workspace runs. */
export const TEST_ACCOUNTS_FILE_TIMEOUT_MS = 30_000
const SERVICE = 'specs-agent'

const utf8 = new TextEncoder()

// ── reads ───────────────────────────────────────────────────────────────────

interface ApprovalRow {
  digest: string
  approvedBy: string | null
  approvedByName: string | null
  approvedAt: Date
}

const person = (id: string | null, name: string | null) => (id ? { id, name: name ? name.slice(0, 200) : null } : null)

export async function readTestAccountsApproval(tx: OrgTx, projectId: string): Promise<TestAccountsApproval | null> {
  const [row] = await tx.named('tests.accounts.approval')<ApprovalRow>`
    select a.digest, a.approved_by as "approvedBy", u.display_name as "approvedByName", a.approved_at as "approvedAt"
    from spec_test_account_approvals a left join users u on u.id = a.approved_by
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId}`
  return row ? { digest: row.digest, approvedBy: person(row.approvedBy, row.approvedByName), approvedAt: new Date(row.approvedAt).toISOString() } : null
}

/** `GET …/test-accounts` (and the answer of every change). */
export async function testAccountsAnswer(tx: OrgTx, projectId: string, mayManage: boolean): Promise<TestAccountsAnswer> {
  const rows = await tx.named('tests.accounts.secrets')<{ key: string; setBy: string | null; setByName: string | null; updatedAt: Date }>`
    select s.key, s.set_by as "setBy", u.display_name as "setByName", s.updated_at as "updatedAt"
    from spec_test_account_secrets s left join users u on u.id = s.set_by
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} order by s.key`
  return {
    approval: await readTestAccountsApproval(tx, projectId),
    secrets: rows.map((r) => ({ key: r.key, updatedBy: person(r.setBy, r.setByName), updatedAt: new Date(r.updatedAt).toISOString() })),
    mayManage,
  }
}

/** Where the file stands against the approval. */
export function testAccountsFileState(file: Pick<TestAccountsFile, 'exists' | 'digest'>, approval: Pick<TestAccountsApproval, 'digest'> | null): TestAccountsFileState {
  if (!file.exists) return 'missing'
  if (!file.digest) return 'allows_nothing'
  if (!approval) return 'not_approved'
  return approval.digest === file.digest ? 'approved' : 'changed'
}

// ── the file, from the agent workspace ──────────────────────────────────────

export interface TestAccountsFileDeps {
  db: Db
  logger: Logger
  runnerCalls: Pick<RunnerCallDeps, 'callRunner'>
  runners: Pick<RunnerServices, 'setAgentWorkspaceRepositories'>
  flags: Pick<FlagService, 'isEnabled'>
}

/**
 * The project's agent workspace's file now (see the file comment), with the approval it is compared with. Starts the
 * workspace when it is stopped (PLT-07's `ensureRunning` through `callRunner`).
 */
export async function readTestAccountsFile(deps: TestAccountsFileDeps, orgId: string, projectId: string, userId: string): Promise<TestAccountsFileAnswer> {
  const { facts, approval } = await deps.db.withOrg(
    orgId,
    async (tx) => ({ facts: await projectRunnerFacts(tx, projectId, opensOnDemand((key, scope) => deps.flags.isEnabled(key, scope), orgId)), approval: await readTestAccountsApproval(tx, projectId) }),
    { userId, name: 'tests.accounts.file_facts' },
  )
  if (facts.repositoryIds.length === 0) return { state: 'no_repositories', file: null, approval }
  if (!facts.workspaceId) return { state: 'no_agent_workspace', file: null, approval }
  // MCH-10: null when a rule of the organisation's machines ended it; the next work of the project makes another one
  const workspaceId = await followProjectRepositories(deps.runners, deps.logger, orgId, facts.workspaceId, facts, { project_id: projectId })
  if (!workspaceId) return { state: 'no_agent_workspace', file: null, approval }
  const target = { orgId, workspaceId }
  const actingFor = { userId }
  const unavailable = (reason: string) => new ApiError('unavailable', "The project's agent workspace did not answer. Try again in a minute.", { details: { reason } })
  let raw: unknown
  try {
    const runnerWs = await runnerWorkspaceId(deps.runnerCalls, target, { service: SERVICE, actingFor })
    const request: SpecTestAccountsFileRequest = { workingDirectory: REPOSITORY_MOUNT_ROOT }
    raw = await deps.runnerCalls.callRunner(target, 'specs:testAccountsFile', [runnerWs.id, request], { service: SERVICE, actingFor, timeoutMs: TEST_ACCOUNTS_FILE_TIMEOUT_MS })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    if (err.reason === 'runner_error' && /workspace not found/i.test(err.message)) forgetRunnerWorkspace(target.workspaceId)
    deps.logger.warn('The test accounts file could not be read from the agent workspace', { event: 'tests.accounts.file_failed', org_id: orgId, project_id: projectId, workspace_id: target.workspaceId, reason: err.reason, detail: err.detail })
    // a runner of an earlier release does not offer the channel: it reads the file once it runs this release
    throw unavailable(err.reason === 'refused' ? 'runner_refused' : `runner_${err.reason}`)
  }
  const parsed = TestAccountsFile.safeParse(raw)
  if (!parsed.success) {
    deps.logger.warn('The test accounts file could not be read from the agent workspace', { event: 'tests.accounts.file_failed', org_id: orgId, project_id: projectId, workspace_id: target.workspaceId, reason: 'runner_answer_invalid' })
    throw unavailable('runner_answer_invalid')
  }
  const file = parsed.data
  return { state: testAccountsFileState(file, approval), file, approval }
}

// ── changes ─────────────────────────────────────────────────────────────────

/** Serializes the changes of one project's test accounts (the limit holds, two approvals do not interleave). */
async function lockProject(tx: OrgTx, projectId: string): Promise<void> {
  const rows = await tx.named('tests.accounts.lock')`select id from spec_projects where org_id = ${tx.orgId} and id = ${projectId} for no key update`
  if (rows.length === 0) throw new ApiError('not_found')
}

/** `PUT …/approval` once the file was read again and its digest is the one reviewed. */
export async function approveTestAccounts(
  tx: OrgTx,
  env: TestsEnv,
  actor: TestsActor,
  projectId: string,
  file: Pick<TestAccountsFile, 'digest' | 'repository' | 'path'> & { digest: string },
): Promise<void> {
  await lockProject(tx, projectId)
  const before = await readTestAccountsApproval(tx, projectId)
  if (before?.digest === file.digest) return
  const at = new Date(env.now())
  await tx.named('tests.accounts.approve')`
    insert into spec_test_account_approvals (org_id, project_id, digest, approved_by, approved_at)
    values (${tx.orgId}, ${projectId}, ${file.digest}, ${actor.userId}, ${at})
    on conflict (org_id, project_id) do update set digest = excluded.digest, approved_by = excluded.approved_by, approved_at = excluded.approved_at`
  await recordSpecsEvent(tx, env, {
    projectId,
    verb: 'specs.test_accounts.approved',
    objectType: 'spec_project',
    objectId: projectId,
    source: actor.source,
    actorUserId: actor.userId,
    data: { projectId, digest: file.digest, previousDigest: before?.digest ?? null, repository: file.repository, path: file.path.length <= 200 ? file.path : null },
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
}

/** `DELETE …/approval`: only accounts whose values are not secret are typed again. */
export async function revokeTestAccounts(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string): Promise<void> {
  await lockProject(tx, projectId)
  const [gone] = await tx.named('tests.accounts.revoke')<{ digest: string }>`
    delete from spec_test_account_approvals where org_id = ${tx.orgId} and project_id = ${projectId} returning digest`
  if (!gone) return
  await recordSpecsEvent(tx, env, {
    projectId,
    verb: 'specs.test_accounts.revoked',
    objectType: 'spec_project',
    objectId: projectId,
    source: actor.source,
    actorUserId: actor.userId,
    data: { projectId, digest: gone.digest },
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
}

const invalidAccount = (field: string, rule: string, message: string, extra: Record<string, unknown> = {}) =>
  new ApiError('invalid_test_account', message, { details: { field, rule, ...extra } })

/** `PUT …/secrets/:key`: sets or replaces one value (encrypted; the answer never carries it). */
export async function setTestAccountSecret(
  tx: OrgTx,
  env: TestsEnv,
  keys: Pick<KeyServices, 'encryptForOrg'>,
  actor: TestsActor,
  projectId: string,
  key: string,
  value: string,
): Promise<void> {
  const size = utf8.encode(value).length
  if (size === 0) throw invalidAccount('body.value', 'required', 'Enter a value.')
  if (size > TEST_ACCOUNT_LIMITS.valueBytes) {
    throw invalidAccount('body.value', 'value_bytes', `A test account's value is at most ${TEST_ACCOUNT_LIMITS.valueBytes} bytes.`, { max: TEST_ACCOUNT_LIMITS.valueBytes })
  }
  await lockProject(tx, projectId)
  const [existing] = await tx.named('tests.accounts.secret_find')<{ id: string }>`
    select id from spec_test_account_secrets where org_id = ${tx.orgId} and project_id = ${projectId} and key = ${key}`
  const at = new Date(env.now())
  if (existing) {
    const sealed = await keys.encryptForOrg(tx, { label: TEST_ACCOUNT_SECRET_LABEL, id: existing.id }, value)
    await tx.named('tests.accounts.secret_replace')`
      update spec_test_account_secrets set ciphertext = ${sealed.ciphertext}, iv = ${sealed.iv}, tag = ${sealed.tag}, key_version = ${sealed.keyVersion},
        set_by = ${actor.userId}, updated_at = ${at}
      where org_id = ${tx.orgId} and id = ${existing.id}`
  } else {
    const [count] = await tx.named('tests.accounts.secret_count')<{ n: number }>`
      select count(*)::int as n from spec_test_account_secrets where org_id = ${tx.orgId} and project_id = ${projectId}`
    if ((count?.n ?? 0) >= TEST_ACCOUNT_LIMITS.secretsPerProject) {
      throw invalidAccount('params.key', 'too_many', `This project already keeps ${TEST_ACCOUNT_LIMITS.secretsPerProject} test account values, the most it can. Delete one it no longer uses first.`, { max: TEST_ACCOUNT_LIMITS.secretsPerProject })
    }
    const id = Bun.randomUUIDv7()
    const sealed = await keys.encryptForOrg(tx, { label: TEST_ACCOUNT_SECRET_LABEL, id }, value)
    await tx.named('tests.accounts.secret_insert')`
      insert into spec_test_account_secrets (id, org_id, project_id, key, ciphertext, iv, tag, key_version, set_by, created_at, updated_at)
      values (${id}, ${tx.orgId}, ${projectId}, ${key}, ${sealed.ciphertext}, ${sealed.iv}, ${sealed.tag}, ${sealed.keyVersion}, ${actor.userId}, ${at}, ${at})`
  }
  await recordSpecsEvent(tx, env, {
    projectId,
    verb: 'specs.test_accounts.secret_set',
    objectType: 'spec_project',
    objectId: projectId,
    source: actor.source,
    actorUserId: actor.userId,
    data: { projectId, testAccount: key, replaced: !!existing },
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
}

/** `DELETE …/secrets/:key`. */
export async function deleteTestAccountSecret(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, key: string): Promise<void> {
  await lockProject(tx, projectId)
  const gone = await tx.named('tests.accounts.secret_delete')<{ id: string }>`
    delete from spec_test_account_secrets where org_id = ${tx.orgId} and project_id = ${projectId} and key = ${key} returning id`
  if (gone.length === 0) return
  await recordSpecsEvent(tx, env, {
    projectId,
    verb: 'specs.test_accounts.secret_deleted',
    objectType: 'spec_project',
    objectId: projectId,
    source: actor.source,
    actorUserId: actor.userId,
    data: { projectId, testAccount: key },
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
}

// ── a turn of Run with agent ────────────────────────────────────────────────

/**
 * What one turn sends the runner: the approved digest and every value, decrypted in the caller's transaction; undefined
 * when the project has neither (so a runner of an earlier release, which refuses the field, is reached only by a
 * project that set test accounts up). Without `keys` the values are left out (a test's environment).
 */
export async function testAccountsForTurn(tx: OrgTx, keys: Pick<KeyServices, 'decryptForOrg'> | undefined, projectId: string): Promise<SpecTestAccounts | undefined> {
  const approval = await readTestAccountsApproval(tx, projectId)
  const rows = keys
    ? await tx.named('tests.accounts.turn_secrets')<{ id: string; key: string; ciphertext: Uint8Array; iv: Uint8Array; tag: Uint8Array; keyVersion: number }>`
        select id, key, ciphertext, iv, tag, key_version as "keyVersion" from spec_test_account_secrets
        where org_id = ${tx.orgId} and project_id = ${projectId} order by key limit ${TEST_ACCOUNT_LIMITS.secretsPerProject}`
    : []
  if (!approval && rows.length === 0) return undefined
  const secrets: Record<string, string> = Object.create(null) as Record<string, string>
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for (const r of rows) {
    const plain = await keys!.decryptForOrg(tx, { label: TEST_ACCOUNT_SECRET_LABEL, id: r.id }, { ciphertext: bytes(r.ciphertext), iv: bytes(r.iv), tag: bytes(r.tag), keyVersion: Number(r.keyVersion) })
    secrets[r.key] = decoder.decode(plain)
    plain.fill(0)
  }
  return {
    ...(approval ? { approvedDigest: approval.digest } : {}),
    ...(rows.length > 0 ? { secrets } : {}),
  }
}
