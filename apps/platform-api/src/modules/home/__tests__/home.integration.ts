/**
 * The first page of an organisation on PostgreSQL (docs/cloud/home.md): each kind of what waits for a person, with who
 * sees it and how it leaves the list; the agents at work; what a person did last and what the others did today, without
 * what they may not see; and what administrators still have to set up. Run by `bun run test:platform home/__tests__`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ORG_HOME_LIMITS, OrgHomeResponse, OrgSetupResponse, type OrgHome, type OrgHomeWaitingEntry } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../../specs/store.ts'
import { closePackageReading } from '../../../studio/reading/index.ts'
import { releasesWorld, type ReleasesWorld } from '../../../studio/releases/__tests__/releases-world.ts'

setDefaultTimeout(60_000)

const HOUR = 3_600_000
let r: ReleasesWorld
let w: ReleasesWorld['m']['w']
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'mia' | 'viewer' | 'outsider', Person>
let repository = ''

beforeAll(async () => {
  r = await releasesWorld('home')
  w = r.m.w
  A = r.m.c.orgA.id
  const { owner, admin, editor, viewer } = r.m.c.members.A
  Object.assign(P, { owner, admin, editor, viewer, outsider: r.m.c.members.B.owner })
  P.mia = await w.signIn(`home-mia-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.mia, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const installation = Bun.randomUUIDv7()
  repository = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, created_at, updated_at)
    values (${installation}, ${A}, 'github', '7001', 'home-org', 'organization', 'selected', '{}'::jsonb, now(), now())`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${A}, ${installation}, 'github', '9001', 'home-org/shop', 'main', true, 'https://github.com/home-org/shop', 'https://github.com/home-org/shop.git', now())`
}, 120_000)

afterAll(async () => {
  closePackageReading()
  await w?.close()
}, 60_000)

const now = (back = 0) => new Date(w.clock.now - back)
const home = async (who: Person): Promise<OrgHome> => {
  const { status, body } = await w.call(who, 'GET', `/api/v1/orgs/${A}/home`)
  expect([status, body.error?.message]).toEqual([200, undefined])
  return OrgHomeResponse.parse(body)
}
const waiting = async <K extends OrgHomeWaitingEntry['kind']>(who: Person, kind: K) => (await home(who)).waiting.filter((entry): entry is Extract<OrgHomeWaitingEntry, { kind: K }> => entry.kind === kind)
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg>[1], who = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId }) as Promise<T>

let keys = 0
/** A private project that the owner made; the editor and Mia are in it, the viewer is not. */
async function project(visibility: 'private' | 'organisation' = 'private'): Promise<{ id: string; key: string }> {
  const key = `HP${String(++keys).padStart(2, '0')}`
  return inA(async (tx) => {
    const { id } = await createProject(tx, sctx, { userId: P.owner.userId, source: 'person' }, { name: `Shop ${keys}`, key, visibility })
    for (const who of [P.editor, P.mia]) await putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, id, who.userId, 'editor')
    return { id, key }
  })
}
async function spec(projectId: string, name: string, by = P.owner): Promise<{ id: string; slug: string; requirements: string }> {
  return inA(async (tx) => {
    const made = await createSpec(tx, sctx, { userId: by.userId, source: 'person' }, projectId, { name, type: 'feature', flow: 'requirements-first', markdown: { requirements: '# Requirements\n\nThe shop keeps the basket.\n' } })
    const requirements = made.documents.find(({ kind }) => kind === 'requirements')!
    return { id: made.spec.id, slug: made.spec.slug, requirements: requirements.id }
  }, by)
}
async function workspace(owner: Person, others: Person[] = []): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${A}, ${`home-${id.slice(-8)}`}, ${owner.userId}, 'interactive', 'stopped', 'stopped', now(), 'fake', now())`
  for (const [person, role] of [[owner, 'owner'], ...others.map((other) => [other, 'editor'])] as Array<[Person, string]>) {
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${person.userId}, ${role}, ${owner.userId}, now())`
  }
  return id
}
interface RunOptions { status: string; by: Person; workspaceId: string; url?: string; spent?: number; back?: number; thread?: string }
async function run(projectId: string, title: string, { status, by, workspaceId, url, spent = 0, back = HOUR, thread = 't-1' }: RunOptions): Promise<{ id: string; key: string; item: string }> {
  const item = (await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/work-items`, { title })).body as { id: string; key: string }
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, spent_usd, status, thread_id, runner_project_id, pr_url, created_at, started_at, updated_at, last_event_at, finished_at)
    values (${id}, ${A}, ${projectId}, ${item.id}, ${workspaceId}, ${repository}, ${by.userId}, 5, ${spent}, ${status}, ${thread}, 'shop', ${url ?? null}, ${now(back)}, ${now(back)}, ${now(back)}, ${now(back)}, ${status === 'finished' ? now(back) : null})`
  return { id, key: item.key, item: item.id }
}

describe('what waits for a person', () => {
  test('an approval waits for the people it was asked of, and is gone when they approve', async () => {
    const p = await project()
    const s = await spec(p.id, 'Loyalty points')
    const asked = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/specs/${s.id}/phases/requirements/review-requests`, { userIds: [P.admin.userId] })
    expect(asked.status).toBe(201)
    expect(await waiting(P.admin, 'approval')).toEqual([
      expect.objectContaining({ projectKey: p.key, specSlug: s.slug, specName: 'Loyalty points', phase: 'requirements', standsInFor: null }),
    ])
    for (const who of [P.owner, P.editor, P.mia, P.viewer]) expect(await waiting(who, 'approval')).toEqual([])
    const revision = ((await w.t.admin`select revision from spec_documents where id = ${s.requirements}`) as Array<{ revision: string }>)[0]!.revision
    const approved = await w.call(P.admin, 'POST', `/api/v1/orgs/${A}/specs/${s.id}/phases/requirements/approve`, { revision: Number(revision) })
    expect([approved.status, approved.body.error]).toEqual([200, undefined])
    expect(await waiting(P.admin, 'approval')).toEqual([])
  })

  test('an answer in a conversation waits until the person has read it', async () => {
    const p = await project()
    const s = await spec(p.id, 'Search')
    const thread = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${s.requirements}/comment-threads`, { anchor: { type: 'document' }, body: 'Which words?' })
    expect(thread.status).toBe(201)
    expect(await waiting(P.editor, 'comments')).toEqual([])
    w.clock.now += 1000
    expect((await w.call(P.mia, 'POST', `/api/v1/orgs/${A}/comment-threads/${thread.body.id}/comments`, { body: 'All of them.' })).status).toBe(201)
    expect(await waiting(P.editor, 'comments')).toEqual([
      expect.objectContaining({ projectKey: p.key, specSlug: s.slug, documentKind: 'requirements', title: 'Search', threads: 1, threadId: thread.body.id }),
    ])
    expect(await waiting(P.owner, 'comments')).toEqual([])
    w.clock.now += 1000
    expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/comment-threads/${thread.body.id}/read`)).status).toBe(204)
    expect(await waiting(P.editor, 'comments')).toEqual([])
  })

  test('a release waits for a second person, then for whoever signs it, and never for who wrote it', async () => {
    const id = await r.ready()
    const release = await r.ask(id)
    for (const who of [P.admin, P.owner]) expect(await waiting(who, 'release')).toEqual([expect.objectContaining({ step: 'approve', studioProjectId: id, releaseId: release.id, version: '1.0.0' })])
    for (const who of [P.editor, P.mia, P.viewer]) expect(await waiting(who, 'release')).toEqual([])
    await r.approve(id, release.id, P.admin)
    expect((await waiting(P.owner, 'release')).map(({ step }) => step)).toEqual(['sign'])
    await r.haveKey()
    await r.sign(id, release.id)
    expect(await waiting(P.owner, 'release')).toEqual([])
  })

  test('an agent that asks, and a pull request that is still open, wait for who gave the task', async () => {
    const p = await project()
    const ws = await workspace(P.mia)
    const asks = await run(p.id, 'Add an older basket', { status: 'needs_you', by: P.mia, workspaceId: ws })
    const url = 'https://github.com/home-org/shop/pull/7'
    const done = await run(p.id, 'Keep the basket', { status: 'finished', by: P.mia, workspaceId: ws, url, back: 100 * HOUR })
    // without a link the platform cannot tell whether it was merged, so an older one is not shown
    expect(await waiting(P.mia, 'pull_request')).toEqual([])
    const link = (state: string) => ({ repo: 'home-org/shop', number: 7, url, title: 'HP: basket', state, checks: 'passing', review: 'none' })
    await w.t.admin`insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin, created_at) values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, ${done.item}, 'pull_request', ${link('open')}::jsonb, 'thread', now())`
    const { waiting: list } = await home(P.mia)
    expect(list.slice(0, 2).map(({ kind }) => kind)).toEqual(['run', 'pull_request'])
    expect(list[0]).toMatchObject({ runId: asks.id, itemKey: asks.key, title: 'Add an older basket', workspaceId: ws, threadId: 't-1', runnerProjectId: 'shop' })
    expect(list[1]).toMatchObject({ runId: done.id, itemKey: done.key, url, checks: 'passing', review: 'none' })
    expect(await waiting(P.editor, 'run')).toEqual([])
    await w.t.admin`update work_item_links set ref = ${link('merged')}::jsonb where item_id = ${done.item}`
    expect(await waiting(P.mia, 'pull_request')).toEqual([])
  })

  test('QAL-1: a pull request is known by its number too, where the repository was renamed since the run ended; its own address goes first', async () => {
    const p = await project()
    const ws = await workspace(P.mia)
    const url = 'https://github.com/home-org/old-shop/pull/12'
    const done = await run(p.id, 'Keep the basket', { status: 'finished', by: P.mia, workspaceId: ws, url })
    const link = (repo: string, number: number, state: string) => w.t.admin`
      insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin, created_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, ${done.item}, 'pull_request', ${{ repo, number, url: `https://github.com/${repo}/pull/${number}`, title: 'HP: basket', state, checks: 'failing', review: 'none' }}::jsonb, 'thread', now())`
    const seen = async () => (await waiting(P.mia, 'pull_request')).filter((entry) => 'runId' in entry && entry.runId === done.id)
    // another pull request of the item says nothing about this one
    await link('home-org/shop', 2, 'merged')
    expect(await seen()).toEqual([expect.objectContaining({ url, checks: null })])
    await link('home-org/shop', 12, 'open')
    expect(await seen()).toEqual([expect.objectContaining({ url, checks: 'failing' })])
    await w.t.admin`update work_item_links set ref = ref || '{"state":"merged"}'::jsonb where item_id = ${done.item}`
    expect(await seen()).toEqual([])
    // number 12 of the other repository is merged, the run's own is open
    await link('home-org/old-shop', 12, 'open')
    expect(await seen()).toHaveLength(1)
  })

  test('a chat that waits is there once, until the notice is read, and only while the person has the workspace', async () => {
    const ws = await workspace(P.editor)
    const notice = async (thread: string, title: string, back: number) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into notifications (id, org_id, user_id, type, payload, created_at) values (${id}, ${A}, ${P.editor.userId}, 'thread.needs_you', ${{ workspaceId: ws, projectSlug: 'shop', threadId: thread, title }}::jsonb, ${now(back)})`
      return id
    }
    await notice('c-1', 'Plan the opening', 2 * HOUR)
    const newest = await notice('c-1', 'Plan the opening', HOUR)
    await notice('c-2', 'Long ago', 24 * 8 * HOUR)
    expect(await waiting(P.editor, 'chat')).toEqual([{ kind: 'chat', at: now(HOUR).toISOString(), title: 'Plan the opening', workspaceId: ws, runnerProjectId: 'shop', threadId: 'c-1' }])
    await w.t.admin`update notifications set read_at = now() where org_id = ${A} and user_id = ${P.editor.userId} and id <> ${newest}`
    expect(await waiting(P.editor, 'chat')).toHaveLength(1)
    await w.t.admin`delete from workspace_access where workspace_id = ${ws}`
    expect(await waiting(P.editor, 'chat')).toEqual([])
  })

  test('the page has the first of a long list, and says how many there are', async () => {
    const p = await project()
    const ws = await workspace(P.owner)
    for (let i = 0; i < ORG_HOME_LIMITS.waiting + 3; i++) await run(p.id, `Question ${i}`, { status: 'needs_you', by: P.owner, workspaceId: ws, thread: `q-${i}` })
    const { waiting: list, waitingTotal } = await home(P.owner)
    expect([list.length, waitingTotal]).toEqual([ORG_HOME_LIMITS.waiting, ORG_HOME_LIMITS.waiting + 3])
    await w.t.admin`update work_item_runs set status = 'stopped', finished_at = now() where project_id = ${p.id}`
  })
})

describe('the work', () => {
  test('agents at work: the person’s own first, with cost and limit; others’ only in projects they see', async () => {
    const [secret, open] = [await project(), await project('organisation')]
    const ws = await workspace(P.owner)
    const theirs = await run(secret.id, 'In a private project', { status: 'running', by: P.owner, workspaceId: ws, spent: 1.4 })
    const shared = await run(open.id, 'In a project of everybody', { status: 'queued', by: P.owner, workspaceId: ws, back: 2 * HOUR })
    const mine = await run(open.id, 'Mine', { status: 'running', by: P.mia, workspaceId: await workspace(P.mia), back: 5 * HOUR })
    const seen = (await home(P.mia)).running
    expect(seen.map(({ runId, mine: own, mayOpen }) => [runId, own, mayOpen])).toEqual([[mine.id, true, true], [theirs.id, false, false], [shared.id, false, false]])
    expect(seen[1]).toMatchObject({ title: 'In a private project', itemKey: theirs.key, status: 'running', spentUsd: 1.4, limitUsd: 5, withoutPrice: false })
    // built, and it cost nothing: the model has no price, and "$0.00 of $5.00" would say that the limit holds
    const built = (id: string, state: string) => w.t.admin`
      insert into work_item_run_steps (org_id, run_id, round, step, state) values (${A}, ${id}, 1, 'build', ${state}) on conflict (org_id, run_id, round, step) do update set state = excluded.state`
    const unknown = async () => (await home(P.mia)).running.filter((one) => one.withoutPrice).map((one) => one.runId)
    for (const id of [mine.id, theirs.id]) await built(id, 'running')
    expect(await unknown()).toEqual([])
    for (const id of [mine.id, theirs.id]) await built(id, 'done')
    expect(await unknown()).toEqual([mine.id])
    expect((await home(P.viewer)).running.map(({ runId }) => runId).sort()).toEqual([shared.id, mine.id].sort())
    await w.t.admin`update work_item_runs set status = 'finished', finished_at = now() where org_id = ${A} and status in ('queued', 'running')`
    expect((await home(P.mia)).running).toEqual([])
  })

  test('where a person stopped: their specs, agents and chats, the newest first, and nobody else’s', async () => {
    const p = await project()
    w.clock.now += HOUR
    const s = await spec(p.id, 'Refund letters', P.mia)
    const agent = await r.m.project()
    const ws = await workspace(P.mia, [P.editor])
    const instance = Bun.randomUUIDv7()
    await w.t.admin`insert into runner_instances (id, org_id, workspace_id, resource_class, image, started_at) values (${instance}, ${A}, ${ws}, 'small', 'test', now())`
    const said = (who: Person, payload: object, back: number) => w.t.admin`
      insert into runner_events (id, org_id, workspace_id, runner_instance_id, type, at, received_at, user_id, payload)
      values (${Bun.randomUUIDv7()}, ${A}, ${ws}, ${instance}, 'session.turn_finished', ${now(back)}, now(), ${who.userId}, ${payload}::jsonb)`
    await said(P.mia, { sessionId: 's-1', title: 'Compare the contracts' }, -HOUR)
    await said(P.mia, { sessionId: 's-1', title: 'Compare contracts' }, -30 * 60_000)
    await said(P.mia, { sessionId: 's-2' }, -HOUR)
    await said(P.editor, { sessionId: 's-3', title: 'What the editor asked' }, -HOUR)
    const recent = (await home(P.mia)).recent
    expect(recent[0]).toMatchObject({ kind: 'chat', title: 'Compare the contracts', sessionId: 's-1', workspaceId: ws })
    expect(recent[1]).toMatchObject({ kind: 'spec', specSlug: s.slug, specName: 'Refund letters', projectKey: p.key })
    expect(recent.filter(({ kind }) => kind === 'chat')).toHaveLength(1)
    // the spec opens where the person was: in the document that they worked on last, not at its next step
    const did = (verb: string, documentId: string | null, data: object, who: Person = P.mia) => w.t.admin`
      insert into spec_activity (org_id, project_id, actor_user_id, source, verb, object_type, object_id, spec_id, document_id, data) values (${A}, ${p.id}, ${who.userId}, 'person', ${verb}, 'spec', ${s.id}, ${s.id}, ${documentId}, ${data}::jsonb)`
    const documentOf = async () => (await home(P.mia)).recent.flatMap((one) => (one.kind === 'spec' && one.specSlug === s.slug ? [one.document] : []))
    const [requirements] = await w.t.admin<Array<{ id: string }>>`select id from spec_documents where spec_id = ${s.id} and kind = 'requirements'`
    await did('specs.document.changed', requirements!.id, {})
    expect(await documentOf()).toEqual(['requirements'])
    // what belongs to no document, and what others do, changes nothing
    await did('specs.spec.renamed', null, {})
    await did('specs.document.changed', null, { phase: 'design' }, P.editor)
    expect(await documentOf()).toEqual(['requirements'])
    await did('specs.phase.approved', null, { phase: 'design' })
    expect(await documentOf()).toEqual(['design'])
    expect((await home(P.editor)).recent).toContainEqual(expect.objectContaining({ kind: 'agent', studioProjectId: agent }))
    expect((await home(P.viewer)).recent).toEqual([])
  })

  test('today: one line for each colleague, about what the reader may see', async () => {
    await w.t.admin`delete from spec_activity where org_id = ${A}`
    w.clock.now += 48 * HOUR
    await w.t.admin`update memberships set created_at = ${now(72 * HOUR)} where org_id = ${A}`
    const [secret, open] = [await project(), await project('organisation')]
    const hidden = await spec(secret.id, 'Hidden from the viewer', P.editor)
    const s = await spec(open.id, 'Checkout', P.mia)
    await w.t.admin`update spec_activity set at = ${now(HOUR)} where org_id = ${A}`
    const all = (await home(P.owner)).today
    expect(all.map(({ kind, userId }) => [kind, userId]).sort()).toEqual([['started', P.editor.userId], ['started', P.mia.userId]].sort())
    expect(all.find(({ userId }) => userId === P.editor.userId)).toMatchObject({ specSlug: hidden.slug })
    expect((await home(P.viewer)).today).toEqual([expect.objectContaining({ kind: 'started', userId: P.mia.userId, specSlug: s.slug, projectKey: open.key })])
    expect((await home(P.mia)).today.map(({ userId }) => userId)).toEqual([P.editor.userId])
    w.clock.now += 25 * HOUR
    expect((await home(P.owner)).today).toEqual([])
  })

  test('somebody who joined today is told of, and people without a name are not', async () => {
    const name = `Nora ${keys}`
    const nora = await w.signIn(`nora-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, nora, 'viewer')
    await w.t.admin`update memberships set created_at = ${now(HOUR)} where org_id = ${A} and user_id = ${nora.userId}`
    await w.t.admin`update users set display_name = ${name} where id = ${nora.userId}`
    expect((await home(P.owner)).today).toEqual([{ kind: 'joined', at: now(HOUR).toISOString(), userId: nora.userId, person: name }])
    await w.t.admin`update users set display_name = null where id = ${nora.userId}`
    expect((await home(P.owner)).today).toEqual([])
  })
})

describe('what is ready', () => {
  test('everybody sees the model, the repositories, the limit of a task and who can help', async () => {
    const { facts } = await home(P.viewer)
    expect(facts).toMatchObject({ aiModel: 'none', taskLimitUsd: w.deps.config.handoff.defaultBudgetUsd })
    expect(facts.repositories).toBe(1)
    expect(typeof facts.helper).toBe('string')
  })

  test('administrators see each step as it is now; others and strangers see nothing', async () => {
    const setup = async (who: Person) => w.call(who, 'GET', `/api/v1/orgs/${A}/setup`)
    const before = OrgSetupResponse.parse((await setup(P.admin)).body)
    expect(before).toMatchObject({ aiModel: 'none', people: { invited: 0 }, git: { connections: 1, repositories: 1 }, limits: { policySaved: false } })
    expect(['off', 'not_in_plan']).toContain(before.signIn)
    expect((await w.call(P.admin, 'POST', `/api/v1/orgs/${A}/invitations`, { email: 'new@a.test', role: 'viewer' })).status).toBe(201)
    expect((await w.call(P.admin, 'PUT', `/api/v1/orgs/${A}/ai-policy`, { expectedVersion: 0, allowedModels: null, allowedMcpServers: null, defaultPermissionMode: null, allowWorkspaceConnections: true, defaultConnectionSlug: null })).status).toBe(200)
    expect(OrgSetupResponse.parse((await setup(P.owner)).body)).toMatchObject({ people: { members: before.people.members, invited: 1 }, limits: { policySaved: true } })
    expect((await setup(P.editor)).status).toBe(403)
    expect((await setup(P.viewer)).status).toBe(403)
    expect((await setup(P.outsider)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `/api/v1/orgs/${A}/home`)).status).toBe(404)
    expect((await w.call(null, 'GET', `/api/v1/orgs/${A}/home`)).status).toBe(401)
  })
})
