/** What happens in a ready connection starts runs (CNX-3): each thing once, and nothing is lost, whatever stops in the middle. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { AppEntry, AskForStart } from '../../contracts/index.ts'
import { setStopIn, liftStopIn } from '../../stops/index.ts'
import { deleteOldTriggerEvents, listAppStarts, listRuns, putConnection } from '../../store/index.ts'
import { listStarts } from '../index.ts'
import { StartsWorld, type TestArea, type TestProgram, workflow } from './world.ts'

const MINUTE = 60_000
const TRIGGER = 'orders.returns.task-done'

/** A package with a start in the ready connection "to-do". */
const waits = ({ version = '1', chosen = '', input = '{ order: "${output.title}" }', more = {} as Parameters<typeof workflow>[0], id = 'task-done' } = {}): Record<string, string> => ({
  ...workflow({ key: '${input.order}', triggers: `- { id: ${id}, kind: app, connection: to-do, start: task-finished, version: "${version}"${chosen && `, with: ${chosen}`}, input: ${input} }`, ...more }),
  'connections.yaml': 'connections:\n  to-do: { kind: app, app: todoist, title: Tasks, access: itself }\n',
})

/** A system with a list of what has happened there, as it would answer. */
class System {
  readonly entries: AppEntry[] = []
  readonly asked: Array<Pick<AskForStart, 'since' | 'until' | 'chosen' | 'renew'>> = []
  problem: { code: string; message: string } | null = null
  unread = 0
  most = 1_000
  hasUntil = true
  wholeMinutes = false
  /** So long an answer leaves out what has just happened, when the catalogue knows that. */
  behindMs = 0
  isBehindKnown = true
  /** Whether it was asked to tell by itself what is new, and why not. */
  toldByItself: string | null | undefined
  /** What a look waits for before it has its answer. */
  hold: Promise<void> | null = null

  constructor(private readonly area: TestArea) {
    area.happened = async ({ since, until, chosen, renew }) => {
      this.asked.push({ since, until, chosen, ...(renew && { renew }) })
      await this.hold
      if (this.problem) return { ok: false, ...this.problem }
      const cut = this.wholeMinutes ? MINUTE : 1000
      const [from, to] = [Math.floor(since.getTime() / cut) * cut, until.getTime() + 1000]
      const found = this.entries.filter(({ at }) => at.getTime() >= from && (!this.hasUntil || at.getTime() < to) && at.getTime() <= this.area.clock.now().getTime() - this.behindMs).sort((a, b) => a.at.getTime() - b.at.getTime())
      return { ok: true, system: 'Todoist', entries: found.slice(-this.most), more: found.length > this.most, hasUntil: this.hasUntil, unread: this.unread, ...(this.wholeMinutes && { wholeMinutes: true as const }), ...(this.behindMs > 0 && this.isBehindKnown && { behindMs: MINUTE }), ...(this.toldByItself !== undefined && { toldByItself: this.toldByItself }) }
    }
  }

  /** Something happens there now, or a while ago. */
  happens(title: string, { ago = 0, output = {} }: { ago?: number; output?: AppEntry['output'] } = {}): AppEntry {
    const at = new Date(this.area.clock.now().getTime() - ago)
    const entry = { name: `${title}/${at.toISOString()}`, at, output: { task: title, title, finishedAt: at.toISOString(), priority: 'normal', ...output } }
    this.entries.push(entry)
    return entry
  }
}

let world: StartsWorld
let area: TestArea
let system: System
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())
beforeEach(async () => {
  area = await world.area()
  system = new System(area)
  await area.inArea((tx) => putConnection(tx, { name: 'to-do', kind: 'app', settings: { app: 'todoist', sign_in: 'key' }, secret: null, forTests: false, by: 'olga', at: area.clock.now() }))
})

// a round begins a few looks only: the starts of the tests before have no part in the ones of this test
afterEach(async () => {
  await world.sql`update areas set closed_at = now() where id = ${area.id}`
})

/** What a program does in its rounds: it asks whom it has to ask now. */
async function round(program: TestProgram = area.program): Promise<void> {
  await program.asker.begin()
  await program.asker.idle()
}
async function later(ms: number, program?: TestProgram): Promise<void> {
  await area.clock.advance(ms)
  await round(program)
}
/** The orders of all runs, as they began. */
const orders = async (): Promise<string[]> => ((await world.sql`select c.key from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.area_id = ${area.id} order by r.id`) as Array<{ key: string }>).map(({ key }) => key)
const row = async () => (await area.inArea((tx) => listAppStarts(tx)))[0]!
const troubles = async () => (await area.troubles()).map(({ code, times }) => `${code} ${times}`)

describe('what is new', () => {
  test('starts one run, with what the package takes of it, and starts nothing the next time', async () => {
    system.happens('before', { ago: 5 * MINUTE })
    await area.activate(waits({ chosen: '{ project: p-1 }' }))
    await round()
    expect(await orders()).toEqual([])
    system.happens('A-1')
    await later(5 * MINUTE)
    system.happens('A-2')
    await later(5 * MINUTE)
    await later(5 * MINUTE)
    expect(await orders()).toEqual(['A-1', 'A-2'])
    expect(system.asked.every(({ chosen }) => JSON.stringify(chosen) === '{"project":"p-1"}')).toBeTrue()
    const [run] = await area.inArea((tx) => listRuns(tx, { limit: 1 }))
    expect(run!.startedBy).toEqual({ kind: 'event', id: TRIGGER })
    expect((await row()).problem).toBeNull()
    expect(await troubles()).toEqual([])
  })

  test('hides what the system calls a name, wherever the package has put it, and takes it for the key of no case', async () => {
    area.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, name: 'hide' } } }
    await area.activate(waits({ input: '{ order: "${output.title}", note: "Absence of ${output.text}, asked for by ${output.text}. Aprilia is no person." }' }))
    await round()
    const happens = (title: string, person: string) => (system.happens(title, { output: { text: person } }).personal = [{ value: person, is: 'name' }])
    happens('A-1', 'April')
    await later(5 * MINUTE)
    await area.program.keeper.idle()
    expect(area.program.given[0]!.input.note).toMatch(/^Absence of \[person 1 [a-z]{5}\], asked for by \[person 1 [a-z]{5}\]\. Aprilia is no person\.$/)
    expect(area.program.given[0]!.content).toMatchObject({ found: [{ kind: 'name', rule: 'hide', count: 2, paths: ['/note'] }] })
    happens('Leave of April', 'April')
    await later(5 * MINUTE)
    expect(await orders()).toEqual(['A-1'])
    expect(await troubles()).toEqual(['start.refused 1'])
  })

  test('is asked for as often as the catalogue says, and by one program at a time', async () => {
    await area.activate(waits())
    const other = area.newProgram()
    await Promise.all([round(), round(other)])
    expect(system.asked.length).toBe(1)
    await later(4 * MINUTE)
    expect(system.asked.length).toBe(1)
    await area.clock.advance(MINUTE)
    system.happens('A-1')
    await Promise.all([round(), round(other)])
    expect([system.asked.length, await orders()]).toEqual([2, ['A-1']])
  })

  test('that the system shows late is found, also behind the last look', async () => {
    await area.activate(waits())
    await later(20 * MINUTE)
    system.happens('late', { ago: 8 * MINUTE })
    await later(5 * MINUTE)
    expect(await orders()).toEqual(['late'])
  })

  test('in the second of the activation counts when the system leaves out the parts of a second, and what it says to be earlier does not', async () => {
    await area.clock.advance((1_500 - area.clock.now().getMilliseconds()) % 1_000 || 1_000)
    expect(area.clock.now().getMilliseconds()).toBe(500)
    system.happens('300 ms before, to the millisecond', { ago: 300 })
    system.happens('the second before, without its parts', { ago: 1_500 })
    system.happens('the same second, without its parts', { ago: 500 })
    await area.activate(waits())
    await round()
    expect(await orders()).toEqual(['the same second, without its parts'])
  })

  test('in the minute of the activation counts when the system tells times only to the minute', async () => {
    system.wholeMinutes = true
    await area.clock.advance((90_250 - (area.clock.now().getTime() % MINUTE)) % MINUTE || MINUTE)
    expect(area.clock.now().getTime() % MINUTE).toBe(30_250)
    system.happens('the minute before', { ago: 90_250 })
    system.happens('a while before, to the second', { ago: 10_250 })
    system.happens('this minute', { ago: 30_250 })
    await area.activate(waits())
    await round()
    expect(await orders()).toEqual(['this minute'])
  })

  test('comes by itself and in an answer, in any order and as often as it likes: one run', async () => {
    await area.activate(waits())
    await round()
    const [first, second] = [system.happens('A-1'), system.happens('A-2')]
    area.proven = async (waiting) => ({ kind: 'proven', found: waiting.map(({ trigger }) => ({ trigger, entry: second })) })
    const tell = (program = area.program) => program.appDoor.take({ areaId: area.id, connection: 'to-do', headerOf: () => null, address: '', body: new Uint8Array() })
    const taken = await Promise.all([tell(), tell(), tell(area.newProgram())])
    expect(new Set(taken.map((one) => JSON.stringify(one))).size).toBe(1)
    area.proven = async (waiting) => ({ kind: 'proven', found: waiting.map(({ trigger }) => ({ trigger, entry: first })) })
    expect(await tell()).toMatchObject({ kind: 'taken', runs: [expect.any(String)] })
    expect((await row()).eventAt).toEqual(area.clock.now())
    await later(5 * MINUTE)
    // the event of the older one came later
    expect(await orders()).toEqual(['A-2', 'A-1'])
  })

  test('starts every package that waits for it, and the clocks of all go on by themselves', async () => {
    await area.activate(waits())
    await area.activate({ ...waits({ more: { id: 'notes' } }) }, { name: 'notes' })
    await round()
    system.happens('A-1')
    await later(5 * MINUTE)
    expect(await orders()).toEqual(['A-1', 'A-1'])
    expect((await listStarts(world.t.store, area.id)).map(({ app }) => app && [app.connection, app.app, app.start, app.everyMs, app.problem])).toEqual([['to-do', 'todoist', 'task-finished', 5 * MINUTE, null], ['to-do', 'todoist', 'task-finished', 5 * MINUTE, null]])
  })
})

describe('when something goes wrong', () => {
  test('a system that is away is asked less and less often, the operators read it once, and nothing is lost', async () => {
    await area.activate(waits())
    await round()
    system.problem = { code: 'server_failed', message: 'Todoist does not work now.' }
    await later(5 * MINUTE)
    // one that failed is no news
    expect(await troubles()).toEqual([])
    system.happens('A-1')
    const before = system.asked.length
    for (let minutes = 0; minutes < 4 * 60; minutes++) await later(MINUTE)
    expect(system.asked.length - before).toBeLessThan(9)
    const [told] = await area.troubles()
    expect(told).toMatchObject({ code: 'start.not_asked', about: { trigger: TRIGGER }, times: 1, message: expect.stringContaining('Todoist does not work now.') })
    system.problem = null
    await later(60 * MINUTE)
    expect([await orders(), await troubles(), (await row()).failed]).toEqual([['A-1'], [], 0])
  })

  test('a system that the rules above the package do not allow is not asked, and what happened meanwhile starts when they do', async () => {
    await area.activate(waits())
    await round()
    const before = system.asked.length
    const about: string[][] = []
    area.whyNotApp = (...both) => (about.push(both), 'The rules of "Europe" in Studio do not allow the ready connection "todoist".')
    system.happens('A-1')
    for (let count = 0; count < 3; count++) await later(5 * MINUTE)
    expect([system.asked.length - before, await orders(), (await row()).problem?.code]).toEqual([0, [], 'not_allowed'])
    expect(about[0]).toEqual(['orders', 'todoist'])
    expect(await area.troubles()).toMatchObject([{ code: 'start.not_asked', about: { trigger: TRIGGER }, message: expect.stringContaining('The rules of "Europe" in Studio do not allow the ready connection "todoist".') }])
    area.whyNotApp = () => null
    await later(5 * MINUTE)
    expect([await orders(), await troubles(), (await row()).problem]).toEqual([['A-1'], [], null])
  })

  test('a system that does not tell by itself what is new is asked all the same, and the operators read it once', async () => {
    await area.activate(waits())
    system.toldByItself = 'It says: "Topic not found".'
    system.happens('A-1')
    for (let count = 0; count < 3; count++) await later(5 * MINUTE)
    expect(await area.troubles()).toMatchObject([{ code: 'start.not_told', about: { trigger: TRIGGER }, times: 1, message: expect.stringContaining('It says: "Topic not found".') }])
    expect([await orders(), (await row()).problem]).toEqual([['A-1'], null])
    // it does now, and later nobody has to ask it for that
    system.toldByItself = null
    await later(5 * MINUTE)
    expect(await troubles()).toEqual([])
    system.toldByItself = undefined
    await later(5 * MINUTE)
    expect(await troubles()).toEqual([])
  })

  test('what the operators read about the account already, they do not read twice', async () => {
    await area.activate(waits())
    system.problem = { code: 'sign_in_needed', message: 'Sign in.' }
    for (let count = 0; count < 5; count++) await later(60 * MINUTE)
    expect([await troubles(), (await row()).problem?.code, area.lookedAt]).toEqual([[], 'sign_in_needed', ['to-do']])
    // an administrator connects it
    system.problem = null
    system.happens('A-1')
    await area.program.asker.hurryConnection(area.id, 'another')
    await round()
    expect(await orders()).toEqual([])
    await area.program.asker.hurryConnection(area.id, 'to-do')
    await round()
    expect(await orders()).toEqual(['A-1'])
  })

  test('a system that takes no more calls today is told at its connection and not for each start, and what happened until then starts when it works again', async () => {
    await area.activate(waits())
    await round()
    system.problem = { code: 'day_used_up', message: 'Todoist takes no more calls today.' }
    system.happens('A-1')
    const before = system.asked.length
    for (let count = 0; count < 20; count++) await later(60 * MINUTE)
    expect([await troubles(), (await row()).problem?.code]).toEqual([[], 'day_used_up'])
    // it is asked again all the time, but never in a rush
    expect(system.asked.length - before).toBeWithin(10, 41)
    system.problem = null
    await later(120 * MINUTE)
    expect([await orders(), await troubles(), (await row()).problem]).toEqual([['A-1'], [], null])
  })

  test('an entry that can start no run is told once, and holds up no other', async () => {
    await area.activate(waits({ input: '{ order: "${output.title}", note: "${output.text}" }', more: { more: '    size: { type: integer }\n', needs: 'order' } }))
    await round()
    system.happens('A-1')
    system.happens('x'.repeat(2_001))
    system.happens('A-3')
    for (let count = 0; count < 4; count++) await later(5 * MINUTE)
    expect([await orders(), await troubles()]).toEqual([['A-1', 'A-3'], ['start.refused 1']])
    expect((await area.troubles())[0]!.message).not.toContain('xxx')
    // and it is no longer known after a month, like every other name of a start
    expect(await area.inArea((tx) => deleteOldTriggerEvents(tx, new Date(area.clock.now().getTime() + 1)))).toBe(3)
  })

  test('one that nobody can read is told', async () => {
    await area.activate(waits())
    system.unread = 2
    await round()
    expect((await area.troubles())[0]).toMatchObject({ code: 'start.refused', message: expect.stringContaining('2 entries of Todoist') })
  })

  test('a release that nobody trusts any more holds it, and what happened meanwhile starts with the next one', async () => {
    const release = await area.activate(waits())
    await round()
    await world.sql`update releases set state = 'revoked' where id = ${release} and area_id = ${area.id}`
    system.happens('A-1')
    for (let count = 0; count < 3; count++) await later(5 * MINUTE)
    expect([await orders(), (await row()).problem?.code]).toEqual([[], 'release_revoked'])
    await area.activate(waits())
    await round()
    expect([await orders(), (await row()).problem]).toEqual([['A-1'], null])
  })

  test('a stop of the workflow, of the connection or of the area holds it, and afterwards nothing is missing', async () => {
    await area.activate(waits())
    await round()
    const by = { kind: 'person', id: 'olga' } as const
    for (const [covers, id] of [['workflow', 'returns'], ['connection', 'to-do'], ['area', null]] as const) {
      const stop = await area.inArea((tx) => setStopIn(tx, area.clock, { covers, id, form: 'pause', reason: 'Look at it' }, by))
      if (stop.kind === 'refused') throw new Error(stop.message)
      const before = [system.asked.length, (await orders()).length]
      system.happens(`during ${covers}`)
      for (let count = 0; count < 3; count++) await later(5 * MINUTE)
      expect([system.asked.length, (await orders()).length]).toEqual(before)
      await area.inArea((tx) => liftStopIn(tx, area.clock, stop.stop.stopId, 'All is well', by))
      await later(MINUTE)
      expect((await orders()).at(-1)).toBe(`during ${covers}`)
    }
    expect(await troubles()).toEqual([])
  })

  test('fifty programs that stop in the middle lose nothing, and nothing begins twice', async () => {
    await area.activate(waits())
    await round()
    const all: string[] = []
    for (let kill = 0; kill < 50; kill++) {
      for (let count = 0; count < 3; count++) {
        const title = `A-${kill}-${count}`
        system.happens(title)
        all.push(title)
        await area.clock.advance(1_000)
      }
      const program = area.newProgram()
      // it is gone without a word after so many starts, sometimes before the first and sometimes after the last one
      let left = kill % 5
      const { startByApp } = program.starts
      program.starts.startByApp = async (start) => {
        if (left-- === 0) throw new Error('The program is gone')
        return startByApp.call(program.starts, start)
      }
      await later(5 * MINUTE, program)
      // its time to do the work is over, and another one goes on
      if (program.warnings.length > 0) await later(3 * MINUTE)
    }
    await later(5 * MINUTE)
    expect((await area.world.sql`select count(*)::int as count from runs where area_id = ${area.id}`)[0].count).toBe(150)
    const names = (await area.world.sql`select c.key from cases c where c.area_id = ${area.id}`) as Array<{ key: string }>
    expect(names.map(({ key }) => key).sort()).toEqual(all.sort())
  }, 60_000)

  test('a program that is told to stop ends its look, and the next one begins where it stood', async () => {
    await area.activate(waits())
    await round()
    for (let count = 0; count < 5; count++) system.happens(`A-${count}`)
    await area.clock.advance(5 * MINUTE)
    const stopped = new AbortController()
    const { startByApp } = area.program.starts
    let begun = 0
    area.program.starts.startByApp = async (start) => {
      if (++begun === 2) stopped.abort()
      return startByApp.call(area.program.starts, start)
    }
    await area.program.asker.begin(stopped.signal)
    await area.program.asker.idle()
    expect((await orders()).length).toBe(2)
    await round(area.newProgram())
    expect(await orders()).toEqual(['A-0', 'A-1', 'A-2', 'A-3', 'A-4'])
    expect([(await row()).problem, await troubles()]).toEqual([null, []])
  })
})

describe('a new release', () => {
  test('with the same start goes on without a gap', async () => {
    await area.activate(waits())
    await round()
    system.happens('A-1')
    await area.clock.advance(MINUTE)
    await area.activate(waits({ more: { about: 'Another text' } }))
    await round()
    expect(await orders()).toEqual(['A-1'])
  })

  test('that waits for something else begins with it now, and one without the start asks no more', async () => {
    await area.activate(waits())
    await round()
    system.happens('A-1')
    await area.clock.advance(MINUTE)
    await area.activate(waits({ chosen: '{ project: p-2 }' }))
    await round()
    system.happens('A-2')
    await later(5 * MINUTE)
    expect(await orders()).toEqual(['A-2'])
    await area.activate(workflow())
    const before = system.asked.length
    system.happens('A-3')
    await later(60 * MINUTE)
    expect([system.asked.length, await area.inArea((tx) => listAppStarts(tx))]).toEqual([before, []])
    // and back: what happened in between is over
    await area.activate(waits())
    system.happens('A-4')
    await later(5 * MINUTE)
    expect(await orders()).toEqual(['A-2', 'A-4'])
  })

  test('in the middle of a look does not lose its own times', async () => {
    await area.activate(waits())
    let go = () => {}
    system.hold = new Promise((resolve) => { go = resolve })
    const look = round()
    await Bun.sleep(50)
    await area.clock.advance(MINUTE)
    await area.activate(waits({ chosen: '{ project: p-2 }' }))
    const since = (await row()).since
    go()
    await look
    expect((await row())).toMatchObject({ since, askedUntil: since, nextAt: since })
  })
})

describe('much at once', () => {
  test('is read in smaller parts, and each of it starts its run', async () => {
    await area.activate(waits())
    await round()
    system.most = 20
    for (let count = 0; count < 150; count++) {
      await area.clock.advance(1_000)
      system.happens(`A-${count}`)
    }
    await later(5 * MINUTE)
    expect((await area.world.sql`select count(*)::int as count from runs where area_id = ${area.id}`)[0].count).toBe(150)
    expect(await troubles()).toEqual([])
    expect((await row()).askedUntil).toEqual(area.clock.now())
  })

  test('that nobody can read in parts is told', async () => {
    await area.activate(waits())
    await round()
    system.most = 20
    for (let count = 0; count < 25; count++) system.happens(`A-${count}`)
    await later(5 * MINUTE)
    expect([(await orders()).length, (await area.troubles())[0]?.message]).toEqual([20, expect.stringContaining('More happened in Todoist at the same time')])
  })

  test('after weeks without a program, one week after the other is asked for', async () => {
    await area.activate(waits())
    await round()
    for (let day = 0; day < 30; day++) {
      await area.clock.advance(24 * 60 * MINUTE)
      system.happens(`day ${day}`)
    }
    system.asked.length = 0
    await later(MINUTE)
    expect((await orders()).length).toBe(30)
    expect(Math.max(...system.asked.map(({ since, until }) => until.getTime() - since.getTime()))).toBe(7 * 24 * 60 * MINUTE)
    expect(system.asked.length).toBe(5)
  })
})

describe('an event', () => {
  const tell = () => area.program.appDoor.take({ areaId: area.id, connection: 'to-do', headerOf: () => null, address: '', body: new Uint8Array() })

  test('that says only that something is new is a reason to ask now', async () => {
    await area.activate(waits())
    await round()
    system.happens('A-1')
    await area.clock.advance(1_000)
    area.proven = async () => ({ kind: 'proven', found: [{ trigger: TRIGGER, entry: null }] })
    expect(await tell()).toEqual({ kind: 'taken', runs: [] })
    await round()
    expect(await orders()).toEqual(['A-1'])
  })

  test('that says that the system stops telling is a reason to ask it to go on, until it was heard', async () => {
    await area.activate(waits())
    await round()
    const renewed = () => system.asked.splice(0).map(({ renew = false }) => renew)
    renewed()
    area.proven = async () => ({ kind: 'proven', found: [{ trigger: TRIGGER, entry: null, renew: true }] })
    system.problem = { code: 'server_unavailable', message: 'Away.' }
    expect(await tell()).toEqual({ kind: 'taken', runs: [] })
    await round()
    system.problem = null
    await later(5 * MINUTE)
    await later(5 * MINUTE)
    expect(renewed()).toEqual([true, true, false])
    // the system says it again while it is asked: that is for the next look
    let letGo = (): void => {}
    system.hold = new Promise((done) => (letGo = done))
    await tell()
    await area.program.asker.begin()
    while (system.asked.length === 0) await Bun.sleep(5)
    await tell()
    letGo()
    system.hold = null
    await round()
    await later(5 * MINUTE)
    await later(5 * MINUTE)
    expect(renewed().filter(Boolean)).toEqual([true, true])
    // one that only tells that something is new asks for nothing more
    area.proven = async () => ({ kind: 'proven', found: [{ trigger: TRIGGER, entry: null }] })
    await tell()
    await round()
    expect(renewed()).toEqual([false])
    expect(await troubles()).toEqual([])
  })

  test('that does not bring the secret of the connection is told with words for it, and a question of the system is passed on', async () => {
    await area.activate(waits())
    area.proven = async () => ({ kind: 'not_proven', reason: 'wrong_secret' })
    expect(await tell()).toEqual({ kind: 'not_proven' })
    expect(await area.troubles()).toMatchObject([{ code: 'event.refused', message: expect.stringContaining('does not bring the secret that the connection "to-do" has') }])
    expect([await area.program.appDoor.answerTo(area.id, 'to-do', { question: 'Is it you?' }), await area.program.appDoor.answerTo(area.id, 'to-do', {})]).toEqual(['Is it you?', null])
  })

  test('that is here before the system has what it tells in its answers, is asked for again a few times, and not only when its time comes', async () => {
    await area.activate(waits())
    await round()
    area.proven = async () => ({ kind: 'proven', found: [{ trigger: TRIGGER, entry: null }] })
    /** An event, and the seconds after it in which the system was asked. */
    const looks = async (title: string): Promise<number[]> => {
      system.asked.length = 0
      system.happens(title)
      const start = area.clock.now().getTime()
      await tell()
      await round()
      for (let second = 1; second <= 200; second++) await later(1_000)
      return system.asked.map(({ until }) => (until.getTime() - start) / 1000)
    }
    await area.clock.advance(10_000)
    system.behindMs = 12_000
    expect(await looks('A-1')).toEqual([0, 4, 16, 64])
    system.behindMs = MINUTE
    expect(await looks('A-2')).toEqual([0, 4, 16, 64])
    expect(await orders()).toEqual(['A-1', 'A-2'])
    // where the catalogue says nothing of it, the usual time holds
    system.isBehindKnown = false
    expect(await looks('A-3')).toEqual([0])
    expect(await orders()).toEqual(['A-1', 'A-2'])
  })

  test('that comes while a system is asked again begins its own time, and what several of them tell starts one run each', async () => {
    await area.activate(waits())
    await round()
    area.proven = async () => ({ kind: 'proven', found: [{ trigger: TRIGGER, entry: null }] })
    system.behindMs = 20_000
    await area.clock.advance(10_000)
    system.happens('A-1')
    await tell()
    await round()
    await later(10_000)
    system.happens('A-2')
    await tell()
    await round()
    for (let second = 1; second <= 70; second++) await later(1_000)
    expect(await orders()).toEqual(['A-1', 'A-2'])
    expect((await row()).problem).toBeNull()
  })

  test('that nobody has proven is told once a minute, and one for nobody not at all', async () => {
    await area.activate(waits())
    area.proven = async () => ({ kind: 'not_proven', reason: 'wrong_signature' })
    for (let count = 0; count < 5; count++) expect(await tell()).toEqual({ kind: 'not_proven' })
    expect(await troubles()).toEqual(['event.refused 1'])
    await area.clock.advance(MINUTE)
    await tell()
    expect(await troubles()).toEqual(['event.refused 2'])
    area.proven = async () => ({ kind: 'not_proven', reason: null })
    expect(await tell()).toEqual({ kind: 'not_proven' })
    area.proven = async () => ({ kind: 'proven', found: [] })
    expect(await tell()).toEqual({ kind: 'taken', runs: [] })
  })

  test('that cannot start its run now comes again, and one that never can does not', async () => {
    const release = await area.activate(waits())
    const entry = system.happens('A-1')
    area.proven = async () => ({ kind: 'proven', found: [{ trigger: TRIGGER, entry }] })
    await world.sql`update releases set state = 'revoked' where id = ${release} and area_id = ${area.id}`
    expect(await tell()).toEqual({ kind: 'later' })
    await world.sql`update releases set state = 'installed' where id = ${release} and area_id = ${area.id}`
    expect(await tell()).toMatchObject({ kind: 'taken', runs: [expect.any(String)] })
    const wrong = system.happens('')
    area.proven = async () => ({ kind: 'proven', found: [{ trigger: TRIGGER, entry: wrong }] })
    for (let count = 0; count < 3; count++) expect(await tell()).toEqual({ kind: 'taken', runs: [] })
    expect(await troubles()).toEqual(['start.refused 1'])
    area.proven = async () => ({ kind: 'wait' })
    expect(await tell()).toEqual({ kind: 'later' })
  })
})
