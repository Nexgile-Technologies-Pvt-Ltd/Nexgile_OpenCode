/** Something else comes for a case that has its run already, such as a second letter about the same invoice (#2215). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import type { JsonObject, RunEvent } from '../../contracts/index.ts'
import { USUAL_FILE_RULES } from '../../files/index.ts'
import { deletePersonalData, StoredRunRecord } from '../../record/index.ts'
import { liftStopIn } from '../../stops/switches.ts'
import { cameAgainOf, type FileGiver, type FileRow, findRuns, giveCaseTo, listCameAgain, listOpenStops, MOST_CAME_AGAIN, readCameAgain } from '../../store/index.ts'
import type { StartResult } from '../index.ts'
import { BY_SHOP, KEYS, StartsWorld, type TestArea, workflow } from './world.ts'

const DAY_MS = 86_400_000
const MIA = { by: { kind: 'person', id: 'mia' } } as const

let world: StartsWorld
let area: TestArea
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())
beforeEach(async () => {
  area = await world.area()
})

const record = () => new StoredRunRecord({ store: world.t.store, keys: KEYS, clock: area.clock })
type Came = Extract<RunEvent, { type: 'case.came_again' }>
const cameTo = async (runId: string) => (await record().read({ areaId: area.id, runId, after: 0, limit: 500 })).filter((one) => one.event.type === 'case.came_again').map((one) => ({ ...one, event: one.event as Came }))
const stand = async (runId: string) => {
  const found = await area.inArea((tx) => cameAgainOf(tx, runId))
  return found && [found.came, found.read]
}
const unread = (): Promise<string[]> => area.inArea(async (tx) => (await findRuns(tx, { has: 'came_again', limit: 50 })).sort())
const said = (result: StartResult) => (result.kind === 'refused' ? result.reason : result.isNew ? 'new' : (result.cameAs ?? 'same'))
const stopsNow = () => area.inArea(async (tx) => (await listOpenStops(tx)).map(({ covers, target, form, setBy }) => ({ covers, target, form, setBy })))

describe('something else for a case whose run is open', () => {
  test('is kept with the run, with what is different, and nothing begins because of it', async () => {
    await area.activate()
    const runId = await area.started({ order: 'A-17', pieces: 2 })
    expect(await area.start({ order: 'A-17', pieces: 3, note: 'We counted again.' }, MIA)).toEqual({ kind: 'started', runId, isNew: false, cameAs: 1 })
    const [came, ...rest] = await cameTo(runId)
    expect(rest).toEqual([])
    expect(came).toMatchObject({
      number: 1, actor: { kind: 'person', id: 'mia' },
      event: { type: 'case.came_again', v: 1, number: 1, start: 'orders.returns.by-hand', startedBy: { kind: 'person', id: 'mia' }, input: { order: 'A-17', pieces: 3, note: 'We counted again.' }, changed: ['pieces', 'note'], waits: false },
    })
    expect([await area.runs(), await stand(runId), await unread(), await stopsNow(), await area.troubles()]).toEqual([1, [1, 0], [runId], [], []])
    await area.program.keeper.idle()
    expect(area.program.given.map(({ scope }) => scope.runId)).toEqual([runId])
    // the run itself works on with what it began with
    expect((await area.run(runId)).input).toEqual({ inline: { order: 'A-17', pieces: 2 } })
  })

  test('the same once more is nothing new: compared is what came last', async () => {
    await area.activate()
    const runId = await area.started({ order: 'A-17', pieces: 2 })
    const saids: unknown[] = []
    for (const pieces of [2, 3, 3, 2, 2, 3]) saids.push(said(await area.start({ order: ' A-17 ', pieces })))
    expect(saids).toEqual(['same', 1, 'same', 2, 'same', 3])
    expect((await cameTo(runId)).map(({ event }) => [event.number, event.input.pieces, event.changed])).toEqual([[1, 3, ['pieces']], [2, 2, ['pieces']], [3, 3, ['pieces']]])
  })

  test('over an event it is kept under its own name, and the same event once more is the same', async () => {
    await area.activate(workflow({ triggers: BY_SHOP }))
    const first = await area.event(area.signed({ order: 'A-17', pieces: 2 }))
    const second = area.signed({ order: 'A-17', pieces: 5 })
    expect(await area.event(second)).toMatchObject({ kind: 'started', isNew: false, cameAs: 1 })
    expect(await area.event(second)).toMatchObject({ kind: 'started', isNew: false })
    const { runId } = first as { runId: string }
    expect((await cameTo(runId)).map(({ actor, event }) => [actor, event.startedBy, event.input.pieces])).toEqual([[{ kind: 'system' }, { kind: 'event', id: 'orders.returns.shop' }, 5]])
    expect(await stand(runId)).toEqual([1, 0])
  })

  test('with the same Idempotency-Key it is another request, and is refused as ever', async () => {
    await area.activate()
    const runId = await area.started({ order: 'A-17', pieces: 2 }, { idempotencyKey: 'one' })
    expect(said(await area.start({ order: 'A-17', pieces: 3 }, { idempotencyKey: 'one' }))).toBe('other_input')
    expect(said(await area.start({ order: 'A-17', pieces: 3 }, { idempotencyKey: 'two' }))).toBe(1)
    expect(said(await area.start({ order: 'A-17', pieces: 3 }, { idempotencyKey: 'two' }))).toBe('same')
    expect(await stand(runId)).toEqual([1, 0])
  })

  test('100 at once, each with something else: every one is kept, once, over three programs', async () => {
    await area.activate()
    const programs = [area.program, area.newProgram(), area.newProgram()]
    const runId = await area.started({ order: 'A-17', pieces: 1_000 })
    const results = await Promise.all(Array.from({ length: 90 }, (_, i) => area.start({ order: 'A-17', pieces: i + 1 }, i % 2 ? MIA : {}, programs[i % 3])))
    expect(results.map(said).toSorted((a, b) => Number(a) - Number(b))).toEqual(Array.from({ length: 90 }, (_, i) => i + 1))
    const came = await cameTo(runId)
    expect(new Set(came.map(({ event }) => event.input.pieces)).size).toBe(90)
    expect(came.map(({ event }) => event.number)).toEqual(Array.from({ length: 90 }, (_, i) => i + 1))
    expect(await stand(runId)).toEqual([90, 0])
  })

  test('100 at once, all with the same something else: it is there once', async () => {
    await area.activate()
    const runId = await area.started({ order: 'A-17', pieces: 1_000 })
    const results = await Promise.all(Array.from({ length: 100 }, () => area.start({ order: 'A-17', pieces: 7 })))
    expect(results.map(said).filter((one) => one === 1)).toHaveLength(1)
    expect(results.map(said).filter((one) => one === 'same')).toHaveLength(99)
    expect(await stand(runId)).toEqual([1, 0])
  })

  test('two first ones at the same moment: one begins the run, and what the other one brings is not lost', async () => {
    await area.activate()
    const [one, other] = await Promise.all([area.start({ order: 'A-17', pieces: 1 }, { idempotencyKey: 'one' }), area.start({ order: 'A-17', pieces: 2 }, { idempotencyKey: 'two' })])
    expect([said(one!), said(other!)].toSorted()).toEqual([1, 'new'])
    const runId = (one as { runId: string }).runId
    const began = ((await area.run(runId)).input as { inline: JsonObject }).inline.pieces
    expect([began, ...(await cameTo(runId)).map(({ event }) => event.input.pieces)].toSorted()).toEqual([1, 2])
  })

  test('so many are kept and no more, and the operators hear of it', async () => {
    await area.activate()
    const runId = await area.started({ order: 'A-17', pieces: 1_000 })
    await world.sql`update cases set came_again = ${MOST_CAME_AGAIN - 1} where area_id = ${area.id}`
    expect(said(await area.start({ order: 'A-17', pieces: 1 }))).toBe(MOST_CAME_AGAIN)
    expect([said(await area.start({ order: 'A-17', pieces: 2 })), said(await area.start({ order: 'A-17', pieces: 3 }, MIA))]).toEqual(['same', 'same'])
    expect([(await cameTo(runId)).length, await stand(runId)]).toEqual([1, [MOST_CAME_AGAIN, 0]])
    expect(await area.troubles()).toMatchObject([{ code: 'case.came_too_often', about: { run: runId } }, { code: 'case.came_too_often', about: { run: runId } }])
  })
})

describe('the checks of the content', () => {
  test('hide in it what the area hides, with the same signs: then the same once more is known again', async () => {
    await area.activate()
    const runId = await area.started({ order: 'A-17', note: 'Card 4111 1111 1111 1111' })
    expect(said(await area.start({ order: 'A-17', note: 'Card 4111 1111 1111 1111' }))).toBe('same')
    expect(said(await area.start({ order: 'A-17', note: 'Card 5500 0000 0000 0004' }))).toBe(1)
    expect(said(await area.start({ order: 'A-17', note: 'Card 5500 0000 0000 0004' }, { idempotencyKey: 'again' }))).toBe('same')
    const [came] = await cameTo(runId)
    expect(JSON.stringify(came)).not.toContain('5500')
  })

  test('what they do not let in is refused as at every start, and nothing of it stays', async () => {
    await area.activate()
    const runId = await area.started({ order: 'A-17' })
    area.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, iban: 'refuse' } } }
    expect(said(await area.start({ order: 'A-17', note: 'To DE89 3704 0044 0532 0130 00' }))).toBe('content_refused')
    expect(said(await area.start({ order: 'A-17', pieces: 'many' }))).toBe('input_wrong')
    expect([await stand(runId), await cameTo(runId)]).toEqual([[0, 0], []])
  })
})

describe('what the package says', () => {
  test('"wait": the run is stopped until somebody has looked, once, however much comes', async () => {
    await area.activate(workflow({ again: '{ open: wait }' }))
    const runId = await area.started({ order: 'A-17', pieces: 1 })
    expect(said(await area.start({ order: 'A-17', pieces: 2 }))).toBe(1)
    expect(said(await area.start({ order: 'A-17', pieces: 3 }))).toBe(2)
    expect(await stopsNow()).toEqual([{ covers: 'run', target: runId, form: 'pause', setBy: 'server:came-again' }])
    expect((await cameTo(runId)).map(({ event }) => event.waits)).toEqual([true, true])
    const [stop] = await area.inArea(listOpenStops)
    expect(await area.inArea((tx) => liftStopIn(tx, area.clock, stop!.id, 'I have called them.', { kind: 'person', id: 'olga' }))).toBe('lifted')
    // that somebody lets it go on does not say that anybody has read it
    expect(await unread()).toEqual([runId])
    await area.end(runId)
    expect(said(await area.start({ order: 'A-17', pieces: 4 }))).toBe(3)
    expect([(await cameTo(runId)).at(-1)!.event.waits, await stopsNow()]).toEqual([false, []])
  })

  test('"begin": while the run is open it is kept with it, and when it is over a new run of the same case begins with it', async () => {
    await area.activate(workflow({ again: '{ over: begin }' }))
    const first = await area.started({ order: 'A-17', pieces: 1 })
    expect(said(await area.start({ order: 'A-17', pieces: 2 }))).toBe(1)
    await area.end(first)
    // what came last is nothing new, although the run has worked with another number
    expect(said(await area.start({ order: 'A-17', pieces: 2 }))).toBe('same')
    const second = await area.started({ order: 'A-17', pieces: 3 })
    expect(second).not.toBe(first)
    expect([(await area.run(second)).caseId, await stand(second), await area.runs()]).toEqual([(await area.run(first)).caseId, [0, 0], 2])
    // the news of the run before is not news of this one, and nobody is asked to read it any more
    expect(await unread()).toEqual([])
    expect([said(await area.start({ order: 'A-17', pieces: 3 })), said(await area.start({ order: 'A-17', pieces: 4 }))]).toEqual(['same', 1])
    expect((await cameTo(second)).map(({ event }) => event.number)).toEqual([1])
  })

  test('"begin", 50 at once when the run is over: one of them begins, and the others are kept with that one', async () => {
    await area.activate(workflow({ again: '{ over: begin }' }))
    await area.end(await area.started({ order: 'A-17', pieces: 1_000 }))
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) => area.start({ order: 'A-17', pieces: 1 + (i % 10) })))
    expect(results.filter((one) => said(one) === 'new')).toHaveLength(1)
    expect(results.filter((one) => one.kind === 'refused')).toEqual([])
    expect(await area.runs()).toBe(2)
  })

  test('"nothing": as if it had not come', async () => {
    await area.activate(workflow({ again: '{ open: nothing, over: nothing }' }))
    const runId = await area.started({ order: 'A-17', pieces: 1 })
    expect(said(await area.start({ order: 'A-17', pieces: 2 }))).toBe('same')
    await area.end(runId)
    expect(said(await area.start({ order: 'A-17', pieces: 2 }))).toBe('same')
    expect(await stand(runId)).toEqual([0, 0])
  })

  test('"ignore": the time at which something was sent is nothing new alone', async () => {
    await area.activate(workflow({ again: '{ ignore: [note] }' }))
    await area.started({ order: 'A-17', pieces: 1, note: 'Monday' })
    expect([said(await area.start({ order: 'A-17', pieces: 1, note: 'Tuesday' })), said(await area.start({ order: 'A-17', pieces: 2, note: 'Tuesday' }))]).toEqual(['same', 1])
  })
})

describe('when the run is over', () => {
  test('it is kept with it, and nobody has read it', async () => {
    await area.activate()
    const runId = await area.started({ order: 'A-17', pieces: 1 })
    await area.end(runId, 'failed')
    expect(said(await area.start({ order: 'A-17', pieces: 2 }))).toBe(1)
    expect([await unread(), await stopsNow()]).toEqual([[runId], []])
    expect(await area.inArea(async (tx) => readCameAgain(tx, (await cameAgainOf(tx, runId))!.caseId, 1))).toBe(true)
    expect(await unread()).toEqual([])
  })

  test('after the time of the key, a new run begins, and the news of the one before is over', async () => {
    await area.activate(workflow({ keep: '2d' }))
    const first = await area.started({ order: 'A-17', pieces: 1 })
    expect(said(await area.start({ order: 'A-17', pieces: 2 }))).toBe(1)
    await area.end(first)
    await area.clock.advance(2 * DAY_MS)
    const second = await area.started({ order: 'A-17', pieces: 2 })
    expect([await stand(second), await unread()]).toEqual([[0, 0], []])
  })

  test('when its data was deleted, it is the first of a new case', async () => {
    await area.activate()
    const runId = await area.started({ order: 'A-17', pieces: 1 })
    await area.end(runId)
    await deletePersonalData({ store: world.t.store, clock: area.clock, keys: KEYS }, area.id, (await area.run(runId)).caseId, { actor: { kind: 'person', id: 'olga' }, reason: 'Asked for' })
    const second = await area.started({ order: 'A-17', pieces: 2 })
    expect((await area.run(second)).caseId).not.toBe((await area.run(runId)).caseId)
    expect(await cameTo(runId)).toEqual([])
  })

  test('when another run has the case since then, what comes now stands with that one', async () => {
    await area.activate()
    const first = await area.started({ order: 'A-17', pieces: 1 })
    expect(said(await area.start({ order: 'A-17', pieces: 2 }))).toBe(1)
    await area.end(first, 'failed')
    const { caseId } = await area.run(first)
    await area.activate(workflow({ id: 'others' }), { name: 'others' })
    // as a repeat writes it
    const second = await area.started({ order: 'B-1' })
    await world.sql`update runs set case_id = ${caseId} where area_id = ${area.id} and id = ${second}`
    await area.inArea((tx) => giveCaseTo(tx, caseId, { from: [first], to: second }))
    expect([said(await area.start({ order: 'A-17', pieces: 2 })), said(await area.start({ order: 'A-17', pieces: 3 }))]).toEqual(['same', 2])
    expect((await cameTo(second)).map(({ event }) => event.number)).toEqual([2])
    expect((await area.inArea((tx) => listCameAgain(tx, caseId, 10))).map(({ runId }) => runId)).toEqual([second, first])
    expect(await unread()).toEqual([second])
  })
})

describe('whoever sees only their own runs', () => {
  test('puts nothing into the run of somebody else, and something into their own', async () => {
    await area.activate()
    const runId = await area.started({ order: 'A-17', pieces: 1 }, { ...MIA, inTheirName: true, seesOnlyOwn: true })
    expect(said(await area.start({ order: 'A-17', pieces: 2 }, { by: { kind: 'person', id: 'noah' }, inTheirName: true, seesOnlyOwn: true }))).toBe('case_taken')
    expect(await stand(runId)).toEqual([0, 0])
    expect(said(await area.start({ order: 'A-17', pieces: 2 }, { ...MIA, inTheirName: true, seesOnlyOwn: true }))).toBe(1)
  })
})

describe('files', () => {
  const KEY: FileGiver = { kind: 'api', id: 'key-1' }
  const PDF = (text: string): Uint8Array => new TextEncoder().encode(`%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Note (${text}) >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`)
  async function handIn(text: string): Promise<FileRow> {
    const bytes = PDF(text)
    const begun = await area.files.begin({ areaId: area.id, by: KEY, name: 'letter.pdf', size: bytes.length })
    if (begun.kind === 'refused') throw new Error(begun.message)
    const received = await area.files.receive({ areaId: area.id, id: begun.file.id, by: KEY, from: 0, bytes: (async function* () { yield bytes })() })
    if (received.kind === 'refused') throw new Error(received.message)
    return area.files.whenLookedAt(area.id, received.file, 10_000)
  }
  const fileOf = async (id: string) => ((await world.sql`select state, run_id as "runId", case_id as "caseId" from files where id = ${id}`) as Array<Record<string, unknown>>)[0]
  const WITH_FILE = { more: '    letter: { type: string, format: file }\n' }

  test('the same file sent once more is the same, and another one belongs to the case from then on', async () => {
    area.fileRules = USUAL_FILE_RULES
    await area.activate(workflow(WITH_FILE))
    const [one, copy, other] = [await handIn('first'), await handIn('first'), await handIn('second')]
    const runId = await area.started({ order: 'A-17', letter: one.id })
    expect(said(await area.start({ order: 'A-17', letter: copy.id }))).toBe('same')
    expect(await fileOf(copy.id)).toMatchObject({ runId: null })
    expect(said(await area.start({ order: 'A-17', letter: other.id }))).toBe(1)
    const { caseId } = await area.run(runId)
    expect(await fileOf(other.id)).toMatchObject({ state: 'ready', runId, caseId })
    expect((await cameTo(runId))[0]!.event).toMatchObject({ changed: ['letter'], input: { letter: other.id } })
    // the same letter with another word beside it: the file is the case's already
    expect(said(await area.start({ order: 'A-17', letter: other.id, note: 'Please hurry.' }))).toBe(2)
    expect((await cameTo(runId))[1]!.event.changed).toEqual(['note'])
  })

  test('a file of another case is refused, and a new run of the same case may begin with the one that the run before had', async () => {
    area.fileRules = USUAL_FILE_RULES
    await area.activate(workflow({ ...WITH_FILE, again: '{ over: begin }' }))
    const one = await handIn('first')
    const first = await area.started({ order: 'A-17', letter: one.id })
    await area.started({ order: 'B-1' })
    expect(said(await area.start({ order: 'B-1', letter: one.id }))).toBe('input_wrong')
    await area.end(first)
    expect(said(await area.start({ order: 'A-17', letter: one.id, note: 'Once more' }))).toBe('new')
  })
})
