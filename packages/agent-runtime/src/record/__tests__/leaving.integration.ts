/** What the terms of a system do not allow to keep leaves the record after the run (APP-1): what goes, when it goes, and what stays. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Json, JsonObject, LeavesRecord, RunEvent, RunScope } from '../../contracts/index.ts'
import {
  addObservation, addRun, type AreaTx, endLegalHold, endStep, eventsThatLeft, forgetCase, forgetRuns, getObservations, getRun, hideValues, type Kept, letResultsLeave, listCleanUps, listHiddenValues, listLeaving, listSteps, moveRun, putLegalHold, putPerson,
  sha256, startStep, takeWorkOf,
} from '../../store/index.ts'
import { addTestRelease, addTestRun, whileRestored } from '../../store/testing/index.ts'
import { deleteOldRecords, setRecordDays } from '../deletion.ts'
import { type Left, letLeave } from '../leaving.ts'
import { RecordLists } from '../lists.ts'
import { createRecordSigner, createRecordVerifier } from '../signing.ts'
import { verifyRecord } from '../verify.ts'
import { type RecordWorld, recordWorld } from './db.ts'

const [MINUTE, HOUR] = [60_000, 3_600_000]
const AREA = 'finance'
const PLACE = 'ChIJ-of-the-lamp-shop'
const LAMPS = { place: PLACE, name: 'Northwind Lamps', address: '12 Mill Lane, Exampletown', phone: '+44 20 7946 0018', open: true }
const QUAY = { place: 'ChIJ-at-the-quay', name: 'Quay Tools', address: '4 Quay Road, Exampletown', phone: '+44 20 7946 0099', open: false }
const FOUND = { places: [LAMPS, QUAY], more: null }
const WAY = { meters: 48_210, seconds: 2_280 }
const TERMS: LeavesRecord = { system: 'Example Maps', docs: 'https://maps.example.test/terms', hours: 0, stays: ['place'] }
/** So much that it lies in the object store. */
const LONG = Array.from({ length: 2_000 }, (_, n) => ({ place: `ChIJ-${n}`, name: `Shop number ${n} of the town`, address: `${n} Long Road, Exampletown` }))

let w: RecordWorld
let release: string
beforeAll(async () => {
  w = await recordWorld()
  release = await addTestRelease(w.t.store, AREA, '2.0.0')
}, 120_000)
// what another test left waiting is not what this one counts
beforeEach(async () => void (await w.sql`delete from leaving_results`))
afterAll(() => w?.drop())

/** A run whose record a test writes. */
class Story {
  private count = 0
  constructor(readonly scope: RunScope) {}

  static async begin(input: JsonObject = { customers: ['Northwind Lamps', 'Exampletown'] }): Promise<Story> {
    const id = await addTestRun(w.t.store, AREA, { releaseId: release, at: w.clock.now() })
    const run = (await inArea((tx) => getRun(tx, id)))!
    const story = new Story({ areaId: AREA, runId: id, caseId: run.caseId, releaseDigest: sha256('refunds 2.0.0') })
    await story.tell({ type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'person-1' }, input })
    return story
  }
  /** One that this one starts, or one that begins again with what this one has. */
  async other(as: 'inner' | 'repeat', input: JsonObject): Promise<Story> {
    const { caseId, releaseDigest, runId } = this.scope
    const id = Bun.randomUUIDv7()
    const at = w.clock.now()
    const how = as === 'inner' ? { parentRunId: runId, parentStep: 'ask', startedBy: { kind: 'workflow' as const, id: 'refund' } } : { startedBy: { kind: 'person' as const, id: 'person-1' }, repeats: { runId, from: ['plan'], origin: { runId, at } } }
    await inArea(async (tx) => addRun(tx, { id, caseId, releaseId: release, package: 'refunds', workflow: 'refund', state: 'running', input: await w.t.store.keep(AREA, `runs/${id}`, input), at, ...how }))
    const story = new Story({ areaId: AREA, runId: id, caseId, releaseDigest })
    await story.tell({ type: 'run.started', v: 1, workflow: 'refund', startedBy: how.startedBy, input })
    return story
  }

  async tell(event: RunEvent): Promise<number> {
    return (await w.record.append({ scope: this.scope, eventKey: `test/${++this.count}`, actor: { kind: 'system' }, event })).number
  }
  /** A read with its question, its answer and the bytes that show what a decision rested on. The number of its answer in the record. */
  async read(key: string, question: JsonObject, output: Json, leaves: LeavesRecord | null = TERMS, tool = 'find-places'): Promise<number> {
    const { runId } = this.scope
    const receipt = `seen-${key}-${runId.slice(-6)}`
    await this.tell({ type: 'action.asked', v: 1, requestKey: key, step: key, tool: { kind: 'read', id: tool }, agentId: null, forPerson: null, input: question, undoes: null })
    const bytes = new TextEncoder().encode(JSON.stringify(output))
    await w.t.store.objects.put(`${AREA}/runs/${runId}/observations/${receipt}/${sha256(bytes)}`, bytes)
    await inArea((tx) => addObservation(tx, {
      id: receipt, runId, tool: { kind: 'read', id: tool }, input: question, forPerson: null, at: w.clock.now(), version: null, digest: sha256(bytes), kept: { digest: sha256(bytes), size: bytes.length, keyId: null, until: new Date(w.clock.at + 90 * 24 * HOUR) },
    }))
    return this.tell({ type: 'action.done', v: 6, requestKey: key, receipt, output, allowedBy: [], saw: null, notes: [], documents: [], used: null, before: false, leaves })
  }
  async step(key: string, input: Json, output: Json, result: 'done' | 'failed' = 'done'): Promise<number> {
    const { runId } = this.scope
    const kept = async (value: Json): Promise<Kept> => w.t.store.keep(AREA, `runs/${runId}`, value)
    const [came, went] = [await kept(input), await kept(output)]
    await inArea((tx) => startStep(tx, { runId, key, step: key, kind: 'action', input: came, at: w.clock.now() }))
    await inArea((tx) => endStep(tx, { runId, key, state: result, output: went, at: w.clock.now() }))
    return this.tell({ type: 'step.finished', v: 1, step: key, result, output, problem: null, observationIds: [] })
  }
  async end(output: Json, result: 'done' | 'failed' | 'canceled' = 'done'): Promise<number> {
    const { runId } = this.scope
    const kept = await w.t.store.keep(AREA, `runs/${runId}`, output)
    await inArea((tx) => moveRun(tx, runId, { from: ['running'], to: result, at: w.clock.now(), output: kept }))
    return this.tell({ type: 'run.finished', v: 1, result, output, problem: null, costUsd: '0' })
  }

  /** What the record has now: of each event its fields, and whether its values are gone. */
  async events(): Promise<Array<{ number: number; event: RunEvent; isGone: boolean }>> {
    const all: Array<{ number: number; event: RunEvent; isGone: boolean }> = []
    for await (const { number, event, personalDataDeleted } of w.record.each({ areaId: AREA, runId: this.scope.runId })) all.push({ number, event: event as RunEvent, isGone: personalDataDeleted === true })
    return all
  }
  async gone(): Promise<number[]> {
    return (await this.events()).filter(({ isGone }) => isGone).map(({ number }) => number)
  }
  async told(): Promise<Array<Extract<RunEvent, { type: 'results.left' }>>> {
    return (await this.events()).flatMap(({ event }) => (event.type === 'results.left' ? [event] : []))
  }
  /** What stands in the rows of its steps and its own. */
  async values(): Promise<{ input: Json; output: Json; steps: Record<string, { input: Json; output: Json; hasLeft: boolean }> }> {
    const { runId } = this.scope
    const load = async (kept: Kept | undefined): Promise<Json> => (kept ? ((await w.t.store.load(AREA, kept)) as Json) : null)
    const { run, steps } = await inArea(async (tx) => ({ run: (await getRun(tx, runId))!, steps: await listSteps(tx, runId) }))
    const all: Record<string, { input: Json; output: Json; hasLeft: boolean }> = {}
    for (const step of steps) all[step.key] = { input: await load(step.input), output: await load(step.output), hasLeft: step.outputLeftAt !== null }
    return { input: await load(run.input), output: await load(run.output), steps: all }
  }
  async bytes(key: string): Promise<{ isThere: boolean; input: Json }> {
    const receipt = `seen-${key}-${this.scope.runId.slice(-6)}`
    const [row] = await inArea((tx) => getObservations(tx, this.scope.runId, [receipt]))
    return { isThere: row!.deletedAt === null && (await w.t.store.objects.get(`${AREA}/runs/${this.scope.runId}/observations/${receipt}/${row!.kept.digest}`)) !== null, input: row!.input as Json }
  }
  /** Everything that the database has of this run, as text. */
  async everywhere(): Promise<string> {
    const { runId } = this.scope
    const rows = await w.sql`
      select to_jsonb(r)::text as row from runs r where id = ${runId} union all select to_jsonb(s)::text from run_steps s where run_id = ${runId}
      union all select to_jsonb(o)::text from observations o where run_id = ${runId} union all select to_jsonb(l)::text from leaving_results l where run_id = ${runId}`
    return `${rows.map(({ row }: { row: string }) => row).join('\n')}\n${JSON.stringify(await this.events())}`
  }
  left(): Promise<Array<{ what: string; number: number; lookAt: Date }>> {
    return inArea(async (tx) => (await takeWorkOf(tx, this.scope.runId)).leaving.filter(({ runId }) => runId === this.scope.runId).map(({ what, number, lookAt }) => ({ what, number, lookAt })))
  }
  async chainHolds(): Promise<boolean> {
    return (await verifyRecord({ store: w.t.store }, { areaId: AREA, runId: this.scope.runId })).problem === null
  }
}
const inArea = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => w.t.store.inArea(AREA, work)
const leave = (ending?: AbortSignal): Promise<Left> => letLeave({ store: w.t.store, clock: w.clock, record: w.record }, AREA, ending)
const later = (ms: number): void => void (w.clock.at += ms)

/** The usual one: it looks for places, asks for the way, an agent writes a plan, and a second system is asked too. */
async function visit(): Promise<{ story: Story; numbers: Record<'found' | 'findStep' | 'thought' | 'askedWay' | 'way' | 'order' | 'planStep' | 'end', number> }> {
  const story = await Story.begin()
  const found = await story.read('find', { text: 'lamps in Exampletown' }, FOUND)
  const findStep = await story.step('find', { text: 'lamps in Exampletown' }, FOUND)
  const thought = await story.tell({ type: 'model.thought', v: 1, step: 'plan', role: 'reasoning', text: 'The shop stands at 12 Mill Lane, Exampletown, so we go by car.', isCut: false })
  const way = await story.read('way', { from: '7 Harbour Row, Newtown', to: LAMPS.address }, WAY, TERMS, 'find-way')
  const order = await story.read('order', { number: 4711 }, { number: 4711, amount: '9150.00', contact: 'orders@northwind.test' }, null, 'read-order')
  const planStep = await story.step('plan', { place: PLACE, order: 4711 }, { minutes: 38, stops: [{ order: 1, at: LAMPS.address, place: PLACE }], amount: '9150.00' })
  const end = await story.end({ page: 'Leave at 08:10 for 12 Mill Lane, Exampletown. It takes 38 minutes.', amount: '9150.00', shop: LAMPS })
  return { story, numbers: { found, findStep, thought, askedWay: way - 1, way, order, planStep, end } }
}

describe('after the run', () => {
  test('the answers go, and their copies in steps, questions, thoughts and bytes; what the run was asked for and what others said stays', async () => {
    const { story, numbers: n } = await visit()
    expect(await story.gone()).toEqual([])
    expect(await leave()).toEqual({ runs: 1, answers: 2 })

    expect(await story.gone()).toEqual([n.found, n.findStep, n.thought, n.askedWay, n.way, n.planStep])
    const { input, steps } = await story.values()
    expect(input).toEqual({ order: 4711 })
    expect(steps).toEqual({
      find: { input: { text: 'lamps in Exampletown' }, output: null, hasLeft: true },
      plan: { input: { place: PLACE, order: 4711 }, output: { minutes: 38, stops: [{ order: 1, at: null, place: PLACE }], amount: '9150.00' }, hasLeft: true },
    })
    expect(await story.bytes('find')).toEqual({ isThere: false, input: { text: 'lamps in Exampletown' } })
    expect(await story.bytes('way')).toEqual({ isThere: false, input: {} })
    expect(await story.bytes('order')).toEqual({ isThere: true, input: { number: 4711 } })
    // the record says what left, whose terms those are, and keeps the numbers of the places
    expect(await story.told()).toEqual([{
      type: 'results.left', v: 1, systems: [{ name: 'Example Maps', docs: 'https://maps.example.test/terms' }], answers: 2, events: [n.found, n.findStep, n.thought, n.askedWay, n.way, n.planStep], steps: ['find', 'plan'], files: [],
      stays: [{ receipt: `seen-find-${story.scope.runId.slice(-6)}`, values: [PLACE, QUAY.place] }],
    }])
    expect(await story.chainHolds()).toBe(true)
    // the pages tell this from data that somebody deleted
    expect([...(await inArea((tx) => eventsThatLeft(tx, story.scope.runId, [n.found, n.order, n.end])))]).toEqual([n.found])
    // and what the engine still has goes too
    expect(await inArea((tx) => listCleanUps(tx))).toContainEqual({ runId: story.scope.runId, what: 'engine' })
  })

  test('the result keeps the words of the agent, and an answer handed on as it was goes a day later', async () => {
    const { story, numbers: n } = await visit()
    await leave()
    const result = { page: 'Leave at 08:10 for 12 Mill Lane, Exampletown. It takes 38 minutes.', amount: '9150.00', shop: LAMPS as Json }
    expect((await story.values()).output).toEqual(result)
    expect(await story.gone()).not.toContain(n.end)
    const [row] = await story.left()
    expect(row).toMatchObject({ what: 'output', number: 0 })

    later(23 * HOUR)
    expect(await leave()).toEqual({ runs: 0, answers: 0 })
    later(HOUR)
    expect(await leave()).toEqual({ runs: 1, answers: 0 })
    expect((await story.values()).output).toEqual({ ...result, shop: null })
    expect(await story.gone()).toContain(n.end)
    expect((await story.told()).at(-1)).toMatchObject({ answers: 0, events: [n.end], steps: [], stays: [], systems: [{ name: 'Example Maps' }] })
    expect(await story.left()).toEqual([])
    expect(await story.chainHolds()).toBe(true)
    // nothing is left of the shop but its number and the sentence of the agent
    const text = await story.everywhere()
    for (const one of [LAMPS.phone, QUAY.address, QUAY.phone, QUAY.name, String(WAY.meters)]) expect([one, text.includes(one)]).toEqual([one, false])
    expect(text).toContain(PLACE)
    expect(text).toContain('orders@northwind.test')
  })

  test('a second look finds nothing to do, and two programs at once do it one time', async () => {
    const { story } = await visit()
    const all = await Promise.all([leave(), leave(), leave()])
    expect(all.reduce((sum, { answers }) => sum + answers, 0)).toBe(2)
    expect(await leave()).toEqual({ runs: 0, answers: 0 })
    expect(await story.told()).toHaveLength(1)
  })

  test('what stood in the record before no answer brought it', async () => {
    const story = await Story.begin({ customers: [LAMPS.address] })
    const before = await story.step('first', { note: `Our customer is at ${LAMPS.address}.` }, { to: LAMPS.address })
    const found = await story.read('find', { text: LAMPS.address }, FOUND)
    const after = await story.step('after', null, { to: LAMPS.address, call: LAMPS.phone })
    await story.end({ ok: true })
    await leave()
    expect(await story.gone()).toEqual([found, after])
    expect(before).toBeLessThan(found)
    expect((await story.values()).steps).toMatchObject({ first: { output: { to: LAMPS.address }, hasLeft: false }, after: { output: { to: LAMPS.address, call: null }, hasLeft: true } })
  })

  test('large values leave the object store, and one that something else still needs stays there', async () => {
    const story = await Story.begin()
    await story.read('find', { text: 'shops' }, { places: LONG })
    await story.step('find', { text: 'shops' }, { places: LONG })
    const own = { ours: Array.from({ length: 5_000 }, (_, n) => `Line ${n} of our own price list`) }
    await story.step('own', own, own)
    await story.end({ count: LONG.length })
    const digests = async (): Promise<string[]> => (await inArea((tx) => listSteps(tx, story.scope.runId))).flatMap(({ input, output }) => [input, output].flatMap((kept) => (kept && 'digest' in kept ? [kept.digest] : [])))
    const before = await digests()
    expect(before).toHaveLength(3)
    await leave()
    expect(await digests()).toEqual(before.slice(1))
    expect((await story.values()).steps).toMatchObject({ find: { output: null }, own: { input: own, output: own } })
    // nothing of it lies anywhere in the folder of the run
    const names = await Array.fromAsync(new Bun.Glob(`${AREA}/{runs,records}/${story.scope.runId}/**`).scan({ cwd: w.t.folder }))
    expect(names.length).toBeGreaterThan(0)
    for (const name of names) expect([name, (await Bun.file(`${w.t.folder}/${name}`).text()).includes('Long Road')]).toEqual([name, false])
    expect(await story.left()).toEqual([])
  })

  test('signs that stand for a phone number of an answer lose what they stand for, and those of others keep it', async () => {
    const story = await Story.begin()
    const { caseId } = story.scope
    const hidden = await inArea((tx) => hideValues(tx, {
      caseId, tag: 'bbbbb', values: [{ kind: 'phone', digests: ['of-the-shop'], ciphertext: new Uint8Array([1]), keyId: 'test' }, { kind: 'phone', digests: ['of-the-customer'], ciphertext: new Uint8Array([2]), keyId: 'test' }], at: w.clock.now(),
    }))
    const [shop, customer] = hidden.values.map(({ number }) => `[phone ${number} ${hidden.tag}]`)
    await story.step('ask', null, { call: customer! })
    await story.read('find', { text: 'lamps' }, { places: [{ ...LAMPS, phone: shop!, second: customer! }] })
    await story.end({ ok: true })
    await leave()
    expect((await inArea((tx) => listHiddenValues(tx, caseId))).map(({ kind, number }) => ({ kind, number }))).toEqual([hidden.values[1]!])
  })

  test('files that came with an answer go, and other files of the case stay', async () => {
    const story = await Story.begin()
    const { runId, caseId } = story.scope
    const files = [`file-${Bun.randomUUIDv7()}`, `file-${Bun.randomUUIDv7()}`]
    for (const id of files) await w.sql`insert into files (area_id, id, run_id, case_id, state, name, type, size, given_as, given_by, added_at) values (${AREA}, ${id}, ${runId}, ${caseId}, 'ready', 'map.png', 'image/png', 3, 'connection', 'maps', now())`
    await story.tell({ type: 'file.came', v: 1, requestKey: 'draw', connection: 'maps', file: files[0]!, field: 'draw.file', name: 'map.png', mediaType: 'image/png', size: 3, digest: 'd', lookedBy: null })
    await story.tell({ type: 'file.came', v: 1, requestKey: 'letters', connection: 'mail', file: files[1]!, field: 'letters.file', name: 'letter.png', mediaType: 'image/png', size: 3, digest: 'e', lookedBy: null })
    await story.read('draw', { place: PLACE }, { file: files[0]! }, { ...TERMS, stays: [] }, 'draw-map')
    await story.end({ ok: true })
    await leave()
    expect([...(await w.sql`select id, state from files where run_id = ${runId} order by id`)]).toEqual([{ id: files[0]!, state: 'gone' }, { id: files[1]!, state: 'ready' }])
    expect(await story.told()).toMatchObject([{ files: [files[0]!] }])
  })
  test('a file that the run gave as its result goes a day later', async () => {
    const story = await Story.begin()
    const { runId, caseId } = story.scope
    const file = `file-${Bun.randomUUIDv7()}`
    await w.sql`insert into files (area_id, id, run_id, case_id, state, name, type, size, given_as, given_by, added_at) values (${AREA}, ${file}, ${runId}, ${caseId}, 'ready', 'map.png', 'image/png', 3, 'connection', 'maps', now())`
    await story.tell({ type: 'file.came', v: 1, requestKey: 'draw', connection: 'maps', file, field: 'draw.file', name: 'map.png', mediaType: 'image/png', size: 3, digest: 'd', lookedBy: null })
    await story.read('draw', { place: PLACE }, { file }, { ...TERMS, stays: [] }, 'draw-map')
    await story.end({ page: 'The way to the shop', map: file })
    const state = async (): Promise<string> => (await w.sql`select state from files where id = ${file}`)[0].state
    await leave()
    expect(await state()).toBe('ready')
    later(24 * HOUR)
    await leave()
    expect(await state()).toBe('gone')
    expect((await story.told()).at(-1)).toMatchObject({ files: [file] })
  })
})

describe('when', () => {
  test('not while the run goes on, and it is not looked at each minute for days', async () => {
    const story = await Story.begin()
    await story.read('find', { text: 'lamps' }, FOUND)
    expect(await leave()).toEqual({ runs: 0, answers: 0 })
    expect((await story.left())[0]!.lookAt).toEqual(new Date(w.clock.at + MINUTE))
    expect(await inArea((tx) => listLeaving(tx, w.clock.now()))).not.toContain(story.scope.runId)
    later(5 * HOUR)
    await leave()
    expect((await story.left())[0]!.lookAt).toEqual(new Date(w.clock.at + 10 * MINUTE))
    await story.end(null)
    later(10 * MINUTE)
    expect(await leave()).toEqual({ runs: 1, answers: 1 })
  })
  test('after the hours that the terms give', async () => {
    const story = await Story.begin()
    const soon = await story.read('find', { text: 'lamps' }, FOUND)
    const late = await story.read('posts', { page: 7 }, { posts: [{ text: 'We have moved to a larger hall this week.' }] }, { system: 'Example Posts', docs: 'https://posts.example.test/terms', hours: 48, stays: [] }, 'read-posts')
    await story.end(null)
    expect(await leave()).toEqual({ runs: 1, answers: 1 })
    expect(await story.gone()).toEqual([soon])
    later(47 * HOUR)
    expect(await leave()).toEqual({ runs: 0, answers: 0 })
    later(HOUR)
    expect(await leave()).toEqual({ runs: 1, answers: 1 })
    expect(await story.gone()).toEqual([soon, late])
    expect((await story.told()).map(({ systems }) => systems[0]!.name)).toEqual(['Example Maps', 'Example Posts'])
  })
  test('a run that failed keeps them for a day, so that somebody can let it go on', async () => {
    const story = await Story.begin()
    await story.read('find', { text: 'lamps' }, FOUND)
    await story.end(null, 'failed')
    expect(await leave()).toEqual({ runs: 0, answers: 0 })
    later(24 * HOUR)
    expect(await leave()).toEqual({ runs: 1, answers: 1 })
  })
  test('one that was stopped keeps nothing', async () => {
    const story = await Story.begin()
    await story.read('find', { text: 'lamps' }, FOUND)
    await story.end(null, 'canceled')
    expect(await leave()).toEqual({ runs: 1, answers: 1 })
  })
  test('a legal case keeps everything until its hold ends', async () => {
    const { story } = await visit()
    const at = w.clock.now()
    await w.t.store.asAdministrator((tx) => putPerson(tx, { id: 'sam', issuer: 'https://id.example.com', subject: 's-1', email: 'sam@example.test', name: 'Sam', at }))
    await inArea((tx) => putLegalHold(tx, { id: 'hold-1', kind: 'case', target: story.scope.caseId, reason: 'A case at court', person: 'sam', at }))
    expect(await leave()).toEqual({ runs: 0, answers: 0 })
    expect(await story.gone()).toEqual([])
    expect((await story.left()).map(({ lookAt }) => lookAt.getTime() - w.clock.at)).toEqual([HOUR, HOUR])
    // also when a program asks for it directly
    await inArea((tx) => endLegalHold(tx, 'hold-1', { person: 'sam', reason: 'It is over', at }))
    later(HOUR)
    expect(await leave()).toEqual({ runs: 1, answers: 2 })
  })
  test('nothing leaves a database that came back from a backup until somebody has opened the area', async () => {
    const { story } = await visit()
    await whileRestored(w.t.store, AREA, async () => expect(await leave()).toEqual({ runs: 0, answers: 0 }))
    expect(await story.gone()).toEqual([])
    expect(await leave()).toEqual({ runs: 1, answers: 2 })
  })
  test('a program that dies before the bytes are gone leaves them to the next one', async () => {
    const { story } = await visit()
    const { objects } = w.t.store
    let deletes = 0
    const broken = new Proxy(w.t.store, {
      get: (store, name) => (name !== 'objects' ? Reflect.get(store, name, store) : { ...objects, get: objects.get.bind(objects), put: objects.put.bind(objects), deleteUnder: () => (deletes++, Promise.reject(new Error('killed'))) }),
    })
    await expect(letLeave({ store: broken, clock: w.clock, record: w.record }, AREA)).rejects.toThrow('killed')
    expect(deletes).toBe(1)
    // the rows say already that it is gone
    expect(await story.told()).toHaveLength(1)
    const isThere = async () => (await Array.fromAsync(new Bun.Glob(`${AREA}/runs/${story.scope.runId}/observations/seen-{find,way}-*/*`).scan({ cwd: w.t.folder }))).length
    expect(await isThere()).toBe(2)
    expect((await story.left()).map(({ what }) => what)).toEqual(['bytes', 'output'])
    expect(await leave()).toEqual({ runs: 0, answers: 0 })
    expect(await isThere()).toBe(0)
    expect((await story.left()).map(({ what }) => what)).toEqual(['output'])
    expect(await story.told()).toHaveLength(1)
  })
  test('a program that is stopped begins no other run', async () => {
    const [one, other] = [await visit(), await visit()]
    expect(await leave(AbortSignal.abort())).toEqual({ runs: 0, answers: 0 })
    expect([await one.story.gone(), await other.story.gone()]).toEqual([[], []])
    expect(await leave()).toEqual({ runs: 2, answers: 4 })
  })
})

describe('runs that belong together', () => {
  test('a run inside loses its values with the one that asked it, and only when both are over', async () => {
    const outer = await Story.begin()
    const inner = await outer.other('inner', { text: 'lamps in Exampletown' })
    const found = await inner.read('find', { text: 'lamps in Exampletown' }, FOUND)
    const innerEnd = await inner.end({ best: LAMPS })
    expect(await leave()).toEqual({ runs: 0, answers: 0 })
    const asked = await outer.step('ask', null, { best: LAMPS })
    await outer.end({ page: 'Go to Northwind Lamps.' })
    later(10 * MINUTE)
    expect(await leave()).toEqual({ runs: 2, answers: 1 })
    expect(await inner.gone()).toEqual([found, innerEnd])
    expect(await inner.values()).toMatchObject({ input: { text: 'lamps in Exampletown' }, output: { best: null } })
    expect(await outer.gone()).toEqual([asked])
    // the answer was that of the run inside, so this one says no number of its own
    expect(await outer.told()).toMatchObject([{ answers: 0, events: [asked], steps: ['ask'], stays: [] }])
    expect(await inner.told()).toMatchObject([{ answers: 1, stays: [{ values: [PLACE, QUAY.place] }] }])
    expect([await outer.chainHolds(), await inner.chainHolds()]).toEqual([true, true])
  })
  test('one that repeats another took over its values, so both wait for each other', async () => {
    const first = await Story.begin()
    const found = await first.read('find', { text: 'lamps' }, FOUND)
    await first.end(null, 'failed')
    const second = await first.other('repeat', { customers: ['Northwind Lamps'] })
    const plan = await second.step('plan', { shop: LAMPS }, { at: LAMPS.address })
    later(25 * HOUR)
    expect(await leave()).toEqual({ runs: 0, answers: 0 })
    await second.end({ ok: true })
    later(10 * MINUTE)
    expect(await leave()).toEqual({ runs: 2, answers: 1 })
    expect([await first.gone(), await second.gone()]).toEqual([[found], [plan]])
    expect((await second.values()).steps.plan).toEqual({ input: { shop: null }, output: { at: null }, hasLeft: true })
  })
})

describe('the rest of the record', () => {
  test('a deletion of the case or of its values leaves nothing to do', async () => {
    const [one, other] = [await visit(), await visit()]
    const { caseId, runId } = one.story.scope
    await inArea((tx) => forgetCase(tx, caseId))
    expect(await one.story.left()).toEqual([])
    await inArea((tx) => forgetRuns(tx, other.story.scope.caseId, [other.story.scope.runId]))
    expect(await other.story.left()).toEqual([])
    expect(await leave()).toEqual({ runs: 0, answers: 0 })
    expect(await inArea((tx) => listLeaving(tx, new Date(w.clock.at + 100 * HOUR)))).not.toContain(runId)
  })
  test('the signed lists hold after it, and the record goes when its time is over', async () => {
    const usual = w
    w = await recordWorld()
    try {
      w.clock.at = Date.now() - 100 * 24 * HOUR
      await w.storeByTheClockOfTheTest()
      release = await addTestRelease(w.t.store, AREA, '2.0.0')
      const { story } = await visit()
      const signer = createRecordSigner(new Uint8Array(32).fill(3))
      const lists = new RecordLists({ store: w.t.store, clock: w.clock, signer })
      const check = () => verifyRecord({ store: w.t.store, verifier: createRecordVerifier([signer.publicKey]) }, { areaId: AREA, runId: story.scope.runId })
      await setRecordDays({ store: w.t.store, clock: w.clock }, AREA, 30)
      await lists.sign(AREA)
      await leave()
      later(29 * 24 * HOUR)
      // the program was away all this time, so the rest leaves a day before the record goes
      expect(await leave()).toEqual({ runs: 1, answers: 0 })
      await lists.sign(AREA)
      expect(await check()).toMatchObject({ problem: null, notListed: 0 })
      later(2 * 24 * HOUR)
      const options = { store: w.t.store, clock: w.clock, keys: w.keys, engine: { forget: async () => true } }
      expect(await deleteOldRecords(options, AREA)).toBe(1)
      expect((await check()).problem).toBeNull()
    } finally {
      await w.drop()
      w = usual
    }
  })
  test('the database itself takes away nothing that has to stay, and nothing of a run without such an answer', async () => {
    const { story, numbers: n } = await visit()
    const { runId } = story.scope
    const other = await Story.begin()
    await other.read('order', { number: 1 }, { number: 1 }, null, 'read-order')
    await other.end(null)
    const ask = (runs: string[], run: string, numbers: number[]) => inArea((tx) => letResultsLeave(tx, runs, { events: { [run]: numbers }, steps: [], values: [] }))
    // what the run was asked for, and what it gave
    for (const number of [1, n.end]) await expect(ask([runId], runId, [number])).rejects.toMatchObject({ code: 'refused' })
    await expect(ask([other.scope.runId], other.scope.runId, [3])).rejects.toMatchObject({ code: 'refused' })
    await expect(ask([runId], other.scope.runId, [3])).rejects.toMatchObject({ code: 'refused' })
    expect([await story.gone(), await other.gone()]).toEqual([[], []])
    // of a run that goes on, it takes nothing at all
    const open = await Story.begin()
    const found = await open.read('find', { text: 'lamps' }, FOUND)
    expect(await ask([open.scope.runId], open.scope.runId, [found])).toBeNull()
    expect(await open.gone()).toEqual([])
  })
})
