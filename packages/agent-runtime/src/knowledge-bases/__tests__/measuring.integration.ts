/** Measuring a base with questions whose answer is known (KBS-5): the numbers, what happens after a change, what the owner hears, and a program that ends in the middle. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { VectorProblem } from '../../search/index.ts'
import { addKnownQuestion, giveRole, listTroubles, type SearchSettings, takeRole } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { type Asker, BaseRefused, type GivenDocument, type MeasuredQuestion, type MeasurerParts, numbersOf } from '../index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, BRITTA, EDDIE, NILS, OLGA, RULES, SVEN } from './world.ts'

let w: BasesWorld
let count = 0
let base = ''
/** What the model for the meaning does before it answers a question. */
let before: () => Promise<void> | void = () => {}
const model = madeUpVectorModel({ scale: { from: 0.3, to: 0.95, alike: 0.9 }, least: null, before: (kind) => (kind === 'question' ? before() : undefined) })
const models = madeUpModels(model)
/** Before the search of a measurement: also for a question whose vector is remembered. */
let searches: (nth: number) => Promise<void> | void = () => {}
let searched = 0
beforeAll(async () => {
  w = await basesWorld({ models })
})
afterAll(() => w.drop())
beforeEach(() => {
  base = `measured-${++count}`
  before = searches = () => {}
  searched = 0
})

const signal = new AbortController().signal
const MINUTE = 60_000
const RULES_OF_A_HOUSE = {
  refund: '# Refund\n\nA guest gets a refund for a night of the winter season within 14 days, when the room was not used.',
  parking: '# Parking\n\nA car in the garage below the house stays there for 18 euros each night, and the desk opens the gate.',
  dogs: '# Dogs\n\nDogs sleep in the rooms of the ground floor, and never in the breakfast room of the house.',
  keys: '# Keys\n\nWho loses the key of a room tells the desk at once, and pays 25 euros for a new lock.',
}
async function bring(documents: Record<string, string>, more: Partial<GivenDocument> = {}): Promise<void> {
  await w.bases.change(AREA, EDDIE, base, { put: Object.entries(documents).map(([key, text]) => ({ key, text, ...more })) })
  await settle()
}
async function settle(): Promise<void> {
  await w.read()
  await w.indexer.round(AREA, signal)
  await w.read()
}
/** "reimbursement" is found by its meaning alone, and "garage" by both. */
const ASKED = { 'When does the reimbursement come?': 'refund', 'What does the garage cost?': 'parking', 'Where do dogs sleep?': 'dogs', 'Who pays for a lost key?': 'keys' }
async function make(more: Partial<typeof RULES> = {}, asked: Record<string, string> = ASKED): Promise<void> {
  await w.bases.make(AREA, ADA, { id: base, ...RULES, ...more })
  await bring(RULES_OF_A_HOUSE)
  await ask(asked)
}
async function ask(asked: Record<string, string>): Promise<void> {
  const { problems } = await w.questions.addMany(AREA, EDDIE, base, Object.entries(asked).map(([question, document]) => ({ question, right: [{ document, text: null }] })), { isTry: false })
  expect(problems).toEqual([])
}
const search: MeasurerParts['search'] = {
  async ask(wanted) {
    await searches(++searched)
    return w.search.ask(wanted)
  },
}
const work = (more: Partial<MeasurerParts> = {}, until = signal) => w.measurer({ search, ...more }).measureAll(AREA, until)
const now = (by: Asker = EDDIE) => w.measurements.now(AREA, by, base)
const list = (number: number, only: Parameters<typeof w.measurements.questions>[4] = {}) => w.measurements.questions(AREA, EDDIE, base, number, only)
const set = (changed: Partial<SearchSettings>) => w.searching.set(AREA, EDDIE, base, changed)
async function measure(): Promise<NonNullable<Awaited<ReturnType<typeof now>>['newest']>> {
  await w.measurements.start(AREA, EDDIE, base)
  await work()
  return (await now()).newest!
}
/** The last change is so long ago that the base is measured by itself. */
async function quiet(more: Partial<MeasurerParts> = {}): Promise<void> {
  w.later(2 * MINUTE)
  await work(more)
}
const refused = async (wanted: Promise<unknown>) => {
  const err = await wanted.then(() => null, (one: unknown) => one)
  if (!(err instanceof BaseRefused)) throw err ?? new Error('It was not refused.')
  return err.code
}
const notices = async () => (await w.sql`select n.person_id as person from notices n join knowledge_measurements m on m.area_id = n.area_id and m.id::text = n.about_id where n.area_id = ${AREA} and m.base_id = ${base} order by n.person_id`).map(({ person }: { person: string }) => person)
const whyOf = ({ questions }: { questions: MeasuredQuestion[] }) => Object.fromEntries(questions.map(({ question, ways }) => [question, ways[0]?.why ?? null]))

describe('A measurement', () => {
  test('asks each question in each way, and its numbers can be counted again from the list', async () => {
    await make()
    expect(await now()).toMatchObject({ inUse: 1, newest: null, complete: null, worse: null, compared: [{ tries: { by: 'words' } }, { tries: { by: 'meaning' } }] })
    expect(await w.measurements.start(AREA, EDDIE, base)).toMatchObject({ number: 1, version: 1, state: 'open', why: 'asked', questions: 4, done: 0, total: 12, madeBy: { kind: 'person', id: 'eddie' } })
    // pressed twice, and by two people
    expect((await Promise.all([w.measurements.start(AREA, EDDIE, base), w.measurements.start(AREA, OLGA, base)])).map(({ number }) => number)).toEqual([1, 1])
    await work()
    const { newest } = await now()
    expect(newest).toMatchObject({ number: 1, state: 'done', done: 12, total: 12, before: null, lost: 0, won: 0, ways: [{ tries: null }, { tries: { by: 'words' }, settings: { by: 'words' } }, { tries: { by: 'meaning' } }] })
    expect(newest!.ways.map(({ numbers: { counted, among, first } }) => [counted, among, first])).toEqual([[4, 4, 4], [4, 3, 3], [4, 4, expect.any(Number)]])

    const { questions, count: all } = await list(1)
    expect([all, questions.length]).toEqual([4, 4])
    for (const [way, { numbers }] of newest!.ways.entries()) {
      const rows = questions.map(({ ways }) => ways[way]!)
      expect(numbersOf(rows)).toEqual(numbers)
      expect(rows.filter(({ found }) => found.some(({ is }) => is === 'right')).length).toBe(numbers.among)
    }
    const byWords = questions.find(({ question }) => question.includes('reimbursement'))!
    expect(byWords).toMatchObject({ right: [{ name: 'refund', title: 'refund' }], ways: [{ place: 1, found: [{ name: 'refund', part: 1, is: 'right' }, {}, {}, {}] }, { place: null, why: null, lacks: null }, { place: 1 }] })
  })

  test('finds what a person finds on the page, and what an agent finds', async () => {
    await make()
    await measure()
    const { questions } = await list(1)
    for (const { question, ways } of questions) {
      const { parts } = await w.searching.search(AREA, SVEN, base, { question, as: 'nobody' })
      expect(ways[0]!.found.map(({ name, part, score }) => [name, part, score])).toEqual(parts.map(({ document, number, score }) => [document.name, number, Math.round(score * 1000) / 1000]))
    }
  })

  test('does not count a question whose document is gone or says something else, and two right parts are both right', async () => {
    await make({}, { ...ASKED, 'What does the desk do?': 'keys' })
    await w.questions.add(AREA, EDDIE, base, { question: 'What does the desk do?', right: [{ document: 'parking', text: null }] })
    await w.questions.add(AREA, EDDIE, base, { question: 'How long does the refund take?', right: [{ document: 'refund', text: 'within 14 days' }] })
    await w.questions.mark(AREA, EDDIE, base, 'Is there a pool?', { document: 'dogs', version: 1, part: 1 }, 'wrong')
    expect((await measure()).ways[0]!.numbers).toMatchObject({ counted: 6, among: 6, gone: 0, notMarked: 1, wrong: 1 })
    // the desk stands in two documents, and both are right
    expect((await list(1)).questions.find(({ question }) => question.includes('desk do'))!.ways[0]!.found.filter(({ is }) => is === 'right')).toHaveLength(2)

    await w.bases.change(AREA, EDDIE, base, { remove: ['dogs'] })
    await bring({ refund: '# Refund\n\nNobody gets anything back. Ask your bank, which knows more about it than we do here.' })
    const { ways } = await measure()
    expect(ways[0]!.numbers).toMatchObject({ counted: 4, gone: 2, notMarked: 1 })
    expect(whyOf(await list(2))).toEqual({ 'Is there a pool?': 'not_marked', 'How long does the refund take?': 'text_gone', 'What does the desk do?': null, 'Who pays for a lost key?': null, 'Where do dogs sleep?': 'gone', 'What does the garage cost?': null, 'When does the reimbursement come?': null })
    expect((await list(2, { only: 'gone' })).questions.map(({ question }) => question).sort()).toEqual(['How long does the refund take?', 'Is there a pool?', 'Where do dogs sleep?'])
    // neither is lost: the search has not become worse
    expect(await now()).toMatchObject({ newest: { before: 1, lost: 0, won: 0 }, worse: null })
  })

  test('asks for a document that only some may read as somebody who may, and shows its name to whoever changes the base', async () => {
    await make({}, {})
    await bring({ salaries: '# Salaries\n\nThe desk earns 2,900 euros a month in the winter season, and 3,100 in the summer.' }, { readers: ['role:finance-head'] })
    await w.questions.add(AREA, OLGA, base, { question: 'What does the desk earn in summer?', right: [{ document: 'salaries', text: '3,100 in the summer' }] })
    await w.questions.add(AREA, OLGA, base, { question: 'What does the desk open?', right: [{ document: 'parking', text: null }] })
    await measure()
    const { questions } = await list(1)
    expect(questions.map(({ ways }) => [ways[0]!.place, ways[0]!.found.some(({ name }) => name === 'salaries')])).toEqual([[1, false], [1, true]])
  })

  test('is for whoever changes the documents alone', async () => {
    await make()
    await measure()
    const all = (by: Asker) => [() => now(by), () => w.measurements.start(AREA, by, base), () => w.measurements.stop(AREA, by, base, 1), () => w.measurements.get(AREA, by, base, 1), () => w.measurements.list(AREA, by, base), () => w.measurements.questions(AREA, by, base, 1), () => w.measurements.compare(AREA, by, base, { sort: true }), () => w.measurements.compareNoMore(AREA, by, base, 'x')]
    for (const [by, code] of [[SVEN, 'not_allowed'], [BRITTA, 'not_allowed'], [NILS, 'not_there']] as const) for (const one of all(by)) expect(await refused(one())).toBe(code)
    expect(await refused(w.measurements.get(AREA, EDDIE, base, 9))).toBe('not_there')
    // without a document, and without a question
    await w.bases.make(AREA, ADA, { id: `${base}-empty`, ...RULES })
    expect(await refused(w.measurements.start(AREA, EDDIE, `${base}-empty`))).toBe('nothing_to_measure')
  })
})

describe('Other settings beside those of the base', () => {
  test('are chosen once each, taken away, and never the same as those of the base', async () => {
    await make()
    const added = await w.measurements.compare(AREA, EDDIE, base, { meaning: 0.9, limit: 3 })
    expect(added.map(({ tries }) => tries)).toEqual([{ by: 'words' }, { by: 'meaning' }, { meaning: 0.9, limit: 3 }])
    expect(await w.measurements.compare(AREA, EDDIE, base, { limit: 3, meaning: 0.9 })).toEqual(added)
    expect(await refused(w.measurements.compare(AREA, EDDIE, base, { meaning: 0.6 }))).toBe('bad_settings')
    expect((await w.measurements.compareNoMore(AREA, EDDIE, base, added[1]!.key)).map(({ tries }) => tries)).toEqual([{ by: 'words' }, { meaning: 0.9, limit: 3 }])
    for (const least of [0.1, 0.2, 0.3, 0.4]) await w.measurements.compare(AREA, EDDIE, base, { least })
    expect(await refused(w.measurements.compare(AREA, EDDIE, base, { least: 0.5 }))).toBe('bad_settings')
    for (const { key } of (await now()).compared) await w.measurements.compareNoMore(AREA, EDDIE, base, key)
    expect((await now()).compared).toEqual([])
    expect((await measure()).ways).toHaveLength(1)
  })

  test('that are kept are measured once from then on, as those of the base', async () => {
    await make()
    await set({ by: 'words' })
    const { ways } = await measure()
    expect(ways.map(({ tries }) => tries)).toEqual([null, { by: 'meaning' }])
    expect(ways.map(({ numbers }) => numbers.among)).toEqual([3, 4])
  })

  test('with a draft pay for it once, however often they are measured', async () => {
    await make()
    let written = 0
    const drafts = { of: async () => (written++, { text: 'A guest gets a refund.', ms: 700 }), write: async () => { throw new Error('nobody asks for this') } }
    await set({ draft: true })
    await w.measurements.start(AREA, EDDIE, base)
    await work({ drafts })
    expect([written, (await now()).newest!.ways[0]!.numbers.p50! >= 700, (await now()).newest!.ways[1]!.numbers.p50! < 700]).toEqual([4, true, true])
    await w.measurements.start(AREA, EDDIE, base)
    await work({ drafts })
    expect([written, (await now()).newest!.ways[0]!.numbers.p50! >= 700]).toEqual([4, true])
  })
})

describe('After a change', () => {
  test('a base is measured by itself once it is quiet, and only when another version answers', async () => {
    await make()
    // somebody still brings documents
    await work()
    expect((await now()).newest).toBeNull()
    await quiet()
    expect((await now()).newest).toMatchObject({ number: 1, why: 'changed', state: 'done', version: 1, madeBy: { kind: 'system', id: 'measuring' } })
    await quiet()
    expect((await now()).newest!.number).toBe(1)
    await set({ meaning: 0.7 })
    await quiet()
    expect((await now()).newest).toMatchObject({ number: 2, version: 2, before: 1 })
  })

  test('with vectors that are still being made nobody measures', async () => {
    await make()
    await quiet()
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'new', text: '# New\n\nSomething that nobody has read by its meaning yet.' }] })
    await w.read()
    await quiet()
    expect((await now()).newest!.number).toBe(1)
    // somebody presses at once: what counts the meaning says that it can do better, and nobody hears that the search got worse
    const early = await measure()
    expect(early.ways.map(({ numbers: { counted, lacking } }) => [counted, lacking])).toEqual([[4, 4], [4, 0], [4, 4]])
    expect([early.state, early.lost, (await now()).worse]).toEqual(['done', 0, null])
    const found = (by?: 'words') => w.searching.search(AREA, EDDIE, base, { question: 'Something new', ...(by && { by }) })
    expect([(await found()).waiting, (await found('words')).waiting]).toEqual([1, 0])
    // of the version before, all is there
    expect((await w.searching.search(AREA, EDDIE, base, { question: 'Something new', version: 1 })).waiting).toBe(0)
    await quiet()
    expect((await now()).newest!.number).toBe(2)
    await w.indexer.round(AREA, signal)
    expect((await found()).waiting).toBe(0)
    // so it is measured by itself all the same, once
    await quiet()
    await quiet()
    expect((await now()).newest).toMatchObject({ number: 3, version: 2, why: 'changed', state: 'done', ways: [{ numbers: { counted: 4, lacking: 0 } }, {}, { numbers: { lacking: 0 } }] })
  })

  test('that makes it worse the owner hears it once, and whoever looks after the base sees it until it is better', async () => {
    await make()
    await quiet()
    // the words alone do not find "reimbursement"
    await set({ by: 'words' })
    await quiet()
    const worse = { number: 2, version: 2, lost: 1, won: 0, isOfModel: false }
    expect(await now()).toMatchObject({ newest: { ...worse, before: 1 }, worse })
    expect((await list(2, { only: 'lost' })).questions.map(({ question }) => question)).toEqual(['When does the reimbursement come?'])
    expect([(await w.bases.get(AREA, EDDIE, base)).worse, (await w.bases.get(AREA, SVEN, base)).worse, (await w.bases.list(AREA, OLGA)).find(({ id }) => id === base)!.worse]).toEqual([worse, null, worse])
    expect(await notices()).toEqual(['olga'])
    expect((await w.record()).filter(({ type, details }) => type === 'base.measured' && details.base === base).map(({ by, details: { base: _, ...details } }) => [by, details])).toEqual([
      ['system', { measurement: 1, version: 1, before: null, questions: 4, lost: 0, won: 0 }], ['system', { measurement: 2, version: 2, before: 1, questions: 4, lost: 1, won: 0 }],
    ])
    // whoever measures the same version again hears the same, and the owner gets no second email
    expect(await measure()).toMatchObject({ number: 3, before: 1, lost: 1 })
    expect([(await now()).worse, await notices()]).toEqual([{ ...worse, number: 3 }, ['olga']])
    await set({ by: 'both' })
    await quiet()
    expect(await now()).toMatchObject({ newest: { number: 4, before: 3, lost: 0, won: 1 }, worse: null })
    expect(await notices()).toEqual(['olga'])
  })

  test('that makes it worse stands under the problems of the area while nobody is its owner', async () => {
    await make({ owner: 'nobody-yet' })
    await quiet()
    await set({ by: 'words' })
    await quiet()
    const alone = async () => (await w.t.store.inArea(AREA, (tx) => listTroubles(tx, {}))).filter(({ message }) => message.includes(`"${base}"`)).map(({ message }) => message)
    expect(await alone()).toEqual([expect.stringContaining('fewer of its known questions find the right part')])
    await w.t.store.inArea(AREA, (tx) => giveRole(tx, { personId: 'olga', role: 'nobody-yet', by: 'ada', at: new Date() }))
    await set({ meaning: 0.9 })
    await quiet()
    expect(await alone()).toEqual([])
    await w.t.store.inArea(AREA, (tx) => takeRole(tx, { personId: 'olga', role: 'nobody-yet' }))
  })

  test('of a question or its marks nobody says that the search got worse', async () => {
    await make()
    await quiet()
    const { questions } = await w.questions.list(AREA, EDDIE, base, { state: 'known', words: 'reimbursement' })
    w.later(1000)
    await w.questions.set(AREA, EDDIE, base, questions[0]!.id, { right: [{ document: 'keys', text: null }] })
    await set({ by: 'words' })
    await quiet()
    expect(await now()).toMatchObject({ newest: { before: 1, lost: 0, won: 0 }, worse: null })
  })
})

describe('When something is in the way', () => {
  test('somebody stops it: what was measured stays, and says that it is not complete', async () => {
    await make()
    await w.measurements.start(AREA, EDDIE, base)
    searches = async (nth) => {
      // the second question, in its second way
      if (nth === 5) await w.measurements.stop(AREA, OLGA, base, 1)
    }
    await work()
    const { newest, complete } = await now()
    expect(newest).toMatchObject({ state: 'stopped', done: 3, total: 12, questions: 4 })
    expect([complete, newest!.ways[0]!.numbers.counted]).toEqual([null, 1])
    expect(await w.measurements.stop(AREA, OLGA, base, 1)).toMatchObject({ state: 'stopped', endedAt: newest!.endedAt })
    expect((await list(1)).questions).toHaveLength(1)
    // it is the end of this one, and not of measuring
    searches = () => {}
    expect(await measure()).toMatchObject({ number: 2, state: 'done', before: null })
  })

  test('the program ends: the next one asks the rest, and nothing twice', async () => {
    await make()
    await w.measurements.start(AREA, EDDIE, base)
    const over = new AbortController()
    searches = (nth) => {
      if (nth === 8) over.abort(new Error('the program ends'))
    }
    await expect(work({}, over.signal)).rejects.toThrow('the program ends')
    // the question at which it ended is lost, or was kept as a whole
    const { done } = (await now()).newest!
    expect([6, 9]).toContain(done)
    searches = () => {}
    searched = 0
    await work()
    expect([(await now()).newest!.state, (await now()).newest!.done, searched]).toEqual(['done', 12, 12 - done])
    // one of another program that says nothing any more is taken over after its time
    await w.measurements.start(AREA, EDDIE, base)
    await w.sql`update knowledge_measurements set held_by = 'gone', held_until = ${new Date(w.clock.now().getTime() + 60_000)}, tries = 1 where area_id = ${AREA} and base_id = ${base} and state = 'open'`
    await work()
    expect((await now()).newest).toMatchObject({ number: 2, state: 'open', done: 0 })
    w.later(MINUTE + 1)
    await work()
    expect((await now()).newest).toMatchObject({ number: 2, state: 'done', done: 12 })
  })

  test('two programs share the work of the area, and each question is asked once', async () => {
    await make()
    await w.measurements.start(AREA, EDDIE, base)
    await Promise.all([work(), work(), work()])
    const [{ rows }] = (await w.sql`select count(*)::int as rows from knowledge_measured where area_id = ${AREA} and base_id = ${base}`) as [{ rows: number }]
    expect([rows, (await now()).newest!.state]).toEqual([12, 'done'])
    // and only one of them begins what nobody has asked for
    await set({ meaning: 0.7 })
    w.later(2 * MINUTE)
    await Promise.all([work(), work(), work()])
    expect((await w.measurements.list(AREA, EDDIE, base)).map(({ number, why }) => [number, why])).toEqual([[2, 'changed'], [1, 'asked']])
  })

  test('the area is stopped: nothing is asked until it goes on', async () => {
    await make()
    await w.measurements.start(AREA, EDDIE, base)
    searches = () => void w.stopped.add(AREA)
    await work()
    expect((await now()).newest).toMatchObject({ state: 'open', done: 3 })
    await work()
    expect((await now()).newest).toMatchObject({ state: 'open', done: 3 })
    w.stopped.delete(AREA)
    searches = () => {}
    await work()
    expect((await now()).newest).toMatchObject({ state: 'done', done: 12 })
  })

  test('the model for the meaning is away: whoever asked hears it, and after a change it is measured again before anybody says that it is worse', async () => {
    await make()
    await quiet()
    await w.sql`update knowledge_questions set question = question || ' Now?', same_as = same_as || 'x' where area_id = ${AREA} and base_id = ${base}`
    await set({ meaning: 0.8 })
    before = () => {
      throw new VectorProblem('away', 'made up')
    }
    await quiet()
    // it is not over: nobody has heard anything
    expect(await now()).toMatchObject({ newest: { number: 2, state: 'open' }, worse: null })
    expect(await notices()).toEqual([])
    before = () => {}
    w.later(6 * MINUTE)
    await work()
    expect(await now()).toMatchObject({ newest: { number: 2, state: 'done', lost: 0, ways: [{ numbers: { lacking: 0, among: 4 } }, {}, {}] }, worse: null })

    // whoever asks for it gets it at once, with the number of those that lack something
    await w.sql`update knowledge_questions set question = question || ' Here?', same_as = same_as || 'x' where area_id = ${AREA} and base_id = ${base}`
    before = () => {
      throw new VectorProblem('away', 'made up')
    }
    const { state, ways, lost } = await measure()
    expect([state, ways[0]!.numbers.lacking, ways[0]!.numbers.among, lost]).toEqual(['done', 4, 3, 0])
    expect((await list(3)).questions[0]!.ways[0]!.lacks).toBe('meaning: away')
  })

  test('a question that ends each program ends the measurement, and not the program', async () => {
    await make()
    await w.measurements.start(AREA, EDDIE, base)
    const broken = { ask: async () => { throw new Error('made up') } }
    for (let i = 0; i < 5; i++) {
      await expect(work({ search: broken })).rejects.toThrow('made up')
      w.later(MINUTE)
    }
    await work({ search: broken })
    expect((await now()).newest).toMatchObject({ state: 'failed', done: 0, total: 12 })
    expect(await measure()).toMatchObject({ number: 2, state: 'done' })
  })

  test('a question that comes meanwhile waits for the next one, and a draft that no person has read is never asked', async () => {
    await make()
    await w.t.store.inArea(AREA, (tx) => addKnownQuestion(tx, base, { question: 'Written by a model?', state: 'draft', from: 'model', madeBy: { kind: 'person', id: 'eddie' } }, new Date()), 'test.draft')
    await w.measurements.start(AREA, EDDIE, base)
    w.later(1)
    searches = async (nth) => {
      if (nth === 2) await ask({ 'May I park for a week?': 'parking' })
    }
    await work()
    expect((await now()).newest).toMatchObject({ state: 'done', questions: 4, done: 12, total: 12 })
    const asked = async (number: number) => (await list(number)).questions.map(({ question }) => question).sort()
    expect(await asked(1)).toEqual(Object.keys(ASKED).sort())
    expect(await measure()).toMatchObject({ number: 2, questions: 5, done: 15, total: 15 })
    expect(await asked(2)).toEqual([...Object.keys(ASKED), 'May I park for a week?'].sort())
  })

  test('a question is deleted while it is measured, or the whole base', async () => {
    await make()
    await w.measurements.start(AREA, EDDIE, base)
    searches = async () => {
      searches = () => {}
      const { questions } = await w.questions.list(AREA, EDDIE, base, { state: 'known' })
      await w.questions.remove(AREA, EDDIE, base, questions.map(({ id }) => id))
    }
    await work()
    expect((await now()).newest).toMatchObject({ state: 'done', done: 0, total: 0, ways: [{ numbers: { counted: 0, p95: null } }, {}, {}] })
    await ask(ASKED)
    await w.measurements.start(AREA, EDDIE, base)
    searches = async () => {
      searches = () => {}
      await w.bases.remove(AREA, OLGA, base)
    }
    await work()
    const left = (await w.sql`select (select count(*) from knowledge_questions where base_id = ${base})::int + (select count(*) from knowledge_measured where base_id = ${base})::int + (select count(*) from knowledge_marks where base_id = ${base})::int as left`) as [{ left: number }]
    expect(left[0].left).toBe(0)
  })
})

test('Only the last thirty measurements are kept', async () => {
  await make({}, { 'Where do dogs sleep?': 'dogs' })
  for (const { key } of (await now()).compared) await w.measurements.compareNoMore(AREA, EDDIE, base, key)
  for (let i = 0; i < 32; i++) await measure()
  const all = await w.measurements.list(AREA, EDDIE, base, { limit: 100 })
  expect([all.length, all[0]!.number, all.at(-1)!.number]).toEqual([30, 32, 3])
  expect((await w.measurements.list(AREA, EDDIE, base, { limit: 5, before: 10 })).map(({ number, ways }) => [number, ways.length, ways[0]!.numbers.among])).toEqual([[9, 1, 1], [8, 1, 1], [7, 1, 1], [6, 1, 1], [5, 1, 1]])
}, 30_000)

describe('After another model for the meaning', () => {
  /** It finds nothing by its meaning: every question is like no text. */
  const deaf = { ...madeUpVectorModel({ name: 'deaf@1:384', least: 0.5 }), question: async () => Float32Array.from({ length: 384 }, (_, at) => (at === 383 ? 1 : 0)) }
  afterEach(() => {
    models.now = model
  })
  const worse = { number: 2, version: 1, lost: 1, won: 0, isOfModel: true }

  test('a base is measured by itself when the new one has read everything, the owner hears once that it got worse, and hears nothing when it is better again', async () => {
    await make()
    await quiet()
    expect((await now()).newest).toMatchObject({ number: 1, version: 1, before: null, isOfModel: false })
    models.now = deaf
    // the vectors of the first one still answer, so there is nothing to measure yet
    await quiet()
    expect(await now()).toMatchObject({ newest: { number: 1 }, worse: null })
    await settle()
    await quiet()
    expect(await now()).toMatchObject({ inUse: 1, newest: { number: 2, version: 1, why: 'changed', before: 1, lost: 1, won: 0, isOfModel: true }, worse })
    expect((await list(2, { only: 'lost' })).questions.map(({ question }) => question)).toEqual(['When does the reimbursement come?'])
    expect((await w.bases.get(AREA, EDDIE, base)).worse).toEqual(worse)
    expect(await notices()).toEqual(['olga'])
    await quiet()
    expect(await measure()).toMatchObject({ number: 3, before: 1, lost: 1, isOfModel: true })
    expect(await notices()).toEqual(['olga'])
    models.now = model
    await settle()
    await quiet()
    expect(await now()).toMatchObject({ newest: { number: 4, before: 3, lost: 0, won: 1, isOfModel: true }, worse: null })
    expect(await notices()).toEqual(['olga'])
    // another version is another version, whatever the model
    await set({ by: 'words' })
    await quiet()
    expect(await now()).toMatchObject({ newest: { number: 5, version: 2, before: 4, lost: 1, isOfModel: false }, worse: { isOfModel: false } })
  })

  test('whoever measures while the new one still reads gets the numbers of the one before, and it is measured again by itself', async () => {
    await make()
    await quiet()
    models.now = deaf
    expect(await measure()).toMatchObject({ number: 2, before: null, lost: 0, isOfModel: false })
    await settle()
    await quiet()
    expect((await now()).newest).toMatchObject({ number: 3, before: 2, lost: 1, isOfModel: true })
    await quiet()
    expect((await now()).newest!.number).toBe(3)
  })

  test('without any model from now on it is measured by its words, and with one again it is measured once more', async () => {
    await make()
    await quiet()
    models.now = null
    await quiet()
    expect(await now()).toMatchObject({ newest: { number: 2, before: 1, lost: 1, isOfModel: true }, worse })
    await quiet()
    expect((await now()).newest!.number).toBe(2)
    models.now = model
    await settle()
    await quiet()
    expect(await now()).toMatchObject({ newest: { number: 3, won: 1 }, worse: null })
  })

  test('nobody is its owner: it stands under the problems of the area, with what has changed', async () => {
    await make({ owner: 'nobody-here' })
    await quiet()
    models.now = deaf
    await settle()
    await quiet()
    const alone = (await w.t.store.inArea(AREA, (tx) => listTroubles(tx, {}))).filter(({ message }) => message.includes(`"${base}"`)).map(({ message }) => message)
    expect(alone).toEqual([expect.stringContaining('since another model compares the meaning, fewer of its known questions find the right part')])
  })
})
