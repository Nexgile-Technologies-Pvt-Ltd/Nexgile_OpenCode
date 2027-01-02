/**
 * SPC-11's routes on PostgreSQL through HTTP: the query (each filter and sort against the same question asked of the
 * table in SQL, every page of a cursor walk, `fields`), the groups, bulk edit (AC4: 150 items, one history entry each;
 * one stale item changes nothing and is named), move (AC7: the order kept, 1,000 moves and keys spread when they
 * grow; a version conflict, a deleted phase), idempotent replays (AC12), saved views (AC3, AC15), phases, "My work"
 * (AC10), member removal (AC16), and the 400s that open no transaction (AC11). The role matrix of each route is in
 * src/specs/__tests__/api.integration.ts and the other-organisation cases in test/tenant-isolation.integration.ts; the
 * 20,000-item timings in views-scale.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { encodeWorkItemCursor, SavedView, WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WorkItemGroups, WorkItemPhase, WorkItemQueryPage, type CreateWorkItemBody } from '@nexgile/platform-client'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { dbAuthorizer } from '../../../authz/authorize.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { moveWorkItem } from '../bulk.ts'
import { itemJson } from '../records.ts'
import { seededRandom } from '../seed-large.ts'
import { addDependency, createWorkItem, type WorkItemsContext } from '../service.ts'
import { createView, registerSavedViewHooks } from '../views.ts'
import { savedViewsPart } from '../views-export.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { sameTable } from '../../../../test/helpers/spreadsheet-tables.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
let wctx: WorkItemsContext
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>

beforeAll(async () => {
  registerSavedViewHooks()
  w = await orgsWorld()
  c = await twoOrgs(w, 'wkv')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const who of ['editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`wkv-${who}-${run}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  await w.t.admin`update users set display_name = 'Eda Editor' where id = ${P.editor.userId}`
  await w.t.admin`update users set display_name = 'Ola Owner' where id = ${P.owner.userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  wctx = { audit: w.deps.auditSink, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// each test starts with the per-person limits unused
beforeEach(() => {
  w.clock.now += 121_000
})

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const api = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const as = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const today = () => new Date(w.clock.now).toISOString().slice(0, 10)
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10)
const numbers = (items: Array<{ number: number }>) => items.map((i) => i.number)
const count = async (q: Promise<unknown>) => ((await q) as Array<{ n: number }>)[0]?.n ?? 0

let keys = 0
/** A private project of A owned by the owner, with the editor, commenter and viewer as their names say. */
async function aProject(): Promise<{ id: string; key: string }> {
  const key = `V${(++keys).toString(36).toUpperCase().padStart(3, '0')}`
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, as(P.owner), { name: `Views ${key}`, key, description: 'SPC-11', visibility: 'private' })
      await putMember(tx, sctx, as(P.owner), project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, as(P.owner), project.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, as(P.owner), project.id, P.viewer.userId, 'viewer')
      return { id: project.id, key }
    },
    { userId: P.owner.userId },
  )
}

/** Items made through SPC-10's service, in order. */
async function seed(projectId: string, list: Array<Partial<CreateWorkItemBody>>): Promise<Array<{ id: string; key: string; number: number }>> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const out: Array<{ id: string; key: string; number: number }> = []
      for (const [i, b] of list.entries()) {
        const row = await createWorkItem(tx, wctx, as(P.owner), projectId, { title: `Item ${i + 1}`, ...b } as CreateWorkItemBody)
        out.push({ id: row.id, key: itemJson(row).key, number: row.number })
      }
      return out
    },
    { userId: P.owner.userId },
  )
}

/** Every page of a query (`limit` items a page), following `nextCursor`. */
async function walk(who: Person, base: string, query: string, limit: number): Promise<{ items: any[]; pages: number }> {
  const items: any[] = []
  let cursor: string | null = null
  let pages = 0
  do {
    const sep = query ? '&' : ''
    const res = await api(who, 'GET', `${base}?${query}${sep}limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    expect(res.status).toBe(200)
    const page = WorkItemQueryPage.parse(res.body)
    items.push(...page.items)
    cursor = page.nextCursor
    if (++pages > 100) throw new Error('the walk does not end')
  } while (cursor)
  return { items, pages }
}

/** The numbers of the project's items `where` keeps, in `order` (the question asked of the table directly). */
async function sqlNumbers(projectId: string, where: string, order = 'w.number', params: unknown[] = []): Promise<number[]> {
  const rows = (await w.t.admin.unsafe(
    `select w.number from work_items w left join users ua on ua.id = w.assignee_user_id where w.project_id = $1 and (${where}) order by ${order}`,
    [projectId, ...params] as never[],
  )) as Array<{ number: number }>
  return rows.map((r) => r.number)
}

describe('the query', () => {
  let p: { id: string; key: string }
  let phases: string[] = []
  const base = () => `${org()}/spec-projects/${p.id}/work-items`

  beforeAll(async () => {
    p = await aProject()
    for (const name of ['Alpha', 'Beta']) {
      const res = await api(P.editor, 'POST', `${org()}/spec-projects/${p.id}/phases`, { name, startDate: today(), targetDate: addDays(today(), 30) })
      expect(res.status).toBe(201)
      phases.push(WorkItemPhase.parse(res.body).id)
    }
    const statuses = ['backlog', 'ready', 'in_progress', 'in_review', 'blocked', 'done'] as const
    const titles = ['Add search', 'Export reports', 'Fix sign in', 'Speed up search', 'Document the API', 'Remove legacy exports']
    const made = await seed(
      p.id,
      Array.from({ length: 30 }, (_, k) => {
        const i = k + 1
        const status = statuses[i % 6] as (typeof statuses)[number]
        const due = i % 3 === 2 ? null : addDays(today(), i - 12)
        return {
          title: `${titles[i % titles.length]} ${i}`,
          status,
          ...(status === 'blocked' ? { blockedReason: 'Waits for legal' } : {}),
          priority: WORK_ITEM_PRIORITIES[i % WORK_ITEM_PRIORITIES.length],
          ...(i % 3 === 0 ? { assigneeId: P.editor.userId } : i % 3 === 1 ? { assigneeId: P.owner.userId } : {}),
          ...(i % 4 === 0 ? { labels: ['UI'] } : i % 4 === 1 ? { labels: ['api', 'needs, review'] } : {}),
          ...(i % 2 === 0 ? { phaseId: phases[0] } : i % 5 === 0 ? { phaseId: phases[1] } : {}),
          ...(due ? { startDate: addDays(due, -3), dueDate: due } : {}),
        }
      }),
    )
    // item 7 (Ready) waits for item 8 (In progress): blocked without the Blocked status
    await w.t.db.withOrg(A, (tx) => addDependency(tx, wctx, as(P.owner), made[6]!.id, made[7]!.id), { userId: P.owner.userId })
    // item 5 is Done although the item it names is not: it waits for nothing any more
    await w.t.db.withOrg(A, (tx) => addDependency(tx, wctx, as(P.owner), made[4]!.id, made[7]!.id), { userId: P.owner.userId })
    await w.t.admin`analyze work_items`
  })

  test('each filter keeps the items SQL keeps', async () => {
    const t = today()
    const blockedSql = `w.status = 'blocked' or (w.status not in ('done', 'canceled') and exists (select 1 from work_item_dependencies d join work_items o on o.id = d.waits_for_id where d.item_id = w.id and o.status not in ('done', 'canceled')))`
    const label = (name: string) => `exists (select 1 from work_item_label_links ll join work_item_labels l on l.id = ll.label_id where ll.item_id = w.id and lower(l.name) = '${name}')`
    // two items by id (the live updates' read again), one in capitals
    const [i3, i6] = (await w.t.admin`select id::text as id from work_items where project_id = ${p.id} and number in (3, 6) order by number`) as Array<{ id: string }>
    const cases: Array<[string, string, unknown[]]> = [
      ['status=ready,in_progress', `w.status in ('ready', 'in_progress')`, []],
      ['labeled=true', `exists (select 1 from work_item_label_links ll where ll.item_id = w.id)`, []],
      ['labeled=false&status=ready', `not exists (select 1 from work_item_label_links ll where ll.item_id = w.id) and w.status = 'ready'`, []],
      ['dated=false', `w.start_date is null and w.due_date is null`, []],
      ['dated=true&priority=high', `(w.start_date is not null or w.due_date is not null) and w.priority = 'high'`, []],
      [`id=${i3!.id},${i6!.id.toUpperCase()}`, `w.number in (3, 6)`, []],
      ['priority=high&priority=urgent', `w.priority in ('high', 'urgent')`, []],
      ['assignee=me', `w.assignee_user_id = $2`, [P.editor.userId]],
      ['assignee=none', `w.assignee_user_id is null`, []],
      [`assignee=none,${P.owner.userId}`, `w.assignee_user_id is null or w.assignee_user_id = $2`, [P.owner.userId]],
      ['label=ui', label('ui'), []],
      [`label=${encodeURIComponent('needs, review')}`, label('needs, review'), []],
      ['phase=none', `w.phase_id is null`, []],
      [`phase=${phases[1]}`, `w.phase_id = $2`, [phases[1]]],
      ['blocked=true', blockedSql, []],
      ['blocked=false', `not (${blockedSql})`, []],
      ['due=overdue', `w.due_date < $2::date and w.status not in ('done', 'canceled')`, [t]],
      [`due=before:${addDays(t, 3)}`, `w.due_date < $2::date`, [addDays(t, 3)]],
      [`dates=${addDays(t, -2)}..${addDays(t, 4)}`, `coalesce(w.start_date, w.due_date) <= $3::date and coalesce(w.due_date, w.start_date) >= $2::date`, [addDays(t, -2), addDays(t, 4)]],
      ['q=search', `w.title ilike '%search%'`, []],
      [`q=${p.key}-5`, `w.number = 5`, []],
      ['q=17', `w.number = 17 or w.title ilike '%17%'`, []],
      ['status=ready,in_progress,in_review&assignee=me&label=UI', `w.status in ('ready', 'in_progress', 'in_review') and w.assignee_user_id = $2 and ${label('ui')}`, [P.editor.userId]],
    ]
    for (const [query, where, params] of cases) {
      const expected = await sqlNumbers(p.id, where, 'w.number', params)
      const got = await walk(P.editor, base(), query, 200)
      expect({ query, numbers: numbers(got.items) }).toEqual({ query, numbers: expected })
    }
    // `due=this_week` is Monday to Sunday of today (UTC without `tz`)
    const week = await walk(P.editor, base(), 'due=this_week', 200)
    for (const it of week.items) expect(it.dueDate >= addDays(t, -6) && it.dueDate <= addDays(t, 6)).toBe(true)
  })

  test('each sort, walked 4 items a page, gives the order SQL gives; nulls come last both ways', async () => {
    const prio = `array_position(array[${WORK_ITEM_PRIORITIES.map((v) => `'${v}'`).join(',')}], w.priority)`
    const stat = `array_position(array[${WORK_ITEM_STATUSES.map((v) => `'${v}'`).join(',')}], w.status)`
    const sorts: Array<[string, string]> = [
      ['', 'w.number'],
      ['sort=-key', 'w.number desc'],
      ['sort=due_date', 'w.due_date asc nulls last, w.number'],
      ['sort=-due_date', 'w.due_date desc nulls last, w.number'],
      ['sort=priority,-start_date', `${prio}, w.start_date desc nulls last, w.number`],
      ['sort=-status,title', `${stat} desc, w.title collate name_order, w.number`],
      ['sort=assignee', `ua.display_name collate name_order nulls last, w.number`],
      ['sort=-updated_at', 'w.updated_at desc, w.number'],
    ]
    for (const [query, order] of sorts) {
      const expected = await sqlNumbers(p.id, 'true', order)
      const got = await walk(P.viewer, base(), query, 4)
      expect({ query, numbers: numbers(got.items) }).toEqual({ query, numbers: expected })
      expect(got.pages).toBe(Math.ceil(expected.length / 4))
    }
  })

  test('fields returns the asked columns and those every item has; waitsFor names the item and its status', async () => {
    const res = await api(P.viewer, 'GET', `${base()}?fields=title,status,waitsFor&q=${p.key}-7`)
    expect(res.status).toBe(200)
    const [it] = WorkItemQueryPage.parse(res.body).items
    expect(Object.keys(it!).sort()).toEqual(['id', 'key', 'number', 'projectId', 'status', 'title', 'updatedAt', 'version', 'waitsFor'])
    expect(it!.waitsFor).toEqual([{ key: `${p.key}-8`, status: 'in_progress', dueDate: null }])
    // without fields: every column, as SPC-10 answered
    const full = await api(P.viewer, 'GET', `${base()}?q=${p.key}-7`)
    expect(full.body.items[0]).toMatchObject({ key: `${p.key}-7`, labels: [], description: expect.any(Object) })
    expect('waitsFor' in full.body.items[0]).toBe(false)
  })

  test('groups: statuses in board order with empty ones, labels and phases by name with none last; the total counts an item once', async () => {
    const byStatus = WorkItemGroups.parse((await api(P.viewer, 'GET', `${base()}/groups?groupBy=status`)).body)
    expect(byStatus.groups.map((g) => g.value)).toEqual([...WORK_ITEM_STATUSES])
    expect(byStatus.groups.find((g) => g.value === 'canceled')?.count).toBe(0)
    expect(byStatus.total).toBe(30)
    for (const g of byStatus.groups) expect(g.count).toBe((await sqlNumbers(p.id, `w.status = $2`, 'w.number', [g.value])).length)

    const byLabel = WorkItemGroups.parse((await api(P.viewer, 'GET', `${base()}/groups?groupBy=label&status=ready,in_progress,in_review,blocked,backlog`)).body)
    expect(byLabel.groups.map((g) => g.value)).toEqual(['api', 'needs, review', 'UI', null])
    expect(byLabel.total).toBe(await count(w.t.admin`select count(*)::int as n from work_items where project_id = ${p.id} and status <> 'done'`))
    expect(byLabel.groups.reduce((s, g) => s + g.count, 0)).toBeGreaterThan(byLabel.total)

    const byPhase = WorkItemGroups.parse((await api(P.viewer, 'GET', `${base()}/groups?groupBy=phase`)).body)
    expect(byPhase.groups.map((g) => g.name)).toEqual(['Alpha', 'Beta', null])
    expect(byPhase.groups.map((g) => g.count)).toEqual([15, 3, 12])

    const byAssignee = WorkItemGroups.parse((await api(P.viewer, 'GET', `${base()}/groups?groupBy=assignee`)).body)
    expect(byAssignee.groups.map((g) => g.name)).toEqual(['Eda Editor', 'Ola Owner', null])
    expect(byAssignee.truncated).toBe(false)
  })
})

describe('AC11: refusals before any work', () => {
  test('a bad query answers 400 validation_failed naming the field, and no transaction is opened', async () => {
    const p = await aProject()
    let opened = 0
    const counting = new Proxy(w.t.db, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target)
        if (prop === 'withOrg') {
          return (...args: unknown[]) => {
            opened++
            return (value as (...a: unknown[]) => unknown).apply(target, args)
          }
        }
        return typeof value === 'function' ? value.bind(target) : value
      },
    }) as Db
    const app = w.app({ deps: { authorizer: dbAuthorizer(counting, { grants: w.workspaces.grants }) } })
    const base = `${org()}/spec-projects/${p.id}/work-items`
    const cursor = encodeWorkItemCursor({ sort: '', values: [p.key, '3'] })
    const changed = `${cursor.slice(0, 4)}${cursor[4] === 'x' ? 'y' : 'x'}${cursor.slice(5)}`
    const bad: Array<[string, string]> = [
      [`${base}?colour=red`, 'colour'],
      [`${base}?q=${'x'.repeat(201)}`, 'q'],
      [`${base}?limit=500`, 'limit'],
      [`${base}?sort=${encodeURIComponent('drop table')}`, 'sort.0'],
      [`${base}?cursor=${encodeURIComponent(changed)}`, 'cursor'],
      [`${base}?sort=priority&cursor=${encodeURIComponent(cursor)}`, 'cursor'],
      [`${base}?status=${Array.from({ length: 51 }, () => 'ready').join(',')}`, 'status'],
      [`${base}/groups?groupBy=colour`, 'groupBy'],
      [`${org()}/work-items?fields=password`, 'fields.0'],
    ]
    for (const [path, field] of bad) {
      const res = await app.call(P.editor, 'GET', path)
      expect({ path, status: res.status, code: res.body.error?.code }).toEqual({ path, status: 400, code: 'validation_failed' })
      expect(JSON.stringify(res.body.error.details)).toContain(`"path":"query.${field}"`)
    }
    const badBodies: Array<[string, string, unknown]> = [
      ['PATCH', `${base}/bulk`, { items: Array.from({ length: 201 }, (_, i) => ({ key: `${p.key}-${i + 1}`, version: 1 })), set: { priority: 'high' } }],
      ['POST', `${org()}/work-items/${p.key}-1/move`, { version: 1, status: 'ready', priority: 'high' }],
      ['POST', `${org()}/spec-projects/${p.id}/views`, { name: 'x', kind: 'table', query: { limit: 5 } }],
      ['POST', `${org()}/spec-projects/${p.id}/phases`, { name: 'Late', startDate: '2027-02-01', targetDate: '2027-01-01' }],
    ]
    for (const [method, path, body] of badBodies) {
      const res = await app.call(P.editor, method, path, body)
      expect({ path, status: res.status }).toEqual({ path, status: 400 })
    }
    expect(opened).toBe(0)
    expect((await app.call(P.editor, 'GET', `${base}?status=ready`)).status).toBe(200)
    expect(opened).toBe(1)
  })

  test('no session: 401 on every route; another organisation: 404', async () => {
    const p = await aProject()
    const [item] = await seed(p.id, [{}])
    const phase = (await api(P.editor, 'POST', `${org()}/spec-projects/${p.id}/phases`, { name: 'Only' })).body.id as string
    const view = (await api(P.editor, 'POST', `${org()}/spec-projects/${p.id}/views`, { name: 'Shared', kind: 'board', query: {}, shared: true })).body.id as string
    const routes: Array<[string, string, unknown?]> = [
      ['GET', `${org()}/spec-projects/${p.id}/work-items`],
      ['GET', `${org()}/spec-projects/${p.id}/work-items/groups?groupBy=status`],
      ['PATCH', `${org()}/spec-projects/${p.id}/work-items/bulk`, { items: [{ key: item!.key, version: 1 }], set: { priority: 'high' } }],
      ['POST', `${org()}/work-items/${item!.key}/move`, { version: 1, priority: 'high' }],
      ['GET', `${org()}/work-items`],
      ['GET', `${org()}/spec-projects/${p.id}/views`],
      ['POST', `${org()}/spec-projects/${p.id}/views`, { name: 'Mine', kind: 'table', query: {} }],
      ['GET', `${org()}/my-work/views`],
      ['POST', `${org()}/my-work/views`, { name: 'Mine', kind: 'table', query: {} }],
      ['PATCH', `${org()}/views/${view}`, { name: 'Renamed' }],
      ['DELETE', `${org()}/views/${view}`],
      ['GET', `${org()}/spec-projects/${p.id}/phases`],
      ['POST', `${org()}/spec-projects/${p.id}/phases`, { name: 'Next' }],
      ['PATCH', `${org()}/phases/${phase}`, { name: 'Renamed' }],
      ['DELETE', `${org()}/phases/${phase}`],
    ]
    for (const [method, path, body] of routes) expect({ path, status: (await api(null, method, path, body)).status }).toEqual({ path, status: 401 })
    // A's project, item, phase and view through B's address, by B's owner
    for (const [method, path, body] of routes) {
      const other = path.replace(org(), org(B))
      const res = await api(P.outsider, method, other, body)
      // B's own "My work" and its views are B's: they answer as usual
      if (other === `${org(B)}/work-items` || other.includes('/my-work/')) continue
      expect({ other, status: res.status }).toEqual({ other, status: 404 })
    }
    // "My work" of A for someone outside A
    expect((await api(P.outsider, 'GET', `${org()}/work-items`)).status).toBe(404)
    // nothing of A changed
    expect(await count(w.t.admin`select count(*)::int as n from spec_saved_views where project_id = ${p.id}`)).toBe(1)
    expect(await count(w.t.admin`select count(*)::int as n from spec_project_phases where project_id = ${p.id}`)).toBe(1)
  })
})

describe('bulk edit (AC4, AC12)', () => {
  test('150 items: assignee and priority set, one history entry per item and one bulk entry; a stale item changes nothing and is named', async () => {
    const p = await aProject()
    const made = await seed(p.id, Array.from({ length: 150 }, () => ({})))
    const before = await count(w.t.admin`select count(*)::int as n from spec_activity where project_id = ${p.id}`)
    const body = { items: made.map((m) => ({ key: m.key, version: 1 })), set: { assignee: P.editor.userId, priority: 'high' } }
    const res = await api(P.editor, 'PATCH', `${org()}/spec-projects/${p.id}/work-items/bulk`, body, { 'idempotency-key': `bulk-${p.key}` })
    expect(res.status).toBe(200)
    expect(res.body.changed).toBe(150)
    expect(res.body.items).toHaveLength(150)
    expect(res.body.items.every((i: any) => i.version === 2 && i.priority === 'high' && i.assigneeId === P.editor.userId)).toBe(true)
    const updated = await count(w.t.admin`select count(*)::int as n from spec_activity where project_id = ${p.id} and verb = 'specs.work_item.updated'`)
    expect(updated).toBe(150)
    // SPC-10 keeps one history row per changed field: two per item here
    expect(await count(w.t.admin`select count(*)::int as n from work_item_events where project_id = ${p.id} and field in ('assignee', 'priority')`)).toBe(300)
    const bulk = await w.t.admin`select data from spec_activity where project_id = ${p.id} and verb = 'specs.work_items.bulk_updated'`
    expect(bulk).toHaveLength(1)
    expect(bulk[0]!.data).toMatchObject({ count: 150, changed: 150, fields: ['assignee', 'priority'] })
    expect(await count(w.t.admin`select count(*)::int as n from audit_events where org_id = ${A} and action = 'specs.work_items.bulk_updated' and target_id = ${p.id}`)).toBe(1)

    // the same key and body again: the answer replayed, nothing written twice
    const again = await api(P.editor, 'PATCH', `${org()}/spec-projects/${p.id}/work-items/bulk`, body, { 'idempotency-key': `bulk-${p.key}` })
    expect(again.status).toBe(200)
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect(await count(w.t.admin`select count(*)::int as n from spec_activity where project_id = ${p.id}`)).toBe(before + 151)

    // one item read at version 1 while the others are read at 2: 409, nothing changes, the stale key is named
    const stale = { items: made.map((m, i) => ({ key: m.key, version: i === 41 ? 1 : 2 })), set: { priority: 'low' } }
    const refused = await api(P.editor, 'PATCH', `${org()}/spec-projects/${p.id}/work-items/bulk`, stale)
    expect(refused.status).toBe(409)
    expect(refused.body.error.code).toBe('version_conflict')
    expect(refused.body.error.details.stale).toEqual([{ key: made[41]!.key, version: 2 }])
    expect(await count(w.t.admin`select count(*)::int as n from work_items where project_id = ${p.id} and priority = 'low'`)).toBe(0)
    expect(await count(w.t.admin`select count(*)::int as n from spec_activity where project_id = ${p.id}`)).toBe(before + 151)
  })

  test('the answer says what each item that changed had, so that a second edit gives it back (#1865)', async () => {
    const p = await aProject()
    const made = await seed(p.id, [{ status: 'ready' }, { status: 'blocked', blockedReason: 'The bank' }, { status: 'done' }, { status: 'ready' }])
    await w.t.admin`update work_items set status = 'canceled' where id = ${made[3]!.id}`
    const url = `${org()}/spec-projects/${p.id}/work-items/bulk`
    const res = await api(P.editor, 'PATCH', url, { items: made.map((m) => ({ key: m.key, version: 1 })), set: { status: 'done', dueDate: '2027-01-05' } })
    expect(res.status).toBe(200)
    expect(res.body.before).toEqual([
      { key: made[0]!.key, status: 'ready', statusId: null, blockedReason: null, dueDate: null },
      { key: made[1]!.key, status: 'blocked', statusId: null, blockedReason: 'The bank', dueDate: null },
      { key: made[2]!.key, status: 'done', statusId: null, blockedReason: null, dueDate: null },
      { key: made[3]!.key, status: 'canceled', statusId: null, blockedReason: null, dueDate: null },
    ])
    // an item that already had the values is not among them
    const same = await api(P.editor, 'PATCH', url, { items: [{ key: made[0]!.key, version: 2 }], set: { status: 'done' } })
    expect(same.body).toMatchObject({ changed: 0, before: [] })
    const back = await api(P.editor, 'PATCH', url, { items: [{ key: made[1]!.key, version: 2 }], set: { status: 'blocked', blockedReason: 'The bank', dueDate: null } })
    expect(back.body.items[0]).toMatchObject({ status: 'blocked', blockedReason: 'The bank', dueDate: null })
  })

  test('labels added and removed; an item of another project is refused by its place; a viewer and a commenter get 403', async () => {
    const p = await aProject()
    const q = await aProject()
    const made = await seed(p.id, [{ labels: ['api'] }, { labels: ['API', 'ui'] }, {}])
    const [elsewhere] = await seed(q.id, [{}])
    const res = await api(P.editor, 'PATCH', `${org()}/spec-projects/${p.id}/work-items/bulk`, { items: made.map((m) => ({ key: m.key, version: 1 })), set: { labelsAdd: ['docs'], labelsRemove: ['api'] } })
    expect(res.status).toBe(200)
    expect(res.body.items.map((i: any) => i.labels.map((l: any) => l.name).sort())).toEqual([['docs'], ['docs', 'ui'], ['docs']])
    // #1865: what each had, for Undo, and nothing that the change did not write
    expect(res.body.before.map((b: any) => ({ ...b, labels: b.labels.sort() }))).toEqual([{ key: made[0]!.key, labels: ['api'] }, { key: made[1]!.key, labels: ['api', 'ui'] }, { key: made[2]!.key, labels: [] }])
    const mixed = await api(P.editor, 'PATCH', `${org()}/spec-projects/${p.id}/work-items/bulk`, { items: [{ key: made[0]!.key, version: 2 }, { key: elsewhere!.key, version: 1 }], set: { priority: 'urgent' } })
    expect(mixed.status).toBe(400)
    expect(mixed.body.error.details[0].path).toBe('body.items.1.key')
    for (const who of [P.viewer, P.commenter]) {
      expect((await api(who, 'PATCH', `${org()}/spec-projects/${p.id}/work-items/bulk`, { items: [{ key: made[2]!.key, version: 2 }], set: { priority: 'urgent' } })).status).toBe(403)
    }
    // a blocked status needs its reason, item by item, and the refusal names the item
    const blocked = await api(P.editor, 'PATCH', `${org()}/spec-projects/${p.id}/work-items/bulk`, { items: [{ key: made[2]!.key, version: 2 }], set: { status: 'blocked' } })
    expect(blocked.body.error.code).toBe('blocked_reason_required')
  })
})

describe('move (AC7, AC12)', () => {
  const order = async (projectId: string) => numbers((await walk(P.viewer, `${org()}/spec-projects/${projectId}/work-items`, 'sort=order', 200)).items)

  test('a place persists; a field and a place in one change; a version conflict and a deleted phase leave the item as it was', async () => {
    const p = await aProject()
    const made = await seed(p.id, Array.from({ length: 5 }, () => ({ status: 'ready' as const })))
    const [i1, i2, i3, i4, i5] = made as [(typeof made)[0], (typeof made)[0], (typeof made)[0], (typeof made)[0], (typeof made)[0]]
    const move = (it: { key: string }, body: Record<string, unknown>, headers?: Record<string, string>) => api(P.editor, 'POST', `${org()}/work-items/${it.key}/move`, body, headers)

    const placed = await move(i5, { version: 1, after: i1.key, before: i2.key }, { 'idempotency-key': `move-${p.key}` })
    expect(placed.status).toBe(200)
    expect(placed.body.version).toBe(2)
    expect(await order(p.id)).toEqual([1, 5, 2, 3, 4])
    // a place alone: one activity entry naming `order`, no history row
    const moved = await w.t.admin`select data from spec_activity where project_id = ${p.id} and object_id = ${i5.id} and verb = 'specs.work_item.updated'`
    expect(moved.map((r: any) => r.data.fields)).toEqual([['order']])
    expect(await count(w.t.admin`select count(*)::int as n from work_item_events where item_id = ${i5.id} and field <> 'created'`)).toBe(0)
    // the same key again: replayed, not moved twice
    const again = await move(i5, { version: 1, after: i1.key, before: i2.key }, { 'idempotency-key': `move-${p.key}` })
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect(again.body.version).toBe(2)

    // to another column and a place: one version, the status's history row
    const review = await move(i3, { version: 1, status: 'in_review', after: i4.key })
    expect(review.status).toBe(200)
    expect(review.body).toMatchObject({ status: 'in_review', version: 2 })
    expect(await order(p.id)).toEqual([1, 5, 2, 4, 3])
    expect((await w.t.admin`select field from work_item_events where item_id = ${i3.id} and field <> 'created'`).map((r: any) => r.field)).toEqual(['status'])

    // someone else moved it first
    const conflict = await move(i3, { version: 1, status: 'done' })
    expect(conflict.status).toBe(409)
    expect(conflict.body.error.code).toBe('version_conflict')
    expect(conflict.body.error.details.current).toMatchObject({ status: 'in_review', version: 2 })

    // Blocked needs a reason; with one it moves
    expect((await move(i2, { version: 1, status: 'blocked' })).body.error.code).toBe('blocked_reason_required')
    expect((await move(i2, { version: 1, status: 'blocked', blockedReason: 'Waits for the design review' })).body).toMatchObject({ status: 'blocked', blockedReason: 'Waits for the design review' })

    // a phase deleted while the card was dragged to it: 409, the item stays
    const phase = (await api(P.editor, 'POST', `${org()}/spec-projects/${p.id}/phases`, { name: 'Gone soon' })).body.id as string
    expect((await api(P.editor, 'DELETE', `${org()}/phases/${phase}`)).status).toBe(204)
    const gone = await move(i4, { version: 1, phaseId: phase, after: i5.key })
    expect(gone.status).toBe(409)
    expect(gone.body.error.details.reason).toBe('phase_gone')
    expect(await order(p.id)).toEqual([1, 5, 2, 4, 3])

    // Canceled through a move; a neighbour of another project is refused
    expect((await move(i4, { version: 1, status: 'canceled' })).body.status).toBe('canceled')
    const q = await aProject()
    const [other] = await seed(q.id, [{}])
    const away = await move(i1, { version: 1, after: other!.key })
    expect(away.status).toBe(400)
    expect(away.body.error.details[0].path).toBe('body.after')
    // a commenter cannot move
    expect((await api(P.commenter, 'POST', `${org()}/work-items/${i1.key}/move`, { version: 1, after: i5.key })).status).toBe(403)
  })

  test('ten items of a project without an order yet are moved at the same moment, and others changed together: each finds its place, nobody gets a deadlock', async () => {
    const p = await aProject()
    const made = await seed(p.id, Array.from({ length: 14 }, () => ({})))
    const [last, ...together] = made.slice(-4).reverse()
    const [moved, bulk] = await Promise.all([
      Promise.all(made.slice(0, 10).map((it) => api(P.editor, 'POST', `${org()}/work-items/${it.key}/move`, { version: 1, after: last!.key }))),
      api(P.owner, 'PATCH', `${org()}/spec-projects/${p.id}/work-items/bulk`, { items: [made[0]!, ...together].map(({ key }) => ({ key, version: 1 })), set: { priority: 'high' } }),
    ])
    // the first item is in both: whoever comes second is told that it changed
    const [first, ...rest] = moved
    expect(rest.map(({ status }) => status)).toEqual(Array(9).fill(200))
    expect([first!.status, bulk.status].sort()).toEqual([200, 409])
    const all = await order(p.id)
    expect([...all].sort((x, y) => x - y)).toEqual(made.map(({ number }) => number))
    expect(new Set(all.slice(all.indexOf(last!.number) + 1))).toEqual(new Set(made.slice(first!.status === 200 ? 0 : 1, 10).map(({ number }) => number)))
  })

  test('somebody waits to move an item while the first move gives every item a place: neither ends as a deadlock', async () => {
    const p = await aProject()
    const [one, two, three] = await seed(p.id, [{}, {}, {}])
    let second: Promise<Answer> | undefined
    await w.t.db.withOrg(
      A,
      async (tx) => {
        await tx.named('test.hold_order')`select pg_advisory_xact_lock(hashtextextended(${`work_item_order:${p.id}`}, 0))`
        second = api(P.owner, 'POST', `${org()}/work-items/${two!.key}/move`, { version: 1, after: three!.key })
        await answeredOrWaiting(w, second)
        await moveWorkItem(tx, wctx, as(P.editor), one!.id, { version: 1, after: three!.key })
      },
      { userId: P.editor.userId },
    )
    expect((await second!).status).toBe(200)
    expect(await order(p.id)).toEqual([3, 2, 1])
  })

  test('1,000 random moves keep the order a list model gives, every key at most 64 characters; moves to one place spread the keys', async () => {
    const p = await aProject()
    const made = await seed(p.id, Array.from({ length: 30 }, () => ({})))
    const model = made.map((m) => m.number)
    const byNumber = new Map(made.map((m) => [m.number, m]))
    const versions = new Map(made.map((m) => [m.id, 1]))
    const r = seededRandom(11)
    const pick = () => model[Math.floor(r() * model.length)] as number
    let longest = 0
    const moveOne = async (n: number, afterN: number | null, beforeN: number | null) => {
      const it = byNumber.get(n)!
      await w.t.db.withOrg(
        A,
        async (tx) => {
          const row = await moveWorkItem(tx, wctx, as(P.editor), it.id, {
            version: versions.get(it.id)!,
            ...(afterN !== null ? { after: byNumber.get(afterN)!.key } : {}),
            ...(beforeN !== null ? { before: byNumber.get(beforeN)!.key } : {}),
          })
          versions.set(it.id, row.version)
          longest = Math.max(longest, row.orderKey?.length ?? 0)
        },
        { userId: P.editor.userId },
      )
      model.splice(model.indexOf(n), 1)
      if (afterN !== null) model.splice(model.indexOf(afterN) + 1, 0, n)
      else model.splice(model.indexOf(beforeN as number), 0, n)
    }
    for (let k = 0; k < 1_000; k++) {
      const n = pick()
      let target = pick()
      while (target === n) target = pick()
      const i = model.indexOf(target)
      // after `target` (its next item as `before`, when there is one), or before it alone
      if (r() < 0.5) await moveOne(n, target, (model[i + 1] === n ? model[i + 2] : model[i + 1]) ?? null)
      else await moveOne(n, null, target)
    }
    expect(await order(p.id)).toEqual(model)
    // always between the first two: the keys grow until they are spread again
    const spreadBefore = await w.t.admin`select max(length(order_key))::int as n from work_items where project_id = ${p.id}`
    for (let k = 0; k < 300; k++) {
      const n = model[model.length - 1] as number
      await moveOne(n, model[0] as number, model[1] as number)
    }
    expect(await order(p.id)).toEqual(model)
    const lengths = await w.t.admin`select max(length(order_key))::int as max, count(distinct order_key)::int as keys, count(*)::int as n from work_items where project_id = ${p.id}`
    expect(lengths[0]!.max).toBeLessThanOrEqual(64)
    expect(lengths[0]!.keys).toBe(30)
    expect(longest).toBeLessThanOrEqual(48)
    console.log(`[spc11-move] 1,300 moves of 30 items: longest key ${longest} characters (${spreadBefore[0]!.n} after the random moves, ${lengths[0]!.max} at the end)`)
  })
})

describe('saved views (AC3, AC15)', () => {
  test('personal views are their owner’s alone; shared ones are seen by the project; sharing needs the right to edit items', async () => {
    const p = await aProject()
    const views = `${org()}/spec-projects/${p.id}/views`
    const mine = await api(P.editor, 'POST', views, { name: 'Urgent, mine', kind: 'table', query: { assignee: ['me'], priority: ['urgent'] }, layout: { columns: [{ id: 'title', width: 320 }] } }, { 'idempotency-key': `view-${p.key}` })
    expect(mine.status).toBe(201)
    expect(SavedView.parse(mine.body)).toMatchObject({ projectId: p.id, ownerId: P.editor.userId, ownerName: 'Eda Editor', shared: false, outdated: false, canEdit: true })
    const replay = await api(P.editor, 'POST', views, { name: 'Urgent, mine', kind: 'table', query: { assignee: ['me'], priority: ['urgent'] }, layout: { columns: [{ id: 'title', width: 320 }] } }, { 'idempotency-key': `view-${p.key}` })
    expect(replay.headers.get('idempotent-replayed')).toBe('true')
    const shared = await api(P.editor, 'POST', views, { name: 'Release board', kind: 'board', query: { status: ['ready', 'in_progress'] }, shared: true })
    expect(shared.status).toBe(201)

    const seen = async (who: Person) => (await api(who, 'GET', views)).body.items.map((v: any) => v.name)
    expect(await seen(P.editor)).toEqual(['Urgent, mine', 'Release board'])
    expect(await seen(P.viewer)).toEqual(['Release board'])
    expect(await seen(P.owner)).toEqual(['Release board'])

    // a commenter may keep views for themself, not share them
    expect((await api(P.commenter, 'POST', views, { name: 'Shared by a commenter', kind: 'table', query: {}, shared: true })).status).toBe(403)
    const own = await api(P.commenter, 'POST', views, { name: 'Mine', kind: 'table', query: {} })
    expect(own.status).toBe(201)
    expect((await api(P.commenter, 'PATCH', `${org()}/views/${own.body.id}`, { shared: true })).status).toBe(403)

    // another person's personal view is not found, whoever asks; the shared one is changed by its owner and admins only
    for (const who of [P.viewer, P.owner]) {
      expect((await api(who, 'PATCH', `${org()}/views/${mine.body.id}`, { name: 'Taken' })).status).toBe(404)
      expect((await api(who, 'DELETE', `${org()}/views/${mine.body.id}`)).status).toBe(404)
    }
    expect((await api(P.viewer, 'PATCH', `${org()}/views/${shared.body.id}`, { name: 'Taken' })).status).toBe(403)
    const byAdmin = await api(P.owner, 'PATCH', `${org()}/views/${shared.body.id}`, { name: 'Release board (Q1)', layout: { swimlanes: 'assignee', collapsed: ['done', 'canceled'] } })
    expect(byAdmin.status).toBe(200)
    expect(byAdmin.body).toMatchObject({ name: 'Release board (Q1)', ownerId: P.editor.userId, canEdit: true })
    // unsharing makes it the owner's alone
    expect((await api(P.editor, 'PATCH', `${org()}/views/${shared.body.id}`, { shared: false })).body.shared).toBe(false)
    expect(await seen(P.viewer)).toEqual([])
    // audit: created and shared
    const actions = await w.t.admin`select action from audit_events where org_id = ${A} and target_id in (${mine.body.id}, ${shared.body.id}) order by occurred_at, id`
    expect(actions.map((a: any) => a.action)).toEqual(['specs.view.created', 'specs.view.created', 'specs.view.shared'])
  })

  test('a view with every filter, and as many folded groups as there may be, is saved and answered as it was given', async () => {
    const p = await aProject()
    const ids = Array.from({ length: 50 }, () => crypto.randomUUID())
    const names = (sign: string, chars: number) => Array.from({ length: 50 }, (_, i) => `${i} ${sign.repeat(chars - 3)}`)
    const query = { label: names('😀', 50), statusId: ids, assignee: ids, phase: ids, specId: ids, parent: ids, id: ids, linkedTo: ids, q: '語'.repeat(200) }
    const layout = { collapsed: names('😀', 100), columns: [{ id: 'title', width: 320 }] }
    const made = await api(P.editor, 'POST', `${org()}/spec-projects/${p.id}/views`, { name: '語'.repeat(100), kind: 'board', query, layout })
    expect(made.status).toBe(201)
    expect([made.body.query, made.body.layout, made.body.outdated]).toEqual([query, layout, false])
    const changed = await api(P.editor, 'PATCH', `${org()}/views/${made.body.id}`, { query: { ...query, label: names('語', 50) }, layout: { collapsed: names('語', 200) } })
    expect([changed.status, changed.body.query.label, changed.body.layout]).toEqual([200, names('語', 50), { collapsed: names('語', 200) }])
  })

  test('#2523: the owner and an admin save a shared view from the same moment: the second one is told, and nothing is overwritten', async () => {
    const p = await aProject()
    const made = (await api(P.editor, 'POST', `${org()}/spec-projects/${p.id}/views`, { name: 'Board', kind: 'board', query: { priority: ['high'], q: 'card' }, layout: { zoom: 'month', groupBy: 'priority' }, shared: true })).body
    const save = (who: Parameters<typeof api>[0], body: object) => api(who, 'PATCH', `${org()}/views/${made.id}`, body)
    const was = { query: made.query, layout: made.layout }
    for (let i = 0; i < 2; i++) expect((await save(P.editor, { query: { priority: ['urgent'] }, layout: made.layout, was })).status).toBe(200)
    const late = await save(P.owner, { query: { q: 'bank' }, layout: made.layout, was })
    expect([late.status, late.body.error.details]).toEqual([409, { reason: 'changed_meanwhile', now: { query: { priority: ['urgent'] } } }])
    // the same settings in another order are the same settings
    const now = (await save(P.owner, { query: { q: 'bank' }, layout: { zoom: 'week' }, was: { query: { priority: ['urgent'] }, layout: { groupBy: 'priority', zoom: 'month' } } })).body
    expect([now.query, now.layout]).toEqual([{ q: 'bank' }, { zoom: 'week' }])
    expect((await save(P.owner, { name: 'Ours', was: { name: 'Board' } })).status).toBe(200)
    expect((await save(P.editor, { name: 'Mine', was: { name: 'Board' } })).body.error.details.now).toEqual({ name: 'Ours' })
    expect((await save(P.editor, { name: 'Mine' })).status).toBe(200)
    expect((await save(P.editor, { was })).status).toBe(400)
  })

  test('a stored query that no longer parses is answered outdated, never refused; saving a query fixes it', async () => {
    const p = await aProject()
    const views = `${org()}/spec-projects/${p.id}/views`
    const made = await api(P.editor, 'POST', views, { name: 'Old', kind: 'table', query: { priority: ['high'] } })
    await w.t.admin`update spec_saved_views set query = ${{ priority: ['critical'], size: 'large' }}::jsonb where id = ${made.body.id}`
    const listed = (await api(P.editor, 'GET', views)).body.items[0]
    expect(listed).toMatchObject({ name: 'Old', outdated: true, query: { priority: ['critical'], size: 'large' } })
    const fixed = await api(P.editor, 'PATCH', `${org()}/views/${made.body.id}`, { query: { priority: ['urgent'] } })
    expect(fixed.body).toMatchObject({ outdated: false, query: { priority: ['urgent'] } })
  })

  test('limits: 100 personal views a person keeps in a project', async () => {
    const p = await aProject()
    await w.t.db.withOrg(
      A,
      async (tx) => {
        for (let i = 0; i < 100; i++) await createView(tx, wctx, as(P.editor), p.id, { name: `View ${i}`, kind: 'table', query: {} })
      },
      { userId: P.editor.userId },
    )
    const over = await api(P.editor, 'POST', `${org()}/spec-projects/${p.id}/views`, { name: 'One more', kind: 'table', query: {} })
    expect(over.status).toBe(422)
    expect(over.body.error.details).toEqual({ limit: 'saved_views_per_person', max: 100 })
    // another person is not limited by them
    expect((await api(P.viewer, 'POST', `${org()}/spec-projects/${p.id}/views`, { name: 'Mine', kind: 'table', query: {} })).status).toBe(201)
  })
})

describe('phases', () => {
  test('a change made from an old page changes nothing, and says what stands there now; without `was` the last one counts', async () => {
    const p = await aProject()
    const { id } = (await api(P.editor, 'POST', `${org()}/spec-projects/${p.id}/phases`, { name: 'Build', startDate: '2027-01-04', note: 'The bank first' })).body
    const change = (body: object) => api(P.editor, 'PATCH', `${org()}/phases/${id}`, body)
    expect((await change({ note: 'The bank first\nNot before February', was: { note: 'The bank first' } })).status).toBe(200)
    const late = await change({ note: 'The bank first, then the till', was: { note: 'The bank first' } })
    expect([late.status, late.body.error.code]).toEqual([409, 'version_conflict'])
    expect(late.body.error.details).toEqual({ name: 'Build', startDate: '2027-01-04', targetDate: null, note: 'The bank first\nNot before February' })
    // only the fields that `was` names count: the note is not in the way of a day
    expect((await change({ startDate: '2027-01-11', was: { startDate: '2027-01-04' } })).body).toMatchObject({ startDate: '2027-01-11', note: 'The bank first\nNot before February' })
    expect((await change({ targetDate: '2027-02-01', was: { targetDate: '2027-01-30' } })).status).toBe(409)
    expect((await change({ targetDate: '2027-02-01', was: { targetDate: null } })).status).toBe(200)
    expect((await change({ was: { name: 'Build' } })).status).toBe(400)
    expect((await change({ name: 'Make' })).body).toMatchObject({ name: 'Make', targetDate: '2027-02-01' })
  })

  test('create, rename, reorder (the others shift), names unique ignoring case; deleting one moves its items to No phase with history', async () => {
    const p = await aProject()
    const phases = `${org()}/spec-projects/${p.id}/phases`
    const ids: string[] = []
    for (const name of ['Discovery', 'Build', 'Launch']) ids.push((await api(P.editor, 'POST', phases, { name })).body.id)
    expect((await api(P.editor, 'POST', phases, { name: 'build' })).body.error).toMatchObject({ code: 'conflict', details: { reason: 'phase_name_taken' } })
    // the same to the eye: a letter that nobody sees, a wide one
    for (const name of ['Bu\u200bild', 'Ｂuild']) expect((await api(P.editor, 'POST', phases, { name })).body.error).toMatchObject({ details: { reason: 'phase_name_taken' } })
    expect((await api(P.viewer, 'POST', phases, { name: 'Viewers cannot' })).status).toBe(403)
    const first = await api(P.editor, 'POST', phases, { name: 'Research', position: 0 }, { 'idempotency-key': `phase-${p.key}` })
    expect(first.status).toBe(201)
    expect((await api(P.editor, 'POST', phases, { name: 'Research', position: 0 }, { 'idempotency-key': `phase-${p.key}` })).headers.get('idempotent-replayed')).toBe('true')
    const names = async () => WorkItemPhase.array().parse((await api(P.viewer, 'GET', phases)).body.items).map((x) => `${x.position}:${x.name}:${x.itemCount}`)
    expect(await names()).toEqual(['0:Research:0', '1:Discovery:0', '2:Build:0', '3:Launch:0'])
    expect((await api(P.editor, 'PATCH', `${org()}/phases/${ids[2]}`, { position: 1, name: 'Go live', targetDate: '2027-06-30' })).status).toBe(200)
    expect(await names()).toEqual(['0:Research:0', '1:Go live:0', '2:Discovery:0', '3:Build:0'])

    const made = await seed(p.id, [{ phaseId: ids[1] }, { phaseId: ids[1] }, { phaseId: ids[0] }])
    expect(await names()).toEqual(['0:Research:0', '1:Go live:0', '2:Discovery:1', '3:Build:2'])
    expect((await api(P.editor, 'DELETE', `${org()}/phases/${ids[1]}`)).status).toBe(204)
    expect(await names()).toEqual(['0:Research:0', '1:Go live:0', '2:Discovery:1'])
    const after = await w.t.admin`select number, phase_id, version from work_items where project_id = ${p.id} order by number`
    expect(after.map((r: any) => [r.number, r.phase_id, r.version])).toEqual([
      [made[0]!.number, null, 2],
      [made[1]!.number, null, 2],
      [made[2]!.number, ids[0], 1],
    ])
    expect(await count(w.t.admin`select count(*)::int as n from work_item_events where project_id = ${p.id} and field = 'phase' and new is null`)).toBe(2)
    // the history names the phase, also the one that is gone now, and a value from before it kept names
    const moved = `${org()}/work-items/${made[2]!.id}`
    expect((await api(P.editor, 'PATCH', moved, { version: 1, phaseId: ids[2] })).status).toBe(200)
    await w.t.admin`insert into work_item_events (id, org_id, project_id, item_id, source, field, old, new, at)
      select ${Bun.randomUUIDv7()}, org_id, project_id, id, 'system', 'phase', to_jsonb(${ids[1]!}::text), to_jsonb(${ids[2]!}::text), '2020-01-01' from work_items where id = ${made[2]!.id}`
    const phaseHistory = async (id: string) => (await api(P.viewer, 'GET', `${org()}/work-items/${id}/events`)).body.items.filter((e: { field: string }) => e.field === 'phase').map((e: { old: unknown; new: unknown }) => [e.old, e.new])
    expect(await phaseHistory(made[0]!.id)).toEqual([[{ id: ids[1], name: 'Build' }, null]])
    expect(await phaseHistory(made[2]!.id)).toEqual([
      [{ id: ids[1] }, { id: ids[2], name: 'Go live' }],
      [{ id: ids[0], name: 'Discovery' }, { id: ids[2], name: 'Go live' }],
    ])
    const audit = await w.t.admin`select action, details from audit_events where org_id = ${A} and action = 'specs.phase.deleted' and target_id = ${ids[1]}`
    expect(audit[0]?.details).toMatchObject({ phaseId: ids[1], items: 2 })
  })
})

describe('My work (AC10) and member removal (AC16)', () => {
  test("My work lists the person's items in every project they can view, and none from a project they were removed from", async () => {
    const p1 = await aProject()
    const p2 = await aProject()
    await seed(p1.id, [{ assigneeId: P.editor.userId, priority: 'urgent' }, { assigneeId: P.owner.userId }, { assigneeId: P.editor.userId }])
    await seed(p2.id, [{ assigneeId: P.editor.userId }])
    const mine = async () => (await walk(P.editor, `${org()}/work-items`, 'sort=key', 50)).items.filter((i) => i.key.startsWith(p1.key) || i.key.startsWith(p2.key)).map((i) => i.key)
    expect(await mine()).toEqual([`${p1.key}-1`, `${p1.key}-3`, `${p2.key}-1`])
    // filters and groups work across projects too
    const urgent = await api(P.editor, 'GET', `${org()}/work-items?priority=urgent&fields=title`)
    expect(urgent.body.items.some((i: any) => i.key === `${p1.key}-1`)).toBe(true)
    // removed from p2: its items leave My work
    expect((await api(P.owner, 'DELETE', `${org()}/spec-projects/${p2.id}/members/${P.editor.userId}`)).status).toBe(204)
    expect(await mine()).toEqual([`${p1.key}-1`, `${p1.key}-3`])
    // someone else's items by asking for them: only those in projects the caller can view
    const theirs = await api(P.editor, 'GET', `${org()}/work-items?assignee=${P.owner.userId}`)
    expect(theirs.body.items.every((i: any) => !i.key.startsWith(p2.key))).toBe(true)
    // My work views: personal, without a project
    const v = await api(P.editor, 'POST', `${org()}/my-work/views`, { name: 'Urgent', kind: 'table', query: { priority: ['urgent'] } })
    expect(v.status).toBe(201)
    expect(v.body.projectId).toBeNull()
    expect((await api(P.editor, 'GET', `${org()}/my-work/views`)).body.items.map((x: any) => x.name)).toContain('Urgent')
    expect((await api(P.viewer, 'GET', `${org()}/my-work/views`)).body.items.map((x: any) => x.id)).not.toContain(v.body.id)
  })

  test('a person removed from the organisation loses their personal views; their shared view stays, "Former member", and an admin may change it', async () => {
    const p = await aProject()
    const leaver = await w.signIn(`wkv-leaver-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, leaver, 'editor')
    await w.t.admin`update users set display_name = 'Lee Leaver' where id = ${leaver.userId}`
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, as(P.owner), p.id, leaver.userId, 'editor'), { userId: P.owner.userId })
    const views = `${org()}/spec-projects/${p.id}/views`
    const personal = await api(leaver, 'POST', views, { name: 'Leaver only', kind: 'table', query: {} })
    const shared = await api(leaver, 'POST', views, { name: 'Leaver shared', kind: 'roadmap', query: {}, shared: true })
    await api(leaver, 'POST', `${org()}/my-work/views`, { name: 'Leaver my work', kind: 'table', query: {} })
    expect([personal.status, shared.status]).toEqual([201, 201])

    expect((await api(P.owner, 'DELETE', `${org()}/members/${leaver.userId}`)).status).toBe(204)
    expect(await count(w.t.admin`select count(*)::int as n from spec_saved_views where owner_user_id = ${leaver.userId} and not shared`)).toBe(0)
    const listed = (await api(P.owner, 'GET', views)).body.items
    expect(listed).toHaveLength(1)
    // a former member's name is no longer the organisation's to show: the page says "Former member"
    expect(listed[0]).toMatchObject({ name: 'Leaver shared', ownerId: leaver.userId, ownerName: null, ownerFormer: true, canEdit: true })
    expect((await api(P.owner, 'PATCH', `${org()}/views/${shared.body.id}`, { name: 'Roadmap (kept)' })).body.name).toBe('Roadmap (kept)')
    expect((await api(P.editor, 'PATCH', `${org()}/views/${shared.body.id}`, { name: 'Not an admin' })).status).toBe(403)
  })
})

describe('the personal export', () => {
  test("saved-views.json holds the views the person owns (personal, shared and My work), and no one else's", async () => {
    const p = await aProject()
    const personal = await api(P.viewer, 'POST', `${org()}/spec-projects/${p.id}/views`, { name: 'Viewer only', kind: 'table', query: { status: ['ready'] }, layout: { columns: [{ id: 'title' }] } })
    const myWork = await api(P.viewer, 'POST', `${org()}/my-work/views`, { name: 'Viewer my work', kind: 'board', query: { priority: ['urgent'] } })
    const others = await api(P.editor, 'POST', `${org()}/spec-projects/${p.id}/views`, { name: 'Editor shared', kind: 'roadmap', query: {}, shared: true })
    expect([personal.status, myWork.status, others.status]).toEqual([201, 201, 201])
    const files: Record<string, unknown> = {}
    const counts: Record<string, number> = {}
    const ctx = {
      userId: P.viewer.userId,
      db: w.t.db,
      archive: {
        addJson: (name: string, value: unknown) => void (files[name] = value),
        addRedactedJson: (name: string, value: unknown) => void (files[name] = value),
      },
      count: (name: string, n: number) => void (counts[name] = (counts[name] ?? 0) + n),
    } as unknown as ExportPartContext
    await savedViewsPart(ctx)
    const views = files['saved-views.json'] as Array<Record<string, unknown>>
    expect(views.find((v) => v.id === personal.body.id)).toEqual({
      id: personal.body.id,
      orgId: A,
      projectId: p.id,
      ownerUserId: P.viewer.userId,
      name: 'Viewer only',
      kind: 'table',
      query: { status: ['ready'] },
      layout: { columns: [{ id: 'title' }] },
      shared: false,
      position: 0,
      createdAt: personal.body.createdAt,
      updatedAt: personal.body.updatedAt,
    })
    expect(views.find((v) => v.id === myWork.body.id)).toMatchObject({ projectId: null, name: 'Viewer my work' })
    expect(views.some((v) => v.id === others.body.id)).toBe(false)
    expect(views.every((v) => v.ownerUserId === P.viewer.userId)).toBe(true)
    expect(counts.savedViews).toBe(views.length)
  })
})

describe('WI-6: a view as CSV', () => {
  /** The file's rows after its byte order mark, each split into cells as a CSV reader does. */
  function csvRows(file: string): string[][] {
    expect(file.startsWith('\uFEFF')).toBe(true)
    const text = file.slice(1)
    const rows: string[][] = []
    let row: string[] = []
    let cell = ''
    let quoted = false
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') {
          cell += '"'
          i++
        } else if (ch === '"') quoted = false
        else cell += ch
      } else if (ch === '"') quoted = true
      else if (ch === ',') {
        row.push(cell)
        cell = ''
      } else if (ch === '\r' && text[i + 1] === '\n') {
        row.push(cell)
        rows.push(row)
        row = []
        cell = ''
        i++
      } else cell += ch
    }
    return rows
  }
  const exportOf = (p: { id: string }) => `${org()}/spec-projects/${p.id}/work-items/export.csv`

  test('AC: the file holds exactly the rows and the columns of the view, in its order, with its words', async () => {
    const p = await aProject()
    const phases = `${org()}/spec-projects/${p.id}/phases`
    const sprint = (await api(P.editor, 'POST', phases, { name: 'Sprint "One", 準備 🚀' })).body.id as string
    const t = today()
    const made = await seed(p.id, [
      { status: 'ready', priority: 'high', labels: ['ui'], assigneeId: P.editor.userId, phaseId: sprint, dueDate: addDays(t, 3) },
      { status: 'in_progress', priority: 'urgent', labels: ['ui', 'api'], dueDate: addDays(t, 1) },
      { status: 'ready', priority: 'low', labels: ['api'], assigneeId: P.owner.userId },
      { status: 'done', priority: 'high', labels: ['ui'], dueDate: addDays(t, 2) },
      { status: 'ready', priority: 'medium', labels: ['ui'], title: '=HYPERLINK("http://evil.test","x")', dueDate: addDays(t, 5) },
      { status: 'blocked', blockedReason: 'Waiting', priority: 'none', labels: ['ui'], type: 'bug', title: 'Line one, "two"' },
    ] as never)
    const filters = 'status=ready,in_progress,blocked&label=ui&sort=-due_date'
    const columns = 'key,title,status,priority,type,assignee,phase,labels,due'
    const view = (await walk(P.viewer, `${org()}/spec-projects/${p.id}/work-items`, `${filters}&fields=title,status,priority,type,assigneeName,phaseId,labels,dueDate`, 2)).items
    const res = await api(P.viewer, 'GET', `${exportOf(p)}?${filters}&columns=${columns}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename*=UTF-8''${p.key}-work-items-${t}.csv`)
    expect(res.headers.get('cache-control')).toContain('no-store')
    const rows = csvRows(res.text)
    expect(rows[0]).toEqual(['Key', 'Title', 'Status', 'Priority', 'Type', 'Assignee', 'Phase', 'Labels', 'Due'])
    // the same items in the same order as the view lists them
    expect(rows.slice(1).map((r) => r[0])).toEqual(view.map((i: any) => i.key))
    expect(rows.slice(1).map((r) => r[0])).toEqual([made[4]!.key, made[0]!.key, made[1]!.key, made[5]!.key])
    const byKey = new Map(rows.slice(1).map((r) => [r[0], r]))
    expect(byKey.get(made[0]!.key)).toEqual([made[0]!.key, 'Item 1', 'Ready', 'High', 'Feature', 'Eda Editor', 'Sprint "One", 準備 🚀', 'ui', addDays(t, 3)])
    expect(byKey.get(made[1]!.key)).toEqual([made[1]!.key, 'Item 2', 'In progress', 'Urgent', 'Feature', '', '', 'api, ui', addDays(t, 1)])
    expect(byKey.get(made[5]!.key)).toEqual([made[5]!.key, 'Line one, "two"', 'Blocked', 'No priority', 'Bug', '', '', 'ui', ''])
    // AC: the title that starts with = is text
    expect(byKey.get(made[4]!.key)![1]).toBe('\'=HYPERLINK("http://evil.test","x")')
    // the bytes: a byte order mark, CRLF lines
    const raw = new Uint8Array(await (await w.fetch(`http://localhost:8080${exportOf(p)}?${filters}&columns=${columns}`, { headers: { cookie: P.viewer.cookie } })).arrayBuffer())
    expect([...raw.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(new TextDecoder().decode(raw.slice(3)).split('\r\n')).toHaveLength(view.length + 2)
    // audited: the count, the columns and the filters' names, never their values
    const audit = await w.t.admin`select actor_id, details from audit_events where org_id = ${A} and action = 'specs.work_items.exported' and target_id = ${p.id} order by occurred_at, id`
    expect(audit).toHaveLength(2) // the export and the raw read of its bytes
    expect(audit[0]).toMatchObject({ actor_id: P.viewer.userId, details: { rows: 4, columns: columns.split(','), filters: ['label', 'sort', 'status'] } })
    expect(JSON.stringify(audit[0]!.details)).not.toContain('in_progress')
    const german = await api(P.viewer, 'GET', `${exportOf(p)}?${filters}&columns=${columns}&separator=semicolon`)
    expect(sameTable(german.text, res.text)).toEqual(rows)
    expect((await api(P.viewer, 'GET', `${exportOf(p)}?separator=tab`)).status).toBe(400)
    const [last] = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.work_items.exported' and target_id = ${p.id} order by occurred_at desc, id desc limit 1`) as Array<{ details: unknown }>
    expect(last!.details).toEqual(audit[0]!.details)
  })

  test('the default columns, relative phases in the viewer\'s time zone, an empty view, and columns key and title kept', async () => {
    const p = await aProject()
    const t = today()
    const phase = (await api(P.editor, 'POST', `${org()}/spec-projects/${p.id}/phases`, { name: 'Now', startDate: addDays(t, -2), targetDate: addDays(t, 2) })).body.id
    const made = await seed(p.id, [{ phaseId: phase }, {}])
    const all = csvRows((await api(P.editor, 'GET', exportOf(p))).text)
    expect(all[0]).toEqual(['Key', 'Title', 'Status', 'Priority', 'Assignee', 'Phase', 'Due', 'Updated'])
    expect(all.slice(1).map((r) => r[0])).toEqual([made[0]!.key, made[1]!.key])
    expect(all[1]![7]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(csvRows((await api(P.editor, 'GET', `${exportOf(p)}?phase=current&tz=Asia/Kolkata&columns=status`)).text)).toEqual([
      ['Key', 'Title', 'Status'],
      [made[0]!.key, 'Item 1', 'Backlog'],
    ])
    const none = await api(P.editor, 'GET', `${exportOf(p)}?q=${encodeURIComponent('nothing like this')}`)
    expect(none.status).toBe(200)
    expect(csvRows(none.text)).toEqual([['Key', 'Title', 'Status', 'Priority', 'Assignee', 'Phase', 'Due', 'Updated']])
  })

  test('more than 10,000 items is refused before anything is written; 10,000 is exported whole', async () => {
    const p = await aProject()
    await w.t.admin`
      insert into work_items (id, org_id, project_id, number, title, status, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${p.id}, g, 'Bulk ' || g, case when g = 10001 then 'done' else 'ready' end, now(), now()
      from generate_series(1, 10001) g`
    const over = await api(P.editor, 'GET', exportOf(p))
    expect(over.status).toBe(422)
    expect(over.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'rows_per_export', max: 10_000, count: 10_001 } })
    const whole = await api(P.editor, 'GET', `${exportOf(p)}?status=ready&columns=key,title&sort=key`)
    expect(whole.status).toBe(200)
    const rows = csvRows(whole.text)
    expect(rows).toHaveLength(10_001)
    expect(rows[1]).toEqual([`${p.key}-1`, 'Bulk 1'])
    expect(rows[10_000]).toEqual([`${p.key}-10000`, 'Bulk 10000'])
    // the refusal is not audited as an export
    const audit = await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.work_items.exported' and target_id = ${p.id}`
    expect(audit.map((a: any) => a.details.rows)).toEqual([10_000])
  }, 180_000)

  test('who may export: viewers yes; another organisation, signed out and a bad query no', async () => {
    const p = await aProject()
    await seed(p.id, [{}])
    expect((await api(P.viewer, 'GET', exportOf(p))).status).toBe(200)
    expect((await api(P.commenter, 'GET', exportOf(p))).status).toBe(200)
    expect((await api(P.outsider, 'GET', exportOf(p))).status).toBe(404)
    expect((await api(P.outsider, 'GET', `${org(B)}/spec-projects/${p.id}/work-items/export.csv`)).status).toBe(404)
    expect((await api(null, 'GET', exportOf(p))).status).toBe(401)
    for (const [query, field] of [
      ['columns=password', 'columns.0'],
      ['columns=key,key', 'columns'],
      ['fields=title', 'fields'],
      ['limit=5', 'limit'],
      ['phase=today', 'phase.0'],
      ['tz=Mars/Olympus', 'tz'],
      ['sort=drop', 'sort.0'],
    ] as const) {
      const res = await api(P.editor, 'GET', `${exportOf(p)}?${query}`)
      expect({ query, status: res.status, code: res.body.error?.code }).toEqual({ query, status: 400, code: 'validation_failed' })
      expect(JSON.stringify(res.body.error.details)).toContain(`"path":"query.${field}"`)
    }
  })
})

// WI-5: these tests move the clock forward by days, so they come last
describe('WI-5: phases relative to today', () => {
  const DAY = 86_400_000
  /** Three phases back to back around today (A ends tomorrow, B the next ten days, C after), one undated, one item in each and one in none. */
  async function sprints() {
    const p = await aProject()
    const phases = `${org()}/spec-projects/${p.id}/phases`
    const t = today()
    const make = async (name: string, startDate: string | null, targetDate: string | null) =>
      (await api(P.editor, 'POST', phases, { name, ...(startDate ? { startDate } : {}), ...(targetDate ? { targetDate } : {}) })).body.id as string
    const ph = {
      a: await make('Sprint A', addDays(t, -10), addDays(t, 1)),
      b: await make('Sprint B', addDays(t, 2), addDays(t, 11)),
      c: await make('Sprint C', addDays(t, 12), addDays(t, 21)),
      undated: await make('Someday', null, null),
    }
    const items = await seed(p.id, [{ phaseId: ph.a }, { phaseId: ph.b }, { phaseId: ph.c }, { phaseId: ph.undated }, {}])
    return { p, ph, items, base: `${org()}/spec-projects/${p.id}/work-items` }
  }
  const listed = async (who: Person, path: string) => {
    const res = await api(who, 'GET', path)
    expect({ path, status: res.status }).toEqual({ path, status: 200 })
    return numbers(WorkItemQueryPage.parse(res.body).items)
  }

  test('AC: a saved view "current phase" lists the next phase\'s items once the date passes, without editing the view', async () => {
    const { p, items, base } = await sprints()
    const created = await api(P.editor, 'POST', `${org()}/spec-projects/${p.id}/views`, { name: 'This sprint', kind: 'table', query: { phase: ['current'], sort: ['key'] }, shared: true })
    expect(created.status).toBe(201)
    // the view is read back as it was saved, and run as the web app runs it (its query in the address)
    const open = async (who: Person) => {
      const view = SavedView.parse((await api(who, 'GET', `${org()}/spec-projects/${p.id}/views`)).body.items.find((v: any) => v.id === created.body.id))
      expect(view).toMatchObject({ outdated: false, query: { phase: ['current'], sort: ['key'] } })
      return listed(who, `${base}?phase=${(view.query.phase as string[]).join(',')}&sort=key`)
    }
    expect(await open(P.editor)).toEqual([items[0]!.number])
    expect(await open(P.viewer)).toEqual([items[0]!.number])
    // tomorrow is Sprint A's last day
    w.clock.now += DAY
    expect(await open(P.viewer)).toEqual([items[0]!.number])
    // the day after, Sprint B is the current phase; the view was not edited
    w.clock.now += DAY
    expect(await open(P.viewer)).toEqual([items[1]!.number])
    const after = SavedView.parse((await api(P.editor, 'GET', `${org()}/spec-projects/${p.id}/views`)).body.items.find((v: any) => v.id === created.body.id))
    expect(after.updatedAt).toBe(created.body.updatedAt)
  })

  test('previous, next, all past, all upcoming, combined with an id and No phase; groups count the same items', async () => {
    const { ph, items, base } = await sprints()
    const n = (i: number) => items[i]!.number
    expect(await listed(P.viewer, `${base}?phase=previous&sort=key`)).toEqual([])
    expect(await listed(P.viewer, `${base}?phase=next&sort=key`)).toEqual([n(1)])
    expect(await listed(P.viewer, `${base}?phase=upcoming&sort=key`)).toEqual([n(1), n(2)])
    expect(await listed(P.viewer, `${base}?phase=past&sort=key`)).toEqual([])
    expect(await listed(P.viewer, `${base}?phase=current,none&sort=key`)).toEqual([n(0), n(4)])
    expect(await listed(P.viewer, `${base}?phase=next,${ph.undated}&sort=key`)).toEqual([n(1), n(3)])
    expect(await listed(P.viewer, `${base}?phase=current,previous,next,past,upcoming&sort=key`)).toEqual([n(0), n(1), n(2)])
    // the phases without dates are never matched by the relative values
    const groups = WorkItemGroups.parse((await api(P.viewer, 'GET', `${base}/groups?groupBy=phase&phase=upcoming`)).body)
    expect(groups.total).toBe(2)
    expect(groups.groups.map((g) => [g.value, g.count])).toEqual([
      [ph.b, 1],
      [ph.c, 1],
    ])
    // a filter that names no phase today keeps no items (it is never dropped)
    expect(await listed(P.viewer, `${base}?phase=past`)).toEqual([])
    expect(WorkItemGroups.parse((await api(P.viewer, 'GET', `${base}/groups?groupBy=status&phase=previous`)).body).total).toBe(0)
  })

  test("today is the viewer's: tz moves the day near midnight; the list, groups and My work all take it", async () => {
    const p = await aProject()
    // half an hour before midnight UTC: already tomorrow in Kolkata (UTC+5:30), still today in Los Angeles
    const midnight = Math.ceil((w.clock.now + 2 * 3_600_000) / DAY) * DAY
    w.clock.now = midnight - 30 * 60_000
    const d = today()
    const phases = `${org()}/spec-projects/${p.id}/phases`
    const ends = (await api(P.editor, 'POST', phases, { name: 'Ends today', startDate: addDays(d, -5), targetDate: d })).body.id
    const starts = (await api(P.editor, 'POST', phases, { name: 'Starts tomorrow', startDate: addDays(d, 1), targetDate: addDays(d, 5) })).body.id
    const items = await seed(p.id, [
      { phaseId: ends, assigneeId: P.editor.userId },
      { phaseId: starts, assigneeId: P.editor.userId },
    ])
    const base = `${org()}/spec-projects/${p.id}/work-items`
    expect(await listed(P.editor, `${base}?phase=current`)).toEqual([items[0]!.number])
    expect(await listed(P.editor, `${base}?phase=current&tz=UTC`)).toEqual([items[0]!.number])
    expect(await listed(P.editor, `${base}?phase=current&tz=America/Los_Angeles`)).toEqual([items[0]!.number])
    expect(await listed(P.editor, `${base}?phase=current&tz=Asia/Kolkata`)).toEqual([items[1]!.number])
    expect(await listed(P.editor, `${base}?phase=previous&tz=Asia/Kolkata`)).toEqual([items[0]!.number])
    // tz without a filter that follows the calendar changes nothing
    expect(await listed(P.editor, `${base}?tz=Asia/Kolkata&sort=key`)).toEqual([items[0]!.number, items[1]!.number])
    const groups = async (tz: string) => WorkItemGroups.parse((await api(P.editor, 'GET', `${base}/groups?groupBy=phase&phase=current&tz=${tz}`)).body).groups.map((g) => g.value)
    expect(await groups('UTC')).toEqual([ends])
    expect(await groups('Asia/Kolkata')).toEqual([starts])
    // My work: each project's own current phase
    const mine = async (tz: string) =>
      WorkItemQueryPage.parse((await api(P.editor, 'GET', `${org()}/work-items?phase=current&tz=${tz}&limit=200`)).body)
        .items.filter((i) => i.key.startsWith(`${p.key}-`))
        .map((i) => i.number)
    expect(await mine('UTC')).toEqual([items[0]!.number])
    expect(await mine('Asia/Kolkata')).toEqual([items[1]!.number])
  })

  test("what is overdue and due this week goes by the viewer's day too: the list, groups, My work and the export", async () => {
    const p = await aProject()
    const before = w.clock.now
    // half an hour before the week ends in UTC: already Monday in Kolkata (UTC+5:30), still Sunday in Los Angeles
    const sunday = new Date(before)
    sunday.setUTCHours(23, 30, 0, 0)
    sunday.setUTCDate(sunday.getUTCDate() + ((7 - sunday.getUTCDay()) % 7))
    w.clock.now = sunday.getTime()
    try {
      const d = today()
      const due = (dueDate: string) => ({ dueDate, assigneeId: P.editor.userId })
      const [late, onDay, next] = (await seed(p.id, [due(addDays(d, -1)), due(d), due(addDays(d, 1))])).map((i) => i.number)
      const base = `${org()}/spec-projects/${p.id}/work-items`
      for (const [query, inUtc, inKolkata] of [['due=overdue', [late], [late, onDay]], ['due=this_week', [late, onDay], [next]]] as const) {
        expect(await listed(P.editor, `${base}?${query}&sort=key`)).toEqual([...inUtc])
        expect(await listed(P.editor, `${base}?${query}&tz=America/Los_Angeles&sort=key`)).toEqual([...inUtc])
        expect(await listed(P.editor, `${base}?${query}&tz=Asia/Kolkata&sort=key`)).toEqual([...inKolkata])
        expect(WorkItemGroups.parse((await api(P.editor, 'GET', `${base}/groups?groupBy=status&${query}&tz=Asia/Kolkata`)).body).total).toBe(inKolkata.length)
        const mine = WorkItemQueryPage.parse((await api(P.editor, 'GET', `${org()}/work-items?${query}&tz=Asia/Kolkata&sort=key&limit=200`)).body).items
        expect(mine.filter((i) => i.key.startsWith(`${p.key}-`)).map((i) => i.number)).toEqual([...inKolkata])
        expect((await api(P.editor, 'GET', `${base}/export.csv?${query}&tz=Asia/Kolkata&columns=key`)).text.trimEnd().split('\r\n')).toHaveLength(inKolkata.length + 1)
      }
    } finally {
      w.clock.now = before
    }
  })

  test('refusals: a word that is not a phase, a time zone that is not one, tz on a saved view; another organisation sees nothing', async () => {
    const { p, base } = await sprints()
    for (const [path, field] of [
      [`${base}?phase=today`, 'phase.0'],
      [`${base}?phase=Current`, 'phase.0'],
      [`${base}?phase=current&tz=Mars/Olympus`, 'tz'],
      [`${base}?phase=current&tz=${encodeURIComponent('UTC; drop table')}`, 'tz'],
      [`${base}/groups?groupBy=phase&phase=next&tz=Not/AZone`, 'tz'],
      [`${org()}/work-items?phase=current&tz=nowhere`, 'tz'],
    ] as const) {
      const res = await api(P.editor, 'GET', path)
      expect({ path, status: res.status, code: res.body.error?.code }).toEqual({ path, status: 400, code: 'validation_failed' })
      expect(JSON.stringify(res.body.error.details)).toContain(`"path":"query.${field}"`)
    }
    expect((await api(P.editor, 'POST', `${org()}/spec-projects/${p.id}/views`, { name: 'With tz', kind: 'table', query: { phase: ['current'], tz: 'UTC' } })).status).toBe(400)
    expect((await api(P.outsider, 'GET', `${base}?phase=current`)).status).toBe(404)
    // the other organisation's own "current" never reaches A's phases
    const theirs = await api(P.outsider, 'GET', `${org(B)}/work-items?phase=current,previous,next,past,upcoming`)
    expect(theirs.status).toBe(200)
    expect(theirs.body.items.some((i: any) => i.projectId === p.id)).toBe(false)
    expect((await api(null, 'GET', `${base}?phase=current`)).status).toBe(401)
  })
})
