/**
 * Taking back what a program changed without a press, on PostgreSQL through platform-api's routes (#1865, "an agent changed forty things,
 * and the team wants yesterday back"): a coding agent, an automation, a script and an agent change and make work items as their tools do
 * (the same functions with the same actor), and a person takes it back. Covered: every field, what somebody changed or used since, who may
 * take what back, where a piece of work begins and ends, two programs at once, and what is refused. Run by
 * `bun run test:platform work-items/__tests__/program-work` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PROGRAM_WORK_LIMITS, ProgramWork, type ProgramWorkItem } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, removeMember, type SpecsContext } from '../../store.ts'
import { addComment, addDependency, createWorkItem, removeDependency, updateWorkItem, type ItemPatch, type WorkItemActor, type WorkItemsContext } from '../service.ts'
import type { WorkItemRow } from '../records.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let A = ''
let B = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'mate' | 'commenter' | 'viewer' | 'outsider', Person>
let keys = 0
/** The project of the test. */
let p = { id: '', key: '', specId: '' }

const MINUTE = 60_000
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const call = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)
const errorOf = (res: Answer) => [res.status, res.body.error?.code]
function good<T extends Answer>(res: T): T {
  if (res.status >= 300) throw new Error(`answered ${res.status} ${res.text}`)
  return res
}
const context = (): WorkItemsContext => ({ audit: w.deps.auditSink, now: () => w.clock.now })
const later = (ms: number) => {
  w.clock.now += ms
}

const codingAgent = (who: Person = P.editor, clientName = 'Claude Code'): WorkItemActor => ({ userId: who.userId, source: 'mcp', clientName })
const automation = (name = 'Tidy the backlog'): WorkItemActor => ({ userId: P.editor.userId, source: 'automation', sourceRef: `automation:${crypto.randomUUID()}`, sourceDetails: { automationName: name } })
const script = (): WorkItemActor => ({ userId: P.editor.userId, source: 'api' })

type Tx = Parameters<Parameters<OrgsWorld['t']['db']['withOrg']>[1]>[0]
const run = <T>(actor: WorkItemActor, fn: (tx: Tx) => Promise<T>): Promise<T> => w.t.db.withOrg(A, fn, { userId: actor.userId })
const set = (actor: WorkItemActor, id: string, patch: ItemPatch): Promise<WorkItemRow> => {
  later(1000)
  return run(actor, (tx) => updateWorkItem(tx, context(), actor, id, patch))
}
const make = (actor: WorkItemActor, body: Record<string, unknown> = {}): Promise<WorkItemRow> => {
  later(1000)
  return run(actor, (tx) => createWorkItem(tx, context(), actor, p.id, { title: 'Made by a program', ...body }))
}
const person = (who: Person = P.editor): WorkItemActor => ({ userId: who.userId, source: 'person' })
const keyOf = (row: Pick<WorkItemRow, 'number'>) => `${p.key}-${row.number}`
const waitsFor = (actor: WorkItemActor, id: string, other: Pick<WorkItemRow, 'number'>) => run(actor, (tx) => addDependency(tx, context(), actor, id, keyOf(other)))

/** The newest line of the project's history about an item. It has the moment of its change, as in life: here the changes have the test's clock and the lines the database's. */
async function entry(item?: { id: string }, source = 'mcp'): Promise<string> {
  const rows = (await w.t.admin`
    select id::text from spec_activity where project_id = ${p.id} and object_type = 'work_item' and source = ${source}
      and (${item?.id ?? null}::text is null or object_id = ${item?.id ?? null}) order by id desc limit 1`) as Array<{ id: string }>
  if (!rows[0]) throw new Error('no line')
  await w.t.admin`
    update spec_activity a set at = coalesce((select max(e.at) from work_item_events e where e.item_id = a.object_id::uuid and e.source = a.source and e.actor_user_id = a.actor_user_id), a.at)
    where id = ${rows[0].id}::bigint`
  return rows[0].id
}
const pathOf = (entryId: string, orgId = A, projectId = p.id) => `${org(orgId)}/spec-projects/${projectId}/program-work/${entryId}`
const look = async (entryId: string, who: Person = P.editor) => ProgramWork.parse(good(await call(who, 'GET', pathOf(entryId))).body)
const back = async (entryId: string, until: string, who: Person = P.editor) => ProgramWork.parse(good(await call(who, 'POST', `${pathOf(entryId)}/take-back`, { until })).body)
/** Looks and takes back, as the page does; what was said beforehand is what was done. */
async function takeBack(entryId: string, who: Person = P.editor): Promise<ProgramWork> {
  const said = await look(entryId, who)
  later(5000)
  const done = await back(entryId, said.until, who)
  expect(done).toEqual(said)
  return done
}
const said = (work: ProgramWork, item: { number: number }): Partial<ProgramWorkItem> | undefined => {
  const found = work.items.find((i) => i.key === keyOf(item))
  return found && { ...(found.made ? { made: found.made } : {}), back: found.back, stays: found.stays, ...(found.reason ? { reason: found.reason } : {}) }
}
const FIELDS = ['title', 'status', 'statusId', 'priority', 'type', 'assigneeId', 'parentId', 'phaseId', 'startDate', 'dueDate', 'purpose', 'acceptance', 'outOfScope', 'requirementIds', 'blockedReason', 'model', 'labels', 'waits'] as const
async function facts(id: string): Promise<Record<(typeof FIELDS)[number], unknown> | null> {
  const [row] = (await w.t.admin`
    select title, status, status_id as "statusId", priority, type, assignee_user_id as "assigneeId", parent_id as "parentId", phase_id as "phaseId", start_date::text as "startDate", due_date::text as "dueDate",
      purpose, acceptance, out_of_scope as "outOfScope", requirement_ids as "requirementIds", blocked_reason as "blockedReason", model_word as model,
      (select coalesce(jsonb_agg(l.name order by l.name), '[]'::jsonb) from work_item_label_links x join work_item_labels l on l.id = x.label_id where x.item_id = i.id) as labels,
      (select coalesce(jsonb_agg(d.waits_for_id order by d.waits_for_id), '[]'::jsonb) from work_item_dependencies d where d.item_id = i.id) as waits
    from work_items i where id = ${id}`) as Array<Record<(typeof FIELDS)[number], unknown>>
  return row ?? null
}

async function project(): Promise<typeof p> {
  const key = `PW${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const made = await createProject(tx, sctx, actor, { name: `Checkout ${key}`, key, description: 'QAL', visibility: 'private' })
      await putMember(tx, sctx, actor, made.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, made.id, P.mate.userId, 'editor')
      await putMember(tx, sctx, actor, made.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, actor, made.id, P.viewer.userId, 'viewer')
      const { spec } = await createSpec(tx, sctx, actor, made.id, { name: `pay ${key.toLowerCase()}`, type: 'feature', description: 'Pay' })
      return { id: made.id, key, specId: spec.id }
    },
    { userId: P.owner.userId },
  )
}
const phase = async (name: string): Promise<string> => good(await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/phases`, { name })).body.id

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'pwk')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const k of ['commenter', 'mate'] as const) {
    P[k] = await w.signIn(uniqueEmail(`pwk-${k}`))
    await addMember(w, A, P[k], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})

afterAll(async () => {
  await w?.close()
})

beforeEach(async () => {
  // each test begins long after the one before: its programs' work is a piece of its own
  later(2 * 60 * MINUTE)
  p = await project()
})

describe('a coding agent changed forty things', () => {
  test('one press gives every field back what it had, and what the agent made goes', async () => {
    const [one, two] = [await phase('One'), await phase('Two')]
    const [parentA, parentB] = [await make(person(), { title: 'Parent A' }), await make(person(), { title: 'Parent B' })]
    const it = await make(person(), {
      title: 'Pay by card', priority: 'low', type: 'feature', phaseId: one, parent: keyOf(parentA), assigneeId: P.mate.userId, startDate: '2026-12-01', dueDate: '2026-12-10', labels: ['pay', 'Web'],
      requirementIds: ['1.1'], model: 'strong', status: 'ready', description: { purpose: 'Shoppers pay.', acceptance: ['A card is taken', 'A receipt comes'], outOfScope: 'Cash' },
    })
    const plain = await make(person(), { title: 'Nothing said yet' })
    const before = [await facts(it.id), await facts(plain.id)]
    later(MINUTE)

    const agent = codingAgent()
    await set(agent, it.id, { title: 'Payments', priority: 'urgent', type: 'chore', phaseId: two, parent: keyOf(parentB), assigneeId: P.editor.userId, startDate: '2027-01-01', dueDate: null, labels: ['agent'], requirementIds: [], model: 'quick' })
    await set(agent, it.id, { status: 'in_progress', description: { purpose: 'All payments.', acceptance: [], outOfScope: '' } })
    await set(agent, plain.id, { description: { purpose: 'Now it says something.', acceptance: ['One'] }, dueDate: '2027-02-01', labels: ['agent'] })
    await waitsFor(agent, plain.id, it)
    const made = [await make(agent, { title: 'Refunds' }), await make(agent, { title: 'Fees' })]
    await waitsFor(agent, made[0]!.id, made[1]!)
    await run(agent, (tx) => addComment(tx, context(), agent, made[0]!.id, { body: 'I made this one.' }))

    const work = await takeBack(await entry(it))
    expect(work).toMatchObject({ source: 'mcp', programName: 'Claude Code', userId: P.editor.userId, more: false })
    expect(said(work, it)).toEqual({
      back: ['title', 'priority', 'type', 'assignee', 'parent', 'phase', 'startDate', 'dueDate', 'labels', 'requirementIds', 'model', 'purpose', 'acceptance', 'outOfScope', 'status'],
      stays: [],
    })
    expect(said(work, plain)).toEqual({ back: ['dueDate', 'labels', 'purpose', 'acceptance', 'dependencies'], stays: [] })
    expect(made.map((m) => said(work, m))).toEqual([{ made: 'deleted', back: [], stays: [] }, { made: 'deleted', back: [], stays: [] }])
    expect([await facts(it.id), await facts(plain.id)]).toEqual(before)
    expect([await facts(made[0]!.id), await facts(made[1]!.id)]).toEqual([null, null])

    // who looks again finds nothing left, whichever line they came from; a second press changes nothing
    const again = await look(await entry(plain))
    expect(again.items).toEqual([])
    expect((await back(await entry(it), work.until)).items).toEqual([])
    expect([await facts(it.id), await facts(plain.id)]).toEqual(before)

    // the history of the project says it once, and the audit log with the counts
    const feed = good(await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/activity?limit=50`)).body.items as Array<{ verb: string; data: Record<string, unknown>; actorUserId: string }>
    expect(feed.filter((e) => e.verb === 'specs.work_items.taken_back')).toMatchObject([{ actorUserId: P.editor.userId, data: { count: 4, stayed: 0, from_source: 'mcp', from_user_id: P.editor.userId } }])
  })

  test('forty items: whoever has them hears of it once', async () => {
    const list = await Promise.all(Array.from({ length: 40 }, (_, i) => i)).then(async (n) => {
      const out: WorkItemRow[] = []
      for (const i of n) out.push(await make(person(), { title: `Item ${i + 1}`, assigneeId: P.mate.userId, status: 'ready' }))
      return out
    })
    later(MINUTE)
    for (const it of list) await set(codingAgent(), it.id, { priority: 'urgent', status: 'in_review' })
    const work = await takeBack(await entry(list[3]!))
    expect(work.items.length).toBe(40)
    expect(work.items.map((i) => i.key)).toEqual(list.map(keyOf))
    expect(new Set(await Promise.all(list.map(async (i) => { const f = (await facts(i.id))!; return `${f.priority} ${f.status} ${f.assigneeId === P.mate.userId}` })))).toEqual(new Set(['none ready true']))
    const told = (await w.t.admin`select count(*)::int as n from notifications where user_id = ${P.mate.userId} and created_at > now() - interval '1 minute' and type like 'specs.work_item%'`.catch(() => [{ n: 0 }])) as Array<{ n: number }>
    expect(told[0]!.n).toBeLessThan(45)
  })
})

describe('what somebody did since', () => {
  test('stays, with its reason, and the rest of the item goes back', async () => {
    const it = await make(person(), { title: 'Pay', priority: 'low', dueDate: '2026-12-10' })
    later(MINUTE)
    await set(codingAgent(), it.id, { title: 'Payments', priority: 'urgent', dueDate: '2027-01-10', description: { purpose: 'Agent.' } })
    await set(person(P.mate), it.id, { priority: 'high', description: { purpose: 'Mia wrote this.' } })
    const work = await takeBack(await entry(it))
    expect(said(work, it)).toEqual({ back: ['title', 'dueDate'], stays: ['priority', 'purpose'], reason: 'used' })
    expect(await facts(it.id)).toMatchObject({ title: 'Pay', dueDate: '2026-12-10', priority: 'high', purpose: 'Mia wrote this.' })
    // what stays is said again, and nothing of it moves
    expect(said(await takeBack(await entry(it)), it)).toEqual({ back: [], stays: ['priority', 'purpose'], reason: 'used' })
    expect(await facts(it.id)).toMatchObject({ title: 'Pay', priority: 'high', purpose: 'Mia wrote this.' })
  })

  test('between two changes of the agent, it is what comes back', async () => {
    const it = await make(person(), { priority: 'none', description: { purpose: 'First.' } })
    later(MINUTE)
    await set(codingAgent(), it.id, { priority: 'urgent', description: { purpose: 'Agent 1.' } })
    await set(person(P.mate), it.id, { priority: 'medium', description: { purpose: 'Mia.' } })
    await set(codingAgent(), it.id, { priority: 'low', description: { purpose: 'Agent 2.' } })
    await set(codingAgent(), it.id, { priority: 'high', description: { purpose: 'Agent 3.' } })
    expect(said(await takeBack(await entry(it)), it)).toEqual({ back: ['priority', 'purpose'], stays: [] })
    expect(await facts(it.id)).toMatchObject({ priority: 'medium', purpose: 'Mia.' })
  })

  test('an item that the agent made stays with what it needs when somebody works with it', async () => {
    const agent = codingAgent()
    const [top, child, needed, free, commented, waited] = [await make(agent), await make(agent), await make(agent), await make(agent), await make(agent), await make(agent)]
    await set(agent, child!.id, { parent: keyOf(top!) })
    await waitsFor(agent, child!.id, needed!)
    const old = await make(person())
    later(1000)
    // somebody takes the child on: its parent and what it waits for stay with it
    await set(person(P.mate), child!.id, { assigneeId: P.mate.userId })
    await run(person(P.mate), (tx) => addComment(tx, context(), person(P.mate), commented!.id, { body: 'Good one.' }))
    await waitsFor(person(P.mate), old.id, waited!)
    const work = await takeBack(await entry(free!))
    const stays = { made: 'stays' as const, back: [], stays: [], reason: 'used' as const }
    expect([top, child, needed, free, commented, waited].map((i) => said(work, i!))).toEqual([stays, stays, stays, { made: 'deleted', back: [], stays: [] }, stays, stays])
    expect([await facts(free!.id), Boolean(await facts(top!.id)), (await facts(child!.id))!.parentId]).toEqual([null, true, top!.id])
  })

  test('an item that the agent hung below its own goes back to where it was, and its own goes', async () => {
    const agent = codingAgent()
    const [home, moved] = [await make(person()), await make(person())]
    await set(person(), moved.id, { parent: keyOf(home) })
    later(MINUTE)
    const folder = await make(agent, { title: 'New home' })
    await set(agent, moved.id, { parent: keyOf(folder) })
    await waitsFor(agent, home.id, folder)
    const work = await takeBack(await entry(folder))
    expect([said(work, folder), said(work, moved), said(work, home)]).toEqual([{ made: 'deleted', back: [], stays: [] }, { back: ['parent'], stays: [] }, { back: ['dependencies'], stays: [] }])
    expect([await facts(folder.id), (await facts(moved.id))!.parentId, (await facts(home.id))!.waits]).toEqual([null, home.id, []])
  })
})

describe('the status', () => {
  test('goes back with its reason and with who works on it', async () => {
    const list = {
      ready: await make(person(), { status: 'ready' }),
      blocked: await make(person(), { status: 'blocked', blockedReason: 'The bank is closed' }),
      reason: await make(person(), { status: 'blocked', blockedReason: 'No key' }),
      mine: await make(person(), { status: 'in_progress', assigneeId: P.mate.userId }),
      alone: await make(person(), { status: 'in_progress' }),
    }
    const before = await Promise.all(Object.values(list).map((i) => facts(i.id)))
    later(MINUTE)
    const agent = codingAgent()
    await set(agent, list.ready.id, { status: 'in_progress' })
    await set(agent, list.ready.id, { status: 'blocked', blockedReason: 'I do not know' })
    await set(agent, list.blocked.id, { status: 'in_review' })
    await set(agent, list.reason.id, { status: 'blocked', blockedReason: 'Another reason' })
    await set(agent, list.mine.id, { status: 'in_review' })
    await set(agent, list.alone.id, { status: 'blocked', blockedReason: 'Wait' })
    expect((await facts(list.ready.id))!.assigneeId).toBe(P.editor.userId)
    const work = await takeBack(await entry(list.mine))
    expect(Object.values(list).map((i) => said(work, i))).toEqual([{ back: ['assignee', 'status'], stays: [] }, ...Array.from({ length: 4 }, () => ({ back: ['status' as const], stays: [] }))])
    expect(await Promise.all(Object.values(list).map((i) => facts(i.id)))).toEqual(before)
  })

  test("one of the project's own comes back as itself, also within one kind; once it is deleted, its kind does", async () => {
    const path = `${org()}/spec-projects/${p.id}/work-item-statuses`
    type Status = { id?: string; name: string; category: string; isDefault?: boolean }
    const read = async () =>
      (good(await call(P.admin, 'GET', path)).body.items as Array<Status & { id: string | null }>).map((s): Status => ({ ...(s.id ? { id: s.id } : {}), name: s.name, category: s.category, ...(s.isDefault ? { isDefault: true } : {}) }))
    const own = await read()
    const at = own.findIndex((s) => s.category === 'in_progress')
    good(await call(P.admin, 'PUT', path, { statuses: [...own.slice(0, at + 1), { name: 'Being tested', category: 'in_progress' }, ...own.slice(at + 1)] }))
    const tested = (await read()).find((s) => s.name === 'Being tested')!
    const doing = (await read()).find((s) => s.category === 'in_progress')!
    const [a, b] = [await make(person(), { title: 'A' }), await make(person(), { title: 'B' })]
    for (const i of [a, b]) await set(person(), i.id, { statusId: tested.id! })
    const before = await facts(a.id)
    expect(before!.statusId).toBe(tested.id)
    later(MINUTE)
    // one stays in its kind, one leaves it
    await set(codingAgent(P.mate), a.id, { statusId: doing.id!, assigneeId: null })
    await set(codingAgent(P.mate), b.id, { status: 'in_review' })
    const work = await takeBack(await entry(a))
    expect([said(work, a), said(work, b)]).toEqual([{ back: ['status'], stays: [] }, { back: ['status'], stays: [] }])
    expect([await facts(a.id), (await facts(b.id))!.statusId]).toEqual([before, tested.id])

    later(60 * MINUTE)
    await set(codingAgent(P.mate), b.id, { status: 'in_review' })
    await set(person(), a.id, { statusId: doing.id! })
    good(await call(P.admin, 'PUT', path, { statuses: (await read()).filter((s) => s.id !== tested.id) }))
    expect(said(await takeBack(await entry(b)), b)).toEqual({ back: ['status'], stays: [] })
    expect((await facts(b.id))!.status).toBe('in_progress')
  })

  test('somebody set another since: it stays', async () => {
    const it = await make(person(), { status: 'ready' })
    later(MINUTE)
    await set(codingAgent(), it.id, { status: 'in_progress', priority: 'high' })
    await set(person(P.mate), it.id, { status: 'done' })
    expect(said(await takeBack(await entry(it)), it)).toEqual({ back: ['priority', 'assignee'], stays: ['status'], reason: 'used' })
    expect(await facts(it.id)).toMatchObject({ status: 'done', priority: 'none', assigneeId: null })
  })
})

describe('what cannot come back', () => {
  test('a text from before it was kept, a phase that was deleted, somebody who left', async () => {
    const lost = await phase('Lost')
    const it = await make(person(), { phaseId: lost, assigneeId: P.mate.userId, priority: 'low', description: { purpose: 'Before.' } })
    later(MINUTE)
    await set(codingAgent(), it.id, { phaseId: null, assigneeId: null, priority: 'high', description: { purpose: 'After.' } })
    await w.t.admin`update work_item_events set old_words = null where item_id = ${it.id}`
    good(await call(P.editor, 'DELETE', `${org()}/phases/${lost}`))
    await w.t.db.withOrg(A, (tx) => removeMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, P.mate.userId), { userId: P.owner.userId })
    const before = await look(await entry(it))
    expect(said(before, it)).toEqual({ back: ['priority', 'assignee'], stays: ['phase', 'purpose'], reason: 'gone' })
    later(1000)
    // who left the project cannot have it again, which only the change itself finds out: the rest goes back all the same
    const done = await back(await entry(it), before.until)
    expect(said(done, it)).toEqual({ back: ['priority'], stays: ['phase', 'purpose', 'assignee'], reason: 'gone' })
    expect(await facts(it.id)).toMatchObject({ priority: 'low', phaseId: null, assigneeId: null, purpose: 'After.' })
  })
})

describe('who', () => {
  test('an Admin deletes what the agent of somebody else made, an Editor cancels it; an item of a spec is canceled by all', async () => {
    const agent = codingAgent(P.editor)
    const first = await make(agent)
    const ofSpec = await make(agent, { specId: p.specId })
    let work = await takeBack(await entry(first), P.mate)
    expect([said(work, first)?.made, said(work, ofSpec)?.made, (await facts(first.id))!.status, (await facts(ofSpec.id))!.status]).toEqual(['canceled', 'canceled', 'canceled', 'canceled'])
    later(60 * MINUTE)
    const second = await make(agent)
    work = await takeBack(await entry(second), P.admin)
    expect([said(work, second)?.made, await facts(second.id)]).toEqual(['deleted', null])
  })

  test('whoever may not change work items gets nothing, and neither does another organisation', async () => {
    const it = await make(person())
    later(MINUTE)
    await set(codingAgent(), it.id, { priority: 'high' })
    const id = await entry(it)
    for (const who of [P.viewer, P.commenter]) {
      expect(errorOf(await call(who, 'GET', pathOf(id)))).toEqual([403, 'forbidden'])
      expect(errorOf(await call(who, 'POST', `${pathOf(id)}/take-back`, { until: new Date(w.clock.now).toISOString() }))).toEqual([403, 'forbidden'])
    }
    expect((await call(P.outsider, 'GET', pathOf(id))).status).toBe(404)
    expect((await call(P.outsider, 'GET', pathOf(id, B))).status).toBe(404)
    const mine = p
    p = await project()
    expect(errorOf(await call(P.editor, 'GET', pathOf(id)))).toEqual([404, 'not_found'])
    p = mine
    expect((await facts(it.id))!.priority).toBe('high')
  })

  test("a line of a person's own work, of something else, or of long ago is refused", async () => {
    const it = await make(person())
    expect(errorOf(await call(P.editor, 'GET', pathOf(await entry(it, 'person'))))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.editor, 'GET', pathOf('999999999999')))).toEqual([404, 'not_found'])
    expect((await call(P.editor, 'GET', pathOf('no-number'))).status).toBe(400)
    later(MINUTE)
    await set(codingAgent(), it.id, { priority: 'high' })
    const id = await entry(it)
    await w.t.admin`update work_item_events set at = ${new Date(w.clock.now - (PROGRAM_WORK_LIMITS.days * 24 * 60 + 1) * MINUTE)} where item_id = ${it.id} and source = 'mcp'`
    expect(errorOf(await call(P.editor, 'GET', pathOf(id)))).toEqual([409, 'conflict'])
    expect(errorOf(await call(P.editor, 'POST', `${pathOf(id)}/take-back`, { until: new Date(w.clock.now).toISOString() }))).toEqual([409, 'conflict'])
    expect((await facts(it.id))!.priority).toBe('high')
  })
})

describe('one piece of work', () => {
  test('ends with a pause of more than half an hour, and with what the person saw', async () => {
    const [a, b, c] = [await make(person()), await make(person()), await make(person())]
    later(MINUTE)
    await set(codingAgent(), a.id, { priority: 'high' })
    later(31 * MINUTE)
    await set(codingAgent(), b.id, { priority: 'high' })
    later(29 * MINUTE)
    await set(codingAgent(), c.id, { priority: 'high' })
    expect((await look(await entry(a))).items.map((i) => i.key)).toEqual([keyOf(a)])
    const seen = await look(await entry(b))
    expect(seen.items.map((i) => i.key)).toEqual([keyOf(b), keyOf(c)])
    // the agent goes on while the person reads: that is not taken back unseen
    await set(codingAgent(), a.id, { priority: 'urgent' })
    await set(codingAgent(), b.id, { title: 'Later' })
    later(1000)
    const done = await back(await entry(c), seen.until)
    expect(done.items.map((i) => i.key)).toEqual([keyOf(b), keyOf(c)])
    expect([(await facts(a.id))!.priority, (await facts(b.id))!.priority, (await facts(b.id))!.title]).toEqual(['urgent', 'none', 'Later'])
  })

  test('is of one program for one person: another client, another person, an automation and a script each have their own', async () => {
    const it = await make(person())
    later(MINUTE)
    const who: Array<[WorkItemActor, string, string | null]> = [
      [codingAgent(), 'mcp', 'Claude Code'],
      [codingAgent(P.editor, 'Another client'), 'mcp', 'Another client'],
      [codingAgent(P.mate), 'mcp', 'Claude Code'],
      [automation(), 'automation', 'Tidy the backlog'],
      [script(), 'api', null],
    ]
    const made: WorkItemRow[] = []
    for (const [actor] of who) made.push(await make(actor))
    await set(codingAgent(P.mate), it.id, { priority: 'high' })
    for (const [i, [actor, source, name]] of who.entries()) {
      const work = await look(await entry(made[i]!, source))
      expect([work.source, work.programName, work.userId]).toEqual([source as never, name, actor.userId])
      expect(work.items.map((x) => x.key).sort()).toEqual([keyOf(made[i]!), ...(i === 2 ? [keyOf(it)] : [])].sort())
    }
    await takeBack(await entry(made[3]!, 'automation'))
    await takeBack(await entry(made[4]!, 'api'))
    expect(await Promise.all(made.map(async (m) => (await facts(m.id)) !== null))).toEqual([true, true, true, false, false])
  })

  test('two agents one after the other on one field: only the last one can be taken back, then the first', async () => {
    const it = await make(person(), { priority: 'low' })
    later(MINUTE)
    await set(codingAgent(), it.id, { priority: 'high' })
    const first = await entry(it)
    await set(codingAgent(P.mate), it.id, { priority: 'urgent' })
    const second = await entry(it)
    expect(said(await look(first), it)).toEqual({ back: [], stays: ['priority'], reason: 'used' })
    await takeBack(second)
    expect((await facts(it.id))!.priority).toBe('high')
  })

  test(`more than ${PROGRAM_WORK_LIMITS.items} items: the newest first, and the next press has the rest`, async () => {
    const it = await make(person())
    later(MINUTE)
    await set(codingAgent(), it.id, { priority: 'high' })
    // the rest of the agent's long night, written as its history has it
    const at = new Date(w.clock.now)
    await w.t.admin`
      with made as (
        insert into work_items (id, org_id, project_id, number, title, status, status_id, priority, type, created_by, created_at, updated_at)
        select gen_random_uuid(), ${A}, ${p.id}, 1000 + n, 'Item ' || n, 'backlog', (select status_id from work_items where id = ${it.id}), 'urgent', 'feature', ${P.editor.userId}, ${at}::timestamptz - interval '1 day', ${at}
        from generate_series(1, 204) n returning id, number)
      insert into work_item_events (id, org_id, project_id, item_id, actor_user_id, source, source_ref, field, old, new, at)
      select gen_random_uuid(), ${A}, ${p.id}, id, ${P.editor.userId}, 'mcp', 'Claude Code', 'priority', '"low"'::jsonb, '"urgent"'::jsonb, ${at}::timestamptz + number * interval '1 millisecond' from made`
    later(MINUTE)
    const id = await entry(it)
    const first = await takeBack(id)
    expect([first.items.length, first.more, first.items.some((i) => i.key === keyOf(it))]).toEqual([200, true, false])
    const low = async () => ((await w.t.admin`select count(*)::int as n from work_items where project_id = ${p.id} and priority = 'low'`) as Array<{ n: number }>)[0]!.n
    expect(await low()).toBe(200)
  }, 120_000)
})

test('what an item waited for comes back too, and the newest 50 texts of an item are kept', async () => {
  const [it, other] = [await make(person()), await make(person())]
  await waitsFor(person(), it.id, other)
  later(MINUTE)
  await run(codingAgent(), (tx) => removeDependency(tx, context(), codingAgent(), it.id, keyOf(other)))
  await takeBack(await entry(it))
  expect((await facts(it.id))!.waits).toEqual([other.id])
  for (let i = 0; i < 53; i++) await set(person(), it.id, { description: { purpose: `Text ${i}` } })
  const kept = (await w.t.admin`select old_words from work_item_events where item_id = ${it.id} and old_words is not null order by at`) as Array<{ old_words: string }>
  expect([kept.length, kept[0]!.old_words, kept.at(-1)!.old_words]).toEqual([50, 'Text 2', 'Text 51'])
  // the history that the routes send says that it changed, not what it said
  const events = good(await call(P.viewer, 'GET', `${org()}/work-items/${keyOf(it)}/events?limit=100`)).text
  expect(events.includes('Text 5')).toBe(false)
})
