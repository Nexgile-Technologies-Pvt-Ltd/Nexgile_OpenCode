/** The doors of the support (RDY-8), in the running program on a real PostgreSQL: who opens one, what it shows, when it is over, and what the record says. The machine around it: hosted/__tests__/help.integration.ts. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HelpDoors, type ToldDoor } from '../help-doors.ts'
import { helpLooks } from '../hosted/help.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskWithoutSystems, quietConversation } from './helpdesk.ts'
import { activate, orderThatIsDone } from './orders.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(60_000)
const HOUR = 3_600_000
let t: TestInstallation
let folder: string
let program: Program
let doors: HelpDoors
/** Between the clock of the doors and that of this machine. */
let later = 0
let isAway = false
const clock = { now: () => new Date(Date.now() + later) }
const open = (): HelpDoors => new HelpDoors({ file: join(folder, 'help.json'), clock, store: () => (isAway ? null : program.runtime.store), without: ['sales-check'] })
let ann: TestCaller
let sam: TestCaller

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'nexgile-help-'))
  t = await createInstallation((text) => withFeatures('chat', 'flows', 'runs')(text).replace('  finance:\n', '  finance:\n    conversations: { textsFor: [operator] }\n'))
  // each test has doors of its own, in one program
  program = await t.start({ help: new Proxy({} as HelpDoors, { get: (_, name) => (Reflect.get(doors, name) as () => unknown).bind(doors) }) })
  ann = await addPerson(program, 'Ann', { finance: ['administrator'] })
  sam = await addPerson(program, 'Sam', { sales: ['administrator'] })
  await activate(program, workflow(), 'sales')
})
beforeEach(async () => {
  later = 0
  isAway = false
  await rm(join(folder, 'help.json'), { force: true })
  await t.owner`delete from area_events where type like 'help.%'`.catch(() => {})
  doors = open()
})
afterAll(async () => {
  await t?.drop()
  await rm(folder, { recursive: true, force: true })
})

const told = (more: Partial<ToldDoor> = {}): ToldDoor => ({ id: Bun.randomUUIDv7(), person: 'Kim Example', reason: 'Runs wait since noon', withTexts: false, areas: [], hours: 4, askedBy: 'Olivia Owner', askedAt: new Date().toISOString(), ended: null, ...more })
const path = (area: string, rest = '') => `/api/v1/areas/${area}/help-doors${rest}`
const listed = async (who: TestCaller, area: string) => (await call(program, who, 'GET', path(area))).body.doors as Array<Record<string, any>>
const say = (who: TestCaller, area: string, door: ToldDoor, what: 'open' | 'close') => call(program, who, 'POST', path(area, `/${door.id}/${what}`))
const look = (door: { id: string }, asked: Record<string, string>) => helpLooks({ doors, log: null, state: async () => ({ version: '1.0.0' }), program: () => program })(door.id, new URLSearchParams(asked))
/** What the record of the areas says of this door, in its order. */
const recorded = async (door: { id: string }) =>
  (await t.owner`select area_id as area, type, actor_kind as "by", actor_id as id, details from area_events where type like 'help.%' and details ->> 'door' = ${door.id} order by stored_at, number`) as Array<{ area: string; type: string; by: string; id: string | null; details: Record<string, unknown> }>
const kinds = async (door: { id: string }) => (await recorded(door)).map(({ area, type }) => `${area} ${type}`)

describe('without a yes', () => {
  test('a door that nobody opened shows nothing, and neither does one that never was', async () => {
    const door = told({ withTexts: true, areas: ['finance'] })
    expect(await doors.hear([door])).toEqual({ doors: [{ id: door.id, state: 'asked', openedAt: null, until: null, endedWhy: null }] })
    for (const asked of [{ what: 'numbers' }, { what: 'log' }, { what: 'runs', area: 'finance' }, { what: 'conversations', area: 'finance' }] as Array<Record<string, string>>) {
      expect(await look(door, asked)).toEqual({ refused: 'closed' })
      expect(await look({ id: Bun.randomUUIDv7() }, asked)).toEqual({ refused: 'closed' })
    }
    expect(await recorded(door)).toEqual([])
  })

  test('an administrator says no: it is over, for whoever asks and for whoever says yes afterwards', async () => {
    const door = told()
    await doors.hear([door])
    expect((await say(ann, 'finance', door, 'close')).body.door).toMatchObject({ id: door.id, state: 'ended', endedWhy: 'refused', isYes: false })
    const again = await say(sam, 'sales', door, 'open')
    expect({ status: again.status, reason: again.body.error.reason }).toEqual({ status: 409, reason: 'over' })
    expect(await doors.hear([door])).toMatchObject({ doors: [{ state: 'ended', endedWhy: 'refused' }] })
    expect(await recorded(door)).toEqual([{ area: 'finance', type: 'help.refused', by: 'person', id: ann.id, details: { door: door.id, person: 'Kim Example', why: 'refused', looks: 0, at: expect.any(String) } }])
  })
})

describe('an open door', () => {
  test('without texts it shows the numbers of the areas that said yes, and each look stands in their record before the answer', async () => {
    const door = told()
    await doors.hear([door])
    expect(await listed(ann, 'finance')).toEqual([{ ...door, ended: undefined, state: 'asked', openedAt: null, until: null, endedAt: null, endedWhy: null, isYes: false, looks: 0, lookedAt: null }].map(({ ended: _, ...one }) => one))
    const opened = await say(ann, 'finance', door, 'open')
    expect(opened.body.door).toMatchObject({ state: 'open', isYes: true })
    expect(Date.parse(opened.body.door.until) - Date.parse(opened.body.door.openedAt)).toBe(4 * HOUR)
    // for the administrators of the other area it is open, and theirs is no part of it
    expect((await listed(sam, 'sales'))[0]).toMatchObject({ state: 'open', isYes: false })

    await orderThatIsDone(program)
    const numbers = await look(door, { what: 'numbers' })
    const said = JSON.parse((numbers as { text: string }).text)
    expect(said.machine).toEqual({ version: '1.0.0' })
    expect(Object.keys(said.runsWithinADay)).toEqual(['finance'])
    expect(said.runsWithinADay.finance.done).toBeGreaterThanOrEqual(1)
    for (const what of ['runs', 'conversations']) expect(await look(door, { what, area: 'finance' })).toEqual({ refused: 'no_texts' })
    expect(await recorded(door)).toEqual([
      { area: 'finance', type: 'help.opened', by: 'person', id: ann.id, details: { door: door.id, person: 'Kim Example', reason: 'Runs wait since noon', withTexts: false, until: opened.body.door.until, askedBy: 'Olivia Owner' } },
      { area: 'finance', type: 'help.looked', by: 'system', id: null, details: { door: door.id, person: 'Kim Example', what: 'numbers' } },
    ])
    expect((await listed(ann, 'finance'))[0]).toMatchObject({ looks: 1, lookedAt: expect.any(String) })
  })

  test('with texts it shows what an operator of the named area sees, there alone, and only after a yes of that area', async () => {
    const door = told({ withTexts: true, areas: ['sales', 'finance'] })
    const other = told({ withTexts: true, areas: ['sales'] })
    await doors.hear([door, other])
    expect((await listed(ann, 'finance')).map(({ id }) => id)).toEqual([door.id])
    expect((await say(ann, 'finance', other, 'open')).status).toBe(404)
    expect((await say(ann, 'finance', other, 'close')).status).toBe(404)
    await say(ann, 'finance', door, 'open')

    const run = await orderThatIsDone(program)
    const { text } = (await look(door, { what: 'runs', area: 'finance' })) as { text: string }
    expect((JSON.parse(text).runs as Array<{ id: string }>).map(({ id }) => id)).toContain(run)
    const one = JSON.parse(((await look(door, { what: 'run', area: 'finance', id: run })) as { text: string }).text)
    expect(one.run).toMatchObject({ id: run, state: 'done', values: 'shown' })
    expect(one.events.length).toBeGreaterThan(1)
    // the other area did not say yes yet, and a third one is not named
    expect(await look(door, { what: 'runs', area: 'sales' })).toEqual({ refused: 'no_area' })
    expect(await look(door, { what: 'runs', area: 'nowhere' })).toEqual({ refused: 'no_area' })
    expect(await look(door, { what: 'runs' })).toEqual({ refused: 'no_area' })
    await say(sam, 'sales', door, 'open')
    expect(await look(door, { what: 'runs', area: 'sales' })).toMatchObject({ next: null })
    // a run of another area is not there
    expect(await look(door, { what: 'run', area: 'sales', id: run })).toEqual({ refused: 'not_found' })
    const looks = (await call(program, ann, 'GET', path('finance', `/${door.id}/looks?limit=1`))).body
    expect(looks).toEqual({ looks: [{ number: expect.any(Number), at: expect.any(String), what: 'run', about: run }], next: looks.looks[0].number })
    expect((await call(program, ann, 'GET', path('finance', `/${door.id}/looks?before=${looks.next}`))).body).toMatchObject({ looks: [{ what: 'runs', about: null }], next: null })
    expect((await call(program, ann, 'GET', path('finance', `/${other.id}/looks`))).status).toBe(404)
    expect((await recorded(door)).map(({ area, type, details }) => [area, type, details.what, details.about].filter(Boolean).join(' '))).toEqual([
      'finance help.opened', 'finance help.looked runs', `finance help.looked run ${run}`, 'sales help.opened', 'sales help.looked runs', `sales help.looked run ${run}`,
    ])
  })

  test('a conversation is there only where the area lets its operators read those of others', async () => {
    await helpdeskWithoutSystems(program)
    const talk = await quietConversation(program, ann.id, 'employee')
    const door = told({ withTexts: true, areas: ['finance', 'sales'] })
    await doors.hear([door])
    await say(ann, 'finance', door, 'open')
    await say(sam, 'sales', door, 'open')
    expect(JSON.parse(((await look(door, { what: 'conversations', area: 'finance' })) as { text: string }).text).conversations.map(({ id }: { id: string }) => id)).toContain(talk)
    expect(((await look(door, { what: 'conversation', area: 'finance', id: talk })) as { text: string }).text).toContain('Is INV-1 paid?')
    expect(await look(door, { what: 'conversation', area: 'sales', id: talk })).toEqual({ refused: 'no_texts' })
    expect(await look(door, { what: 'conversation', area: 'finance', id: Bun.randomUUIDv7() })).toEqual({ refused: 'not_found' })
  })

  test('the next piece begins where the one before ended, and nothing comes twice', async () => {
    const door = told({ withTexts: true, areas: ['finance'] })
    await doors.hear([door])
    await say(ann, 'finance', door, 'open')
    for (let n = 0; n < 55; n++) await program.runtime.starts.start({ areaId: 'finance', package: 'orders', workflow: 'returns', input: { order: `P-${n}` }, by: { kind: 'person', id: 'test' } })
    const ids: string[] = []
    for (let after: string | null = null, pieces = 0; pieces < 10; pieces++) {
      const piece = (await look(door, { what: 'runs', area: 'finance', ...(after !== null && { after }) })) as { text: string; next: string | null }
      ids.push(...(JSON.parse(piece.text).runs as Array<{ id: string }>).map(({ id }) => id))
      if ((after = piece.next) === null) break
    }
    expect(ids.length).toBeGreaterThanOrEqual(55)
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('what is asked is only what the list has: another word, a path in place of an id and a place that nobody gave are not there', async () => {
    const door = told({ withTexts: true, areas: ['finance'] })
    await doors.hear([door])
    await say(ann, 'finance', door, 'open')
    for (const asked of [{ what: 'secrets' }, {}, { what: 'run', area: 'finance' }, { what: 'run', area: 'finance', id: '../../me' }, { what: 'run', area: 'finance', id: 'a?with=facts' }, { what: 'runs', area: '../finance' }, { what: 'runs', area: 'finance', after: 'x&own=cases' }] as Array<Record<string, string>>)
      expect({ asked, seen: await look(door, asked) }).toEqual({ asked, seen: { refused: 'not_found' } })
    expect(await kinds(door)).toEqual(['finance help.opened'])
  })
})

describe('its end', () => {
  test('it closes by itself after its hours, also when nobody looks, and never opens again', async () => {
    const door = told({ hours: 1 })
    await doors.hear([door])
    await say(ann, 'finance', door, 'open')
    later = HOUR - 5_000
    expect(await look(door, { what: 'numbers' })).toHaveProperty('text')
    later = HOUR + 1_000
    expect((await listed(ann, 'finance'))[0]).toMatchObject({ state: 'ended', endedWhy: 'time' })
    expect(await look(door, { what: 'numbers' })).toEqual({ refused: 'closed' })
    expect((await say(ann, 'finance', door, 'open')).status).toBe(409)
    // the clock of the machine goes back: what is over stays over
    later = 0
    expect(await look(door, { what: 'numbers' })).toEqual({ refused: 'closed' })
    expect(await doors.hear([door])).toMatchObject({ doors: [{ state: 'ended', endedWhy: 'time' }] })
    expect(await kinds(door)).toEqual(['finance help.opened', 'finance help.looked', 'finance help.ended'])
  })

  test('a second yes makes it no longer', async () => {
    const door = told({ hours: 1 })
    await doors.hear([door])
    const { until } = (await say(ann, 'finance', door, 'open')).body.door
    later = HOUR / 2
    expect((await say(sam, 'sales', door, 'open')).body.door.until).toBe(until)
    expect((await say(sam, 'sales', door, 'open')).body.door.until).toBe(until)
    expect((await kinds(door)).filter((one) => one.startsWith('sales'))).toEqual(['sales help.opened'])
  })

  test('any administrator of an area that it is about ends it at once, and the record of every area that said yes has it', async () => {
    const door = told()
    await doors.hear([door])
    await say(ann, 'finance', door, 'open')
    expect((await say(sam, 'sales', door, 'close')).body.door).toMatchObject({ state: 'ended', endedWhy: 'administrator' })
    expect(await look(door, { what: 'numbers' })).toEqual({ refused: 'closed' })
    expect((await recorded(door)).filter(({ type }) => type === 'help.ended').map(({ area, id }) => [area, id]).sort()).toEqual([['finance', sam.id], ['sales', sam.id]])
  })

  test.each([['the platform says that it is over', (door: ToldDoor) => [{ ...door, ended: 'support' }]], ['the platform does not know it any more', () => []]])('%s', async (_, next) => {
    const door = told()
    await doors.hear([door])
    await say(ann, 'finance', door, 'open')
    await doors.hear(next(door))
    expect((await listed(ann, 'finance'))[0]).toMatchObject({ state: 'ended', endedWhy: 'outside' })
    // and it does not come back
    await doors.hear([door])
    expect(await look(door, { what: 'numbers' })).toEqual({ refused: 'closed' })
  })

  test('what the platform says of it later changes nothing: not the hours, not the person, not the areas', async () => {
    const door = told({ hours: 1 })
    await doors.hear([door])
    await doors.hear([{ ...door, hours: 8, person: 'Somebody Else', withTexts: true, areas: ['finance'] }])
    expect((await listed(ann, 'finance'))[0]).toMatchObject({ hours: 1, person: 'Kim Example', withTexts: false, areas: [] })
  })
})

describe('what stays', () => {
  test('a new start of the machine knows every door, and a file that nobody can read opens none', async () => {
    const door = told()
    await doors.hear([door])
    await say(ann, 'finance', door, 'open')
    doors = open()
    expect(await look(door, { what: 'numbers' })).toHaveProperty('text')
    const file = join(folder, 'help.json')
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    await writeFile(file, (await readFile(file, 'utf8')).slice(0, -20))
    doors = open()
    expect(await look(door, { what: 'numbers' })).toEqual({ refused: 'closed' })
  })

  test('while the Runtime does not run, nothing opens, texts stay shut, and what is seen and what ends is written into the record later', async () => {
    const door = told({ withTexts: true, areas: ['finance'] })
    await doors.hear([door])
    isAway = true
    await expect(doors.open('finance', door.id, { kind: 'person', id: ann.id })).rejects.toThrow('does not run')
    isAway = false
    await say(ann, 'finance', door, 'open')
    isAway = true
    expect(await look(door, { what: 'numbers' })).toHaveProperty('text')
    await expect(look(door, { what: 'runs', area: 'finance' })).rejects.toThrow('does not run')
    await doors.hear([{ ...door, ended: 'owner' }])
    expect(await look(door, { what: 'numbers' })).toEqual({ refused: 'closed' })
    expect(await kinds(door)).toEqual(['finance help.opened'])
    // also over a new start
    doors = open()
    isAway = false
    await doors.hear([])
    expect((await recorded(door)).map(({ type, details }) => [type, typeof details.at])).toEqual([['help.opened', 'undefined'], ['help.looked', 'string'], ['help.ended', 'string']])
    await doors.hear([])
    expect(await kinds(door)).toHaveLength(3)
  })

  test('one that is over for 30 days is forgotten here, and one that waits is not', async () => {
    const [door, waits] = [told(), told()]
    await doors.hear([door, waits])
    await say(ann, 'finance', door, 'close')
    later = 31 * 24 * HOUR
    await doors.hear([waits, told()])
    expect((await listed(ann, 'finance')).map(({ id }) => id)).not.toContain(door.id)
    expect((await listed(ann, 'finance')).map(({ id }) => id)).toContain(waits.id)
  })
})

describe('who decides', () => {
  test('an administrator of the area, in the browser: nobody else, no access key, and nobody in the area of the check', async () => {
    const door = told()
    await doors.hear([door])
    for (const role of ['operator', 'builder', 'approver']) expect((await call(program, await addPerson(program, role, { finance: [role] }), 'GET', path('finance'))).status).toBe(403)
    // an auditor reads who was let in and what they saw, and decides nothing
    const auditor = await addPerson(program, 'auditor', { finance: ['auditor'] })
    expect((await call(program, auditor, 'GET', path('finance'))).status).toBe(200)
    expect((await call(program, auditor, 'GET', path('finance', `/${door.id}/looks`))).body).toEqual({ looks: [], next: null })
    expect((await say(auditor, 'finance', door, 'open')).status).toBe(403)
    const key = await addKey(program, 'finance', 'administrator')
    for (const [method, at] of [['GET', ''], ['POST', `/${door.id}/open`], ['POST', `/${door.id}/close`]] as const) {
      expect((await call(program, key, method, path('finance', at))).status).toBe(403)
      // an administrator of another area does not learn that there is this one
      expect((await call(program, sam, method, path('finance', at))).status).toBe(404)
    }
    // a page of another site
    expect((await call(program, { ...ann, headers: { ...ann.headers, origin: 'https://elsewhere.test' } }, 'POST', path('finance', `/${door.id}/open`))).status).toBe(403)
    expect(doors.isIn('sales-check')).toBe(false)
    expect(await kinds(door)).toEqual([])
    const me = (await call(program, ann, 'GET', '/api/v1/me')).body.areas[0]
    expect(me.sees.help).toBe(true)
  })

  test('two administrators press at the same moment: there is one yes for each area, or the no holds', async () => {
    const door = told()
    await doors.hear([door])
    const [a, b] = await Promise.all([say(ann, 'finance', door, 'open'), say(ann, 'finance', door, 'open')])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(await kinds(door)).toEqual(['finance help.opened'])
    const next = told()
    await doors.hear([door, next])
    await Promise.all([say(ann, 'finance', next, 'open'), say(sam, 'sales', next, 'close')])
    expect((await listed(ann, 'finance')).find(({ id }) => id === next.id)).toMatchObject({ state: 'ended' })
  })
})
