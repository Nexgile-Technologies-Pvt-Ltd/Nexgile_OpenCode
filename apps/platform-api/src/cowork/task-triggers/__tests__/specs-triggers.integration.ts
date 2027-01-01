/**
 * AUT-2 (#2349) on PostgreSQL, through platform-api's routes, the bus of activity and the jobs: every trigger that automations of Specs have starts a
 * task of a workspace, with what happened as its fields; the filters; one run for several triggers that match; the quiet minutes of an edit; the guard
 * against loops; and that a trigger hears no more than the person who made it may open. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AUTOMATION_TRIGGER_TYPES, isRepositoryEventType, TASK_TRIGGER_TYPES, type TaskTrigger, type TaskTriggerType } from '@nexgile/platform-client'
import { HOUR, MINUTE } from '../../task-starts/__tests__/world.ts'
import { refOfStart } from '../origin.ts'
import { EDIT_JOB } from '../specs.ts'
import { specsCases, type SpecsCase } from './specs-cases.ts'
import { ACTIVITY_JOB, triggersWorld, type Project, type TriggersWorld } from './triggers-world.ts'

setDefaultTimeout(60_000)

let t: TriggersWorld
beforeAll(async () => {
  t = await triggersWorld('aut2s')
}, 120_000)
afterAll(async () => {
  await t?.close()
})

const { post, aSpec, anItem, aFile, fileData, revision, edited, aCase, aRun, CASES } = specsCases(() => t)
const reasons = async (ws: string, taskId = 't1') => (await t.messages(ws, taskId)).map((m) => [m.number, m.state, m.reason])


describe('every trigger of an automation starts a task', () => {
  test('there is a case here for each of them', () => {
    expect(new Set([...Object.keys(CASES), 'code_push'])).toEqual(new Set(TASK_TRIGGER_TYPES.filter((type) => !isRepositoryEventType(type) && !['chat_message', 'chat_marked', 'alarm', 'ticket_labeled', 'ticket_assigned', 'ticket_status', 'number_watched'].includes(type))))
  })
  for (const [type, { trigger, happens }] of Object.entries(CASES) as Array<[TaskTriggerType, SpecsCase]>) {
    test(type, async () => {
      const [p, other] = [await t.project(), await t.project()]
      const ws = await t.tasks(['t1', 't2'])
      const added = await t.add(ws, 't1', { type, projectId: p.id, ...trigger(p) } as TaskTrigger)
      await t.add(ws, 't2', { type, projectId: other.id, ...trigger(p) } as TaskTrigger)
      const fields = await happens(p)
      await t.settle()
      const [run, ...more] = t.runs(ws)
      expect(more).toEqual([])
      expect(run).toMatchObject({ taskId: 't1', number: 1, trigger: { type, words: expect.any(String) } })
      expect(t.fields(run)).toMatchObject({ trigger: type, project: expect.stringContaining(p.key), ...fields })
      expect(t.runs(ws, 't2')).toEqual([])
      const { messages, triggers } = await t.overview(ws, 't1')
      expect(messages.map((m) => [m.state, m.title, m.trigger?.id, m.trigger?.type, m.trigger?.number])).toEqual([['working', expect.any(String), added.id, type, 1]])
      expect(triggers[0]).toMatchObject({ id: added.id, problem: null, lastUsedAt: expect.any(String) })
      // told a second time (a worker that died before it said that it was done), it starts nothing more
      await t.w.t.admin`update jobs set status = 'queued', finished_at = null where kind = ${ACTIVITY_JOB} and status = 'done' and org_id = ${t.A} and payload->>'activityId' in (select id::text from spec_activity where project_id = ${p.id})`
      await t.settle()
      expect(t.runs(ws)).toHaveLength(1)
    })
  }
})

describe('filters', () => {
  test('what does not match starts nothing and leaves no line; what does says which filters matched', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    const spec = await aSpec(p)
    await t.add(ws, 't1', { type: 'work_item_created', projectId: p.id, labels: ['error', 'urgent'], specId: spec.id })
    await anItem(p, { labels: ['error'] })
    await anItem(p, { labels: ['later'], specId: spec.id })
    await t.settle()
    expect(await reasons(ws)).toEqual([])
    await anItem(p, { labels: ['Error'], specId: spec.id })
    await t.settle()
    const { messages } = await t.overview(ws, 't1')
    expect(messages.map((m) => m.trigger!.why)).toEqual([[{ filter: 'specId', found: ['Refunds without a form'] }, { filter: 'labels', found: ['error'] }]])
  })
  test('a run of tests: only one with a failure', async () => {
    const p = await t.project()
    const ws = await t.tasks(['some', 'all'])
    await t.add(ws, 'some', { type: 'test_run_completed', projectId: p.id, failedOnly: true })
    await t.add(ws, 'all', { type: 'test_run_completed', projectId: p.id })
    await aRun(p, 'pass')
    await t.settle()
    expect([t.runs(ws, 'some').length, t.runs(ws, 'all').length]).toEqual([0, 1])
    await aRun(p, 'fail')
    await t.settle()
    expect([t.runs(ws, 'some').length, t.runs(ws, 'all').length]).toEqual([1, 2])
  })
  test('two triggers of a task match the same event: one run, in the name of the first; two tasks: one run each', async () => {
    const p = await t.project()
    const ws = await t.tasks(['t1', 't2'])
    const first = await t.add(ws, 't1', { type: 'work_item_created', projectId: p.id, labels: ['error'] })
    t.later(1_000)
    await t.add(ws, 't1', { type: 'work_item_created', projectId: p.id })
    t.later(1_000)
    // a type of its own for the same change
    await t.add(ws, 't1', { type: 'work_item_labeled', projectId: p.id, labels: ['error'] })
    await t.add(ws, 't2', { type: 'work_item_created', projectId: p.id })
    await anItem(p, { labels: ['error'] })
    await t.settle()
    expect([t.runs(ws, 't1').length, t.runs(ws, 't2').length]).toEqual([1, 1])
    expect((await t.overview(ws, 't1')).messages[0]!.trigger).toMatchObject({ id: first.id, number: 1 })
    // without the label the second one is the reason
    await anItem(p)
    await t.settle()
    expect((await t.overview(ws, 't1')).messages[0]!.trigger).toMatchObject({ number: 2, why: [] })
  })
  test('nobody listens: nothing is queued; another organisation hears nothing', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    const before = await t.queued(ACTIVITY_JOB)
    await anItem(p)
    expect(await t.queued(ACTIVITY_JOB)).toBe(before)
    const one = await t.add(ws, 't1', { type: 'work_item_created', projectId: p.id })
    // of another kind
    await post(`/spec-projects/${p.id}/feedback`, { title: 'x', body: 'y' })
    expect(await t.queued(ACTIVITY_JOB)).toBe(before)
    await anItem(p)
    expect(await t.queued(ACTIVITY_JOB)).toBe(before + 1)
    t.must(await t.call(t.P.owner, 'PATCH', t.path(ws, 't1', `/triggers/${one.id}`), { version: one.version, enabled: false }))
    await anItem(p)
    expect(await t.queued(ACTIVITY_JOB)).toBe(before + 1)
    // it was switched off before the job came to it
    await t.settle()
    expect(t.runs(ws)).toEqual([])
  })
})

describe('the quiet minutes of an edit', () => {
  test('many edits start it once, when nobody edited any more; the next time at most once an hour', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    const { documents } = await aSpec(p)
    await t.add(ws, 't1', { type: 'document_edited', projectId: p.id, quietMinutes: 10 })
    for (let i = 0; i < 5; i++) {
      await edited(p, documents.requirements!)
      await t.settle()
      t.later(2 * MINUTE)
    }
    expect(await reasons(ws)).toEqual([])
    // eight minutes after the last one, then ten
    t.later(6 * MINUTE)
    await t.settle()
    expect(await reasons(ws)).toEqual([])
    t.later(2 * MINUTE)
    await t.settle()
    expect(await reasons(ws)).toEqual([[1, 'working', null]])
    expect(await t.queued(EDIT_JOB)).toBe(0)
    const at = t.w.clock.now
    await edited(p, documents.requirements!)
    await t.settle()
    t.later(10 * MINUTE)
    await t.settle()
    expect(await reasons(ws)).toHaveLength(1)
    t.w.clock.now = at + HOUR
    await t.settle()
    expect(await reasons(ws)).toHaveLength(2)
    expect(await t.queued(EDIT_JOB)).toBe(0)
  })
  test('another document waits for itself; a document that is new and edited at once has one run for both', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    await t.add(ws, 't1', { type: 'document_created', projectId: p.id })
    t.later(1_000)
    await t.add(ws, 't1', { type: 'document_edited', projectId: p.id, quietMinutes: 5 })
    const [a, b] = [await aSpec(p, 'A'), await aSpec(p, 'B')]
    await edited(p, a.documents.requirements!)
    await t.settle()
    expect(t.runs(ws)).toHaveLength(2)
    t.later(5 * MINUTE)
    await edited(p, b.documents.requirements!)
    await t.settle()
    t.later(5 * MINUTE)
    await t.settle()
    expect(t.runs(ws).map((r) => [r.trigger!.type, r.title])).toEqual([['document_created', 'A'], ['document_created', 'B'], ['document_edited', 'B']])
  })
})

describe('no loops', () => {
  const done = (p: Project, item: { id: string; key: string }, more: { sourceRef?: string; chainDepth?: number } = {}) =>
    t.activity(p, 'specs.work_item.updated', 'work_item', item.id, { item: item.key, fields: ['status'], statusFrom: 'in_review', statusTo: 'done' }, more)
  test('what a run of the task does starts it not again, in ten of ten times; another task hears it', async () => {
    const p = await t.project()
    const ws = await t.tasks(['t1', 't2'])
    await t.add(ws, 't1', { type: 'work_item_status', projectId: p.id, to: ['done'] })
    await t.add(ws, 't2', { type: 'work_item_status', projectId: p.id, to: ['done'] })
    const items = await Promise.all(Array.from({ length: 11 }, () => anItem(p)))
    await done(p, items[0]!)
    await t.settle()
    const [mine] = t.runs(ws)
    for (const item of items.slice(1)) await done(p, item, { sourceRef: refOfStart(mine!.id)!, chainDepth: 1 })
    await t.settle()
    expect(t.runs(ws)).toHaveLength(1)
    expect(await reasons(ws)).toEqual([[1, 'working', null], ...Array.from({ length: 10 }, () => [null, 'skipped', 'loop_guard'])])
    expect(t.runs(ws, 't2')).toHaveLength(11)
    const looped = (await t.overview(ws, 't1')).messages.find((m) => m.reason === 'loop_guard')
    expect(looped).toMatchObject({ number: null, hasContent: false, trigger: { type: 'work_item_status' }, title: 'Customers get no receipt' })
  })
  test('two tasks that start each other end by themselves', async () => {
    const p = await t.project()
    const ws = await t.tasks(['a', 'b'])
    await t.add(ws, 'a', { type: 'work_item_status', projectId: p.id, to: ['done'] })
    await t.add(ws, 'b', { type: 'work_item_status', projectId: p.id, to: ['ready'] })
    const item = await anItem(p)
    const move = (to: string, from: string, sourceRef?: string) => t.activity(p, 'specs.work_item.updated', 'work_item', item.id, { item: item.key, fields: ['status'], statusFrom: from, statusTo: to }, sourceRef ? { sourceRef } : {})
    await move('done', 'backlog')
    let known = 0
    for (let i = 0; i < 20; i++) {
      await t.settle()
      const runs = [...t.runs(ws, 'a'), ...t.runs(ws, 'b')].sort((x, y) => (x.id < y.id ? -1 : 1))
      if (runs.length === known) break
      known = runs.length
      const last = runs.at(-1)!
      // each run does what the other one waits for
      await (last.taskId === 'a' ? move('ready', 'done', refOfStart(last.id)!) : move('done', 'ready', refOfStart(last.id)!))
    }
    expect([t.runs(ws, 'a').length, t.runs(ws, 'b').length]).toEqual([2, 1])
    expect((await t.messages(ws, 'b')).map((m) => m.reason)).toEqual([null, 'loop_guard'])
  })
  test('the same item for the eleventh time within an hour is one line that counts; an hour later it starts again', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    await t.add(ws, 't1', { type: 'work_item_status', projectId: p.id, to: ['done'] })
    const [item, other] = [await anItem(p), await anItem(p)]
    for (let i = 0; i < 13; i++) await done(p, item)
    await done(p, other)
    await t.settle()
    expect(t.runs(ws)).toHaveLength(11)
    const looped = (await t.overview(ws, 't1')).messages.filter((m) => m.reason === 'loop_guard')
    expect(looped.map((m) => [m.times, m.title])).toEqual([[3, 'Customers get no receipt']])
    t.later(HOUR + MINUTE)
    await done(p, item)
    await t.settle()
    expect(t.runs(ws)).toHaveLength(12)
  })
  test('a chain of automations that is three long ends at a task, and an edit in it waits for nothing', async () => {
    const p = await t.project()
    const ws = await t.tasks(['t1', 't2'])
    await t.add(ws, 't1', { type: 'work_item_status', projectId: p.id, to: ['done'] })
    await t.add(ws, 't2', { type: 'document_edited', projectId: p.id, quietMinutes: 5 })
    const item = await anItem(p)
    await done(p, item, { sourceRef: `automation:${Bun.randomUUIDv7()}`, chainDepth: 2 })
    await done(p, item, { sourceRef: `automation:${Bun.randomUUIDv7()}`, chainDepth: 3 })
    const { documents } = await aSpec(p)
    await t.activity(p, 'specs.document.changed', 'spec_document', documents.requirements!, { project_id: p.id, revision: 2, size_bytes: 10, previous_size_bytes: 9 }, { sourceRef: `automation:${Bun.randomUUIDv7()}`, chainDepth: 3 })
    await t.settle()
    expect(await reasons(ws)).toEqual([[1, 'working', null], [null, 'skipped', 'loop_guard']])
    expect(await reasons(ws, 't2')).toEqual([[null, 'skipped', 'loop_guard']])
    expect(await t.queued(EDIT_JOB)).toBe(0)
  })
})

describe('whose rights count', () => {
  test('a project that its maker may not open any more tells the task nothing; whoever saves it anew takes it over', async () => {
    const p = await t.project({ editor: 'editor', none: 'editor' })
    const ws = await t.tasks()
    await t.own(ws, t.P.none)
    const one = await t.add(ws, 't1', { type: 'work_item_created', projectId: p.id }, t.P.none)
    await t.own(ws, t.P.owner)
    await anItem(p)
    await t.settle()
    expect(t.runs(ws)).toHaveLength(1)
    // nobody reads it as somebody else: the project is closed to who made the trigger
    await t.w.t.admin`delete from spec_project_members where project_id = ${p.id} and user_id = ${t.P.none.userId}`
    await anItem(p)
    await t.settle()
    expect(t.runs(ws)).toHaveLength(1)
    expect((await t.overview(ws, 't1')).triggers).toMatchObject([{ id: one.id, problem: 'rights', madeBy: { id: t.P.none.userId }, trigger: { projectId: p.id } }])
    expect((await t.overview(ws, 't1', t.P.none)).triggers).toMatchObject([{ trigger: null, source: null, problem: 'rights' }])
    const saved = t.must(await t.call(t.P.owner, 'PATCH', t.path(ws, 't1', `/triggers/${one.id}`), { version: one.version, trigger: one.trigger })).trigger
    expect(saved).toMatchObject({ madeBy: { id: t.P.owner.userId }, problem: null, version: 2 })
    await anItem(p)
    await t.settle()
    expect(t.runs(ws)).toHaveLength(2)
  })
  test('somebody who left the organisation', async () => {
    const p = await t.project({ editor: 'editor', none: 'editor' })
    const ws = await t.tasks()
    await t.own(ws, t.P.none)
    await t.add(ws, 't1', { type: 'work_item_created', projectId: p.id }, t.P.none)
    await t.own(ws, t.P.owner)
    await t.w.t.admin`delete from memberships where org_id = ${t.A} and user_id = ${t.P.none.userId}`
    try {
      await anItem(p)
      await t.settle()
      expect(t.runs(ws)).toEqual([])
      expect((await t.overview(ws, 't1')).triggers).toMatchObject([{ problem: 'maker_left' }])
    } finally {
      await t.w.t.admin`insert into memberships (org_id, user_id, role) values (${t.A}, ${t.P.none.userId}, 'editor')`
    }
  })
  test('the switches: of the starts, of Specs in Cowork, and of a part of Specs', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    await t.add(ws, 't1', { type: 'bug_reported', projectId: p.id })
    const bug = () => post(`/spec-projects/${p.id}/test-bugs`, { title: 'Charged twice', description: 'Press Pay twice.' })
    await t.flag(false)
    await bug()
    await t.settle()
    expect((await t.messages(ws, 't1')).length).toBe(0)
    await t.flag(true)
    await t.flag(false, 'specs.tests')
    try {
      expect((await t.overview(ws, 't1')).triggers).toMatchObject([{ problem: 'off' }])
    } finally {
      await t.flag(true, 'specs.tests')
    }
  })
})
