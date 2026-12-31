/** The known questions of several knowledge bases, asked in all of them as one (KNW-8): is the right base asked, and is its right part found as often as in that base alone. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { type Asker, BaseRefused, type GivenDocument } from '../index.ts'
import { asOneIn } from './as-one.ts'
import { ADA, AREA, type BasesWorld, basesWorld, EDDIE, NILS, OLGA, RULES, SVEN } from './world.ts'

let w: BasesWorld
let one: ReturnType<typeof asOneIn>
let label = ''
let count = 0
/** So long the model takes for each call. */
let slowMs = 0
const models = madeUpModels(madeUpVectorModel({ scale: { from: 0.3, to: 0.95, alike: 0.9 }, least: null, before: () => (slowMs === 0 ? undefined : Bun.sleep(slowMs)) }))
const signal = new AbortController().signal
beforeAll(async () => {
  w = await basesWorld({ models })
})
afterAll(() => w.drop())
beforeEach(() => {
  one = asOneIn({ store: w.t.store, clock: w.clock, models })
  label = `group-${++count}`
})

const NAMES = ['refunds', 'shops', 'travel', 'parking', 'meals', 'badges']
const id = (name: string) => `${name}-${count}`
const nameOf = (base: string) => base.replace(/-\d+$/, '')
async function make(name: string, documents: GivenDocument[] = [{ key: 'rule', title: `Rule of ${name}`, text: `The lantern of the ${name} hangs at the door.` }], more: Partial<Parameters<BasesWorld['bases']['make']>[2]> = {}): Promise<void> {
  await w.bases.make(AREA, ADA, { id: id(name), ...RULES, title: `About ${name}`, about: `What we say about ${name}.`, labels: [label], ...more })
  if (documents.length > 0) await w.bases.change(AREA, ADA, id(name), { put: documents })
}
async function settle(): Promise<void> {
  await w.read()
  await w.indexer.round(AREA, signal)
  await w.read()
}
const known = async (name: string, question: string, document = 'rule') => expect((await w.questions.addMany(AREA, EDDIE, id(name), [{ question, right: [{ document, text: null }] }], { isTry: false })).problems).toEqual([])
const group = () => ({ label })
const measure = () => one.measurer().measureAll(AREA, signal)
const now = (by: Asker = EDDIE) => one.measurements.now(AREA, by, group())
const start = (by: Asker = EDDIE) => one.measurements.start(AREA, by, group())
const questions = (of: string, more: Parameters<typeof one.measurements.questions>[3] = {}) => one.measurements.questions(AREA, EDDIE, of, more)
const refused = async (work: Promise<unknown>) => {
  const err = await work.then(() => null, (thrown: unknown) => thrown)
  if (!(err instanceof BaseRefused)) throw err ?? new Error('It was not refused.')
  return err.code
}
const eventsOf = async (type: string) => (await w.sql`select actor_kind as kind, details::text as details from area_events where area_id = ${AREA} and type = ${type} order by number`).map(({ kind, details }: { kind: string; details: string }) => ({ kind, ...(JSON.parse(details) as Record<string, unknown>) })).filter((details: Record<string, unknown>) => String(details.group) === `#${label}`)

describe('Six bases with known questions', () => {
  beforeEach(async () => {
    for (const name of NAMES) await make(name)
    await settle()
    await known('parking', 'What about parking?')
    await known('meals', 'What do we say about meals?')
    // nothing in the description of the travel base says this, and two others are about just that
    await known('travel', 'Do refunds go to shops, or parking to meals and badges?')
  })

  test('says how often the right base was asked, and which question went elsewhere', async () => {
    expect(await now()).toEqual({ may: true, questions: 3, newest: null, complete: null })
    const open = await start()
    expect(open).toMatchObject({ state: 'open', by: 'meaning', total: 3, bases: NAMES.map(id).toSorted(), numbers: { asked: 0, right: 0, p95: null } })
    expect(one.rung()).toBe(1)
    await measure()
    const { newest, complete } = await now()
    expect([newest!.state, complete]).toEqual(['done', null])
    expect(newest!.numbers).toMatchObject({ asked: 3, right: 2, first: 2, among: 2, alone: 3, lacking: 0, p95: expect.any(Number) as never, aloneP95: expect.any(Number) as never })
    const wrong = await questions(open.id, { only: 'not_asked' })
    expect([wrong.count, wrong.questions.map(({ base, question, found }) => [nameOf(base), question, found!.asked.length, found!.asked.includes(base), found!.place, found!.alone])]).toEqual([1, [['travel', 'Do refunds go to shops, or parking to meals and badges?', 4, false, null, 1]]])
    expect([(await questions(open.id, { only: 'missed' })).count, (await questions(open.id, { limit: 1, from: 1 })).questions.length, (await questions(open.id)).count]).toEqual([1, 1, 3])
    expect(await eventsOf('bases.measured')).toEqual([{ kind: 'system', group: `#${label}`, measurement: open.id, bases: NAMES.map(id).toSorted(), questions: 3, right: 2 }])
  })

  test('a question that was asked before counts with the time that its words took then, in the group as in the right base alone', async () => {
    slowMs = 150
    try {
      for (const _ of [1, 2]) {
        const { id: open } = await start()
        await measure()
        for (const { question, found } of (await questions(open)).questions) expect([question, found!.ms >= 150, found!.aloneMs >= 150, found!.aloneMs < 300]).toEqual([question, true, true, true])
      }
    } finally {
      slowMs = 0
    }
  })

  test('the first question is asked again when what the bases say about themselves is still being read', async () => {
    one = asOneIn({ store: w.t.store, clock: w.clock, models, cardsWithinMs: 100 })
    slowMs = 150
    try {
      expect((await one.searching.search(AREA, EDDIE, group(), { question: 'What about parking?' })).chosen).toMatchObject({ by: 'all', why: 'late' })
      one = asOneIn({ store: w.t.store, clock: w.clock, models, cardsWithinMs: 100 })
      const { id: open } = await start()
      await measure()
      expect((await questions(open)).questions.map(({ found }) => [found!.lacks, found!.asked.length])).toEqual([[null, 4], [null, 4], [null, 4]])
    } finally {
      slowMs = 0
    }
  })

  test('after its description is repaired the right base is asked, and the measurement of before stays as it was', async () => {
    const first = await start()
    await measure()
    await w.bases.set(AREA, OLGA, id('travel'), { examples: ['Do refunds go to shops, or parking to meals and badges?'] })
    const second = await start()
    expect(second.id).not.toBe(first.id)
    expect((await now()).complete!.id).toBe(first.id)
    await measure()
    expect([(await now()).newest!.numbers.right, (await questions(first.id)).measurement.numbers.right]).toEqual([3, 2])
  })

  test('two people who start it at the same moment start one, and two programs ask each question once', async () => {
    const [a, b] = await Promise.all([start(EDDIE), start(OLGA)])
    expect(a.id).toBe(b.id)
    const [first, second] = [one.measurer(), asOneIn({ store: w.t.store, clock: w.clock, models })]
    await Promise.all([first.measureAll(AREA, signal), second.measurer().measureAll(AREA, signal)])
    expect((await now()).newest).toMatchObject({ id: a.id, state: 'done', total: 3, numbers: { asked: 3 } })
    // each question is asked in four bases, and once in its own alone
    expect(one.searched.length + second.searched.length).toBe(3 * 5)
    expect(await eventsOf('bases.measured')).toHaveLength(1)
  })

  test('Stop ends it, what is measured stays and says that it is not complete', async () => {
    const open = await start()
    let asked = 0
    for (const name of NAMES) one.before.set(id(name), async () => { if (++asked === 6) await one.measurements.stop(AREA, EDDIE, open.id) })
    await measure()
    const { newest, complete } = await now()
    expect([newest!.state, newest!.numbers.asked, newest!.total, complete]).toEqual(['stopped', 1, 3, null])
    // it is over, and a second Stop changes nothing
    expect((await one.measurements.stop(AREA, EDDIE, open.id)).endedAt).toEqual(newest!.endedAt)
    expect(await eventsOf('bases.measuring_stopped')).toEqual([{ kind: 'person', group: `#${label}`, measurement: open.id }])
    expect(await eventsOf('bases.measured')).toEqual([])
  })

  test('a base, a document and a label that go in the meantime do not count, and hold up nothing', async () => {
    const open = await start()
    await w.bases.remove(AREA, OLGA, id('meals'))
    await w.bases.set(AREA, OLGA, id('badges'), { labels: [] })
    // nothing answers the question about parking any more
    await w.bases.change(AREA, EDDIE, id('parking'), { put: [{ key: 'other', text: 'The gate is open at night.' }], remove: ['rule'] })
    await settle()
    await measure()
    expect((await now()).newest).toMatchObject({ id: open.id, state: 'done', total: 1, numbers: { asked: 1, right: 0 } })
  })

  test('a base that is away counts against it and is named, and the measurement goes on', async () => {
    one.before.set(id('parking'), () => { throw new Error('it is broken') })
    const open = await start()
    // alone it cannot be asked either, so that try is given back and the next one goes on from there
    await expect(measure()).rejects.toThrow('it is broken')
    expect((await now()).newest!.state).toBe('open')
    one.before.delete(id('parking'))
    one.before.set(id('refunds'), () => { throw new Error('it is broken, too') })
    w.later(10_000)
    await measure()
    const { measurement, questions: all } = await questions(open.id)
    expect([measurement.state, measurement.numbers.asked, measurement.numbers.lacking]).toEqual(['done', 3, all.filter(({ found }) => found!.lacks !== null).length])
    expect(new Set(all.flatMap(({ found }) => found!.lacks ?? []))).toEqual(new Set([`${id('refunds')}: failed`]))
  })

  test('a measurement at which every program ends is given up after five', async () => {
    const open = await start()
    for (let program = 0; program < 5; program++) {
      // it is taken, and its program is gone
      await w.sql`update knowledge_group_measurements set held_by = 'gone', held_until = ${w.clock.now()}, tries = tries + 1 where id = ${open.id}::uuid`
      w.later(1_000)
    }
    await measure()
    expect((await now()).newest).toMatchObject({ id: open.id, state: 'failed', numbers: { asked: 0 } })
    expect(one.lines).toEqual([['bases_measured', { area: AREA, group: `#${label}`, state: 'failed' }]])
    expect((await start()).id).not.toBe(open.id)
  })
})

describe('For whom it is', () => {
  test('whoever changes the documents of all bases of the group, and nobody else hears a question', async () => {
    await make('open')
    await make('board', undefined, { editors: [] })
    await settle()
    await known('open', 'Where is the lantern?')
    expect([await now(EDDIE), await now(SVEN), await now(NILS)]).toEqual(Array.from({ length: 3 }, () => ({ may: false, questions: 0, newest: null, complete: null })))
    expect([await refused(start(EDDIE)), await refused(start(SVEN)), await refused(start(NILS))]).toEqual(['not_allowed', 'not_allowed', 'not_there'])
    const { id: open } = await start(OLGA)
    for (const asker of [EDDIE, SVEN, NILS]) expect([await refused(one.measurements.questions(AREA, asker, open)), await refused(one.measurements.stop(AREA, asker, open))]).toEqual(['not_there', 'not_there'])
    expect(await refused(one.measurements.stop(AREA, ADA, Bun.randomUUIDv7()))).toBe('not_there')
    // the base that hid the questions has no label any more: those that were asked in it are still not for everybody
    await w.bases.set(AREA, OLGA, id('board'), { labels: [] })
    expect(await refused(one.measurements.questions(AREA, EDDIE, open))).toBe('not_there')
    expect((await now(EDDIE)).may).toBe(true)
  })

  test('a base in which nothing is, and a group without a known question', async () => {
    await make('open')
    await make('new', [])
    await settle()
    expect(await refused(start())).toBe('nothing_to_measure')
    await known('open', 'Where is the lantern?')
    const { id: open } = await start()
    await measure()
    expect((await questions(open)).questions.map(({ found }) => found)).toEqual([{ asked: [id('open')], place: 1, alone: 1, byAge: [], lacks: null, ms: expect.any(Number) as never, aloneMs: expect.any(Number) as never }])
  })
})

describe('With other weights of the age (KNW-9)', () => {
  const ago = (days: number): Date => new Date(w.clock.now().getTime() - days * 86_400_000)
  const MUCH = { days: 90, floor: 0.3, day: 'changed', field: null } as const
  const price = (key: string, euros: number, days: number): GivenDocument => ({ key, text: `The price of a lantern is ${euros} euros.`, changedOn: ago(days) })
  beforeEach(async () => {
    await make('news', [price('a-old', 40, 700), price('b-new', 45, 9)])
    await make('law', [{ key: 'rule', text: 'Nobody hangs a lantern over the stairs.', changedOn: ago(4_000) }])
    await settle()
    await known('news', 'What is the price of a lantern?', 'b-new')
    await known('law', 'May a lantern hang over the stairs?')
  })

  test('every question is asked again with each of them, and the numbers stand side by side', async () => {
    const open = await one.measurements.start(AREA, EDDIE, group(), [null, MUCH])
    expect([open.ages, open.numbers.byAge]).toEqual([[null, MUCH], [{ firstPart: 0, among: 0 }, { firstPart: 0, among: 0 }]])
    await measure()
    const { newest } = await now()
    // the law is far older than every price, and is still the only one that answers its question
    expect(newest!.numbers).toMatchObject({ asked: 2, firstPart: 1, among: 2, byAge: [{ firstPart: 1, among: 2 }, { firstPart: 2, among: 2 }] })
    const each = Object.fromEntries((await questions(open.id)).questions.map(({ base, found }) => [nameOf(base), [found!.place, found!.byAge]]))
    expect(each).toEqual({ news: [2, [2, 1]], law: [1, [1, 1]] })
    // what a base keeps is what "as it is" means from then on
    await w.searching.set(AREA, ADA, id('news'), { age: MUCH }, {})
    await start()
    await measure()
    expect((await now()).newest).toMatchObject({ ages: [], numbers: { firstPart: 2, byAge: [] } })
  })

  test('a model that says which bases fit is asked once for a question, however many weights are compared', async () => {
    for (const name of NAMES.slice(1)) await make(name)
    await settle()
    await one.measurements.start(AREA, EDDIE, group(), [null, MUCH])
    await measure()
    // once more for the first one, which waits in vain for what the bases say about themselves
    expect([new Set(one.chosen).size, one.chosen.length]).toEqual([2, expect.any(Number)])
    expect(one.chosen.length).toBeLessThanOrEqual(3)
    expect((await now()).newest!.numbers).toMatchObject({ asked: 2, byAge: [{ among: 2 }, { among: 2 }] })
  })
})
