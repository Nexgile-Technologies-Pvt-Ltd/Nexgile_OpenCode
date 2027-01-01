/** The known questions of a base (KBS-5): who may say what the right part is, what is kept of it, tables of questions, and drafts of a model. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { madeUpModels, madeUpVectorModel, ScriptedModel } from '../../testing/index.ts'
import { type Asker, BaseRefused, Drafts, type DraftsParts, type GivenDocument, MOST_QUESTIONS } from '../index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, BRITTA, EDDIE, NILS, OLGA, ROBOT, RULES, SVEN } from './world.ts'

let w: BasesWorld
let count = 0
let base = ''
const models = madeUpModels(madeUpVectorModel({ scale: { from: 0.3, to: 0.95, alike: 0.9 }, least: null }))
beforeAll(async () => {
  w = await basesWorld({ models })
})
afterAll(() => w.drop())
beforeEach(() => {
  base = `asked-${++count}`
})

const signal = new AbortController().signal
const REFUND = '# Refund\n\nA guest gets a refund for a night of the winter season within 14 days, when the room was not used.'
const PARKING = '# Parking\n\nA car in the garage below the house costs 18 euros for each night, and the desk opens the gate.'
async function bring(documents: Record<string, string>, more: Partial<GivenDocument> = {}): Promise<void> {
  await w.bases.change(AREA, EDDIE, base, { put: Object.entries(documents).map(([key, text]) => ({ key, text, ...more })) })
  await w.read()
  await w.indexer.round(AREA, signal)
  await w.read()
}
async function make(documents: Record<string, string> = { refund: REFUND, parking: PARKING }): Promise<void> {
  await w.bases.make(AREA, ADA, { id: base, ...RULES })
  if (Object.keys(documents).length > 0) await bring(documents)
}
const search = (question: string, by: Asker = EDDIE) => w.searching.search(AREA, by, base, { question })
const mark = (question: string, document: string, is: 'right' | 'wrong' | null, { by = EDDIE, version = 1, part = 1 }: { by?: Asker; version?: number; part?: number } = {}) => w.questions.mark(AREA, by, base, question, { document, version, part }, is)
const list = (state: 'known' | 'draft' = 'known', by: Asker = EDDIE) => w.questions.list(AREA, by, base, { state })
const refused = async (work: Promise<unknown>) => {
  const err = await work.then(() => null, (one: unknown) => one)
  if (!(err instanceof BaseRefused)) throw err ?? new Error('It was not refused.')
  return err.code
}
const events = async () => (await w.record()).filter(({ type, details }) => type.startsWith('base.questions') && details.base === base).map(({ type, by, details: { base: _, ...details } }) => [type.replace('base.questions_', ''), by, details])

describe('Marking a part that a search has found', () => {
  test('keeps the question with its part, and pressing twice keeps it once', async () => {
    await make()
    const found = await search('When do I get the refund?')
    expect(found).toMatchObject({ known: null, parts: [{ number: 1, document: { name: 'refund' }, is: null, words: ['refund'] }, {}] })
    const marked = await mark('When do I get the refund?', 'refund', 'right')
    expect(marked).toMatchObject({ question: 'When do I get the refund?', state: 'known', from: 'search', madeBy: { kind: 'person', id: 'eddie' }, marks: [{ name: 'refund', title: 'refund', place: 'Refund', isRight: true, isHidden: false }] })
    expect(marked!.marks[0]!.passage).toContain('within 14 days')
    // twice at once, and in other letters
    const again = await Promise.all([mark('When do I get the refund?', 'refund', 'right'), mark('  when do I get THE refund? ', 'refund', 'right')])
    expect(again.map((one) => [one!.id, one!.marks.length, one!.changedAt.getTime()])).toEqual([[marked!.id, 1, marked!.changedAt.getTime()], [marked!.id, 1, marked!.changedAt.getTime()]])
    expect((await list()).counts).toEqual({ known: 1, marked: 1, drafts: 0 })
    expect(await search('When do I get the refund?')).toMatchObject({ known: marked!.id, parts: [{ is: 'right' }, { is: null }] })
    expect(await events()).toEqual([['changed', 'eddie', { what: 'marked', questions: 1 }]])
  })

  test('can have two right parts and a wrong one, and is changed or taken back at any time', async () => {
    await make()
    const [first] = [await mark('What does a night cost?', 'parking', 'right')]
    const both = await mark('What does a night cost?', 'refund', 'right')
    expect([both!.id, both!.marks.map(({ name, isRight }) => [name, isRight])]).toEqual([first!.id, [['parking', true], ['refund', true]]])
    const changed = await mark('What does a night cost?', 'refund', 'wrong')
    expect(changed!.marks.map(({ name, isRight }) => [name, isRight])).toEqual([['parking', true], ['refund', false]])
    await mark('What does a night cost?', 'parking', null)
    expect((await list()).counts).toEqual({ known: 1, marked: 0, drafts: 0 })
    // the last mark is what the question was there for
    expect(await mark('What does a night cost?', 'refund', null)).toBeNull()
    expect((await list()).questions).toEqual([])
    expect(await mark('What does a night cost?', 'refund', null)).toBeNull()
    expect(await mark('Never asked?', 'refund', null)).toBeNull()
  })

  test('takes the text from the base, and only a part that is there', async () => {
    await make()
    expect(await refused(mark('Who pays?', 'nothing', 'right'))).toBe('not_there')
    expect(await refused(mark('Who pays?', 'refund', 'right', { part: 9 }))).toBe('not_there')
    expect(await refused(mark('Who pays?', 'refund', 'right', { version: 9 }))).toBe('not_there')
    expect([await refused(mark(' ', 'refund', 'right')), await refused(mark('??', 'refund', 'right')), await refused(mark(`${'x '.repeat(600)}`, 'refund', 'right'))]).toEqual(['bad_question', 'bad_question', 'bad_question'])
    expect((await list()).questions).toEqual([])
  })
})

describe('Who looks after them', () => {
  test('is whoever changes the documents, and for others there are none', async () => {
    await make()
    const { id } = (await mark('Who pays?', 'refund', 'right', { by: OLGA }))!
    await mark('And who else?', 'refund', 'right', { by: ROBOT })
    const all = (by: Asker) => [
      () => list('known', by), () => mark('Who pays?', 'refund', 'wrong', { by }), () => w.questions.add(AREA, by, base, { question: 'New?', right: [] }), () => w.questions.addMany(AREA, by, base, [], { isTry: true }), () => w.questions.set(AREA, by, base, id, { question: 'Other?' }),
      () => w.questions.remove(AREA, by, base, [id]), () => w.questions.remove(AREA, by, base, 'drafts'), () => w.questions.draft(AREA, by, base, 5), () => w.questions.stopDrafting(AREA, by, base),
    ]
    for (const [by, code] of [[SVEN, 'not_allowed'], [BRITTA, 'not_allowed'], [NILS, 'not_there']] as const) for (const ask of all(by)) expect(await refused(ask())).toBe(code)
    expect((await list()).questions.map(({ question, madeBy }) => [question, madeBy.kind])).toEqual([['And who else?', 'access_key'], ['Who pays?', 'person']])
    // whoever only searches hears nothing of it
    expect(await search('Who pays?', SVEN)).toMatchObject({ known: null, parts: [{ is: null }, { is: null }] })
  })

  test('sees the text of a part only when they may read the document', async () => {
    await make()
    await bring({ salaries: '# Salaries\n\nThe desk earns 2,900 euros a month since the winter season has begun.' }, { readers: ['role:finance-head'] })
    await mark('What does the desk earn?', 'salaries', 'right', { by: OLGA, version: 2 })
    const seen = async (by: Asker) => (await list('known', by)).questions[0]!.marks.map(({ name, passage, isHidden }) => [name, passage === null, isHidden])
    expect([await seen(OLGA), await seen(EDDIE), await seen(ADA)]).toEqual([[['salaries', false, false]], [['salaries', true, true]], [['salaries', true, true]]])
    // and nobody finds out what stands in it by guessing
    expect(await w.questions.addMany(AREA, EDDIE, base, [{ question: 'What?', right: [{ document: 'salaries', text: 'The desk earns 2,900 euros a month' }] }], { isTry: true })).toEqual({ added: 0, problems: [{ at: 0, why: 'no_text', document: 'salaries' }] })
    expect(await w.questions.addMany(AREA, OLGA, base, [{ question: 'What?', right: [{ document: 'salaries', text: 'The desk earns 2,900 euros a month' }] }], { isTry: true })).toEqual({ added: 1, problems: [] })
  })
})

describe('Questions that somebody writes, or brings in a table', () => {
  test('name the document by its name or its title, and the text by a piece of it', async () => {
    await make({ parking: PARKING })
    await bring({ refund: REFUND }, { title: 'The rules for refunds' })
    const added = await w.questions.add(AREA, EDDIE, base, { question: 'How long does the refund take?', right: [{ document: 'The rules for refunds', text: 'within 14 days' }, { document: 'parking', text: null }] })
    expect(added).toMatchObject({ from: 'hand', marks: [{ name: 'refund', title: 'The rules for refunds', isRight: true }, { name: 'parking', passage: null, isHidden: false }] })
    expect(added.marks[0]!.passage).toContain('winter season')
    expect(await refused(w.questions.add(AREA, EDDIE, base, { question: 'Who?', right: [{ document: 'gone', text: null }] }))).toBe('bad_place')
    expect(await refused(w.questions.add(AREA, EDDIE, base, { question: 'Who?', right: [{ document: 'refund', text: 'something else that nobody has written' }] }))).toBe('bad_place')
    expect((await list()).count).toBe(1)
  })

  test('come all but those with a mistake, and a try keeps nothing', async () => {
    await make()
    const table = [
      { question: 'One?', right: [{ document: 'refund', text: null }] }, { question: '', right: [] }, { question: 'Two?', right: [{ document: 'nowhere', text: null }] },
      { question: 'Three?', right: [{ document: 'parking', text: 'the desk opens the gate' }] }, { question: 'ONE?', right: [{ document: 'parking', text: null }] }, { question: 'x '.repeat(600), right: [] }, { question: 'No answer yet?', right: [] },
    ]
    const problems = [{ at: 1, why: 'no_question', document: null }, { at: 2, why: 'no_document', document: 'nowhere' }, { at: 5, why: 'too_long', document: null }]
    expect(await w.questions.addMany(AREA, EDDIE, base, table, { isTry: true })).toEqual({ added: 3, problems } as never)
    expect([(await list()).count, await events()]).toEqual([0, []])
    expect(await w.questions.addMany(AREA, EDDIE, base, table, { isTry: false })).toEqual({ added: 3, problems } as never)
    const { questions, counts } = await list()
    expect(counts).toEqual({ known: 3, marked: 2, drafts: 0 })
    expect(questions.find(({ question }) => question === 'One?')!.marks.map(({ name }) => name)).toEqual(['refund', 'parking'])
    // the same table once more changes nothing
    const before = questions.map(({ id, changedAt }) => [id, changedAt])
    await w.questions.addMany(AREA, EDDIE, base, table, { isTry: false })
    expect((await list()).questions.map(({ id, changedAt }) => [id, changedAt])).toEqual(before)
    expect(await events()).toEqual([['changed', 'eddie', { what: 'imported', questions: 3 }], ['changed', 'eddie', { what: 'imported', questions: 3 }]])
  })

  test(`are at most ${MOST_QUESTIONS}, and a thousand come in a few seconds`, async () => {
    await make()
    const begun = performance.now()
    const many = Array.from({ length: MOST_QUESTIONS + 5 }, (_, i) => ({ question: `Question number ${i}?`, right: [{ document: i % 2 ? 'refund' : 'parking', text: null }] }))
    const { added, problems } = await w.questions.addMany(AREA, EDDIE, base, many, { isTry: false })
    expect([added, problems.length, problems[0]]).toEqual([MOST_QUESTIONS, 5, { at: MOST_QUESTIONS, why: 'too_many', document: null }])
    expect(performance.now() - begun).toBeLessThan(20_000)
    expect(await refused(mark('One more?', 'refund', 'right'))).toBe('too_many_questions')
    // one that is there already can still get a mark
    expect((await mark('question number 0?', 'refund', 'right'))!.marks).toHaveLength(2)
    const page = await w.questions.list(AREA, EDDIE, base, { state: 'known', words: 'number 99', limit: 5 })
    expect([page.count, page.questions.map(({ question }) => question)]).toEqual([11, ['Question number 999?', 'Question number 998?', 'Question number 997?', 'Question number 996?', 'Question number 995?']])
    expect((await w.questions.list(AREA, EDDIE, base, { state: 'known', words: 'number 99', limit: 50, after: page.questions.at(-1)!.id })).questions).toHaveLength(6)
    // the title of a marked document finds it too, and a sign of the pattern is only a sign
    expect([(await w.questions.list(AREA, EDDIE, base, { state: 'known', words: 'PARK' })).count, (await w.questions.list(AREA, EDDIE, base, { state: 'known', words: '%' })).count]).toEqual([500, 0])
  }, 60_000)

  test('get other words and other places, and never become a question that is there already', async () => {
    await make()
    const [a, b] = [(await mark('First?', 'refund', 'right'))!, (await mark('Second?', 'parking', 'wrong'))!]
    expect(await refused(w.questions.set(AREA, EDDIE, base, a.id, { question: 'SECOND?' }))).toBe('exists')
    expect(await refused(w.questions.set(AREA, EDDIE, base, Bun.randomUUIDv7(), { question: 'Third?' }))).toBe('not_there')
    expect(await w.questions.set(AREA, EDDIE, base, b.id, { question: 'Third?', right: [{ document: 'refund', text: '14 days' }] })).toMatchObject({ id: b.id, question: 'Third?', marks: [{ name: 'refund', isRight: true }, { name: 'parking', isRight: false }] })
    expect(await w.questions.set(AREA, EDDIE, base, a.id, {})).toMatchObject({ question: 'First?', changedAt: a.changedAt })
    // of two who have read the same words, the second one hears that they are not there any more, and nothing of the first one is lost
    const other = await w.questions.set(AREA, EDDIE, base, a.id, { question: 'First, in other words?', seen: a.changedAt })
    expect(await refused(w.questions.set(AREA, EDDIE, base, a.id, { question: 'First, in mine?', right: [], seen: a.changedAt }))).toBe('changed')
    expect(await refused(w.questions.set(AREA, EDDIE, base, a.id, { isGood: true, seen: a.changedAt }))).toBe('changed')
    // the same request once more, because its answer got lost, is done already
    const lost = { question: 'First, in newer words?', right: [{ document: 'refund', text: '14 days' }], seen: other.changedAt }
    const once = await w.questions.set(AREA, EDDIE, base, a.id, lost)
    const written = (await w.record()).length
    expect([await w.questions.set(AREA, EDDIE, base, a.id, lost), (await w.record()).length]).toEqual([once, written])
    expect(await refused(w.questions.set(AREA, EDDIE, base, a.id, { ...lost, right: [] }))).toBe('changed')
    expect(await refused(w.questions.set(AREA, EDDIE, base, a.id, { ...lost, question: 'First, in mine?' }))).toBe('changed')
    expect(await w.questions.set(AREA, EDDIE, base, a.id, { question: 'First?', seen: once.changedAt })).toMatchObject({ question: 'First?' })
    expect(await w.questions.remove(AREA, EDDIE, base, [a.id, Bun.randomUUIDv7()])).toBe(1)
    expect((await list()).questions.map(({ question }) => question)).toEqual(['Third?'])
  })

  test('lose their mark with a document that is deleted for ever, and keep it with one that is taken out', async () => {
    await make()
    await mark('First?', 'refund', 'right')
    await mark('Second?', 'parking', 'right')
    await w.bases.change(AREA, EDDIE, base, { remove: ['parking'] })
    await w.read()
    await w.bases.erase(AREA, OLGA, base, 'refund')
    expect((await list()).questions.map(({ question, marks }) => [question, marks.map(({ name, passage }) => [name, passage !== null])])).toEqual([['Second?', [['parking', true]]], ['First?', []]])
    const [{ left }] = (await w.sql`select count(*)::int as left from knowledge_marks where area_id = ${AREA} and base_id = ${base} and name = 'refund'`) as [{ left: number }]
    expect(left).toBe(0)
  })
})

describe('Questions that a model drafts', () => {
  const written = (said: string[]) => {
    const model = new ScriptedModel(({ messages }) => {
      said.push((messages[0] as { text: string }).text)
      return said.length % 3 === 0 ? 'NONE' : `What about number ${said.length}?`
    })
    return { model, drafts: draftsWith(model) }
  }
  const draftsWith = (model: ScriptedModel, more: Partial<DraftsParts> = {}) => new Drafts({ store: w.t.store, clock: w.clock, models: model, roleOf: () => 'main', labelsOf: async () => ['eu'], allowed: async (_area, text) => text, ...more })
  const LONG = (name: string) => `# ${name}\n\nThe rule for ${name} says what a guest gets, what the desk does, and until when somebody has to say so.`

  test('come from many documents, count for nothing before a person has said that they are good, and are stopped at any time', async () => {
    await make(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`rule-${i}`, LONG(`rule ${i}`)])))
    const said: string[] = []
    const { drafts } = written(said)
    expect(await w.questions.draft(AREA, EDDIE, base, 6)).toMatchObject({ wanted: 6, written: 0, endedAt: null })
    // pressed twice: the first one goes on
    expect(await w.questions.draft(AREA, OLGA, base, 50)).toMatchObject({ wanted: 6, madeBy: { id: 'eddie' } })
    await w.measurer({ drafts }).draftAll(AREA, signal)
    const { counts, drafting, questions } = await list('draft')
    expect([counts, drafting!.written, drafting!.why, drafting!.endedAt !== null, said.length]).toEqual([{ known: 0, marked: 0, drafts: 6 }, 6, null, true, 8])
    // each of another document, and the part that the model has seen is the right one
    expect(new Set(questions.flatMap(({ marks }) => marks.map(({ name }) => name))).size).toBe(6)
    expect(questions.every(({ from, marks }) => from === 'model' && marks[0]!.isRight && marks[0]!.passage!.includes('says what a guest gets'))).toBe(true)
    // nobody measures them
    expect(await refused(w.measurements.start(AREA, EDDIE, base))).toBe('nothing_to_measure')

    const [one, two] = questions
    expect(await w.questions.set(AREA, EDDIE, base, one!.id, { isGood: true, question: 'In better words?' })).toMatchObject({ state: 'known', question: 'In better words?', from: 'model' })
    expect(await mark(two!.question, two!.marks[0]!.name, 'right')).toMatchObject({ id: two!.id, state: 'known' })
    expect(await w.questions.remove(AREA, EDDIE, base, 'drafts')).toBe(4)
    expect((await list()).counts).toEqual({ known: 2, marked: 2, drafts: 0 })
    expect((await events()).map(([type, by, details]) => [type, by, (details as { what?: string }).what])).toEqual([['drafted', 'eddie', undefined], ['changed', 'eddie', 'approved'], ['changed', 'eddie', 'approved'], ['changed', 'eddie', 'removed']])
  })

  test('are never asked of a text that not everybody may read, and nothing goes to a model that the rules do not allow', async () => {
    await make({ open: LONG('the open one') })
    await bring({ secret: LONG('the secret one') }, { readers: ['role:finance-head'] })
    const said: string[] = []
    const asked: string[] = []
    const model = new ScriptedModel(({ messages }) => (said.push((messages[0] as { text: string }).text), 'What does the guest get?'))
    await w.questions.draft(AREA, OLGA, base, 5)
    await w.measurer({ drafts: draftsWith(model, { allowed: async (_area, text) => (asked.push(text), null) }) }).draftAll(AREA, signal)
    expect([said, asked.length, asked.join().includes('secret')]).toEqual([[], 1, false])
    expect((await list('draft')).drafting).toMatchObject({ written: 0, why: 'no_text' })
    await w.questions.draft(AREA, OLGA, base, 5)
    await w.measurer({ drafts: draftsWith(model) }).draftAll(AREA, signal)
    expect([said.length, said.join().includes('secret')]).toEqual([1, false])
    expect((await list('draft')).drafting).toMatchObject({ written: 1, why: 'no_text' })
  })

  test('go on after a text about which the model says nothing, or that its vendor does not take', async () => {
    await make(Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`rule-${i}`, LONG(`rule ${i}`)])))
    let times = 0
    const model = new ScriptedModel(() => (++times === 1 ? '' : times === 2 ? { fails: 'filtered' } : `What is there, number ${times}?`))
    await w.questions.draft(AREA, EDDIE, base, 3)
    await w.measurer({ drafts: draftsWith(model) }).draftAll(AREA, signal)
    expect((await list('draft')).drafting).toMatchObject({ written: 3, why: null })
  })

  test('end with the reason when there is no model, no price, no money or no answer, and what is written stays', async () => {
    await make(Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`rule-${i}`, LONG(`rule ${i}`)])))
    const why = async (drafts?: Drafts) => {
      await w.questions.draft(AREA, EDDIE, base, 3)
      await w.measurer({ ...(drafts && { drafts }) }).draftAll(AREA, signal)
      return (await list('draft')).drafting!.why
    }
    expect(await why()).toBe('no_model')
    expect(await why(draftsWith(new ScriptedModel(['x']), { roleOf: () => null }))).toBe('no_model')
    expect(await why(draftsWith(new ScriptedModel(['x'], { prices: null })))).toBe('no_price')
    let times = 0
    expect(await why(draftsWith(new ScriptedModel(() => (++times === 1 ? 'What is there first?' : { fails: 'server_error' }))))).toBe('away')
    expect((await list('draft')).counts.drafts).toBe(1)
    await w.searching.set(AREA, EDDIE, base, { draftUsd: 0.000_001 })
    expect(await why(draftsWith(new ScriptedModel(['x'])))).toBe('no_money')
    // whoever presses Stop hears it at once, and what the model writes afterwards is not kept
    await w.searching.set(AREA, EDDIE, base, { draftUsd: 1 })
    let isStopped = false
    const slow = new ScriptedModel(async () => {
      if (!isStopped) await w.questions.stopDrafting(AREA, EDDIE, base)
      isStopped = true
      return 'Too late?'
    })
    expect(await why(draftsWith(slow))).toBe('stopped')
    expect((await list('draft')).questions.map(({ question }) => question)).toEqual(['What is there first?'])
  })

  test('go on after a program that has ended, and not twice in two of them', async () => {
    await make(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`rule-${i}`, LONG(`rule ${i}`)])))
    const said: string[] = []
    const { drafts } = written(said)
    await w.questions.draft(AREA, EDDIE, base, 5)
    const [a, b] = [w.measurer({ drafts, heldMs: 200 }), w.measurer({ drafts, heldMs: 200 })]
    await Promise.all([a.draftAll(AREA, signal), b.draftAll(AREA, signal)])
    // whoever came second had nothing to do
    if ((await list('draft')).drafting!.endedAt === null) await b.draftAll(AREA, signal)
    const { drafting, counts } = await list('draft')
    expect([drafting!.written, counts.drafts]).toEqual([5, 5])
  })
})
