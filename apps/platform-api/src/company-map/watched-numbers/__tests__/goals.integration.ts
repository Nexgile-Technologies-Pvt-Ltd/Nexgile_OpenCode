/**
 * USE-6 (#2470): a number of the company map measures the goal of a workstream. Its runner asks, with the rights of whoever set the goal; no value goes where somebody would read it who may not
 * ask for it; and the page of the number shows how the goal stands to whoever may be in its workspace.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { NumberGoal } from '@nexgile/platform-client'
import { type GoalOfNumbers, RunnerDataMapNumbers, RunnerDataNumberLine, type WorkstreamGoalNumberData } from '@nexgile/platform-client/internal'
import { isKnownNote } from '@nexgile/shared/databases/answer-notes'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { RunnerEventSinks } from '../../../modules/runners/event-sinks.ts'
import { goalStands, registerNumberGoalSink } from '../goals.ts'
import { DAY, dayOf, plus, SEVEN, type WatchedWorld, watchedWorld } from './watched-world.ts'

let m: WatchedWorld
let colleague: Person
let stop: () => void
/** A workspace of the editor in which the colleague works as well, and one that the editor has alone. */
let ws: string
let own: string
beforeAll(async () => {
  m = await watchedWorld()
  stop = registerNumberGoalSink()
  colleague = await m.x.w.signIn('colleague@a.test')
  await addMember(m.x.w, m.x.A, colleague, 'editor')
  ;[ws, own] = [await m.x.workspace(), await m.x.workspace()]
  await joins(colleague, ws)
}, 180_000)
afterAll(async () => { stop?.(); await m?.close() }, 60_000)
beforeEach(async () => { await m.clear(); await m.to(SEVEN); await m.day(YESTERDAY, 20, 18) })

const YESTERDAY = dayOf(SEVEN, -1)
const joins = (who: Person, workspace: string, role = 'viewer') => m.sql`insert into workspace_access (workspace_id, org_id, user_id, role) values (${workspace}, ${m.x.A}, ${who.userId}, ${role}) on conflict do nothing`
const leaves = (who: Person, workspace: string) => m.sql`delete from workspace_access where workspace_id = ${workspace} and user_id = ${who.userId}`
const numberOf = (id = 'on-time', more: object = {}) => ({ id, days: 1, isMain: true, ...more })
const stands = (more: Partial<GoalOfNumbers> = {}): GoalOfNumbers => ({ workstream: 'Less returns', slug: 'less-returns', way: 'over', target: 95, until: '2027-03-31', unit: '%', isPaused: false, numbers: [numberOf()], ...more })
const goalOf = (version = 1, now: GoalOfNumbers | null = stands(), goalId = 'goal-1'): WorkstreamGoalNumberData => ({ projectId: 'p1', goalId, version, now })
/** The runner asks for a number; the last line. */
async function asks(more: Record<string, unknown> = {}, { workspace = ws, who = m.editor, app = undefined as Parameters<WatchedWorld['x']['runner']>[1] } = {}): Promise<RunnerDataNumberLine> {
  const res = await m.x.runner(workspace, app)('data/number', { personId: who.userId, projectId: 'p1', number: 'on-time', days: 1, timeZone: 'Europe/Berlin', goal: goalOf(), ...more })
  const text = await res.text()
  if (res.status !== 200) throw new Error(`data/number answered ${res.status} ${text.slice(0, 500)}`)
  expect(res.headers.get('cache-control')).toBe('no-store')
  return text.trimEnd().split('\n').map((line) => RunnerDataNumberLine.parse(JSON.parse(line))).at(-1)!
}
const tells = (data: WorkstreamGoalNumberData, { workspace = ws, who = m.editor as Person | null } = {}) =>
  m.deps.db.withOrg(m.x.A, async (tx) => {
    for (const sink of new RunnerEventSinks().for('workstream_goal.number')) {
      await sink({ id: Bun.randomUUIDv7(), type: 'workstream_goal.number', at: new Date(m.x.w.clock.now).toISOString(), userId: who?.userId ?? null, data } as never, { tx, orgId: m.x.A, workspaceId: workspace, runnerInstanceId: workspace } as never)
    }
  }, { name: 'test.tells' })
const goals = async (who: Person, number = 'on-time'): Promise<NumberGoal[]> => (await m.must(who, 'GET', `/api/v1/orgs/${m.x.A}/company-map/numbers/${number}/goals`)).goals
const questions = async (): Promise<number> => (await m.sql`select count(*)::int as n from data_questions`)[0]!.n
const uses = async () => ((await m.sql`select kind || '/' || entry_id as entry from company_map_uses where part = 'goal' order by 1`) as unknown as Array<{ entry: string }>).map(({ entry }) => entry)

describe('which numbers can be a goal', () => {
  const finds = async (words = '', { workspace = ws, who = m.editor } = {}): Promise<RunnerDataMapNumbers> => {
    const res = await m.x.runner(workspace)('data/map-numbers', { personId: who.userId, words })
    expect(res.status).toBe(200)
    return RunnerDataMapNumbers.parse(await res.json())
  }
  test('those that the person may ask for, by words of their names, with their unit', async () => {
    const all = await finds()
    expect(all.isMore).toBe(false)
    expect(all.numbers.map(({ id }) => id).sort()).toEqual(['complaints', 'on-time', 'pieces', 'turnover'])
    expect((await finds('on time')).numbers).toEqual([{ id: 'on-time', title: 'Delivered on time', unit: '%', noDays: null }])
    // one that has no day is there, and says why it cannot be asked for some days
    expect((await finds('complaints')).numbers).toMatchObject([{ id: 'complaints', noDays: expect.any(String) }])
    // what the program says of it has its words in every language
    expect(isKnownNote((await finds('complaints')).numbers[0]!.noDays!)).toBe(true)
    expect((await finds('nobody calls it so')).numbers).toEqual([])
  })
  test('none for somebody without the right, somebody who is not in the workspace, and another organisation', async () => {
    await joins(m.viewer, ws)
    try { expect((await finds('', { who: m.viewer })).numbers).toEqual([]) } finally { await leaves(m.viewer, ws) }
    expect((await finds('', { who: m.admin })).numbers).toEqual([])
    const res = await m.x.runner(ws, { orgId: m.x.c.orgB.id })('data/map-numbers', { personId: m.editor.userId, words: '' })
    expect(await res.json()).toEqual({ numbers: [], isMore: false })
  })
  test('what the map says about a source that a person may not ask is not there for them', async () => {
    await m.set(m.erp, { audience: { of: 'people', people: [m.admin.userId] } })
    expect((await finds()).numbers.map(({ id }) => id)).toEqual(['complaints'])
  })
  test('none while the company map is off', async () => {
    await m.flag('cloud.company_map', false)
    try {
      expect((await finds()).numbers).toEqual([])
      expect(await asks()).toMatchObject({ line: 'no', why: 'off' })
    } finally { await m.flag('cloud.company_map', true) }
  })
})

describe('a round asks for its number', () => {
  test('with the rights of whoever set the goal, over the days that it wants, and the page of the number shows how it stands', async () => {
    const line = await asks()
    expect(line).toEqual({ line: 'answer', value: '90', meaning: expect.any(String) })
    const [goal, ...more] = await goals(m.editor)
    expect(more).toEqual([])
    expect(goal).toEqual({
      id: expect.any(String), workspaceId: ws, workstream: 'Less returns', path: expect.stringContaining('less-returns'), way: 'over', target: 95, until: '2027-03-31', unit: '%', isPaused: false, days: 1,
      first: '90', value: '90', from: YESTERDAY, to: YESTERDAY, measuredAt: SEVEN, message: null, person: expect.any(String), isOther: false,
    })
    // the record of the source names the person whose rights they were
    expect(((await m.sql`select distinct user_id as "userId" from data_questions`) as unknown as Array<{ userId: string }>).map(({ userId }) => userId)).toEqual([m.editor.userId])
    await m.day(dayOf(SEVEN), 10, 10)
    await m.to(SEVEN, DAY)
    expect(await asks({ goal: goalOf(1) })).toMatchObject({ value: '100' })
    expect(await goals(m.editor)).toMatchObject([{ id: goal!.id, first: '90', value: '100', from: dayOf(SEVEN), to: dayOf(SEVEN), measuredAt: plus(SEVEN, DAY) }])
    expect(await uses()).toEqual(['number/on-time'])
  })
  test('over everything there is, when it has no days', async () => {
    await m.day(dayOf(SEVEN, -40), 20, 0)
    expect(await asks({ days: null, goal: goalOf(1, stands({ numbers: [numberOf('on-time', { days: null })] })) })).toMatchObject({ line: 'answer', value: '45' })
    expect(await goals(m.editor)).toMatchObject([{ days: null, from: null, to: null, value: '45' }])
  })
  test('somebody tries it before they set it: nothing of it is kept', async () => {
    expect(await asks({ goal: null })).toMatchObject({ line: 'answer', value: '90' })
    expect(await goals(m.editor)).toEqual([])
    expect(await uses()).toEqual([])
  })
  test('no delivery in these days: there is no value, and no zero', async () => {
    await m.day(YESTERDAY, 0, 0)
    expect(await asks()).toMatchObject({ line: 'no', why: 'none', message: expect.stringContaining(YESTERDAY) })
    expect(await goals(m.editor)).toMatchObject([{ value: null, first: null, measuredAt: null, message: expect.stringContaining('nothing counts') }])
  })
  test('what must not get worse is asked too, and stands on no page of its own as a goal', async () => {
    const both = stands({ numbers: [numberOf(), numberOf('pieces', { isMain: false })] })
    expect(await asks({ goal: goalOf(1, both) })).toMatchObject({ value: '90' })
    expect(await asks({ number: 'pieces', goal: goalOf(1, both) })).toMatchObject({ line: 'answer', value: '20' })
    expect(await goals(m.editor)).toMatchObject([{ value: '90', message: null }])
    expect(await goals(m.editor, 'pieces')).toEqual([])
    expect(await uses()).toEqual(['number/on-time', 'number/pieces'])
  })
  test('a source that is away is no value and no zero, and the value of before stays with the reason', async () => {
    await asks()
    const away = m.x.makeApp({ sessions: m.away().sessions }).app
    expect(await asks({}, { app: { app: away } })).toMatchObject({ line: 'no', why: 'away', message: expect.stringContaining('ERP') })
    expect(await goals(m.editor)).toMatchObject([{ value: '90', measuredAt: SEVEN, message: expect.stringContaining('ERP') }])
    await m.to(SEVEN, 1)
    expect(await asks()).toMatchObject({ value: '90' })
    expect(await goals(m.editor)).toMatchObject([{ message: null }])
  })
})

describe('nobody reads a value that is not theirs', () => {
  test('somebody in the workspace may not ask for the number: it is not asked, and says who', async () => {
    await joins(m.viewer, ws)
    try {
      const line = await asks()
      expect(line).toMatchObject({ line: 'no', why: 'closed', message: expect.stringContaining('may not ask') })
      expect(await questions()).toBe(0)
      expect(await goals(m.viewer).catch(({ message }: Error) => message)).toMatch(/answered 40[34]/)
    } finally { await leaves(m.viewer, ws) }
    expect(await asks()).toMatchObject({ value: '90' })
  })
  test('somebody who left the organisation is nobody in the workspace any more', async () => {
    const guest = await m.x.w.signIn('leaves@a.test')
    await addMember(m.x.w, m.x.A, guest, 'viewer')
    await joins(guest, ws)
    expect(await asks()).toMatchObject({ why: 'closed' })
    await m.sql`delete from memberships where org_id = ${m.x.A} and user_id = ${guest.userId}`
    expect(await asks()).toMatchObject({ value: '90' })
  })
  test('the workstream lives in a channel: everybody there would read it', async () => {
    const [program, room] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await m.sql`insert into cowork_chat_programs (id, org_id, kind, outside_id, name, created_at, updated_at) values (${program}, ${m.x.A}, 'slack', 'T1', 'Made-up chat', now(), now())`
    await m.sql`insert into cowork_chat_rooms (id, org_id, program_id, outside_id, name, created_at, updated_at) values (${room}, ${m.x.A}, ${program}, 'C1', 'numbers', now(), now())`
    await m.sql`
      insert into cowork_chat_homes (id, org_id, program_id, room_id, workspace_id, project_id, name, owner_id, every, day, at, time_zone, next_at, was_private, started_at, created_at, updated_by, updated_at)
      values (${Bun.randomUUIDv7()}, ${m.x.A}, ${program}, ${room}, ${ws}, 'p1', 'Less returns', ${m.editor.userId}, 'week', 1, '09:00', 'UTC', now(), false, now(), now(), ${m.editor.userId}, now())`
    try {
      expect(await asks()).toMatchObject({ line: 'no', why: 'closed', message: expect.stringContaining('channel') })
      expect(await questions()).toBe(0)
      // another workstream of the same workspace is not in that channel
      expect(await asks({ projectId: 'p2', goal: null })).toMatchObject({ value: '90' })
    } finally { await m.sql`delete from cowork_chat_programs where id = ${program}` }
  })
  test('a source that shows each person their own rows: only for a goal that nobody else reads', async () => {
    await m.set(m.erp, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'deliveries', sees: 'own', column: 'state', is: 'address', field: null }] } })
    expect(await asks()).toMatchObject({ line: 'no', why: 'closed' })
    expect(await questions()).toBe(0)
    expect(await asks({ goal: null }, { workspace: own })).toMatchObject({ line: 'no', why: 'none' })
  })
  test('whoever set it lost the right, left the workspace or is somebody of another organisation: nothing is asked', async () => {
    await asks()
    const before = await questions()
    // somebody who may ask for the number, and is not in this workspace
    expect((await goals(m.admin)).length + (await m.must(m.admin, 'GET', `/api/v1/orgs/${m.x.A}/company-map/numbers`)).numbers.filter(({ id }: { id: string }) => id === 'on-time').length).toBe(1)
    expect(await asks({}, { who: m.admin })).toMatchObject({ line: 'no', why: 'closed' })
    await m.set(m.erp, { audience: { of: 'people', people: [m.admin.userId] } })
    expect(await asks()).toMatchObject({ line: 'no', why: 'closed' })
    expect(await asks({}, { who: m.admin })).toMatchObject({ line: 'no', why: 'closed' })
    expect(await asks({}, { who: m.x.outsider })).toMatchObject({ line: 'no', why: 'closed' })
    expect(await questions()).toBe(before)
    // and whoever may not ask for it any more does not see the value of before
    expect(await goals(m.editor)).toEqual([])
  })
  test('the page of the number names a goal only to people who may be in its workspace', async () => {
    await asks()
    expect(await goals(colleague)).toHaveLength(1)
    expect(await goals(m.admin)).toEqual([])
    await leaves(colleague, ws)
    try { expect(await goals(colleague)).toEqual([]) } finally { await joins(colleague, ws) }
    await m.sql`update workspaces set desired_state = 'deleted' where id = ${ws}`
    try { expect(await goals(m.editor)).toEqual([]) } finally { await m.sql`update workspaces set desired_state = 'running' where id = ${ws}` }
  })
  test('a number that gives no answer at the moment keeps its goal on the page, with why there is no value', async () => {
    await asks()
    const now = await m.map(m.admin, 'GET', '/entries/object/delivery')
    await m.map(m.admin, 'POST', '/entries/object/delivery', { decision: 'stop', revision: now.revision, note: 'It is wrong.' })
    try {
      expect(await asks()).toMatchObject({ line: 'no', why: 'closed' })
      expect(await goals(m.editor)).toMatchObject([{ value: '90', message: expect.stringContaining('does not count now') }])
      expect(await goals(m.admin)).toEqual([])
    } finally { await m.approve('object/delivery') }
    expect(await asks()).toMatchObject({ value: '90' })
  })
  test('the number is changed while it is asked: no value of before counts for what it means now', async () => {
    const before = (await m.map(m.editor, 'GET', '/entries/number/on-time')).content
    let isChanged = false
    const slow = m.x.makeApp({ sessions: new Proxy(m.x.env.sessions, { get: (target, key) => {
      if (key !== 'read') return Reflect.get(target, key)
      return async (...args: unknown[]) => {
        const rows = await (Reflect.get(target, key) as (...all: unknown[]) => Promise<unknown>).apply(target, args)
        if (!isChanged) { isChanged = true; await m.change('number/on-time', { formula: '100 * count(state == "late") / count()' }) }
        return rows
      }
    } }) }).app
    try {
      expect(await asks({}, { app: { app: slow } })).toMatchObject({ line: 'no', why: 'away' })
      expect(await goals(m.editor)).toMatchObject([{ value: null }])
    } finally {
      await m.map(m.editor, 'PUT', '/entries/number/on-time', { revision: (await m.map(m.editor, 'GET', '/entries/number/on-time')).revision, content: before })
      await m.approve('number/on-time')
    }
  })
})

describe('what the workspace tells of its goals', () => {
  test('a pause, another target and another name stand on the page at once, and the values stay', async () => {
    await asks()
    await tells(goalOf(2, stands({ isPaused: true, target: 98, workstream: 'Fewer returns', slug: 'fewer-returns' })))
    expect(await goals(m.editor)).toMatchObject([{ isPaused: true, target: 98, workstream: 'Fewer returns', path: expect.stringContaining('fewer-returns'), first: '90', value: '90' }])
  })
  test('what is older than the last word changes nothing, whichever way it came', async () => {
    await tells(goalOf(5, stands({ target: 99 })))
    await tells(goalOf(4, stands({ target: 50 })))
    expect(await asks({ goal: goalOf(3) })).toMatchObject({ value: '90' })
    expect(await goals(m.editor)).toMatchObject([{ target: 99, value: null }])
    await tells(goalOf(4, null))
    expect(await goals(m.editor)).toHaveLength(1)
  })
  test('another number, other days and the other side: the values of before are gone', async () => {
    for (const now of [stands({ numbers: [numberOf('pieces')] }), stands({ numbers: [numberOf('on-time', { days: 7 })] }), stands({ way: 'under' })]) {
      await m.clear(); await m.to(SEVEN); await m.day(YESTERDAY, 20, 18)
      await asks()
      await tells(goalOf(2, now))
      expect(await goals(m.editor, now.numbers[0]!.id)).toMatchObject([{ first: null, value: null, measuredAt: null }])
    }
  })
  test('it is over, or is measured another way: it leaves the page and the list of uses', async () => {
    await asks()
    await tells(goalOf(2, null))
    expect(await goals(m.editor)).toEqual([])
    expect(await uses()).toEqual([])
    expect((await m.sql`select count(*)::int as n from company_map_number_goals`)[0]!.n).toBe(0)
  })
  test('the number means something else since its values began to count: the page says so until they count from now on', async () => {
    const { meaning } = (await asks()) as { meaning: string }
    await tells(goalOf(1, stands({ numbers: [numberOf('on-time', { meaning })] })))
    await asks({ goal: goalOf(1, stands({ numbers: [numberOf('on-time', { meaning })] })) })
    expect(await goals(m.editor)).toMatchObject([{ isOther: false, first: '90', value: '90' }])
    const before = (await m.map(m.editor, 'GET', '/entries/number/on-time')).content
    await m.change('number/on-time', { formula: '100 * count(state == "late") / count()' })
    try {
      const now = (await asks({ goal: goalOf(1, stands({ numbers: [numberOf('on-time', { meaning })] })) })) as { value: string; meaning: string }
      expect(now).toMatchObject({ value: '10' })
      expect(now.meaning).not.toBe(meaning)
      expect(await goals(m.editor)).toMatchObject([{ isOther: true }])
      const second = goalOf(2, stands({ numbers: [numberOf('on-time', { meaning: now.meaning })] }))
      await tells(second)
      // what it began with meant something else: it begins with the first value from now on
      expect(await goals(m.editor)).toMatchObject([{ isOther: false, first: null, value: null }])
      await asks({ goal: second })
      expect(await goals(m.editor)).toMatchObject([{ isOther: false, first: '10', value: '10' }])
    } finally {
      await m.map(m.editor, 'PUT', '/entries/number/on-time', { revision: (await m.map(m.editor, 'GET', '/entries/number/on-time')).revision, content: before })
      await m.approve('number/on-time')
    }
  })
  test('whoever set it left: the goal stays without them, and a goal of a workspace goes with it', async () => {
    const guest = await m.x.w.signIn('goes@a.test')
    await addMember(m.x.w, m.x.A, guest, 'editor')
    await joins(guest, ws, 'editor')
    await asks({}, { who: guest })
    expect(await goals(m.editor)).toMatchObject([{ value: '90', person: expect.any(String) }])
    await m.sql`delete from memberships where org_id = ${m.x.A} and user_id = ${guest.userId}`
    expect(await goals(m.editor)).toMatchObject([{ value: '90', person: null }])
    const gone = await m.x.workspace()
    await asks({ goal: goalOf(1, stands(), 'goal-2') }, { workspace: gone })
    expect(await goals(m.editor)).toHaveLength(2)
    await m.sql`delete from workspaces where id = ${gone}`
    expect(await goals(m.editor)).toHaveLength(1)
  })
  test('the list of everything that uses an entry names it to whoever may be there, and counts it for everybody else', async () => {
    await asks()
    const of = async (who: Person) => (await m.map(who, 'GET', '/uses?entries=number/on-time')) as { uses: Array<{ part: string; title: string | null; path: string | null }> }
    expect(JSON.stringify(await of(m.editor))).toContain('Less returns')
    expect(JSON.stringify(await of(m.admin))).not.toContain('Less returns')
  })
  test('a goal of another organisation has no row here', async () => {
    await m.deps.db.withOrg(m.x.c.orgB.id, (tx) => goalStands(tx, { workspaceId: own, personId: m.x.outsider.userId, at: new Date() }, goalOf()), { name: 'test.other' }).catch(() => undefined)
    expect(await goals(m.editor)).toEqual([])
  })
})
