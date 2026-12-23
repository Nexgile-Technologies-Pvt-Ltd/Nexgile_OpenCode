/**
 * #793 on PostgreSQL: the test agent's test accounts in a project's settings. The routes run in an app of the test
 * world whose runner is PLT-15's `createFakeRunnerCalls` (it answers `specs:testAccountsFile` with the file the test
 * sets), the project's agent workspace and connected repository are rows as SAG-01 and PLT-05 write them, and the
 * values are encrypted with the world's real PLT-09 keys.
 *
 * Covers the story's criteria at the API level: an Editor or a Viewer cannot approve (403) or set a value, another
 * organisation sees nothing (404), a changed file shows as `changed` and an approval of what the admin reviewed is
 * refused once it changed (409), and the values are never in an answer, a log line or an audit row. Also: the states
 * without repositories or an agent workspace (the runner is not called), a runner that cannot be reached or answers
 * something else (503 with the reason), nothing to approve, approving twice, taking the approval back, a value's byte
 * limit counted in UTF-8 (emoji), the 200 values limit, keys the cloud refuses, replace and delete, and what a turn of
 * Run with agent gets (`testAccountsForTurn`). Run by `bun run test:platform test-accounts` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import type { SpecTestAccountsFile } from '@nexgile/shared/specs/test-execution-runner'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { testAccountsForTurn, TEST_ACCOUNT_SECRET_LABEL } from '../test-accounts.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-793'
const VALUE = 'TST793-S3cret-Value!'
const OTHER_VALUE = 'TST793-0ther-Value?'

let w: OrgsWorld
let app: WorldApp
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let runner: FakeRunnerCalls
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
let n = 0

/** What the fake runner answers for `specs:testAccountsFile` (an error: it throws it). */
let fileAnswer: SpecTestAccountsFile | Error | Record<string, unknown> = {}

const digestOf = (text: string) => createHash('sha256').update(text).digest('hex')

function aFile(content = 'v1', over: Partial<SpecTestAccountsFile> = {}): SpecTestAccountsFile {
  return {
    repository: 'acme/shop',
    path: '.nexgile/browser.json',
    exists: true,
    digest: digestOf(content),
    errors: [],
    warnings: [],
    sites: ['https://qa.acme.test'],
    block: [],
    environments: [
      {
        name: 'staging',
        kind: 'staging',
        url: 'https://qa.acme.test',
        sites: [],
        accounts: [
          {
            name: 'admin',
            fields: [
              { field: 'email', source: 'literal', ref: 'admin@acme.test', fillName: 'STAGING_ADMIN_EMAIL' },
              { field: 'password', source: 'secret', ref: 'secret:staging-admin', fillName: 'STAGING_ADMIN_PASSWORD' },
            ],
          },
          { name: 'shopper', fields: [{ field: 'email', source: 'literal', ref: 'shopper@acme.test', fillName: 'STAGING_SHOPPER_EMAIL' }, { field: 'password', source: 'generate', ref: 'generate', fillName: 'STAGING_SHOPPER_PASSWORD' }] },
        ],
        siteSignIn: false,
      },
    ],
    commands: [],
    ...over,
  }
}

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const accountsPath = (projectId: string, orgId = A) => `${org(orgId)}/spec-projects/${projectId}/test-accounts`
const call = (who: Person | null, method: string, path: string, body?: unknown) => app.call(who, method, path, body)
const errorOf = (res: Answer) => [res.status, res.body?.error?.code]
const fileCalls = () => runner.calls.filter((x) => x.channel === 'specs:testAccountsFile')

async function aProject(o: { repository?: boolean; workspace?: boolean } = {}): Promise<string> {
  const key = `TA${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + (Math.floor(n / 26) % 26))}`
  n++
  const owner = P.owner
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Accounts ${key}`, key, description: '#793', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: owner.userId },
  )
  let repositoryId: string | null = null
  if (o.repository !== false) {
    const inst = Bun.randomUUIDv7()
    repositoryId = Bun.randomUUIDv7()
    const now = new Date(w.clock.now)
    const tag = `ta${n}${Date.now().toString(36)}`
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
      values (${inst}, ${A}, 'github', ${tag}, ${`acme-${tag}`}, 'organization', 'selected', ${now}, ${now})`
    await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repositoryId}, ${A}, ${inst}, 'github', ${`r${tag}`}, ${`acme-${tag}/shop`}, 'main', true, ${`https://github.com/acme-${tag}/shop`}, ${`https://github.com/acme-${tag}/shop.git`}, ${now})`
    await w.t.db.withOrg(A, (tx) => connectRepository(tx, sctx, { userId: owner.userId, source: 'person' }, id, { gitRepositoryId: repositoryId as string }), { userId: owner.userId })
  }
  if (o.workspace !== false) {
    const ws = Bun.randomUUIDv7()
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
      values (${ws}, ${A}, ${`Agent ${ws.slice(-6)}`}, ${owner.userId}, 'specs_agent', ${id}, 'running', 'running', 'fake')`
    await w.t.admin`update spec_projects set agent_workspace_id = ${ws} where id = ${id}`
    if (repositoryId) await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${ws}, ${A}, ${repositoryId}, 0)`
  }
  return id
}

const approve = (who: Person, projectId: string, digest: string, orgId = A) => call(who, 'PUT', `${accountsPath(projectId, orgId)}/approval`, { digest })
const setSecret = (who: Person, projectId: string, key: string, value: string) => call(who, 'PUT', `${accountsPath(projectId)}/secrets/${encodeURIComponent(key)}`, { value })
const secretRows = async (projectId: string) =>
  (await w.t.admin`select id, key, ciphertext, key_version as "keyVersion", set_by as "setBy" from spec_test_account_secrets where project_id = ${projectId} order by key`) as Array<{ id: string; key: string; ciphertext: Uint8Array; keyVersion: number; setBy: string }>
const ACTIONS = ['specs.test_accounts.approved', 'specs.test_accounts.revoked', 'specs.test_accounts.secret_set', 'specs.test_accounts.secret_deleted'] as const
const auditOf = async (action: (typeof ACTIONS)[number], projectId: string) => (await auditRows(w.t.admin, A, action)).filter((r) => r.target_id === projectId)
const forTurn = (projectId: string) => w.t.db.withOrg(A, (tx) => testAccountsForTurn(tx, w.deps.keys, projectId), { name: 'test.accounts.turn' })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tac')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  await w.t.admin`update users set display_name = 'Adam Admin' where id = ${P.admin.userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:testAccountsFile', () => {
    if (fileAnswer instanceof Error) throw fileAnswer
    return fileAnswer
  })
  app = w.app({ deps: { runnerCalls: { ...runner.deps, openConnections: () => 0, close: () => {} } } })
}, 120_000)

afterAll(async () => {
  // no value in a log line, an audit row or an activity row
  const logs = (w?.lines ?? []).join('\n')
  const audit = (await Promise.all(ACTIONS.map((a) => auditRows(w.t.admin, A, a)))).flat().map((r) => JSON.stringify(r.details)).join('\n')
  const activity = ((await w.t.admin`select data::text as t from spec_activity where verb like 'specs.test_accounts.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const leaks = [VALUE, OTHER_VALUE, '😀😀😀'].filter((s) => logs.includes(s) || audit.includes(s) || activity.includes(s))
  await w?.close()
  expect(leaks).toEqual([])
}, 60_000)

beforeEach(() => {
  // the per-minute rate limits of the people start again
  w.clock.now += 61_000
  fileAnswer = aFile()
})

describe('reading the approval and the keys', () => {
  test('every role reads it; only owners and admins may manage; another organisation gets 404', async () => {
    const p = await aProject()
    for (const who of [P.owner, P.admin] as const) {
      const res = await call(who, 'GET', accountsPath(p))
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ approval: null, secrets: [], mayManage: true })
    }
    for (const who of [P.editor, P.viewer] as const) {
      const res = await call(who, 'GET', accountsPath(p))
      expect(res.status).toBe(200)
      expect(res.body.mayManage).toBe(false)
    }
    expect(errorOf(await call(P.outsider, 'GET', accountsPath(p)))).toEqual([404, 'not_found'])
    // under B's own organisation id the project is not found either
    expect(errorOf(await call(P.outsider, 'GET', accountsPath(p, c.orgB.id)))).toEqual([404, 'not_found'])
    expect((await call(null, 'GET', accountsPath(p))).status).toBe(401)
  })
})

describe('the agent workspace\'s file', () => {
  test('is read through the runner with the checkouts folder, and shows where it stands', async () => {
    const p = await aProject()
    const before = fileCalls().length
    const res = await call(P.admin, 'GET', `${accountsPath(p)}/file`)
    expect(res.status).toBe(200)
    expect(res.body.state).toBe('not_approved')
    expect(res.body.approval).toBeNull()
    expect(res.body.file.environments[0].accounts[0].fields[1]).toEqual({ field: 'password', source: 'secret', ref: 'secret:staging-admin', fillName: 'STAGING_ADMIN_PASSWORD' })
    const asked = fileCalls().slice(before)
    expect(asked).toHaveLength(1)
    expect(asked[0]!.args).toEqual([ENGINE_WS, { workingDirectory: '/data/workspace' }])
    expect(asked[0]!.service).toBe('specs-agent')
    expect(asked[0]!.actingFor).toEqual({ userId: P.admin.userId })
  })

  test('without repositories or before the agent workspace exists, the runner is not called', async () => {
    const before = fileCalls().length
    const bare = await aProject({ repository: false, workspace: false })
    expect((await call(P.owner, 'GET', `${accountsPath(bare)}/file`)).body).toEqual({ state: 'no_repositories', file: null, approval: null })
    const noAgent = await aProject({ workspace: false })
    expect((await call(P.owner, 'GET', `${accountsPath(noAgent)}/file`)).body).toEqual({ state: 'no_agent_workspace', file: null, approval: null })
    expect(fileCalls().length).toBe(before)
  })

  test('RUL-8: who may start the agent reads its environments, without an account of them', async () => {
    const p = await aProject()
    const path = `${org()}/spec-projects/${p}/test-environments`
    fileAnswer = aFile('v1', { environments: [...aFile().environments, { name: 'live', kind: 'production', sites: ['*.acme.test'], accounts: [], siteSignIn: false }] })
    const res = await call(P.editor, 'GET', path)
    expect([res.status, res.body]).toEqual([
      200,
      { read: true, environments: [{ name: 'staging', kind: 'staging', url: 'https://qa.acme.test', sites: [] }, { name: 'live', kind: 'production', url: null, sites: ['*.acme.test'] }] },
    ])
    expect(errorOf(await call(P.viewer, 'GET', path))).toEqual([403, 'forbidden'])
    expect(errorOf(await call(P.outsider, 'GET', path))).toEqual([404, 'not_found'])
    const bare = await aProject({ repository: false, workspace: false })
    expect((await call(P.editor, 'GET', `${org()}/spec-projects/${bare}/test-environments`)).body).toEqual({ read: false, environments: [] })
  })

  test('an Editor or a Viewer may not read it (403); another organisation gets 404', async () => {
    const p = await aProject()
    for (const who of [P.editor, P.viewer] as const) expect(errorOf(await call(who, 'GET', `${accountsPath(p)}/file`))).toEqual([403, 'forbidden'])
    expect(errorOf(await call(P.outsider, 'GET', `${accountsPath(p)}/file`))).toEqual([404, 'not_found'])
  })

  test('a missing file, one that allows nothing, and a runner that cannot answer', async () => {
    const p = await aProject()
    fileAnswer = aFile('x', { exists: false, digest: undefined, environments: [], sites: [] })
    expect((await call(P.admin, 'GET', `${accountsPath(p)}/file`)).body.state).toBe('missing')
    fileAnswer = aFile('x', { digest: undefined, environments: [], sites: [], errors: ['.nexgile/browser.json is not valid JSON.'] })
    expect((await call(P.admin, 'GET', `${accountsPath(p)}/file`)).body.state).toBe('allows_nothing')
    fileAnswer = new RunnerCallError('timeout', 'the runner did not answer')
    let res = await call(P.admin, 'GET', `${accountsPath(p)}/file`)
    expect([...errorOf(res), res.body.error.details.reason]).toEqual([503, 'unavailable', 'runner_timeout'])
    // a runner of an earlier release does not offer the channel
    fileAnswer = new RunnerCallError('refused', 'the runner refused the channel', 'channel_not_offered')
    res = await call(P.admin, 'GET', `${accountsPath(p)}/file`)
    expect([...errorOf(res), res.body.error.details.reason]).toEqual([503, 'unavailable', 'runner_refused'])
    fileAnswer = { what: 'something else' }
    res = await call(P.admin, 'GET', `${accountsPath(p)}/file`)
    expect([...errorOf(res), res.body.error.details.reason]).toEqual([503, 'unavailable', 'runner_answer_invalid'])
  })
})

describe('approving the file', () => {
  test('an admin approves what they reviewed; the file shows approved, then changed once it changes', async () => {
    const p = await aProject()
    const v1 = digestOf('v1')
    const res = await approve(P.admin, p, v1)
    expect(res.status).toBe(200)
    expect(res.body.approval).toMatchObject({ digest: v1, approvedBy: { id: P.admin.userId, name: 'Adam Admin' } })
    expect((await call(P.viewer, 'GET', accountsPath(p))).body.approval.digest).toBe(v1)
    expect((await call(P.admin, 'GET', `${accountsPath(p)}/file`)).body.state).toBe('approved')
    const rows = await auditOf('specs.test_accounts.approved', p)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.details).toEqual({ projectId: p, digest: v1, previousDigest: null, repository: 'acme/shop', path: '.nexgile/browser.json' })
    // the file changes (a pull, or the agent wrote it): it is not approved until approved again
    fileAnswer = aFile('v2')
    expect((await call(P.admin, 'GET', `${accountsPath(p)}/file`)).body.state).toBe('changed')
    expect(await forTurn(p)).toEqual({ approvedDigest: v1 })
    // approving what was reviewed before the change is refused, naming the file's digest now
    const stale = await approve(P.admin, p, v1)
    expect([...errorOf(stale), stale.body.error.details.digest]).toEqual([409, 'test_accounts_file_changed', digestOf('v2')])
    const again = await approve(P.owner, p, digestOf('v2'))
    expect(again.body.approval.digest).toBe(digestOf('v2'))
    expect((await auditOf('specs.test_accounts.approved', p)).map((r) => r.details.previousDigest)).toEqual([null, v1])
  })

  test('approving the same content twice writes one approval', async () => {
    const p = await aProject()
    const v1 = digestOf('v1')
    expect((await approve(P.owner, p, v1)).status).toBe(200)
    w.clock.now += 1_000
    const second = await approve(P.admin, p, v1)
    expect(second.status).toBe(200)
    // the first approval stands: who and when do not move
    expect(second.body.approval.approvedBy.id).toBe(P.owner.userId)
    expect(await auditOf('specs.test_accounts.approved', p)).toHaveLength(1)
  })

  test('an Editor or a Viewer cannot approve (403); another organisation sees nothing (404); a bad digest is refused', async () => {
    const p = await aProject()
    const v1 = digestOf('v1')
    for (const who of [P.editor, P.viewer] as const) expect(errorOf(await approve(who, p, v1))).toEqual([403, 'forbidden'])
    expect(errorOf(await approve(P.outsider, p, v1))).toEqual([404, 'not_found'])
    expect(errorOf(await approve(P.outsider, p, v1, c.orgB.id))).toEqual([404, 'not_found'])
    expect(errorOf(await approve(P.admin, p, 'not-a-digest'))).toEqual([400, 'validation_failed'])
    expect(errorOf(await approve(P.admin, p, v1.toUpperCase()))).toEqual([400, 'validation_failed'])
    expect((await call(P.admin, 'GET', accountsPath(p))).body.approval).toBeNull()
  })

  test('nothing to approve: no repositories, no agent workspace, a missing file, one that allows nothing', async () => {
    const v1 = digestOf('v1')
    let res = await approve(P.admin, await aProject({ repository: false, workspace: false }), v1)
    expect([...errorOf(res), res.body.error.details.state]).toEqual([409, 'test_accounts_nothing_to_approve', 'no_repositories'])
    res = await approve(P.admin, await aProject({ workspace: false }), v1)
    expect([...errorOf(res), res.body.error.details.state]).toEqual([409, 'test_accounts_nothing_to_approve', 'no_agent_workspace'])
    const p = await aProject()
    fileAnswer = aFile('x', { exists: false, digest: undefined })
    res = await approve(P.admin, p, v1)
    expect([...errorOf(res), res.body.error.details.state]).toEqual([409, 'test_accounts_nothing_to_approve', 'missing'])
    fileAnswer = aFile('x', { digest: undefined })
    res = await approve(P.admin, p, v1)
    expect([...errorOf(res), res.body.error.details.state]).toEqual([409, 'test_accounts_nothing_to_approve', 'allows_nothing'])
  })

  test('taking the approval back: only owners and admins, and a second time changes nothing', async () => {
    const p = await aProject()
    await approve(P.admin, p, digestOf('v1'))
    for (const who of [P.editor, P.viewer] as const) expect(errorOf(await call(who, 'DELETE', `${accountsPath(p)}/approval`))).toEqual([403, 'forbidden'])
    expect(errorOf(await call(P.outsider, 'DELETE', `${accountsPath(p)}/approval`))).toEqual([404, 'not_found'])
    const res = await call(P.owner, 'DELETE', `${accountsPath(p)}/approval`)
    expect(res.status).toBe(200)
    expect(res.body.approval).toBeNull()
    expect((await call(P.owner, 'DELETE', `${accountsPath(p)}/approval`)).status).toBe(200)
    const rows = await auditOf('specs.test_accounts.revoked', p)
    expect(rows.map((r) => r.details)).toEqual([{ projectId: p, digest: digestOf('v1') }])
    expect(await forTurn(p)).toBeUndefined()
  })
})

describe('test account values', () => {
  test('an admin sets one: the answer, the list and the audit row carry its key, never the value', async () => {
    const p = await aProject()
    const res = await setSecret(P.admin, p, 'staging-admin', VALUE)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.text).not.toContain(VALUE)
    expect(res.body.secrets).toEqual([{ key: 'staging-admin', updatedBy: { id: P.admin.userId, name: 'Adam Admin' }, updatedAt: expect.any(String) }])
    const listed = await call(P.viewer, 'GET', accountsPath(p))
    expect(listed.body.secrets.map((s: { key: string }) => s.key)).toEqual(['staging-admin'])
    expect(listed.text).not.toContain(VALUE)
    // stored encrypted, under the organisation's key
    const [row] = await secretRows(p)
    expect(Buffer.from(row!.ciphertext).toString('utf8')).not.toContain(VALUE)
    expect(row!.ciphertext.byteLength).toBe(Buffer.byteLength(VALUE))
    expect((await auditOf('specs.test_accounts.secret_set', p)).map((r) => r.details)).toEqual([{ projectId: p, testAccount: 'staging-admin', replaced: false }])
    expect(await forTurn(p)).toEqual({ secrets: { 'staging-admin': VALUE } })
  })

  test('replacing keeps the row and encrypts the new value; deleting removes it, twice is harmless', async () => {
    const p = await aProject()
    await setSecret(P.owner, p, 'staging-admin', VALUE)
    const [first] = await secretRows(p)
    w.clock.now += 1_000
    const res = await setSecret(P.admin, p, 'staging-admin', OTHER_VALUE)
    expect(res.body.secrets[0].updatedBy.id).toBe(P.admin.userId)
    const [second] = await secretRows(p)
    expect(second!.id).toBe(first!.id)
    expect(Buffer.from(second!.ciphertext).equals(Buffer.from(first!.ciphertext))).toBe(false)
    expect((await forTurn(p))?.secrets).toEqual({ 'staging-admin': OTHER_VALUE })
    expect((await auditOf('specs.test_accounts.secret_set', p)).map((r) => r.details.replaced)).toEqual([false, true])
    const gone = await call(P.admin, 'DELETE', `${accountsPath(p)}/secrets/staging-admin`)
    expect(gone.status).toBe(200)
    expect(gone.body.secrets).toEqual([])
    expect((await call(P.admin, 'DELETE', `${accountsPath(p)}/secrets/staging-admin`)).status).toBe(200)
    expect((await auditOf('specs.test_accounts.secret_deleted', p)).map((r) => r.details)).toEqual([{ projectId: p, testAccount: 'staging-admin' }])
    expect(await forTurn(p)).toBeUndefined()
  })

  test('an Editor or a Viewer cannot set or delete one (403); another organisation sees nothing (404)', async () => {
    const p = await aProject()
    await setSecret(P.admin, p, 'staging-admin', VALUE)
    for (const who of [P.editor, P.viewer] as const) {
      expect(errorOf(await setSecret(who, p, 'staging-admin', OTHER_VALUE))).toEqual([403, 'forbidden'])
      expect(errorOf(await call(who, 'DELETE', `${accountsPath(p)}/secrets/staging-admin`))).toEqual([403, 'forbidden'])
    }
    expect(errorOf(await setSecret(P.outsider, p, 'staging-admin', OTHER_VALUE))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.outsider, 'DELETE', `${accountsPath(p)}/secrets/staging-admin`))).toEqual([404, 'not_found'])
    expect((await forTurn(p))?.secrets).toEqual({ 'staging-admin': VALUE })
  })

  test('the value is 1 to 4,096 bytes of UTF-8 (an emoji is 4); keys follow the cloud\'s rule', async () => {
    const p = await aProject()
    expect((await setSecret(P.admin, p, 'max', 'a'.repeat(4096))).status).toBe(200)
    let res = await setSecret(P.admin, p, 'over', 'a'.repeat(4097))
    expect(errorOf(res)).toEqual([400, 'validation_failed'])
    // 1,024 emoji are 1,024 characters... and 4,096 bytes: accepted; one more byte is not
    expect((await setSecret(P.admin, p, 'emoji', '😀'.repeat(1024))).status).toBe(200)
    res = await setSecret(P.admin, p, 'emoji-over', `${'😀'.repeat(1024)}a`)
    expect([...errorOf(res), res.body.error.details.rule]).toEqual([422, 'invalid_test_account', 'value_bytes'])
    expect(errorOf(await setSecret(P.admin, p, 'empty', ''))).toEqual([400, 'validation_failed'])
    expect((await forTurn(p))?.secrets?.emoji).toBe('😀'.repeat(1024))
    // a slash (the cloud keeps none), a space, a key of 101 characters, a dot-dot path
    for (const key of ['staging/admin', 'staging admin', 'k'.repeat(101), '../x']) {
      expect(errorOf(await setSecret(P.admin, p, key, VALUE))).toEqual([400, 'validation_failed'])
    }
    expect((await secretRows(p)).map((r) => r.key)).toEqual(['emoji', 'max'])
  })

  test('at most 200 values per project; a replace still works at the limit', async () => {
    const p = await aProject()
    for (let i = 0; i < 199; i++) {
      await w.t.admin`
        insert into spec_test_account_secrets (id, org_id, project_id, key, ciphertext, iv, tag, key_version, set_by, created_at, updated_at)
        values (${Bun.randomUUIDv7()}, ${A}, ${p}, ${`filler-${String(i).padStart(3, '0')}`}, ${new Uint8Array(4).fill(1)}, ${new Uint8Array(12)}, ${new Uint8Array(16)}, 1, ${P.admin.userId}, now(), now())`
    }
    expect((await setSecret(P.admin, p, 'last-one', VALUE)).status).toBe(200)
    const res = await setSecret(P.admin, p, 'one-too-many', VALUE)
    expect([...errorOf(res), res.body.error.details.rule, res.body.error.details.max]).toEqual([422, 'invalid_test_account', 'too_many', 200])
    expect((await setSecret(P.admin, p, 'last-one', OTHER_VALUE)).status).toBe(200)
    const [row] = (await w.t.admin`select count(*)::int as n from spec_test_account_secrets where project_id = ${p}`) as Array<{ n: number }>
    expect(row!.n).toBe(200)
  })
})

describe('a turn of Run with agent', () => {
  test('gets the approved digest and every value, decrypted; nothing when the project set nothing up', async () => {
    const p = await aProject()
    expect(await forTurn(p)).toBeUndefined()
    await approve(P.admin, p, digestOf('v1'))
    await setSecret(P.admin, p, 'staging-admin', VALUE)
    await setSecret(P.admin, p, 'Staging.Viewer_2', OTHER_VALUE)
    expect(await forTurn(p)).toEqual({ approvedDigest: digestOf('v1'), secrets: { 'Staging.Viewer_2': OTHER_VALUE, 'staging-admin': VALUE } })
    // without the keys (a test's environment) only the approval goes
    expect(await w.t.db.withOrg(A, (tx) => testAccountsForTurn(tx, undefined, p))).toEqual({ approvedDigest: digestOf('v1') })
  })

  test('a ciphertext moved to another row does not decrypt (the row id is in the associated data)', async () => {
    const p = await aProject()
    await setSecret(P.admin, p, 'one', VALUE)
    await setSecret(P.admin, p, 'two', OTHER_VALUE)
    const [one, two] = await secretRows(p)
    await w.t.admin`update spec_test_account_secrets set ciphertext = ${one!.ciphertext}, iv = (select iv from spec_test_account_secrets where id = ${one!.id}),
      tag = (select tag from spec_test_account_secrets where id = ${one!.id}) where id = ${two!.id}`
    await expect(forTurn(p)).rejects.toThrow()
    expect(TEST_ACCOUNT_SECRET_LABEL).toBe('spec-test-account')
  })

  test('a deleted project takes its approval and values', async () => {
    const p = await aProject()
    await approve(P.admin, p, digestOf('v1'))
    await setSecret(P.admin, p, 'staging-admin', VALUE)
    await w.t.admin`update spec_projects set agent_workspace_id = null where id = ${p}`
    await w.t.admin`delete from spec_projects where id = ${p}`
    const [a] = (await w.t.admin`select count(*)::int as n from spec_test_account_approvals where project_id = ${p}`) as Array<{ n: number }>
    const [s] = (await w.t.admin`select count(*)::int as n from spec_test_account_secrets where project_id = ${p}`) as Array<{ n: number }>
    expect([a!.n, s!.n]).toEqual([0, 0])
  })
})
