/**
 * Testing a search and measuring it, in the whole program (KBS-5, #1998): people say what is right, bring their questions as a table, hear how many
 * find their answer, and look at what a run has found. Behind the switch `knowledge`, like the bases.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readPastFile } from '@nexgile/agent-spec/make-tests'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { getRun } from '@nexgile/agent-runtime/store'
import { type HandbookOptions, handbookFiles, madeUpModels, madeUpVectorModel } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const BASES = `${AREA}/knowledge-bases`

let t: TestInstallation
let program: Program | null = null
/** Olga owns the bases and starts runs, Eddie looks after the questions, Sven only searches, Lena leads the houses, Ada is the administrator, and Nora works in another area. */
let people: Record<'olga' | 'eddie' | 'sven' | 'lena' | 'ada' | 'nora', TestCaller>
beforeAll(async () => {
  t = await createInstallation()
  await startWith(['knowledge'])
})
afterAll(() => t.drop())

/** One program at a time: the library of the engine allows one in a process. */
async function startWith(features: Array<'knowledge'>): Promise<Program> {
  await program?.stop()
  const settings = t.settings()
  program = await t.start({ search: { models: madeUpModels(madeUpVectorModel()) } }, { ...settings, areas: settings.areas.map((area) => ({ ...area, features })) })
  people ??= {
    olga: await addPerson(program, 'Olga', { finance: ['operator', 'finance-head'] }), eddie: await addPerson(program, 'Eddie', { finance: ['editors'] }), sven: await addPerson(program, 'Sven', { finance: ['clerk'] }),
    lena: await addPerson(program, 'Lena', { finance: ['clerk', 'head-of-houses'] }), ada: await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] }), nora: await addPerson(program, 'Nora', { sales: ['administrator', 'operator'] }),
  }
  return program
}
type Who = keyof typeof people
const as = (who: Who, method: string, path: string, body?: unknown) => call(program!, people[who], method, path, body)
async function good(answer: ReturnType<typeof call>, status = 200): Promise<any> {
  const { status: is, body } = await answer
  expect([is, body.error]).toEqual([status, undefined])
  return body
}
const reasonOf = ({ status, body: { error } }: Awaited<ReturnType<typeof call>>) => [status, error.reason ?? error.code]

let count = 0
/** `texts`: by the names of the documents, each a text or one that only these roles may read. */
async function newBase(texts: Record<string, string | { text: string; readers?: string[]; changedOn?: string }> = {}): Promise<string> {
  const id = `known-${++count}`
  await good(as('ada', 'POST', BASES, { id, title: 'Refund rules', owner: 'finance-head', editors: ['editors'], searchers: ['clerk'], agents: ['*'] }), 201)
  await change(id, texts)
  if (Object.keys(texts).length > 0) await ready(id)
  return id
}
async function change(id: string, texts: Record<string, string | { text: string; readers?: string[]; changedOn?: string }>, remove: string[] = []): Promise<void> {
  const put = Object.entries(texts).map(([name, given]) => ({ name, ...(typeof given === 'string' ? { text: given } : given) }))
  if (put.length + remove.length > 0) await good(as('olga', 'POST', `${BASES}/${id}/changes`, { put, remove }), 201)
}
/** All vectors of its documents are there: until then a search finds more with each of them, and two that follow each other can differ. */
const ready = (id: string): Promise<void> =>
  until('the vectors are there', async () => {
    const { version, waiting, withoutMeaning } = await good(as('olga', 'POST', `${BASES}/${id}/search`, { question: 'Is it there?' }))
    return version > 0 && waiting === 0 && withoutMeaning === null
  })
const RULES = { limits: '# Limits\n\nThe refund is 80 euros for a night.', times: '# Times\n\nThe money comes after 14 days.', people: '# People\n\nAsk Mia when a letter is missing.' }

async function measured(id: string): Promise<any> {
  const { number } = await good(as('eddie', 'POST', `${BASES}/${id}/measurements`, {}), 201)
  return over(id, number)
}
async function over(id: string, number: number): Promise<any> {
  let one: any
  await until('it is measured', async () => ({ measurement: one } = await good(as('eddie', 'GET', `${BASES}/${id}/measurements/${number}`))).measurement.state !== 'open')
  return one
}
const isOver = ({ endedAt, isSettled }: any): boolean => endedAt !== null && isSettled
const table = (text: string) => new Blob([text], { type: 'text/csv' })

describe('with the switch on', () => {
  test('a search says which words were met, somebody marks what is right, and the measurement counts it', async () => {
    const base = await newBase(RULES)
    const search = `${BASES}/${base}/search`
    const found = await good(as('eddie', 'POST', search, { question: 'What is the refund for a night?', tries: { by: 'words' } }))
    expect(found).toMatchObject({ version: 1, isHeld: false, mayNot: false, known: null })
    expect(found.parts[0]).toMatchObject({ number: 1, words: ['refund', 'night'], is: null, document: { name: 'limits', version: 1, at: expect.stringMatching(/^2\d{3}-/) } })

    const seen = { document: 'limits', version: 1, part: 1 }
    const mark = (body: object, who: Who = 'eddie') => as(who, 'PUT', `${BASES}/${base}/questions/mark`, { question: 'What is the refund for a night?', ...seen, ...body })
    expect((await good(mark({ is: 'right' }))).question).toMatchObject({ state: 'known', from: 'search', by: { name: 'Eddie' }, marks: [{ name: 'limits', title: 'limits', text: 'The refund is 80 euros for a night.', isRight: true, isHidden: false }] })
    // the same question in other letters is the same one
    await ready(base)
    const same = await good(as('eddie', 'POST', search, { question: 'what is the  REFUND for a night?' }))
    expect([same.known, same.parts[0].is, same.parts.slice(1).every(({ is }: any) => is === null)]).toEqual([expect.any(String), 'right', true])
    // whoever only searches does not hear of it, and marks nothing
    const his = await good(as('sven', 'POST', search, { question: 'What is the refund for a night?' }))
    expect([his.known, his.parts.length > 0, his.parts.every(({ is }: any) => is === null)]).toEqual([null, true, true])
    expect((await mark({ is: 'wrong' }, 'sven')).status).toBe(403)

    expect(await measured(base)).toMatchObject({ number: 1, version: 1, why: 'asked', state: 'done', by: { name: 'Eddie' }, questions: 1, total: 3, done: 3, ways: [{ tries: null, numbers: { counted: 1, among: 1, first: 1, gone: 0, notMarked: 0, wrong: 0 } }, { tries: { by: 'words' }, numbers: { among: 1 } }, { tries: { by: 'meaning' } }] })
    // taken back, nothing is left of a question that was there for the mark alone
    expect((await good(mark({ is: null }))).question).toBeNull()
    expect(await good(as('eddie', 'GET', `${BASES}/${base}/questions`))).toMatchObject({ questions: [], count: 0, counts: { known: 0, marked: 0, drafts: 0, most: 1_000 }, drafting: null, next: null })
    expect(reasonOf(await as('eddie', 'POST', `${BASES}/${base}/measurements`, {}))).toEqual([409, 'nothing_to_measure'])
  })

  test('a part that is not there cannot be marked, and a mark for an old version says that the text is another one now', async () => {
    const base = await newBase(RULES)
    const mark = (body: object) => as('eddie', 'PUT', `${BASES}/${base}/questions/mark`, { question: 'How much?', document: 'limits', version: 1, part: 1, is: 'right', ...body })
    expect((await mark({ part: 2 })).status).toBe(404)
    expect((await mark({ document: 'nothing' })).status).toBe(404)
    expect((await mark({ version: 9 })).status).toBe(404)
    for (const body of [{ part: 0 }, { part: 2 ** 40 }, { is: 'perhaps' }, { question: ' ' }, { question: 'x'.repeat(4_001) }, { more: 1 }]) expect({ body, status: (await mark(body)).status }).toEqual({ body, status: 400 })
    expect(await good(as('eddie', 'GET', `${BASES}/${base}/questions`))).toMatchObject({ count: 0 })
  })

  test('a table is tried first, comes with its good rows, goes out again as it was, and the numbers of a measurement are those of its own table', async () => {
    const base = await newBase(RULES)
    const file = `${BASES}/${base}/questions/file`
    const text = 'question,document,text,right or wrong\nWhat is the refund for a night?,limits,The refund is 80 euros for a night.,right\nWhen does the money come?,times,,\nWhen does the money come?,limits,The refund is 80 euros for a night.,wrong\nWho is asked?,nobody,,right\nWhom do I ask?,people,Ask Tom.,right\nWhat now?,,,\n,limits,,\n'
    const problems = [{ line: 5, why: 'no_document', document: 'nobody' }, { line: 6, why: 'no_text', document: 'people' }, { line: 8, why: 'no_question', document: null }]
    expect(await good(as('eddie', 'POST', `${file}?try=true`, table(text)))).toEqual({ questions: 3, rows: 7, problems, isKept: false })
    expect(await good(as('eddie', 'GET', `${BASES}/${base}/questions`))).toMatchObject({ count: 0 })
    expect(await good(as('eddie', 'POST', file, table(text)))).toEqual({ questions: 3, rows: 7, problems, isKept: true })
    const { questions, counts } = await good(as('sven', 'GET', `${BASES}/${base}/questions`).then((answer) => (expect(answer.status).toBe(403), as('eddie', 'GET', `${BASES}/${base}/questions`))))
    expect([questions.length, counts]).toEqual([3, { known: 3, marked: 2, drafts: 0, most: 1_000 }])

    const out = await as('eddie', 'GET', `${file}?language=de`)
    expect([out.status, out.headers.get('content-type'), out.headers.get('content-disposition')]).toEqual([200, 'application/octet-stream', expect.stringContaining(`"finance-${base}-questions.csv"`)])
    const other = await newBase(RULES)
    expect(await good(as('eddie', 'POST', `${BASES}/${other}/questions/file`, table(out.body as string)))).toMatchObject({ questions: 3, rows: 4, problems: [] })
    // as a spreadsheet of France takes it, and it comes in again just the same
    const paris = await as('eddie', 'GET', `${file}?language=en&separator=semicolon`)
    expect(String(paris.body)).toMatch(/^\ufeff?\w[^,\n]*;/)
    expect(await good(as('eddie', 'POST', `${BASES}/${await newBase(RULES)}/questions/file`, table(paris.body as string)))).toMatchObject({ questions: 3, rows: 4, problems: [] })
    expect((await as('eddie', 'GET', `${file}?separator=tab`)).status).toBe(400)

    const measurement = await measured(base)
    expect(measurement).toMatchObject({ state: 'done', questions: 3, ways: [{ numbers: { counted: 2, notMarked: 1, gone: 0 } }, {}, {}] })
    const saved = await as('eddie', 'GET', `${BASES}/${base}/measurements/${measurement.number}/file`)
    const read = readPastFile(new TextEncoder().encode(saved.body as string))
    if (read.file === null) throw new Error(read.message)
    const rows = read.file.rows.map(({ cells }) => Object.fromEntries(read.file!.columns.map((name, at) => [name, cells[at]])))
    expect(rows).toHaveLength(9)
    for (const [at, { tries, numbers }] of measurement.ways.entries()) {
      const own = rows.filter((row) => row.Settings === (tries === null ? 'as the knowledge base' : `by=${tries.by}`) && row.Counts === 'yes')
      const counted = { counted: own.length, among: own.filter((row) => row['Among the first 5'] === 'yes').length, first: own.filter((row) => row['Place of the right part'] === '1').length, wrong: own.filter((row) => Number(row['Place of a wrong part'] || 9) <= 5).length }
      expect({ at, ...counted }).toEqual({ at, counted: numbers.counted, among: numbers.among, first: numbers.first, wrong: numbers.wrong })
    }
    for (const [text, reason] of [['name,answer\na,b\n', 'bad_table'], ['question\n', 'bad_table']] as const) expect(reasonOf(await as('eddie', 'POST', file, table(text)))).toEqual([400, reason])
    expect((await as('sven', 'POST', file, table('nothing'))).status).toBe(403)
  })

  test('a question is changed and deleted, two with the same words cannot be, and a wish for drafts ends with the reason', async () => {
    const base = await newBase({ ...RULES, long: 'Whoever is away for more than eight hours gets a refund for each meal that they have paid themselves. '.repeat(3) })
    const questions = `${BASES}/${base}/questions`
    const first = await good(as('eddie', 'POST', questions, { question: 'How much?', right: [{ document: 'limits' }] }), 201)
    const second = await good(as('eddie', 'POST', questions, { question: 'When?', right: [{ document: 'times', text: 'after 14 days' }] }), 201)
    expect(second.marks).toMatchObject([{ name: 'times', text: 'The money comes after 14 days.' }])
    expect(reasonOf(await as('eddie', 'PATCH', `${questions}/${first.id}`, { question: ' WHEN? ' }))).toEqual([409, 'exists'])
    expect(await good(as('eddie', 'PATCH', `${questions}/${first.id}`, { question: 'How much is a night?', right: [] }))).toMatchObject({ question: 'How much is a night?', marks: [] })
    expect((await as('eddie', 'PATCH', `${questions}/${first.id}`, {})).status).toBe(400)
    expect((await as('eddie', 'PATCH', `${questions}/${crypto.randomUUID()}`, { question: 'x y' })).status).toBe(404)
    expect((await good(as('eddie', 'GET', `${questions}?search=night`))).questions).toMatchObject([{ id: first.id }])
    // no model writes here, so the wish ends with the reason
    await good(as('eddie', 'POST', `${questions}/drafting`, { count: 5 }))
    await until('it has ended', async () => (await good(as('eddie', 'GET', questions))).drafting.endedAt !== null)
    expect((await good(as('eddie', 'GET', questions))).drafting).toMatchObject({ wanted: 5, written: 0, by: { name: 'Eddie' }, why: 'no_model' })
    expect(await good(as('eddie', 'POST', `${questions}/remove`, { drafts: true }))).toEqual({ removed: 0 })
    expect((await as('eddie', 'POST', `${questions}/remove`, { questions: [] })).status).toBe(400)
    expect((await as('sven', 'POST', `${questions}/remove`, { questions: [first.id] })).status).toBe(403)
    expect(await good(as('eddie', 'POST', `${questions}/remove`, { questions: [first.id, second.id, crypto.randomUUID()] }))).toEqual({ removed: 2 })
  })

  test('other settings are measured beside those of the base, and nothing changes for an agent', async () => {
    const base = await newBase(RULES)
    const now = `${BASES}/${base}/measured`
    expect(await good(as('eddie', 'GET', now))).toMatchObject({ inUse: 1, newest: null, complete: null, worse: null, most: 6, compared: [{ tries: { by: 'words' } }, { tries: { by: 'meaning' } }] })
    const { compared } = await good(as('eddie', 'PUT', `${now}/compared`, { limit: 8, meaning: 0.7 }))
    expect(compared).toHaveLength(3)
    // the same again is no second one
    expect((await good(as('eddie', 'PUT', `${now}/compared`, { meaning: 0.7, limit: 8 }))).compared).toEqual(compared)
    for (const body of [{}, { length: 300 }, { draftUsd: '1' }, { limit: 0 }, { by: 'smell' }, { least: 1 }]) expect({ body, status: (await as('eddie', 'PUT', `${now}/compared`, body)).status }).toEqual({ body, status: 400 })
    expect((await as('sven', 'PUT', `${now}/compared`, { limit: 3 })).status).toBe(403)
    await good(as('eddie', 'POST', `${BASES}/${base}/questions`, { question: 'How much for a night?', right: [{ document: 'limits' }] }), 201)
    const { ways } = await measured(base)
    expect(ways.map(({ tries }: any) => tries)).toEqual([null, ...compared.map(({ tries }: any) => tries)])
    expect(ways.at(-1).settings).toMatchObject({ by: 'both', limit: 8, meaning: 0.7 })
    expect((await good(as('eddie', 'GET', `${BASES}/${base}/settings`))).settings.limit).toBe(5)
    expect((await good(as('eddie', 'DELETE', `${now}/compared/${compared[0].key}`))).compared).toEqual(compared.slice(1))
    expect(await good(as('eddie', 'GET', now))).toMatchObject({ newest: { number: 1, state: 'done' }, complete: null })
    // others in the same request: it says no to both, or measures both
    const both = `${now.replace('/measured', '')}/measurements`
    expect((await as('eddie', 'POST', both, { compare: { limit: 0 } })).status).toBe(400)
    expect((await good(as('eddie', 'GET', now))).compared).toHaveLength(2)
    const { ways: more } = await good(as('eddie', 'POST', both, { compare: { alike: 'once' } }), 201)
    expect(more.map(({ tries }: any) => tries)).toEqual([null, ...compared.slice(1).map(({ tries }: any) => tries), { alike: 'once' }])
  })

  test('two measurements beside each other are one, somebody stops it, and what is not there is not found', async () => {
    const base = await newBase(RULES)
    const measurements = `${BASES}/${base}/measurements`
    await good(as('eddie', 'POST', `${BASES}/${base}/questions`, { question: 'How much for a night?', right: [{ document: 'limits' }] }), 201)
    const both = await Promise.all([1, 2, 3, 4].map(() => good(as('eddie', 'POST', measurements, {}), 201)))
    expect(new Set(both.map(({ number }) => number)).size).toBe(1)
    // one that is over stays as it is
    const { state } = await over(base, 1)
    expect((await good(as('eddie', 'POST', `${measurements}/1/stop`))).state).toBe(state)
    expect((await good(as('eddie', 'GET', measurements))).measurements.map(({ number }: any) => number)).toEqual([1])
    for (const path of ['/2', '/2/file']) expect((await as('eddie', 'GET', `${measurements}${path}`)).status).toBe(404)
    expect((await as('eddie', 'GET', `${measurements}/0`)).status).toBe(400)
    expect((await as('eddie', 'GET', `${measurements}/1?only=nothing`)).status).toBe(400)
    for (const path of ['', '/1', '/1/file']) expect((await as('sven', 'GET', `${measurements}${path}`)).status).toBe(403)
  })

  test('after a change it is measured again, and whoever opens the base sees what was lost', async () => {
    const base = await newBase(RULES)
    await good(as('eddie', 'PATCH', `${BASES}/${base}/settings`, { by: 'words' }))
    await good(as('eddie', 'POST', `${BASES}/${base}/questions`, { question: 'When does the money come?', right: [{ document: 'times', text: null }] }), 201)
    await measured(base)
    // six others with the same words stand before it now
    await change(base, Object.fromEntries(Array.from({ length: 6 }, (_, at) => [`news-${at}`, `Money come, money come, money come: number ${at}.`])))
    const clock = await measured(base)
    expect(clock).toMatchObject({ number: 2, version: 3, before: 1, lost: 1, won: 0 })
    expect(await good(as('eddie', 'GET', `${BASES}/${base}/measured`))).toMatchObject({ inUse: 3, worse: { number: 2, version: 3, lost: 1, won: 0 } })
    expect((await good(as('olga', 'GET', `${BASES}/${base}`))).worse).toMatchObject({ number: 2, lost: 1 })
    expect((await good(as('sven', 'GET', `${BASES}/${base}`))).worse).toBeNull()
    const lost = await good(as('eddie', 'GET', `${BASES}/${base}/measurements/2?only=lost`))
    expect(lost).toMatchObject({ count: 1, next: null, questions: [{ question: 'When does the money come?', right: [{ name: 'times', title: 'times' }], ways: [{ why: null }, {}] }] })
    expect(lost.questions[0].ways[0].found).toHaveLength(5)
    // what is deleted does not count, and says so
    await change(base, {}, ['times'])
    expect((await measured(base)).ways[0].numbers).toMatchObject({ counted: 0, gone: 1, among: 0 })
  })

  test('an owner sees what another person finds, nobody else does, and the record keeps it without the question', async () => {
    const base = await newBase({ ...RULES, secret: { text: 'The refund for a house is 900 euros.', readers: ['role:head-of-houses'] } })
    const search = `${BASES}/${base}/search`
    const question = 'What is the refund for a house?'
    const { people: all } = await good(as('olga', 'GET', `${BASES}/${base}/people?limit=100`))
    const idOf = (name: string): string => all.find((one: any) => one.name === name).id
    expect(all.map(({ name, maySearch }: any) => [name, maySearch])).toEqual(expect.arrayContaining([['Sven', true], ['Lena', true], ['Eddie', true]]))
    expect((await good(as('olga', 'GET', `${BASES}/${base}/people?search=len`))).people).toEqual([{ id: idOf('Lena'), name: 'Lena', maySearch: true }])
    for (const who of ['eddie', 'sven'] as const) expect((await as(who, 'GET', `${BASES}/${base}/people`)).status).toBe(403)
    const names = async (who: Who, more: object) => (await good(as(who, 'POST', search, { question, ...more }))).parts.map(({ document }: any) => document.name)
    expect(await names('lena', {})).toEqual(await names('olga', { as: { person: idOf('Lena') } }))
    expect(await names('sven', {})).toEqual(await names('ada', { as: { person: idOf('Sven') } }))
    expect(await names('olga', { as: { person: idOf('Lena') } })).toContain('secret')
    expect(await names('olga', { as: { person: idOf('Sven') } })).not.toContain('secret')
    expect(await names('sven', { as: 'nobody' })).not.toContain('secret')
    for (const who of ['eddie', 'sven'] as const) expect((await as(who, 'POST', search, { question, as: { person: idOf('Lena') } })).status).toBe(403)
    expect((await as('olga', 'POST', search, { question, as: { person: 'somebody' } })).status).toBe(404)
    const kept = (await t.owner`select * from area_events where type = 'base.searched_as'`) as object[]
    expect(kept).toHaveLength(4)
    expect(JSON.stringify(kept)).not.toContain('refund')
  })

  test('another area has nothing of it, and a key of an administrator does what they do', async () => {
    const base = await newBase(RULES)
    const known = await good(as('eddie', 'POST', `${BASES}/${base}/questions`, { question: 'How much?', right: [{ document: 'limits' }] }), 201)
    const mine = `${BASES}/${base}`
    const calls: Array<[string, string, unknown?]> = [
      ['GET', '/questions'], ['POST', '/questions', { question: 'x y' }], ['PUT', '/questions/mark', { question: 'x y', document: 'limits', version: 1, part: 1, is: 'right' }], ['PATCH', `/questions/${known.id}`, { question: 'x y' }], ['POST', '/questions/remove', { questions: [known.id] }], ['GET', '/questions/file'],
      ['POST', '/questions/file', table('question\nWhat is it?\n')], ['POST', '/questions/drafting', { count: 1 }], ['DELETE', '/questions/drafting'], ['GET', '/measured'], ['PUT', '/measured/compared', { limit: 3 }], ['DELETE', '/measured/compared/0123456789ab'], ['GET', '/measurements'], ['POST', '/measurements', { compare: { limit: 3 } }], ['GET', '/measurements/1'], ['POST', '/measurements/1/stop'], ['GET', '/measurements/1/file'], ['GET', '/people'],
    ]
    for (const [method, path, body] of calls) {
      for (const where of [mine, mine.replace('finance', 'sales')]) expect({ method, path, status: (await as('nora', method, `${where}${path}`, body)).status }).toEqual({ method, path, status: 404 })
      expect({ method, path, status: (await as('sven', method, `${mine}${path}`, body)).status }).toEqual({ method, path, status: 403 })
    }
    const key = await addKey(program!, 'finance', 'administrator')
    expect((await good(call(program!, key, 'POST', `${mine}/questions`, { question: 'When?', right: [] }), 201)).by).toMatchObject({ kind: 'access_key' })
    expect((await good(call(program!, key, 'GET', `${mine}/questions`))).count).toBe(2)
  })

  test('from the search of a run somebody goes to the question, the version and the parts that the agent got', async () => {
    const base = await newBase(RULES)
    await activated({ base, by: null, limit: 2 })
    const { runId } = await good(as('olga', 'POST', `${AREA}/workflows/ask/runs`, { input: { number: `r-${++count}`, question: 'What is the refund for a night?' } }), 201)
    await until('the case is over', async () => isOver((await as('olga', 'GET', `${AREA}/runs/${runId}`)).body))
    const event = (await good(as('olga', 'GET', `${AREA}/runs/${runId}/events`))).events.map((one: any) => one.event).find(({ type }: any) => type === 'action.done')
    // the document says something else since then
    await change(base, { limits: 'The refund is 95 euros for a night.' })
    const path = `${AREA}/runs/${runId}/searches/${event.receipt}`
    const asked = await good(as('olga', 'GET', path))
    expect(asked).toMatchObject({ base, version: 1, inIndex: false, question: 'What is the refund for a night?', by: null, limit: 2, where: [], whereOfCase: [], isForDecision: false })
    const { by, limit, question, version } = asked
    const again = await good(as('olga', 'POST', `${BASES}/${base}/search`, { question, version, ...(by && { by }), limit, as: asked.person ? { person: asked.person.id } : 'nobody' }))
    expect(again.parts.map(({ text }: any) => text)).toEqual(event.output.map(({ text }: any) => text))
    expect(again.parts[0].text).toBe('The refund is 80 euros for a night.')
    // whoever does not work on the run hears of no search, and neither does another area
    expect((await as('sven', 'GET', path)).status).toBe(404)
    expect((await as('nora', 'GET', path)).status).toBe(404)
    expect((await as('nora', 'GET', path.replace('finance', 'sales'))).status).toBe(404)
    // an administrator sees that the case was there, and not what stands in it
    expect((await as('ada', 'GET', path)).status).toBeGreaterThanOrEqual(403)
    for (const receipt of ['nothing', 'x'.repeat(10)]) expect(reasonOf(await as('olga', 'GET', `${AREA}/runs/${runId}/searches/${receipt}`))).toEqual([404, 'no_search'])
    // what a person has asked goes with the other data of their case
    const { store, clock, settings, engine } = program!.runtime
    const [{ case_id: caseId }] = (await t.owner`select case_id from runs where id = ${runId}`) as [{ case_id: string }]
    await deletePersonalData({ store, clock, keys: settings.encryptionKeys, engine }, 'finance', caseId, { actor: { kind: 'system' }, reason: 'asked for' })
    const gone = await as('olga', 'GET', path)
    expect(reasonOf(gone)).toEqual([409, 'deleted'])
    expect(JSON.stringify(gone.body)).not.toContain('for a night')
  })

  test('fifty questions: the page, the measurement and an agent find the same parts, in the same order', async () => {
    const [things, places] = [['bicycle', 'laptop', 'parcel', 'visa', 'hotel', 'taxi', 'phone', 'desk', 'badge', 'parking'], ['Berlin', 'Lisbon', 'Oslo', 'Vienna', 'Madrid']]
    const base = await newBase(Object.fromEntries(places.map((place, at) => [place.toLowerCase(), things.map((thing, row) => `# ${thing} in ${place}\n\nA ${thing} in ${place} is paid up to ${(at + 1) * (row + 3)} euros. Send the bill in ${row + at + 2} days.`).join('\n\n')])))
    const questions = places.flatMap((place) => things.map((thing) => ({ question: `How much is paid for a ${thing} in ${place}?`, right: [{ document: place.toLowerCase() }] })))
    expect(questions).toHaveLength(50)
    for (const one of questions) await good(as('eddie', 'POST', `${BASES}/${base}/questions`, one), 201)
    const { number } = await measured(base)
    const { questions: rows } = await good(as('eddie', 'GET', `${BASES}/${base}/measurements/${number}?limit=100`))
    // both lists have fifty on a page. They end here, and do not lead to an empty page
    for (const list of ['questions', `measurements/${number}`]) {
      expect(await good(as('eddie', 'GET', `${BASES}/${base}/${list}`))).toMatchObject({ count: 50, next: null, questions: { length: 50 } })
      const { questions: page, next } = await good(as('eddie', 'GET', `${BASES}/${base}/${list}?limit=49`))
      expect((await good(as('eddie', 'GET', `${BASES}/${base}/${list}?limit=49&after=${next}`))).questions).toHaveLength(1)
      expect(page).toHaveLength(49)
    }
    await activated({ base, by: null, limit: null })
    const differ: unknown[] = []
    for (const { question } of questions) {
      const { runId } = await good(as('olga', 'POST', `${AREA}/workflows/ask/runs`, { input: { number: `r-${++count}`, question } }), 201)
      await until('the case is over', async () => isOver((await as('olga', 'GET', `${AREA}/runs/${runId}`)).body))
      const agent = (await good(as('olga', 'GET', `${AREA}/runs/${runId}/events`))).events.map((one: any) => one.event).find(({ type }: any) => type === 'action.done').output.map(({ text }: any) => text)
      const page = (await good(as('olga', 'POST', `${BASES}/${base}/search`, { question }))).parts
      const list = rows.find((one: any) => one.question === question).ways[0].found
      if (agent.length !== 5 || !Bun.deepEquals(agent, page.map(({ text }: any) => text)) || !Bun.deepEquals(list.map(({ name, part }: any) => [name, part]), page.map(({ document, number: part }: any) => [document.name, part]))) differ.push({ question, agent, page, list })
    }
    expect(differ).toEqual([])
  }, 90_000)

  test('a run names its searches only for whoever may ask such a base themselves', async () => {
    const [open, closed] = [await newBase(RULES), `closed-${++count}`]
    await good(as('ada', 'POST', BASES, { id: closed, title: 'Rules for houses', owner: 'editors', editors: [], searchers: ['clerk'], agents: ['*'] }), 201)
    await good(as('eddie', 'POST', `${BASES}/${closed}/changes`, { put: [{ name: 'limits', text: RULES.limits }] }), 201)
    const searches = async (options: HandbookOptions) => {
      await activated(options)
      const { runId } = await good(as('olga', 'POST', `${AREA}/workflows/ask/runs`, { input: { number: `r-${++count}`, question: 'refund' } }), 201)
      await until('the case is over', async () => isOver((await as('olga', 'GET', `${AREA}/runs/${runId}`)).body))
      return [runId, (await as('olga', 'GET', `${AREA}/runs/${runId}`)).body.searches]
    }
    const [run, named] = await searches({ base: open })
    expect(Object.values(named)).toEqual([open])
    // the page puts the link beside the answer of this read
    const events = (await good(as('olga', 'GET', `${AREA}/runs/${run}/events`))).events.map((one: any) => one.event)
    expect(Object.keys(named)).toEqual([events.find(({ type }: any) => type === 'action.asked').tool.id])
    expect((await searches({ base: closed }))[1]).toEqual({})
    expect((await searches({}))[1]).toEqual({})
  })

  test('a search that says who asks is shown with them, as the list of people has them today (FIN-7)', async () => {
    const base = await newBase(RULES)
    await activated({ base, access: 'person', search: '${input.question} for ${run.person.name}' })
    const { runId } = await good(as('olga', 'POST', `${AREA}/workflows/ask/runs`, { inMyName: true, input: { number: `r-${++count}`, question: 'What is the refund' } }), 201)
    await until('the case is over', async () => isOver((await as('olga', 'GET', `${AREA}/runs/${runId}`)).body))
    const event = (await good(as('olga', 'GET', `${AREA}/runs/${runId}/events`))).events.map((one: any) => one.event).find(({ type }: any) => type === 'action.done')
    const { name } = (await as('olga', 'GET', '/api/v1/me')).body
    expect(await good(as('olga', 'GET', `${AREA}/runs/${runId}/searches/${event.receipt}`))).toMatchObject({ question: `What is the refund for ${name}` })
  })

  test('a read that says itself how much the age counts is asked once more with the same weights, also in several as one (KNW-9)', async () => {
    const [base, label] = [await newBase({}), `prices-${++count}`]
    await good(as('ada', 'PATCH', `${BASES}/${base}`, { labels: [label] }))
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
    await change(base, { old: { text: 'The price of a lamp is 40 euros.', changedOn: ago(700) }, new: { text: 'What one lamp costs: a price of 45 euros.', changedOn: ago(3) } })
    await ready(base)
    const age = { counts: 'much', day: 'changed' } as const
    for (const options of [{ base }, { group: { label } }] satisfies HandbookOptions[]) {
      await activated({ ...options, age, by: 'words' })
      const { runId } = await good(as('olga', 'POST', `${AREA}/workflows/ask/runs`, { input: { number: `r-${++count}`, question: 'price of a lamp' } }), 201)
      await until('the case is over', async () => isOver((await as('olga', 'GET', `${AREA}/runs/${runId}`)).body))
      const event = (await good(as('olga', 'GET', `${AREA}/runs/${runId}/events`))).events.map((one: any) => one.event).find(({ type }: any) => type === 'action.done')
      const asked = await good(as('olga', 'GET', `${AREA}/runs/${runId}/searches/${event.receipt}`))
      expect(asked).toMatchObject({ question: 'price of a lamp', age: { counts: 'much', halfAfterDays: null, neverBelow: null, day: 'changed', field: null } })
      const { parts } = await good(as('olga', 'POST', 'base' in options ? `${BASES}/${base}/search` : `${AREA}/knowledge-groups/search`, { ...('base' in options ? {} : { in: { label } }), question: asked.question, by: asked.by, ageAsRead: asked.age }))
      expect(parts.map(({ document, aged }: any) => [document.name, aged !== null])).toEqual([['new', true], ['old', true]])
      // two that do not go together are refused, as in a package
      expect((await as('olga', 'POST', `${BASES}/${base}/search`, { question: 'lamp', ageAsRead: { counts: 'much', halfAfterDays: 90 } })).status).toBe(400)
      const { output } = (await program!.runtime.store.inArea('finance', (tx) => getRun(tx, runId)))! as any
      expect(output.inline.found.map(({ text }: any) => text)).toEqual(parts.map(({ text }: any) => text))
    }
  })

  test('a search in the documents of a package is no search in a base, and a condition of the case is named', async () => {
    const base = await newBase({ de: '---\ncountry: DE\n---\n\nThe refund is 80 euros.' })
    const searchOf = async (options: HandbookOptions, input: object) => {
      await activated(options)
      const { runId } = await good(as('olga', 'POST', `${AREA}/workflows/ask/runs`, { input: { number: `r-${++count}`, question: 'refund', ...input } }), 201)
      await until('the case is over', async () => isOver((await as('olga', 'GET', `${AREA}/runs/${runId}`)).body))
      const event = (await good(as('olga', 'GET', `${AREA}/runs/${runId}/events`))).events.map((one: any) => one.event).find(({ type }: any) => type === 'action.done')
      return as('olga', 'GET', `${AREA}/runs/${runId}/searches/${event.receipt}`)
    }
    expect(reasonOf(await searchOf({}, {}))).toEqual([404, 'no_search'])
    expect(await good(searchOf({ base, where: [{ field: 'country', is: 'equals', case: 'country' }, { field: 'kind', is: 'equals', value: 'rule', or_empty: true }] }, { country: 'DE' }) as never)).toMatchObject({
      base, version: 1, by: 'both', limit: 3, where: [{ field: 'kind', is: 'equals', values: ['rule'], today: false, orEmpty: true }], whereOfCase: [{ field: 'country', case: 'country' }],
    })
  })
})

async function activated(options: HandbookOptions): Promise<void> {
  const { release } = await good(as('olga', 'POST', `${AREA}/releases`, await newRelease({ files: handbookFiles(options) })), 201)
  await good(as('olga', 'POST', `${AREA}/releases/${release.id}/activate`, { reason: 'It is tested' }))
}

describe('with the switch off', () => {
  test('none of it is there, for nobody', async () => {
    const base = await newBase(RULES)
    await good(as('eddie', 'POST', `${BASES}/${base}/questions`, { question: 'How much?', right: [{ document: 'limits' }] }), 201)
    await activated({})
    const { runId } = await good(as('olga', 'POST', `${AREA}/workflows/ask/runs`, { input: { number: `r-${++count}`, question: 'refund' } }), 201)
    expect((await as('olga', 'GET', `${AREA}/runs/${runId}`)).body).toHaveProperty('searches')
    await startWith([])
    expect((await as('olga', 'GET', `${AREA}/runs/${runId}`)).body).not.toHaveProperty('searches')
    for (const [method, path] of [['GET', '/questions'], ['POST', '/measurements'], ['GET', '/measured'], ['GET', '/people'], ['GET', '/questions/file']] as const) expect({ path, status: (await as('ada', method, `${BASES}/${base}${path}`)).status }).toEqual({ path, status: 404 })
    expect((await as('olga', 'GET', `${AREA}/runs/${crypto.randomUUID()}/searches/r-1`)).status).toBe(404)
    // and all of it is there again when somebody switches it on
    await startWith(['knowledge'])
    expect((await good(as('eddie', 'GET', `${BASES}/${base}/questions`))).count).toBe(1)
  })
})
