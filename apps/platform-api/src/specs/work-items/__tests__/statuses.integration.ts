/**
 * WI-4 on PostgreSQL through HTTP: a project's own work item statuses. A private project P of A with an Owner, a
 * project Admin, an Editor and a Viewer; a second project Q; the owner of B.
 *
 * - A project that never customised its statuses: the seven built-in ones (`id: null`), items with `statusId: null`.
 * - Rights: everyone who can view reads; only the project's admins replace or reset (403 for Editors and Viewers);
 *   another organisation 404; signed out 401.
 * - Acceptance: "In review" renamed "QA" shows QA on the item, the list, the groups, the dependencies and the brief;
 *   a program setting `in_review` puts an item in QA. "Ready for release" added in In review is a group (a board
 *   column) of its own, a move target, a filter and a sort place after QA.
 * - The list's rules: at least one per category, at most 20, unique names ignoring case and spaces, one default in
 *   Backlog or Ready, 40 characters (emoji and other scripts count as one), no control characters, a status keeps its
 *   category, a status deleted meanwhile (409 `status_gone`), a stale `revision` (409 `version_conflict`), two
 *   replaces at once.
 * - Items: the default status for new items (people and programs), `statusId` of another project or category (400),
 *   moves within a category (history `customStatus`), cancel and restore back to the same status, a Canceled column,
 *   bulk edit, a deleted status moving its items to the first left in the category (no new version), reset.
 * - Every rule by category: Blocked needs a reason, programs may not set Done or Ready through a status of theirs,
 *   pull request sync and `tasks.md` set the category's first status, the trigger fills `status_id` for a row written
 *   without one (a release before this one).
 * - Audit rows name counts, never names.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { WORK_ITEM_STATUSES, WorkItemStatusList, type WorkItemStatus } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { applyStatusFromPullRequest, createWorkItem, updateWorkItem } from '../service.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
let projectP = ''
let projectQ = ''

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const statusesOf = (projectId = projectP, orgId = A) => `${org(orgId)}/spec-projects/${projectId}/work-item-statuses`
const item = (key: string) => `${org()}/work-items/${key}`
const api = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)

type Entry = { id?: string; name: string; category: WorkItemStatus; isDefault?: boolean; builtin?: true }

/** The seven built-in statuses as a PUT body's entries (Backlog the default). */
const builtIn = (): Entry[] =>
  WORK_ITEM_STATUSES.map((category) => ({ name: { backlog: 'Backlog', ready: 'Ready', blocked: 'Blocked', in_progress: 'In progress', in_review: 'In review', done: 'Done', canceled: 'Canceled' }[category], category, ...(category === 'backlog' ? { isDefault: true } : {}) }))

async function list(projectId = projectP, who = P.viewer): Promise<WorkItemStatusList> {
  const res = await api(who, 'GET', statusesOf(projectId))
  if (res.status !== 200) throw new Error(`GET statuses: ${res.status} ${JSON.stringify(res.body)}`)
  return WorkItemStatusList.parse(res.body)
}

async function replace(statuses: Entry[], opts: { who?: Person; projectId?: string; revision?: string; status?: number } = {}) {
  const res = await api(opts.who ?? P.admin, 'PUT', statusesOf(opts.projectId), { statuses, ...(opts.revision ? { revision: opts.revision } : {}) })
  if (res.status !== (opts.status ?? 200)) throw new Error(`PUT statuses: ${res.status} ${JSON.stringify(res.body)}`)
  return res
}

async function reset(projectId = projectP) {
  const res = await api(P.admin, 'DELETE', statusesOf(projectId))
  expect(res.status).toBe(200)
  return WorkItemStatusList.parse(res.body)
}

/** The current list as PUT entries (ids kept), with `change` applied to each. */
async function current(projectId = projectP): Promise<Entry[]> {
  return (await list(projectId)).items.map((s) => ({ ...(s.id ? { id: s.id } : {}), name: s.name, category: s.category, ...(s.isDefault ? { isDefault: true } : {}) }))
}

async function anItem(title: string, body: Record<string, unknown> = {}, who = P.editor, projectId = projectP): Promise<{ key: string; id: string; status: string; statusId: string | null; statusName: string | null; version: number }> {
  const res = await api(who, 'POST', `${org()}/spec-projects/${projectId}/work-items`, { title, ...body })
  if (res.status !== 201) throw new Error(`POST item: ${res.status} ${JSON.stringify(res.body)}`)
  return res.body
}

async function itemNow(key: string) {
  const res = await api(P.viewer, 'GET', item(key))
  expect(res.status).toBe(200)
  return res.body as { key: string; id: string; status: string; statusId: string | null; statusName: string | null; version: number; waitsFor: Array<{ key: string; statusName?: string | null }> }
}

async function patch(key: string, body: Record<string, unknown>, who = P.editor, status = 200) {
  const now = await itemNow(key)
  const res = await api(who, 'PATCH', item(key), { version: now.version, ...body })
  if (res.status !== status) throw new Error(`PATCH ${key} ${JSON.stringify(body)}: ${res.status} ${JSON.stringify(res.body)}`)
  return res.body
}

async function keysOf(query: string): Promise<string[]> {
  const res = await api(P.viewer, 'GET', `${org()}/spec-projects/${projectP}/work-items?${query}&limit=200`)
  if (res.status !== 200) throw new Error(`${query}: ${res.status} ${JSON.stringify(res.body)}`)
  return (res.body.items as Array<{ key: string }>).map((i) => i.key)
}

const byName = (l: WorkItemStatusList, name: string) => {
  const found = l.items.find((s) => s.name === name)
  if (!found?.id) throw new Error(`no status ${name}`)
  return found.id
}

const inA = <T>(fn: Parameters<OrgsWorld['t']['db']['withOrg']>[1], userId = P.owner.userId) => w.t.db.withOrg(A, fn, { userId }) as Promise<T>
const ctxOf = () => ({ audit: w.deps.auditSink, now: () => w.clock.now })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'wsts')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const who of ['admin', 'editor', 'viewer'] as const) {
    P[who] = await w.signIn(`wsts-${who}-${run}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: 'Statuses P', key: 'WSP', description: 'WI-4', visibility: 'private' })
      await putMember(tx, sctx, owner, p.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
      const q = await createProject(tx, sctx, owner, { name: 'Statuses Q', key: 'WSQ', description: 'WI-4', visibility: 'private' })
      await putMember(tx, sctx, owner, q.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, owner, q.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, q.id, P.viewer.userId, 'viewer')
      return { p: p.id, q: q.id }
    },
    { userId: P.owner.userId },
  )
  projectP = made.p
  projectQ = made.q
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// each test starts with the per-person write limits unused, and P with the built-in statuses
beforeEach(async () => {
  w.clock.now += 3_601_000
  if ((await list()).custom) await reset()
})

describe('a project that never customised its statuses', () => {
  test('answers the seven built-in statuses with their items; items have no status id', async () => {
    const a = await anItem('Built-in one')
    await anItem('Built-in two', { status: 'in_review' })
    const l = await list()
    expect(l).toMatchObject({ projectId: projectP, custom: false, revision: 'builtin' })
    expect(l.items.map((s) => [s.id, s.name, s.category, s.isDefault])).toEqual([
      [null, 'Backlog', 'backlog', true],
      [null, 'Ready', 'ready', false],
      [null, 'Blocked', 'blocked', false],
      [null, 'In progress', 'in_progress', false],
      [null, 'In review', 'in_review', false],
      [null, 'Done', 'done', false],
      [null, 'Canceled', 'canceled', false],
    ])
    expect(l.items.find((s) => s.category === 'in_review')!.itemCount).toBeGreaterThanOrEqual(1)
    expect(a).toMatchObject({ status: 'backlog', statusId: null, statusName: null })
    const groups = (await api(P.viewer, 'GET', `${org()}/spec-projects/${projectP}/work-items/groups?groupBy=status`)).body
    expect(groups.groups.map((g: { value: string }) => g.value)).toEqual([...WORK_ITEM_STATUSES])
  })
})

describe('rights', () => {
  test('everyone who can view reads; Editors and Viewers may not change them; another organisation 404; signed out 401', async () => {
    for (const who of [P.owner, P.admin, P.editor, P.viewer]) expect((await api(who, 'GET', statusesOf())).status).toBe(200)
    for (const who of [P.editor, P.viewer]) {
      expect((await api(who, 'PUT', statusesOf(), { statuses: builtIn() })).status).toBe(403)
      expect((await api(who, 'DELETE', statusesOf())).status).toBe(403)
    }
    expect((await list()).custom).toBe(false)
    expect((await api(P.outsider, 'GET', statusesOf())).status).toBe(404)
    expect((await api(P.outsider, 'PUT', statusesOf(), { statuses: builtIn() })).status).toBe(404)
    expect((await api(P.outsider, 'GET', statusesOf(projectP, c.orgB.id))).status).toBe(404)
    expect((await api(null, 'GET', statusesOf())).status).toBe(401)
    // the project's admin and the organisation's owner may
    await replace(builtIn(), { who: P.admin })
    await replace(await current(), { who: P.owner })
  })
})

describe('acceptance', () => {
  test('"In review" renamed "QA" shows QA everywhere; a program setting in_review puts an item in QA', async () => {
    const waiting = await anItem('Waits for the reviewed one')
    const reviewed = await anItem('Reviewed before the rename', { status: 'in_review' })
    await api(P.editor, 'POST', `${item(waiting.key)}/dependencies`, { waitsFor: reviewed.key })
    const entries = builtIn().map((e) => (e.category === 'in_review' ? { ...e, name: 'QA' } : e))
    const after = WorkItemStatusList.parse((await replace(entries)).body)
    expect(after.custom).toBe(true)
    expect(after.items.map((s) => s.name)).toEqual(['Backlog', 'Ready', 'Blocked', 'In progress', 'QA', 'Done', 'Canceled'])
    const qa = byName(after, 'QA')
    expect(after.items.find((s) => s.id === qa)!.itemCount).toBeGreaterThanOrEqual(1)

    // the item that was in review before is in QA: its page, the list, the groups, the dependency, the brief
    expect(await itemNow(reviewed.key)).toMatchObject({ status: 'in_review', statusId: qa, statusName: 'QA' })
    const row = (await api(P.viewer, 'GET', `${org()}/spec-projects/${projectP}/work-items?q=${reviewed.key}&fields=status`)).body.items[0]
    expect(row).toMatchObject({ key: reviewed.key, status: 'in_review' })
    const full = (await api(P.viewer, 'GET', `${org()}/spec-projects/${projectP}/work-items?q=${reviewed.key}`)).body.items[0]
    expect(full).toMatchObject({ statusId: qa, statusName: 'QA' })
    const groups = (await api(P.viewer, 'GET', `${org()}/spec-projects/${projectP}/work-items/groups?groupBy=status`)).body
    expect(groups.groups.find((g: { value: string }) => g.value === qa)).toMatchObject({ name: 'QA' })
    expect((await itemNow(waiting.key)).waitsFor[0]).toMatchObject({ key: reviewed.key, statusName: 'QA' })
    const waits = (await api(P.viewer, 'GET', `${org()}/spec-projects/${projectP}/work-items?q=${waiting.key}&fields=waitsFor`)).body.items[0].waitsFor
    expect(waits).toEqual([{ key: reviewed.key, status: 'in_review', statusName: 'QA', dueDate: null }])
    const brief = (await api(P.viewer, 'GET', `${item(reviewed.key)}?include=brief`)).body.brief as string
    expect(brief).toContain('Status: QA (in review)')

    // a program sets the category: an agent moves an item from In progress to in_review, which is QA now
    const agentItem = await anItem('Agent work', { status: 'in_progress', assigneeId: P.editor.userId })
    const moved = await inA(async (tx) => updateWorkItem(tx as never, ctxOf(), { userId: P.editor.userId, source: 'mcp' }, agentItem.id, { status: 'in_review' }), P.editor.userId)
    expect(moved).toMatchObject({ status: 'in_review', statusId: qa, statusName: 'QA' })
    // and a person setting the category does the same
    const personItem = await anItem('Person work', { status: 'ready' })
    expect(await patch(personItem.key, { status: 'in_review' })).toMatchObject({ statusId: qa, statusName: 'QA' })
    // the history of the move names the statuses (`customStatus`, with the category's own row)
    const events = (await api(P.viewer, 'GET', `${item(personItem.key)}/events?limit=100`)).body.items as Array<{ field: string; old: unknown; new: unknown }>
    expect(events.find((e) => e.field === 'customStatus')).toMatchObject({ new: { id: qa, name: 'QA' } })
    expect(events.find((e) => e.field === 'status')).toMatchObject({ old: 'ready', new: 'in_review' })
  })

  test('"Ready for release" added in In review is a board column, a move target, a filter and a sort place after QA', async () => {
    const entries: Entry[] = builtIn().flatMap((e) => (e.category === 'in_review' ? [{ ...e, name: 'QA' }, { name: 'Ready for release', category: 'in_review' as const }] : [e]))
    const l = WorkItemStatusList.parse((await replace(entries)).body)
    const qa = byName(l, 'QA')
    const release = byName(l, 'Ready for release')
    expect(l.items.map((s) => s.name)).toEqual(['Backlog', 'Ready', 'Blocked', 'In progress', 'QA', 'Ready for release', 'Done', 'Canceled'])

    const groups = (await api(P.viewer, 'GET', `${org()}/spec-projects/${projectP}/work-items/groups?groupBy=status`)).body
    expect(groups.groups.map((g: { name: string }) => g.name)).toEqual(['Backlog', 'Ready', 'Blocked', 'In progress', 'QA', 'Ready for release', 'Done', 'Canceled'])

    const one = await anItem('Ship it', { status: 'in_review' })
    expect(one).toMatchObject({ statusId: qa, statusName: 'QA' })
    // a move to the column of Ready for release
    const res = await api(P.editor, 'POST', `${item(one.key)}/move`, { version: one.version, statusId: release })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ status: 'in_review', statusId: release, statusName: 'Ready for release', version: one.version + 1 })
    const groupsAfter = (await api(P.viewer, 'GET', `${org()}/spec-projects/${projectP}/work-items/groups?groupBy=status`)).body
    expect(groupsAfter.groups.find((g: { value: string }) => g.value === release).count).toBeGreaterThanOrEqual(1)

    // the filter, and the filter with its category
    const two = await anItem('Still in QA', { statusId: qa })
    expect(await keysOf(`statusId=${release}`)).toContain(one.key)
    expect(await keysOf(`statusId=${release}`)).not.toContain(two.key)
    expect(await keysOf(`status=in_review&statusId=${release}`)).toEqual(expect.arrayContaining([one.key]))
    expect(await keysOf(`status=done&statusId=${release}`)).toEqual([])
    // the sort: QA before Ready for release, both after In progress and before Done, both ways
    const sorted = await keysOf('status=in_review&sort=status')
    expect(sorted.indexOf(two.key)).toBeLessThan(sorted.indexOf(one.key))
    const reversed = await keysOf('status=in_review&sort=-status')
    expect(reversed.indexOf(one.key)).toBeLessThan(reversed.indexOf(two.key))
    // cursor pages over the status sort read every item once
    const all = new Set<string>()
    let cursor: string | null = null
    do {
      const page: { status: number; body: { items: Array<{ key: string }>; nextCursor: string | null } } = await api(P.viewer, 'GET', `${org()}/spec-projects/${projectP}/work-items?sort=status&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      expect(page.status).toBe(200)
      for (const i of page.body.items) {
        expect(all.has(i.key)).toBe(false)
        all.add(i.key)
      }
      cursor = page.body.nextCursor
    } while (cursor)
    expect(all.has(one.key) && all.has(two.key)).toBe(true)
  })
})

describe('the list', () => {
  test('refuses a list without every category, over 20, repeated names, a wrong default, long names and control characters', async () => {
    const bad = async (statuses: unknown, path?: string) => {
      const res = await api(P.admin, 'PUT', statusesOf(), { statuses })
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('validation_failed')
      if (path) expect(JSON.stringify(res.body.error.details)).toContain(path)
    }
    await bad(builtIn().filter((e) => e.category !== 'blocked'))
    await bad([...builtIn(), ...builtIn().slice(0, 6).map((e, i) => ({ name: `Extra ${i}`, category: e.category }))].slice(0, 7).concat(Array.from({ length: 14 }, (_, i) => ({ name: `More ${i}`, category: 'ready' as const }))))
    await bad(builtIn().concat([{ name: ' backlog ', category: 'ready' }]), 'name')
    await bad(builtIn().map((e) => ({ ...e, isDefault: false })))
    await bad(builtIn().map((e) => ({ ...e, isDefault: e.category === 'backlog' || e.category === 'ready' })))
    await bad(builtIn().map((e) => ({ ...e, isDefault: e.category === 'in_progress' })), 'isDefault')
    await bad(builtIn().map((e) => (e.category === 'done' ? { ...e, name: 'x'.repeat(41) } : e)))
    await bad(builtIn().map((e) => (e.category === 'done' ? { ...e, name: '   ' } : e)))
    await bad(builtIn().map((e) => (e.category === 'done' ? { ...e, name: 'Done\nnow' } : e)))
    await bad(builtIn().map((e) => (e.category === 'done' ? { ...e, name: 'Done', id: 'not-a-uuid' } : e)))
    expect((await list()).custom).toBe(false)

    // 20 statuses, 40 characters, other scripts and emoji are fine
    const twenty: Entry[] = [...builtIn(), ...Array.from({ length: 13 }, (_, i) => ({ name: `Étape ${i} 🚀`, category: 'in_progress' as const }))]
    twenty[5] = { ...twenty[5]!, name: 'ف'.repeat(40) }
    twenty[6] = { ...twenty[6]!, name: '🎉'.repeat(40) }
    const l = WorkItemStatusList.parse((await replace(twenty)).body)
    expect(l.items).toHaveLength(20)
    expect(l.items.find((s) => s.category === 'done')!.name).toBe('ف'.repeat(40))
    expect(l.items.find((s) => s.category === 'canceled')!.name).toBe('🎉'.repeat(40))
    // trimmed on the way in
    const trimmed = WorkItemStatusList.parse((await replace(builtIn().map((e) => (e.category === 'ready' ? { ...e, name: '  Triage  ' } : e)))).body)
    expect(trimmed.items.find((s) => s.category === 'ready')!.name).toBe('Triage')
  })

  test('a name that reads differently than it is (SEC-013) is refused when it is given, and stays where it was given before', async () => {
    const turned = 'Ready \u202Eesaeler'
    const withName = (entries: Entry[], name: string) => entries.map((e) => (e.category === 'ready' ? { ...e, name } : e))
    const refused = await api(P.admin, 'PUT', statusesOf(), { statuses: withName(builtIn(), turned) })
    const at = builtIn().findIndex((e) => e.category === 'ready')
    expect(refused).toMatchObject({ status: 400, body: { error: { details: [{ path: `body.statuses.${at}.name`, message: 'must not contain bidirectional control characters' }] } } })

    const first = WorkItemStatusList.parse((await replace(builtIn())).body).items
    const ready = first.find((s) => s.category === 'ready')!
    await w.t.admin`update spec_work_item_statuses set name = ${turned} where id = ${ready.id}`
    const kept = await current()
    // the list is sent whole: another change does not fail because of the old name
    const next = WorkItemStatusList.parse((await replace(kept.map((e) => (e.category === 'done' ? { ...e, name: 'Shipped' } : e)))).body).items
    expect(next.map((s) => s.name)).toEqual(expect.arrayContaining([turned, 'Shipped']))
    expect((await api(P.admin, 'PUT', statusesOf(), { statuses: withName(kept, `${turned}2`) })).status).toBe(400)
  })

  test('a status keeps its category; one deleted meanwhile is 409 status_gone; a stale revision is 409; reorder and default', async () => {
    const first = WorkItemStatusList.parse((await replace([...builtIn(), { name: 'Second ready', category: 'ready' }])).body)
    const entries = await current()
    // another category for an existing status: 400
    const moved = entries.map((e) => (e.name === 'Second ready' ? { ...e, category: 'backlog' as const } : e))
    const res = await api(P.admin, 'PUT', statusesOf(), { statuses: moved })
    expect(res.status).toBe(400)
    // an id the project does not have (deleted meanwhile, or another project's): 409 status_gone
    const qList = WorkItemStatusList.parse((await replace(builtIn(), { projectId: projectQ })).body)
    const foreign = entries.map((e) => (e.name === 'Second ready' ? { ...e, id: qList.items[0]!.id! } : e))
    const gone = await api(P.admin, 'PUT', statusesOf(), { statuses: foreign })
    expect(gone.status).toBe(409)
    expect(gone.body.error.details.reason).toBe('status_gone')
    // a stale revision: 409 with the list as it is
    await replace(entries.map((e) => (e.name === 'Second ready' ? { ...e, name: 'Triage' } : e)), { revision: first.revision })
    const stale = await api(P.admin, 'PUT', statusesOf(), { statuses: entries, revision: first.revision })
    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe('version_conflict')
    expect(stale.body.error.details.current.items.map((s: { name: string }) => s.name)).toContain('Triage')
    // reorder within a category and choose the other Ready as the default
    const now = await list()
    const reordered = now.items.map((s) => ({ id: s.id!, name: s.name, category: s.category, isDefault: s.name === 'Triage' }))
    const ready = reordered.filter((e) => e.category === 'ready').reverse()
    const rest = reordered.filter((e) => e.category !== 'ready')
    const done = WorkItemStatusList.parse((await replace([...ready, ...rest], { revision: now.revision })).body)
    expect(done.items.filter((s) => s.category === 'ready').map((s) => [s.name, s.isDefault])).toEqual([
      ['Triage', true],
      ['Ready', false],
    ])
    expect(done.revision).not.toBe(now.revision)
    // swapping two names in one change works (names are unique)
    const swapped = done.items.map((s) => ({ id: s.id!, name: s.name === 'Triage' ? 'Ready' : s.name === 'Ready' ? 'Triage' : s.name, category: s.category, isDefault: s.isDefault }))
    const after = WorkItemStatusList.parse((await replace(swapped)).body)
    expect(after.items.filter((s) => s.category === 'ready').map((s) => s.name)).toEqual(['Ready', 'Triage'])
    await reset(projectQ)
  })

  test('two replaces at once: both apply one after the other, or the stale one is refused', async () => {
    const l = await list()
    const one = builtIn().map((e) => (e.category === 'done' ? { ...e, name: 'Shipped' } : e))
    const two = builtIn().map((e) => (e.category === 'done' ? { ...e, name: 'Released' } : e))
    const answers = await Promise.all([api(P.admin, 'PUT', statusesOf(), { statuses: one, revision: l.revision }), api(P.owner, 'PUT', statusesOf(), { statuses: two, revision: l.revision })])
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409])
    const after = await list()
    expect(after.items.filter((s) => s.category === 'done')).toHaveLength(1)
  })

  test('names that are read the same are the same name', async () => {
    for (const twin of ['tried AT the counter', 'Tried\u00a0at the counter', 'Tried\u200b at  the counter', 'Ｔried at the counter']) {
      const res = await replace([...builtIn(), { name: 'Tried at the counter', category: 'in_progress' }, { name: twin, category: 'ready' }], { status: 400 })
      expect(JSON.stringify(res.body)).toContain('body.statuses.8.name')
    }
  })

  test('a status is deleted while an item goes into it: the item stays where it was, and whoever comes first with the item keeps the status until then', async () => {
    const l = WorkItemStatusList.parse((await replace([...builtIn(), { name: 'At the counter', category: 'in_progress' }])).body)
    const counter = byName(l, 'At the counter')
    const [a, b] = [await anItem('Into it'), await anItem('Into it too')]
    const asked: Array<Promise<{ status: number; body: unknown }>> = []
    await w.t.admin.begin(async (tx) => {
      await tx`delete from spec_work_item_statuses where id = ${counter}`
      asked.push(api(P.editor, 'PATCH', item(a.key), { version: a.version, statusId: counter }), api(P.editor, 'POST', `${org()}/spec-projects/${projectP}/work-items`, { title: 'New in it', statusId: counter }))
      await Bun.sleep(400)
    })
    for (const { status, body } of await Promise.all(asked)) {
      expect(status).toBe(400)
      expect(JSON.stringify(body)).toContain('must be a status of this project')
    }
    expect(await itemNow(a.key)).toMatchObject({ status: 'backlog', version: a.version })

    // many at once: every item is in a status that there is
    const again = WorkItemStatusList.parse((await replace([...(await current()), { name: 'At the counter', category: 'in_progress' }])).body)
    const next = byName(again, 'At the counter')
    const without = (await current()).filter((e) => e.id !== next)
    const [put, ...items] = await Promise.all([api(P.admin, 'PUT', statusesOf(), { statuses: without }), api(P.editor, 'PATCH', item(b.key), { version: b.version, statusId: next }), ...Array.from({ length: 6 }, (_, i) => api(P.editor, 'POST', `${org()}/spec-projects/${projectP}/work-items`, { title: `New ${i}`, statusId: next }))])
    expect(put!.status).toBe(200)
    expect(items.map((r) => r!.status).filter((s) => ![200, 201, 400].includes(s))).toEqual([])
    const lost = (await w.t.admin`select number from work_items i where org_id = ${A} and project_id = ${projectP} and not exists (select 1 from spec_work_item_statuses s where s.id = i.status_id and s.category = i.status)`) as unknown[]
    expect(lost).toEqual([])
  })

  test('the list is made, changed and reset while items are moved, edited and given a status: nobody gets a deadlock', async () => {
    const items = await Promise.all(Array.from({ length: 12 }, (_, n) => anItem(`Contended ${n}`, {}, P.editor, projectQ)))
    const answers: number[] = []
    for (let round = 0; round < 6; round++) {
      const said = await Promise.all([
        api(P.admin, 'PUT', statusesOf(projectQ), { statuses: [...builtIn(), ...(round % 2 === 0 ? [{ name: 'Ready for release', category: 'in_review' as const }] : [])] }),
        ...items.map(async ({ key }, n) => {
          const { version } = (await api(P.editor, 'GET', item(key))).body
          if (n % 3 === 0) return api(P.editor, 'POST', `${item(key)}/move`, { version, after: items[(n + 1) % items.length]!.key })
          return api(P.editor, 'PATCH', item(key), { version, status: round % 2 === 0 ? 'in_review' : 'ready' })
        }),
        ...(round === 3 ? [api(P.admin, 'DELETE', statusesOf(projectQ))] : []),
      ])
      answers.push(...said.map(({ status }) => status))
    }
    expect(answers.filter((status) => ![200, 409].includes(status))).toEqual([])
    await reset(projectQ)
  })

  test('a deleted status moves its items to the first status left in its category, without a new version; reset', async () => {
    const l = WorkItemStatusList.parse((await replace([...builtIn().map((e) => (e.category === 'in_review' ? { ...e, name: 'QA' } : e)), { name: 'Ready for release', category: 'in_review' }])).body)
    const release = byName(l, 'Ready for release')
    const qa = byName(l, 'QA')
    const a = await anItem('Release me', { statusId: release })
    expect(a.statusId).toBe(release)
    const entries = (await current()).filter((e) => e.name !== 'Ready for release')
    const after = WorkItemStatusList.parse((await replace(entries)).body)
    expect(after.items.some((s) => s.name === 'Ready for release')).toBe(false)
    const now = await itemNow(a.key)
    expect(now).toMatchObject({ status: 'in_review', statusId: qa, statusName: 'QA', version: a.version })
    const audit = (await w.t.admin`
      select details from audit_events where org_id = ${A} and action = 'specs.work_item_statuses.updated' order by occurred_at desc limit 1`) as Array<{ details: Record<string, unknown> }>
    expect(audit[0]!.details).toMatchObject({ project_id: projectP, removed: 1, itemsMoved: 1, statuses: 7, first: false })
    // names never go into the audit row
    expect(JSON.stringify(audit[0]!.details)).not.toContain('QA')

    // reset: the built-in statuses again, every item keeps its category
    const back = await reset()
    expect(back.custom).toBe(false)
    expect(await itemNow(a.key)).toMatchObject({ status: 'in_review', statusId: null, statusName: null, version: a.version })
    const resetAudit = (await w.t.admin`
      select details from audit_events where org_id = ${A} and action = 'specs.work_item_statuses.reset' order by occurred_at desc limit 1`) as Array<{ details: Record<string, unknown> }>
    expect(resetAudit[0]!.details).toMatchObject({ project_id: projectP, removed: 7 })
    // a reset of a project without its own statuses changes nothing
    expect((await reset()).custom).toBe(false)
  })

  test('the first list: the status marked builtin keeps its category\'s items wherever it is placed; without a mark they take the first', async () => {
    const a = await anItem('Was Ready', { status: 'ready' })
    expect(a.statusId).toBeNull()
    // "Ready for dev" placed before Ready, Ready marked as the built-in one: the item stays in Ready
    const withMark = builtIn().flatMap((e) => (e.category === 'ready' ? [{ name: 'Ready for dev', category: 'ready' as const }, { ...e, builtin: true as const }] : [{ ...e, builtin: true as const }]))
    const l = WorkItemStatusList.parse((await replace(withMark)).body)
    expect(l.items.filter((s) => s.category === 'ready').map((s) => s.name)).toEqual(['Ready for dev', 'Ready'])
    expect(await itemNow(a.key)).toMatchObject({ status: 'ready', statusId: byName(l, 'Ready'), statusName: 'Ready', version: a.version })
    expect(l.items.find((s) => s.name === 'Ready')!.itemCount).toBe(1)
    // once the project has its own statuses the mark is ignored (nothing moves)
    const again = await current()
    const n = WorkItemStatusList.parse((await replace([...again, { name: 'Later', category: 'ready', builtin: true }])).body)
    expect(await itemNow(a.key)).toMatchObject({ statusId: byName(n, 'Ready') })

    // without a mark: the items take the category's first status
    await reset()
    const plain = builtIn().flatMap((e) => (e.category === 'ready' ? [{ name: 'Ready for dev', category: 'ready' as const }, e] : [e]))
    const m = WorkItemStatusList.parse((await replace(plain)).body)
    expect(await itemNow(a.key)).toMatchObject({ status: 'ready', statusId: byName(m, 'Ready for dev') })

    // refused: a mark with an id, two marks in one category
    await reset()
    const twice = builtIn().flatMap((e) => (e.category === 'ready' ? [{ ...e, builtin: true as const }, { name: 'Ready 2', category: 'ready' as const, builtin: true as const }] : [e]))
    expect((await replace(twice, { status: 400 })).body.error.code).toBe('validation_failed')
    const own = WorkItemStatusList.parse((await replace(builtIn())).body)
    const withId = (await current()).map((e) => (e.category === 'ready' ? { ...e, builtin: true as const } : e))
    expect((await replace(withId, { status: 400, revision: own.revision })).body.error.code).toBe('validation_failed')
    await patch(a.key, { status: 'canceled' })
  })
})

describe('items', () => {
  test('new items start in the default status, for people and programs; statusId of another project or category is 400', async () => {
    const l = WorkItemStatusList.parse((await replace([...builtIn().map((e) => ({ ...e, isDefault: false })), { name: 'Triage', category: 'ready', isDefault: true }])).body)
    const triage = byName(l, 'Triage')
    expect(await anItem('Defaulted')).toMatchObject({ status: 'ready', statusId: triage, statusName: 'Triage' })
    // a category asked for: its first status
    expect(await anItem('Asked ready', { status: 'ready' })).toMatchObject({ status: 'ready', statusName: 'Ready' })
    // a program creating without a status gets the default too (not its choice, so not refused)
    const byProgram = await inA(async (tx) => createWorkItem(tx as never, ctxOf(), { userId: P.editor.userId, source: 'mcp' }, projectP, { title: 'From an agent' }), P.editor.userId)
    expect(byProgram).toMatchObject({ status: 'ready', statusId: triage })
    // but a program asking for a status of a category it may not set is refused
    await expect(inA(async (tx) => createWorkItem(tx as never, ctxOf(), { userId: P.editor.userId, source: 'mcp' }, projectP, { title: 'Asked by an agent', statusId: triage }), P.editor.userId)).rejects.toMatchObject({ code: 'needs_person' })
    // another project's status, a Canceled one, a status that is not of the category given
    const qList = WorkItemStatusList.parse((await replace(builtIn(), { projectId: projectQ })).body)
    for (const body of [{ statusId: qList.items[0]!.id }, { statusId: byName(l, 'Canceled') }, { statusId: triage, status: 'backlog' }]) {
      const res = await api(P.editor, 'POST', `${org()}/spec-projects/${projectP}/work-items`, { title: 'Refused', ...body })
      expect(res.status).toBe(400)
    }
    const res = await api(P.editor, 'POST', `${org()}/spec-projects/${projectP}/work-items`, { title: 'Consistent', statusId: triage, status: 'ready' })
    expect(res.status).toBe(201)
    await reset(projectQ)
  })

  test('a move within a category, cancel and restore back to the same status, a Canceled column, bulk edit', async () => {
    const l = WorkItemStatusList.parse((await replace([...builtIn().map((e) => (e.category === 'in_review' ? { ...e, name: 'QA' } : e)), { name: 'Ready for release', category: 'in_review' }, { name: "Won't do", category: 'canceled' }])).body)
    const qa = byName(l, 'QA')
    const release = byName(l, 'Ready for release')
    const wontDo = byName(l, "Won't do")
    const a = await anItem('Within', { statusId: qa })
    // QA to Ready for release: a change of its own (new version, history), same category
    const after = await patch(a.key, { statusId: release })
    expect(after).toMatchObject({ status: 'in_review', statusId: release, version: a.version + 1 })
    const events = (await api(P.viewer, 'GET', `${item(a.key)}/events?limit=100`)).body.items as Array<{ field: string; old: unknown; new: unknown }>
    expect(events.filter((e) => e.field === 'status')).toHaveLength(0)
    expect(events.find((e) => e.field === 'customStatus')).toMatchObject({ old: { id: qa, name: 'QA' }, new: { id: release, name: 'Ready for release' } })
    // the same status again changes nothing
    expect((await patch(a.key, { statusId: release })).version).toBe(after.version)

    // cancel, then restore: back to Ready for release, not to QA
    const canceled = await api(P.editor, 'POST', `${item(a.key)}/cancel`, {})
    expect(canceled.status).toBe(200)
    expect(canceled.body).toMatchObject({ status: 'canceled', statusName: 'Canceled' })
    const restored = await api(P.editor, 'POST', `${item(a.key)}/restore`, {})
    expect(restored.status).toBe(200)
    expect(restored.body).toMatchObject({ status: 'in_review', statusId: release, statusName: 'Ready for release' })

    // the board's column "Won't do" cancels into that status
    const moved = await api(P.editor, 'POST', `${item(a.key)}/move`, { version: restored.body.version, statusId: wontDo })
    expect(moved.status).toBe(200)
    expect(moved.body).toMatchObject({ status: 'canceled', statusId: wontDo, statusName: "Won't do" })
    // a column deleted meanwhile: 409 status_gone, the item stays
    const goneId = '01a2273d-97a2-7000-9e62-000000000000'
    const gone = await api(P.editor, 'POST', `${item(a.key)}/move`, { version: moved.body.version, statusId: goneId })
    expect(gone.status).toBe(409)
    expect(gone.body.error.details.reason).toBe('status_gone')

    // bulk edit to a status of the project's own; a Canceled one is refused
    const b = await anItem('Bulk one')
    const d = await anItem('Bulk two')
    const bulk = await api(P.editor, 'PATCH', `${org()}/spec-projects/${projectP}/work-items/bulk`, { items: [{ key: b.key, version: b.version }, { key: d.key, version: d.version }], set: { statusId: release } })
    expect(bulk.status).toBe(200)
    expect(bulk.body.items.map((i: { statusId: string }) => i.statusId)).toEqual([release, release])
    const refused = await api(P.editor, 'PATCH', `${org()}/spec-projects/${projectP}/work-items/bulk`, { items: [{ key: b.key, version: b.version + 1 }], set: { statusId: wontDo } })
    expect(refused.status).toBe(400)
  })
})

describe('every rule by category', () => {
  test('Blocked needs a reason; programs may not set Done or Ready through a status of theirs; pull request sync takes the first status', async () => {
    const l = WorkItemStatusList.parse(
      (await replace([...builtIn().map((e) => (e.category === 'in_review' ? { ...e, name: 'QA' } : e.category === 'blocked' ? { ...e, name: 'Waiting' } : e)), { name: 'Shipped', category: 'done' }, { name: 'Ready for release', category: 'in_review' }])).body,
    )
    const a = await anItem('Rules', { status: 'in_progress', assigneeId: P.editor.userId })
    // a custom Blocked status without a reason: 422
    const blocked = await api(P.editor, 'PATCH', item(a.key), { version: a.version, statusId: byName(l, 'Waiting') })
    expect(blocked.status).toBe(422)
    expect(blocked.body.error.code).toBe('blocked_reason_required')
    expect((await patch(a.key, { statusId: byName(l, 'Waiting'), blockedReason: 'Needs keys' })).status).toBe('blocked')
    // a program setting a Done status without a merged pull request: needs_person
    await expect(inA(async (tx) => updateWorkItem(tx as never, ctxOf(), { userId: P.editor.userId, source: 'mcp' }, a.id, { statusId: byName(l, 'Shipped') }), P.editor.userId)).rejects.toMatchObject({ code: 'needs_person' })
    // a program may set a status of In review: the one it names
    const byAgent = await inA(async (tx) => updateWorkItem(tx as never, ctxOf(), { userId: P.editor.userId, source: 'mcp' }, a.id, { statusId: byName(l, 'Ready for release') }), P.editor.userId)
    expect(byAgent).toMatchObject({ status: 'in_review', statusName: 'Ready for release' })

    // pull request sync sets a category: the item goes to its first status
    const b = await anItem('Synced', { status: 'in_progress' })
    const synced = await inA(async (tx) => applyStatusFromPullRequest(tx as never, ctxOf(), b.id, 'in_review', { host: 'github', name: 'acme/app#12' }))
    expect(synced).toMatchObject({ status: 'in_review', statusName: 'QA' })
    const events = (await api(P.viewer, 'GET', `${item(b.key)}/events?limit=100`)).body.items as Array<{ field: string; source: string; sourceRef: string | null; new: unknown }>
    expect(events.find((e) => e.field === 'customStatus')).toMatchObject({ source: 'github', sourceRef: 'acme/app#12', new: { name: 'QA' } })
  })

  test('the trigger gives a row written without a status id the first status of its category (an older release), and keeps one of another project out', async () => {
    const l = WorkItemStatusList.parse((await replace(builtIn().map((e) => (e.category === 'done' ? { ...e, name: 'Shipped' } : e)))).body)
    const a = await anItem('Old release')
    await w.t.admin`update work_items set status = 'done' where id = ${a.id}`
    expect(await itemNow(a.key)).toMatchObject({ status: 'done', statusName: 'Shipped', statusId: byName(l, 'Shipped') })
    // an id of another category is replaced by the item's category's first
    await w.t.admin`update work_items set status_id = ${byName(l, 'Backlog')} where id = ${a.id}`
    expect(await itemNow(a.key)).toMatchObject({ status: 'done', statusName: 'Shipped' })
    // another project's status cannot be set (the trigger and the foreign key)
    const qList = WorkItemStatusList.parse((await replace(builtIn(), { projectId: projectQ })).body)
    await w.t.admin`update work_items set status_id = ${qList.items.find((s) => s.category === 'done')!.id} where id = ${a.id}`
    expect(await itemNow(a.key)).toMatchObject({ statusName: 'Shipped' })
    await reset(projectQ)
  })
})

describe('a project archived meanwhile', () => {
  test('its statuses are refused as not found, like its work items; nothing is written', async () => {
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const r = await w.t.db.withOrg(A, async (tx) => (await createProject(tx, sctx, owner, { name: 'Statuses R', key: 'WSR', description: 'WI-4', visibility: 'private' })).id, { userId: P.owner.userId })
    const before = await list(r, P.owner)
    expect((await api(P.owner, 'DELETE', `${org()}/spec-projects/${r}`)).status).toBe(202)
    const items = await api(P.owner, 'GET', `${org()}/spec-projects/${r}/work-items`)
    expect((await api(P.owner, 'GET', statusesOf(r))).status).toBe(items.status)
    expect((await api(P.owner, 'PUT', statusesOf(r), { statuses: builtIn(), revision: before.revision })).status).toBe(404)
    expect((await api(P.owner, 'DELETE', statusesOf(r))).status).toBe(404)
    const [{ n }] = (await w.t.admin`select count(*)::int as n from spec_work_item_statuses where project_id = ${r}`) as [{ n: number }]
    expect(n).toBe(0)
  })
})
