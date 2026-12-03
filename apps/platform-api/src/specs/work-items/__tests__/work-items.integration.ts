/**
 * SPC-10 on PostgreSQL through HTTP: keys (parallel creates, a deleted item's number never reused, the project key
 * locked), versions, statuses and their rules, dependencies and loops, links (connected repositories only, one link
 * per pull request), deletion, comments, history, activity and audit, the brief, member removal, and the limits.
 * The role matrix of every route is in src/specs/__tests__/api.integration.ts and the other-organisation cases in
 * test/tenant-isolation.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { WorkItemDetail, WorkItemEventsPage, WorkItemsPage } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { addDependency, addLink, createWorkItem, type WorkItemsContext } from '../service.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
let wctx: WorkItemsContext
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>

const REQUIREMENTS = `# Requirements: Login flow

## Requirement 1: Sign in

**User Story:** As a person, I want to sign in with email, so that I need no password.

### Acceptance Criteria

1. WHEN a person asks for a link THE SYSTEM SHALL email one within a minute
2. THE SYSTEM SHALL accept each link once
`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'wki')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const who of ['editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`wki-${who}-${run}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  await w.t.admin`update users set display_name = 'Eda Editor' where id = ${P.editor.userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  wctx = { audit: w.deps.auditSink, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// each test starts with the per-person write limits unused
beforeEach(() => {
  w.clock.now += 121_000
})

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const api = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)
const item = (key: string, orgId = A) => `${org(orgId)}/work-items/${key}`
const scalar = async (q: Promise<unknown>) => Object.values(((await q) as Array<Record<string, unknown>>)[0] ?? {})[0]

let keys = 0
/** A project of A owned by the owner, with the editor, commenter and viewer, a feature spec and its requirements text. */
async function aProject(opts: { repository?: string } = {}): Promise<{ id: string; key: string; specId: string; slug: string; tasksDocumentId: string }> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const key = `W${(++keys).toString(36).toUpperCase().padStart(3, '0')}`
  const repo = opts.repository ? await aRepository(opts.repository) : null
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: `Items ${key}`, key, description: 'SPC-10', visibility: 'private' })
      await putMember(tx, sctx, owner, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, project.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, owner, project.id, P.viewer.userId, 'viewer')
      const { spec, documents } = await createSpec(tx, sctx, owner, project.id, { name: 'Login flow', type: 'feature', description: 'Sign in with email' })
      const requirements = documents.find((d) => d.kind === 'requirements')!
      await tx.named('test.requirements')`update spec_documents set markdown = ${REQUIREMENTS} where id = ${requirements.id}`
      if (repo) await connectRepository(tx, sctx, owner, project.id, { gitRepositoryId: repo })
      return { id: project.id, key, specId: spec.id, slug: spec.slug, tasksDocumentId: documents.find((d) => d.kind === 'tasks')!.id }
    },
    { userId: P.owner.userId },
  )
}

/** A repository of A's GitHub installation named `fullName` (rows as PLT-05's sync writes them). */
async function aRepository(fullName: string): Promise<string> {
  const inst = Bun.randomUUIDv7()
  const id = Bun.randomUUIDv7()
  const n = ++keys
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${inst}, ${A}, 'github', ${String(700_000 + n)}, ${`wki-${n}`}, 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${id}, ${A}, ${inst}, 'github', ${String(910_000 + n)}, ${fullName}, 'main', true, ${`https://github.com/${fullName}`}, ${`https://github.com/${fullName}.git`}, ${now}, ${now})`
  return id
}

async function create(who: Person, projectId: string, body: Record<string, unknown>) {
  const res = await api(who, 'POST', `${org()}/spec-projects/${projectId}/work-items`, body)
  return res
}

describe('keys', () => {
  test('items are numbered from 1 in the project; 50 parallel creates get 50 different numbers; the key is locked', async () => {
    const p = await aProject()
    const first = await create(P.editor, p.id, { title: 'Sign in with email', specId: p.specId })
    expect(first.status).toBe(201)
    expect(WorkItemDetail.parse(first.body)).toMatchObject({ key: `${p.key}-1`, number: 1, status: 'backlog', priority: 'none', type: 'feature', version: 1, createdBy: P.editor.userId })
    const many = await Promise.all(Array.from({ length: 50 }, (_, i) => create(P.owner, p.id, { title: `Parallel ${i}` })))
    expect(many.map((r) => r.status)).toEqual(Array(50).fill(201))
    const numbers = many.map((r) => r.body.number as number).sort((a, b) => a - b)
    expect(numbers).toEqual(Array.from({ length: 50 }, (_, i) => i + 2))
    // SPC-01: the key cannot change once an item has one
    const rename = await api(P.owner, 'PATCH', `${org()}/spec-projects/${p.id}`, { key: 'WNEW' })
    expect(rename.status).toBe(409)
    expect(rename.body.error.code).toBe('key_locked')
  })

  test('an item reads by key and by id; a bug spec makes bugs; a deleted item is gone and its number is never used again', async () => {
    const p = await aProject()
    const made = await create(P.editor, p.id, { title: 'First', description: { purpose: 'Why', acceptance: ['It works'], outOfScope: 'Not this' }, labels: ['UI', 'Auth'] })
    expect((await api(P.viewer, 'GET', item(made.body.key))).body.id).toBe(made.body.id)
    expect((await api(P.viewer, 'GET', item(made.body.id))).body.key).toBe(made.body.key)
    expect(made.body.labels.map((l: { name: string }) => l.name)).toEqual(['Auth', 'UI'])
    expect(made.body.description).toEqual({ purpose: 'Why', acceptance: ['It works'], outOfScope: 'Not this' })
    expect((await api(P.owner, 'DELETE', item(made.body.key))).status).toBe(204)
    expect((await api(P.owner, 'GET', item(made.body.key))).status).toBe(404)
    const next = await create(P.editor, p.id, { title: 'Second' })
    expect(next.body.number).toBe(2)
    // an item of a bugfix spec is a bug unless the body says otherwise
    const bug = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, { name: 'Broken reset', type: 'bugfix', description: 'x' }), { userId: P.owner.userId })
    expect((await create(P.editor, p.id, { title: 'Fix it', specId: bug.spec.id })).body.type).toBe('bug')
  })

  test('the same Idempotency-Key twice makes one item and answers the second time with the first answer', async () => {
    const p = await aProject()
    const path = `${org()}/spec-projects/${p.id}/work-items`
    const key = `wki-${Bun.randomUUIDv7()}`
    const first = await w.call(P.editor, 'POST', path, { title: 'Only once' }, { 'Idempotency-Key': key })
    const again = await w.call(P.editor, 'POST', path, { title: 'Only once' }, { 'Idempotency-Key': key })
    expect([first.status, again.status]).toEqual([201, 201])
    expect(again.body.id).toBe(first.body.id)
    expect(again.headers.get('Idempotent-Replayed')).toBe('true')
    expect(await scalar(w.t.admin`select count(*)::int from work_items where project_id = ${p.id}`)).toBe(1)
    // the same key with another body is refused, not a second item
    const other = await w.call(P.editor, 'POST', path, { title: 'Something else' }, { 'Idempotency-Key': key })
    expect(other.status).toBe(409)
    expect(other.body.error.details.reason).toBe('idempotency_key_reused')
    expect(await scalar(w.t.admin`select count(*)::int from work_items where project_id = ${p.id}`)).toBe(1)
  })

  test('a 301-character title is 400; signed out is 401; a key of another organisation is 404', async () => {
    const p = await aProject()
    const long = await create(P.editor, p.id, { title: 'x'.repeat(301) })
    expect(long.status).toBe(400)
    expect(long.body.error.code).toBe('validation_failed')
    const made = await create(P.editor, p.id, { title: 'Mine' })
    expect((await api(null, 'GET', item(made.body.key))).status).toBe(401)
    expect((await api(P.outsider, 'GET', item(made.body.key))).status).toBe(404)
    expect((await api(P.outsider, 'GET', item(made.body.key, B))).status).toBe(404)
    expect((await api(P.outsider, 'PATCH', item(made.body.key, B), { version: 1, title: 'B was here' })).status).toBe(404)
    expect((await api(P.owner, 'GET', item(made.body.key))).body.title).toBe('Mine')
  })
})

describe('changes', () => {
  test('an update names the version it read: an old one is 409 version_conflict with the item as it is now', async () => {
    const p = await aProject()
    const made = await create(P.editor, p.id, { title: 'Versioned' })
    const ok = await api(P.editor, 'PATCH', item(made.body.key), { version: 1, title: 'Versioned twice', priority: 'high' })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ version: 2, title: 'Versioned twice', priority: 'high' })
    const stale = await api(P.owner, 'PATCH', item(made.body.key), { version: 1, priority: 'low' })
    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe('version_conflict')
    expect(stale.body.error.details.current).toMatchObject({ key: made.body.key, version: 2, priority: 'high' })
    // a change that changes nothing writes nothing and keeps the version
    const same = await api(P.editor, 'PATCH', item(made.body.key), { version: 2, priority: 'high' })
    expect(same.body.version).toBe(2)
  })

  test('two saves of the same version that change different fields: one is 200, the other 409 with the saved item', async () => {
    const p = await aProject()
    const made = await create(P.editor, p.id, { title: 'Raced' })
    const answers = await Promise.all([
      api(P.editor, 'PATCH', item(made.body.key), { version: 1, title: 'Raced and renamed' }),
      api(P.owner, 'PATCH', item(made.body.key), { version: 1, priority: 'urgent' }),
    ])
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409])
    const lost = answers.find((r) => r.status === 409)!
    expect(lost.body.error.code).toBe('version_conflict')
    expect(lost.body.error.details.current.version).toBe(2)
    const now = (await api(P.viewer, 'GET', item(made.body.key))).body
    expect(now.version).toBe(2)
    // exactly one of the two changes was kept
    expect([now.title === 'Raced and renamed', now.priority === 'urgent'].filter(Boolean)).toHaveLength(1)
  })

  test('a description section of 16 KB is kept; one byte more is 400 and nothing changes', async () => {
    const p = await aProject()
    const made = await create(P.editor, p.id, { title: 'Long purpose' })
    const full = 'é'.repeat(8192)
    const ok = await api(P.editor, 'PATCH', item(made.body.key), { version: 1, description: { purpose: full } })
    expect(ok.status).toBe(200)
    expect(ok.body.description.purpose).toBe(full)
    const over = await api(P.editor, 'PATCH', item(made.body.key), { version: 2, description: { outOfScope: `${full}x` } })
    expect(over.status).toBe(400)
    expect(over.body.error.code).toBe('validation_failed')
    const acceptance = await create(P.editor, p.id, { title: 'Long acceptance', description: { acceptance: ['a'.repeat(8192), 'b'.repeat(8192)] } })
    expect(acceptance.status).toBe(400)
    const after = (await api(P.viewer, 'GET', item(made.body.key))).body
    expect(after).toMatchObject({ version: 2, description: { purpose: full, outOfScope: '' } })
  })

  test('Blocked needs a reason; another status clears it; cancel and restore come back to the status it had', async () => {
    const p = await aProject()
    const made = await create(P.editor, p.id, { title: 'Blockable', status: 'in_progress' })
    const noReason = await api(P.editor, 'PATCH', item(made.body.key), { version: 1, status: 'blocked' })
    expect(noReason.status).toBe(422)
    expect(noReason.body.error.code).toBe('blocked_reason_required')
    const blocked = await api(P.editor, 'PATCH', item(made.body.key), { version: 1, status: 'blocked', blockedReason: 'The SMTP secret is missing' })
    expect(blocked.body).toMatchObject({ status: 'blocked', blockedReason: 'The SMTP secret is missing', blockedBy: { userId: P.editor.userId, source: 'person' } })
    const back = await api(P.editor, 'PATCH', item(made.body.key), { version: 2, status: 'in_progress' })
    expect(back.body).toMatchObject({ status: 'in_progress', blockedReason: null, blockedBy: null })
    const canceled = await api(P.editor, 'POST', `${item(made.body.key)}/cancel`, {})
    expect(canceled.body.status).toBe('canceled')
    expect((await api(P.editor, 'POST', `${item(made.body.key)}/cancel`, {})).body.version).toBe(canceled.body.version)
    const restored = await api(P.editor, 'POST', `${item(made.body.key)}/restore`, {})
    expect(restored.body.status).toBe('in_progress')
    const again = await api(P.editor, 'POST', `${item(made.body.key)}/restore`, {})
    expect(again.status).toBe(409)
    expect(again.body.error.details.reason).toBe('not_canceled')
    // a Blocked item canceled without its reason comes back Ready
    const b2 = await create(P.editor, p.id, { title: 'Blocked then canceled', status: 'blocked', blockedReason: 'Waiting' })
    await api(P.editor, 'POST', `${item(b2.body.key)}/cancel`, {})
    expect((await api(P.editor, 'POST', `${item(b2.body.key)}/restore`, {})).body).toMatchObject({ status: 'ready', blockedReason: null })
  })

  test('assignees may edit the project; parents of the project only, never below the item; due dates not before start', async () => {
    const p = await aProject()
    const parent = await create(P.editor, p.id, { title: 'Parent' })
    const child = await create(P.editor, p.id, { title: 'Child', parent: parent.body.key, assigneeId: P.editor.userId, startDate: '2026-12-01', dueDate: '2026-12-10' })
    expect(child.body).toMatchObject({ parentKey: parent.body.key, assigneeId: P.editor.userId, assigneeName: 'Eda Editor', startDate: '2026-12-01', dueDate: '2026-12-10' })
    const refusals = [
      await create(P.editor, p.id, { title: 'x', assigneeId: P.commenter.userId }),
      await create(P.editor, p.id, { title: 'x', assigneeId: P.outsider.userId }),
      await create(P.editor, p.id, { title: 'x', startDate: '2026-12-10', dueDate: '2026-12-01' }),
      await api(P.editor, 'PATCH', item(parent.body.key), { version: 1, parent: child.body.key }),
      await api(P.editor, 'PATCH', item(parent.body.key), { version: 1, parent: parent.body.key }),
    ]
    expect(refusals.map((r) => `${r.status} ${r.body.error.code}`)).toEqual(Array(5).fill('400 validation_failed'))
    const other = await aProject()
    const elsewhere = await create(P.owner, other.id, { title: 'Elsewhere' })
    expect((await create(P.editor, p.id, { title: 'x', parent: elsewhere.body.key })).status).toBe(400)
    const page = WorkItemDetail.parse((await api(P.viewer, 'GET', item(parent.body.key))).body)
    expect(page.children.map((ch) => ch.key)).toEqual([child.body.key])
  })

  test('the history lists each change with its source; description text is not kept in it, nor in the audit rows', async () => {
    const p = await aProject()
    const made = await create(P.editor, p.id, { title: 'Historic', description: { purpose: 'A private purpose' } })
    await api(P.editor, 'PATCH', item(made.body.key), { version: 1, status: 'ready', description: { purpose: 'Another private purpose' } })
    const events = WorkItemEventsPage.parse((await api(P.viewer, 'GET', `${item(made.body.key)}/events`)).body)
    const byField = Object.fromEntries(events.items.map((e) => [e.field, e]))
    expect(byField.status).toMatchObject({ old: 'backlog', new: 'ready', source: 'person', actorUserId: P.editor.userId, actorName: 'Eda Editor' })
    expect(byField.purpose).toMatchObject({ old: null, new: null })
    expect(byField.created?.new).toMatchObject({ key: made.body.key, title: 'Historic', status: 'backlog' })
    const audit = (await w.t.admin`select action, details from audit_events where org_id = ${A} and target_id = ${made.body.id} order by occurred_at, id`) as Array<{ action: string; details: Record<string, unknown> }>
    expect(audit.map((a) => a.action)).toEqual(['specs.work_item.created', 'specs.work_item.updated'])
    expect(audit[1]!.details).toMatchObject({ item: made.body.key, fields: expect.arrayContaining(['status', 'purpose']), statusFrom: 'backlog', statusTo: 'ready' })
    expect(JSON.stringify(audit)).not.toContain('private purpose')
    const activity = (await w.t.admin`select verb, data from spec_activity where org_id = ${A} and object_type = 'work_item' and object_id = ${made.body.id} order by id`) as Array<{ verb: string; data: Record<string, unknown> }>
    expect(activity.map((a) => a.verb)).toEqual(['specs.work_item.created', 'specs.work_item.updated'])
    expect(JSON.stringify(activity)).not.toContain('private purpose')
  })
})

describe('dependencies', () => {
  test('an item waits for another of the project; a loop is 409 dependency_cycle naming it; adding twice changes nothing', async () => {
    const p = await aProject()
    const [a, b, cc] = await Promise.all(['A', 'B', 'C'].map((t) => create(P.editor, p.id, { title: t })))
    const ab = await api(P.editor, 'POST', `${item(a!.body.key)}/dependencies`, { waitsFor: b!.body.key })
    expect(ab.status).toBe(200)
    expect(ab.body.waitsFor).toEqual([expect.objectContaining({ key: b!.body.key, origin: 'record', status: 'backlog' })])
    expect((await api(P.editor, 'POST', `${item(a!.body.key)}/dependencies`, { waitsFor: b!.body.key })).body.waitsFor).toHaveLength(1)
    await api(P.editor, 'POST', `${item(b!.body.key)}/dependencies`, { waitsFor: cc!.body.key })
    const loop = await api(P.editor, 'POST', `${item(cc!.body.key)}/dependencies`, { waitsFor: a!.body.key })
    expect(loop.status).toBe(409)
    expect(loop.body.error.code).toBe('dependency_cycle')
    expect(loop.body.error.details.path).toEqual([cc!.body.key, a!.body.key, b!.body.key, cc!.body.key])
    const self = await api(P.editor, 'POST', `${item(a!.body.key)}/dependencies`, { waitsFor: a!.body.key })
    expect(self.body.error.code).toBe('dependency_cycle')
    expect((await api(P.viewer, 'GET', item(b!.body.key))).body.blocks).toEqual([expect.objectContaining({ key: a!.body.key })])
    const other = await aProject()
    const elsewhere = await create(P.owner, other.id, { title: 'Elsewhere' })
    expect((await api(P.editor, 'POST', `${item(a!.body.key)}/dependencies`, { waitsFor: elsewhere.body.key })).status).toBe(400)
    const removed = await api(P.editor, 'DELETE', `${item(a!.body.key)}/dependencies/${b!.body.key}`)
    expect(removed.body.waitsFor).toEqual([])
    expect((await api(P.editor, 'DELETE', `${item(a!.body.key)}/dependencies/${b!.body.key}`)).status).toBe(404)
  })

  test('parallel adds cannot close a loop between them', async () => {
    const p = await aProject()
    const [a, b] = await Promise.all(['A', 'B'].map((t) => create(P.editor, p.id, { title: t })))
    const answers = await Promise.all([
      api(P.editor, 'POST', `${item(a!.body.key)}/dependencies`, { waitsFor: b!.body.key }),
      api(P.owner, 'POST', `${item(b!.body.key)}/dependencies`, { waitsFor: a!.body.key }),
    ])
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await scalar(w.t.admin`select count(*)::int from work_item_dependencies where project_id = ${p.id}`)).toBe(1)
  })

  test('the 51st dependency of an item is 422 limit_reached', async () => {
    const p = await aProject()
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const made = await w.t.db.withOrg(
      A,
      async (tx) => {
        const items = []
        for (let i = 0; i < 52; i++) items.push(await createWorkItem(tx, wctx, owner, p.id, { title: `Item ${i}` }))
        for (let i = 1; i <= 50; i++) await addDependency(tx, wctx, owner, items[0]!.id, items[i]!.id)
        return items.map((it) => `${p.key}-${it.number}`)
      },
      { userId: P.owner.userId },
    )
    const res = await api(P.editor, 'POST', `${item(made[0]!)}/dependencies`, { waitsFor: made[51] })
    expect(res.status).toBe(422)
    expect(res.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'dependencies_per_item', max: 50 } })
  })
})

describe('links', () => {
  test('a pull request of a connected repository is linked once (200 with the link the second time); others are 422', async () => {
    const p = await aProject({ repository: `acme-wki/web-${Date.now().toString(36)}` })
    const [{ fullName }] = (await w.t.admin`select r.full_name as "fullName" from spec_project_repositories c join repositories r on r.id = c.git_repository_id where c.project_id = ${p.id}`) as Array<{ fullName: string }>
    const made = await create(P.editor, p.id, { title: 'Linked' })
    const url = `https://github.com/${fullName}/pull/42`
    const first = await api(P.editor, 'POST', `${item(made.body.key)}/links`, { kind: 'pull_request', url })
    expect(first.status).toBe(201)
    expect(first.body).toMatchObject({ kind: 'pull_request', origin: 'manual', ref: { repo: fullName, number: 42, url, title: null, state: null, checks: null, review: null } })
    const second = await api(P.owner, 'POST', `${item(made.body.key)}/links`, { kind: 'pull_request', url: `https://github.com/${fullName.toUpperCase()}/pull/42/` })
    expect(second.status).toBe(200)
    expect(second.body.id).toBe(first.body.id)
    const unknown = await api(P.editor, 'POST', `${item(made.body.key)}/links`, { kind: 'pull_request', url: 'https://github.com/someone-else/web/pull/1' })
    expect(unknown.status).toBe(422)
    expect(unknown.body.error.code).toBe('repository_not_connected')
    const thread = await api(P.editor, 'POST', `${item(made.body.key)}/links`, { kind: 'thread', workspaceId: Bun.randomUUIDv7(), threadId: 'thr_1' })
    expect(thread.status).toBe(201)
    const page = WorkItemDetail.parse((await api(P.viewer, 'GET', item(made.body.key))).body)
    expect(page.links.map((l) => l.id)).toEqual([first.body.id, thread.body.id])
  })

  test('the 51st link of an item is 422 limit_reached', async () => {
    const p = await aProject()
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const made = await create(P.editor, p.id, { title: 'Well linked' })
    const workspaceId = Bun.randomUUIDv7()
    await w.t.db.withOrg(
      A,
      async (tx) => {
        for (let i = 0; i < 50; i++) await addLink(tx, wctx, owner, made.body.id, { kind: 'thread', workspaceId, threadId: `thr_${i}` })
      },
      { userId: P.owner.userId },
    )
    const res = await api(P.editor, 'POST', `${item(made.body.key)}/links`, { kind: 'thread', workspaceId, threadId: 'thr_50' })
    expect(res.status).toBe(422)
    expect(res.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'links_per_item', max: 50 } })
    expect(await scalar(w.t.admin`select count(*)::int from work_item_links where item_id = ${made.body.id}`)).toBe(50)
  })

  test('an item with links cannot be deleted (409 work_item_linked) until they are unlinked; deleting is for admins', async () => {
    const p = await aProject()
    const made = await create(P.editor, p.id, { title: 'Delete me' })
    const link = await api(P.editor, 'POST', `${item(made.body.key)}/links`, { kind: 'thread', workspaceId: Bun.randomUUIDv7(), threadId: 'thr_2' })
    const refused = await api(P.owner, 'DELETE', item(made.body.key))
    expect(refused.status).toBe(409)
    expect(refused.body.error.code).toBe('work_item_linked')
    expect((await api(P.editor, 'DELETE', item(made.body.key))).status).toBe(403)
    expect((await api(P.editor, 'DELETE', `${item(made.body.key)}/links/${link.body.id}`)).status).toBe(204)
    expect((await api(P.editor, 'DELETE', `${item(made.body.key)}/links/${link.body.id}`)).status).toBe(404)
    expect((await api(P.owner, 'DELETE', item(made.body.key))).status).toBe(204)
    const audit = (await w.t.admin`select action from audit_events where org_id = ${A} and target_id = ${made.body.id} order by occurred_at, id`) as Array<{ action: string }>
    expect(audit.map((a) => a.action)).toEqual(['specs.work_item.created', 'specs.work_item.linked', 'specs.work_item.unlinked', 'specs.work_item.deleted'])
  })
})

describe('comments', () => {
  test('commenters comment but cannot edit; a credential is refused and nothing is stored', async () => {
    const p = await aProject()
    const made = await create(P.editor, p.id, { title: 'Discussed' })
    const posted = await api(P.commenter, 'POST', `${item(made.body.key)}/comments`, { body: 'Does this cover SSO?' })
    expect(posted.status).toBe(201)
    expect(posted.body).toMatchObject({ authorUserId: P.commenter.userId, source: 'person', body: 'Does this cover SSO?' })
    expect((await api(P.commenter, 'PATCH', item(made.body.key), { version: 1, title: 'Renamed' })).status).toBe(403)
    expect((await api(P.viewer, 'POST', `${item(made.body.key)}/comments`, { body: 'Me too' })).status).toBe(403)
    const key = ['sk', 'live', 'Zq8wE2rT4yU6iO8pA1sD'].join('-')
    const secret = await api(P.commenter, 'POST', `${item(made.body.key)}/comments`, { body: `Deploy with ${key}` })
    expect(secret.status).toBe(422)
    expect(secret.body.error.code).toBe('secret_in_comment')
    expect(secret.text).not.toContain(key)
    const list = await api(P.viewer, 'GET', `${item(made.body.key)}/comments`)
    expect(list.body.items.map((x: { body: string }) => x.body)).toEqual(['Does this cover SSO?'])
    const audit = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.work_item.commented' and target_id = ${made.body.id}`) as Array<{ details: Record<string, unknown> }>
    expect(audit).toHaveLength(1)
    expect(JSON.stringify(audit)).not.toContain('SSO')
  })
})

describe('the brief', () => {
  test('?include=brief holds the title, the text of each linked criterion and the path of tasks.md', async () => {
    const p = await aProject()
    const made = await create(P.editor, p.id, { title: 'Email sign-in link', specId: p.specId, requirementIds: ['1.1', '1.2', '9.9'], description: { purpose: 'Sign in without a password.' } })
    const res = await api(P.viewer, 'GET', `${item(made.body.key)}?include=brief`)
    expect(res.status).toBe(200)
    const brief = res.body.brief as string
    expect(brief).toContain(`# ${made.body.key}: Email sign-in link`)
    expect(brief).toContain('**1.1** WHEN a person asks for a link THE SYSTEM SHALL email one within a minute')
    expect(brief).toContain('**1.2** THE SYSTEM SHALL accept each link once')
    expect(brief).toContain('**9.9** (not in the requirements document any more)')
    expect(brief).toContain(`.nexgile/specs/${p.slug}/tasks.md`)
    expect(res.body.criteria).toEqual([
      { id: '1.1', text: 'WHEN a person asks for a link THE SYSTEM SHALL email one within a minute' },
      { id: '1.2', text: 'THE SYSTEM SHALL accept each link once' },
      { id: '9.9', text: null },
    ])
    expect((await api(P.viewer, 'GET', item(made.body.key))).body.brief).toBeUndefined()
  })
})

describe('the list', () => {
  test('filters by status, assignee (me, none), spec, label and words of the title or the key, in pages', async () => {
    const p = await aProject()
    const mine = await create(P.editor, p.id, { title: 'Mine to do', assigneeId: P.editor.userId, status: 'ready', labels: ['Backend'] })
    await create(P.editor, p.id, { title: 'Nobody yet', specId: p.specId })
    await create(P.editor, p.id, { title: 'Also 100% nobody' })
    const list = (q: string, who: Person = P.editor) => api(who, 'GET', `${org()}/spec-projects/${p.id}/work-items${q}`).then((r) => WorkItemsPage.parse(r.body).items.map((i) => i.title))
    expect(await list('')).toEqual(['Mine to do', 'Nobody yet', 'Also 100% nobody'])
    expect(await list('?assignee=me')).toEqual(['Mine to do'])
    expect(await list('?assignee=me', P.owner)).toEqual([])
    expect(await list('?assignee=none')).toEqual(['Nobody yet', 'Also 100% nobody'])
    expect(await list('?status=ready')).toEqual(['Mine to do'])
    expect(await list(`?specId=${p.specId}`)).toEqual(['Nobody yet'])
    expect(await list('?label=backend')).toEqual(['Mine to do'])
    expect(await list('?q=nobody')).toEqual(['Nobody yet', 'Also 100% nobody'])
    expect(await list('?q=100%25')).toEqual(['Also 100% nobody'])
    expect(await list(`?q=${mine.body.key}`)).toEqual(['Mine to do'])
    const first = await api(P.editor, 'GET', `${org()}/spec-projects/${p.id}/work-items?limit=2`)
    expect(first.body.items).toHaveLength(2)
    const second = await api(P.editor, 'GET', `${org()}/spec-projects/${p.id}/work-items?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`)
    expect(second.body.items.map((i: { title: string }) => i.title)).toEqual(['Also 100% nobody'])
    expect(second.body.nextCursor).toBeNull()
  })
})

describe('members', () => {
  test("removing a person from the project unassigns their open items with a system event; done items keep them", async () => {
    const p = await aProject()
    const open = await create(P.owner, p.id, { title: 'Open', assigneeId: P.editor.userId, status: 'in_progress' })
    const done = await create(P.owner, p.id, { title: 'Done', assigneeId: P.editor.userId, status: 'done' })
    expect((await api(P.owner, 'DELETE', `${org()}/spec-projects/${p.id}/members/${P.editor.userId}`)).status).toBe(204)
    const after = await api(P.owner, 'GET', item(open.body.key))
    expect(after.body).toMatchObject({ assigneeId: null, version: 2 })
    expect((await api(P.owner, 'GET', item(done.body.key))).body.assigneeId).toBe(P.editor.userId)
    const events = await api(P.owner, 'GET', `${item(open.body.key)}/events`)
    expect(events.body.items.find((e: { field: string }) => e.field === 'assignee')).toMatchObject({ source: 'system', actorUserId: null, old: P.editor.userId, new: null })
    const notified = await scalar(w.t.admin`select count(*)::int from notifications where org_id = ${A} and type like 'specs.work_item.%'`)
    expect(notified).toBe(0)
  })
})

describe('limits', () => {
  test('the 20,001st item of a project is 422 limit_reached, and the refusal takes no number', async () => {
    const p = await aProject()
    await w.t.admin`
      insert into work_items (id, org_id, project_id, number, title, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${p.id}, g, 'Bulk ' || g, now(), now() from generate_series(1, 20000) g`
    await w.t.admin`update spec_projects set next_item_number = 20001 where id = ${p.id}`
    const res = await create(P.editor, p.id, { title: 'One too many' })
    expect(res.status).toBe(422)
    expect(res.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'work_items_per_project', max: 20_000 } })
    expect(await scalar(w.t.admin`select next_item_number from spec_projects where id = ${p.id}`)).toBe(20_001)
    // the list still pages through them by key
    const page = await api(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/work-items?limit=100&q=19999`)
    expect(page.body.items.map((i: { key: string }) => i.key)).toEqual([`${p.key}-19999`])
  })
})
