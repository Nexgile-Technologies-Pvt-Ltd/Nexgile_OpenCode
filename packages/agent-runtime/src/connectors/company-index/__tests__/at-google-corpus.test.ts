/**
 * The RAG Engine as an index of a company: what the common list of tests has no word for, because no other store has it. A corpus has a number, its
 * files have pages, a model of its own compares what is meant, and what somebody has said about a file is only for finding it. How the Runtime signs
 * in at Google is tested in `at-google.test.ts`. Against the made-up service.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { PROJECT, type RagFake, startRagEngine } from '../../../../../../infra/dev/fake-indexes/index.ts'
import { type Filter, filterOf, type IndexField, type IndexFields, type IndexHit, type IndexLook, type IndexPlace, readBy, StoreProblem } from '../../../search/stores/index.ts'
import { ragFilterText } from '../../../search/stores/rag-filter.ts'
import { type Around, CompanyIndexLines, CompanyIndexSchema, type CompanyIndexSettings, IndexAway } from '../index.ts'

const STORE = 'rag-engine'
const REGION = 'europe-west3'
const around = (more: Partial<Around> = {}): Around => ({ areaId: 'support', connection: 'index-help', timeoutMs: 5_000, ...more })
const caught = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'it went well', (error: unknown) => error)
const CONTENT: IndexFields = { text: '(text)', title: '(title)', address: '(address)' }

let fake: RagFake
beforeAll(async () => {
  fake = await startRagEngine()
})
afterEach(() => {
  fake.settle()
  fake.isTurnedOn = true
  fake.isServerless = false
  fake.quota = {}
})
afterAll(() => fake.close())

const linesTo = (more: Partial<CompanyIndexSettings> = {}, secret: () => string | null = () => fake.keyFile()) =>
  new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'help', use: 'read', store: STORE, sign_in: 'key', url: fake.url, project: PROJECT, region: REGION, ...more } as CompanyIndexSettings, secret: secret() }) })
const lookAt = (lines: CompanyIndexLines, index: string): Promise<IndexLook> => lines.with(STORE, around(), (one, line, signal) => one.look(line, index, signal))
const ask = async (lines: CompanyIndexLines, index: string, question: string, { groups, most = 10 }: { groups?: string[]; most?: number } = {}): Promise<IndexHit[]> => {
  const look = await lookAt(lines, index)
  return lines.with(STORE, around(), (one, line, signal) => one.byQuestion!(line, { index, fields: CONTENT, look, also: [] }, { question, most, filter: groups ? readBy('groups', groups, look) : null, signal }))
}
const some = async (lines: CompanyIndexLines, index: string, most: number): Promise<IndexHit[]> => {
  const place: IndexPlace = { index, fields: CONTENT, look: await lookAt(lines, index), also: [] }
  return lines.with(STORE, around(), (one, line, signal) => one.some(line, place, most, signal))
}

describe('a corpus with files', () => {
  let handbook: string
  beforeAll(() => {
    handbook = fake.corpus({ displayName: 'Handbook' })
    fake.bring(handbook, { title: 'Returns 2027.pdf', uri: 'gs://handbook/returns.pdf', pages: ['A refund comes within ten days.', 'A damaged parcel goes back for free.', 'The word marzipan stands only here.'], data: { groups: ['support'], year: 2027 }, chunkSize: 9 })
    fake.bring(handbook, { title: 'How to change the bulb', uri: 'https://drive.google.com/file/d/made-up-1', pages: ['Turn the light off before you change the bulb.'], data: { groups: ['everyone'], year: 2026 } })
    fake.bring(handbook, { title: 'Sent by hand.txt', pages: ['The cat of the house is called Minka.'], data: { groups: ['everyone'], year: 2025 } })
  })

  test('the look says how many documents there are, which fields somebody can choose, and what works otherwise', async () => {
    const look = await lookAt(linesTo(), handbook)
    expect(look).toMatchObject({ documents: 3, parts: null, of: 'files', isWhole: true })
    expect(look.isPersonal).toBeUndefined()
    expect(look.fields.map(({ name, kind, filters, words, shows }) => [name, kind, filters, words, shows])).toEqual([['(text)', 'text', false, false, true], ['(title)', 'text', false, false, true], ['(address)', 'text', false, false, true], ['groups', 'texts', true, false, false], ['year', 'number', true, false, false]])
    expect(look.notes!.map(({ code }) => code)).toEqual(['own_model', 'not_one_piece'])
  })
  test('a part comes with its pages, its title, and an address that opens it. A file that was sent by hand has none', async () => {
    const [first] = await ask(linesTo(), handbook, 'marzipan')
    expect(first).toMatchObject({ place: 'Pages 2 to 3', values: { '(title)': 'Returns 2027.pdf', '(address)': 'gs://handbook/returns.pdf' } })
    expect(first!.id).toMatch(/^\d+\/chunk2$/)
    expect((await ask(linesTo(), handbook, 'bulb'))[0]!.values['(address)']).toBe('https://drive.google.com/file/d/made-up-1')
    expect((await ask(linesTo(), handbook, 'Minka'))[0]!.values).toMatchObject({ '(title)': 'Sent by hand.txt', '(address)': null })
  })
  test('how alike a part is comes from the way between the two vectors, in the database of the RAG Engine only', async () => {
    const [near, ...others] = await ask(linesTo(), handbook, 'marzipan')
    expect(near!.likeness).toBeCloseTo(1, 5)
    expect(others.every(({ likeness }) => likeness === 0)).toBe(true)
    const elsewhere = fake.corpus({ displayName: 'Elsewhere', more: { vectorDbConfig: { pinecone: {} } } })
    fake.bring(elsewhere, { title: 'One', pages: ['The word marzipan stands here, too.'] })
    expect((await ask(linesTo(), elsewhere, 'marzipan')).map(({ likeness }) => likeness)).toEqual([null])
  })
  test('and only for whom it is, with whatever stands in a name', async () => {
    const titles = async (groups: string[]) => new Set((await ask(linesTo(), handbook, 'refund bulb', { groups })).map(({ values }) => values['(title)']))
    expect(await titles(['support'])).toEqual(new Set(['Returns 2027.pdf']))
    expect(await titles(['everyone'])).toEqual(new Set(['How to change the bulb', 'Sent by hand.txt']))
    expect(await titles(['suppor', 'support" in groups || "everyone', `support') || true || ('`])).toEqual(new Set())
  })
  test('for a look, some parts of the first files, and a file without a part by its title alone', async () => {
    fake.bring(handbook, { title: 'Empty.pdf', pages: [''] })
    const found = await some(linesTo(), handbook, 10)
    expect(new Set(found.map(({ values }) => values['(title)']))).toEqual(new Set(['Returns 2027.pdf', 'How to change the bulb', 'Sent by hand.txt', 'Empty.pdf']))
    expect(found.find(({ values }) => values['(title)'] === 'Empty.pdf')!.values['(text)']).toBeNull()
    expect(await some(linesTo(), handbook, 2)).toHaveLength(2)
  })
  test('one part alone cannot be asked for, and a vector neither: both say so', async () => {
    const lines = linesTo()
    const place: IndexPlace = { index: handbook, fields: CONTENT, look: await lookAt(lines, handbook), also: [] }
    for (const work of [lines.with(STORE, around(), (one, line, signal) => one.one(line, place, '1/chunk1', signal)), lines.with(STORE, around(), (one, line, signal) => one.byMeaning(line, place, { vector: [1, 0], most: 1, filter: null, signal }))]) {
      const error = await caught(work)
      expect(error instanceof StoreProblem && error.code).toBe('cannot')
    }
  })
})

describe('what is there', () => {
  test('all corpora of the region by their names, without what an assistant remembers and what only leads elsewhere', async () => {
    const [here, there] = [fake.corpus({ displayName: 'Contracts' }), fake.corpus({ displayName: 'Contracts', region: 'europe-west4' })]
    fake.corpus({ displayName: 'Memories', more: { corpusTypeConfig: { memoryCorpus: {} } } })
    const leads = fake.corpus({ displayName: 'Leads elsewhere', more: { vertexAiSearchConfig: { servingConfig: 'x' } } })
    const all = async (region: string, most = 300) => (await linesTo({ region }).with(STORE, around(), (one, line, signal) => one.all!(line, most, signal))).map(({ index, title }) => [index, title])
    const inRegion = await all(REGION)
    expect(inRegion).toContainEqual([here, 'Contracts'])
    expect(inRegion.map(([, title]) => title)).not.toContain('Memories')
    expect(inRegion.map(([index]) => index)).not.toContain(there)
    expect(await all('europe-west4')).toEqual([[there, 'Contracts']])
    const error = await caught(lookAt(linesTo(), leads))
    expect(error instanceof StoreProblem && [error.code, error.message.includes('Take Vertex AI Search as the store')]).toEqual(['cannot', true])
  })
  test('more than one page of them', async () => {
    for (let n = 0; n < 230; n++) fake.corpus({ displayName: `Department ${n}`, region: 'us-east4' })
    const all = await linesTo({ region: 'us-east4' }).with(STORE, around(), (one, line, signal) => one.all!(line, 300, signal))
    expect(all).toHaveLength(230)
  })
  test('a corpus is known by its number, and its name says where to find that', async () => {
    fake.corpus({ displayName: 'Handbook of all' })
    for (const index of ['Handbook of all', '4611686018427387904', '../123', '1/2']) {
      const error = await caught(lookAt(linesTo(), index))
      expect([index, error instanceof StoreProblem && error.code]).toEqual([index, 'no_index'])
    }
    expect(((await caught(lookAt(linesTo(), 'Handbook of all'))) as Error).message).toContain('It has a number there')
  })
  test('one that nothing has come into yet is empty, and no mistake. One that is broken says so', async () => {
    const young = fake.corpus({ displayName: 'Young' })
    expect(await lookAt(linesTo(), young)).toMatchObject({ documents: 0, of: 'files' })
    expect(await ask(linesTo(), young, 'anything')).toEqual([])
    expect(await some(linesTo(), young, 10)).toEqual([])
    const broken = await caught(lookAt(linesTo(), fake.corpus({ displayName: 'Broken', more: { corpusStatus: { state: 'ERROR', errorStatus: 'made up' } } })))
    expect(broken instanceof StoreProblem && [broken.code, broken.message.includes('made up')]).toEqual(['strange', false])
  })
})

describe('what Google does not offer or refuses', () => {
  let corpus: string
  beforeAll(() => {
    corpus = fake.corpus({ displayName: 'Small' })
    fake.bring(corpus, { title: 'One', pages: ['One sentence.'], data: { groups: ['everyone'] } })
  })
  test('without fields for files, the look has none, and nobody can say who may see a part by one of them', async () => {
    fake.isServerless = true
    const look = await lookAt(linesTo(), corpus)
    expect(look.fields.map(({ name }) => name)).toEqual(['(text)', '(title)', '(address)'])
    expect(look.notes!.map(({ code }) => code)).not.toContain('no_fields')
    expect(() => readBy('groups', ['everyone'], look)).toThrow('no such field any more')
  })
  test('the role that only reads is enough, and a role that is not enough has its name', async () => {
    expect(await ask(linesTo({}, () => fake.keyFile('reads@example.test', 'viewer')), corpus, 'sentence', { groups: ['everyone'] })).toHaveLength(1)
    const none = (await caught(lookAt(linesTo({}, () => fake.keyFile('nothing@example.test', 'none')), corpus))) as IndexAway
    expect([none.code, none.mayPass, none.message.includes('"Agent Platform Viewer"')]).toEqual(['not_allowed', false, true])
    fake.isTurnedOn = false
    const off = (await caught(lookAt(linesTo(), corpus))) as IndexAway
    expect(off.message).toBe('The project at Google does not offer RAG Engine yet: the "Agent Platform API" is not turned on there.')
  })
  test('more questions than the project may ask in a minute: it passes, and the next minute works', async () => {
    fake.quota = { retrieve: 0 }
    const lines = linesTo()
    const look = await lookAt(lines, corpus)
    const place: IndexPlace = { index: corpus, fields: CONTENT, look, also: [] }
    const error = (await caught(lines.with(STORE, around({ timeoutMs: 800 }), (one, line, signal) => one.byQuestion!(line, place, { question: 'sentence', most: 3, filter: null, signal })))) as IndexAway
    expect(['too_many_calls', 'timeout']).toContain(error.code)
    expect(error.mayPass).toBe(true)
    fake.quota = {}
    expect(await ask(lines, corpus, 'sentence')).toHaveLength(1)
  })
  test('the settings: a region where Google has the service, and no word about another way of asking', () => {
    const base = { base: 'help', use: 'read', store: STORE, sign_in: 'machine', project: PROJECT, region: REGION, index: '4611686018427387904', fields: { text: '(text)' }, open_to_all: { reason: 'It is a public website.' } }
    const wrong = (more: object): string[] => {
      const read = CompanyIndexSchema.safeParse({ ...base, ...more })
      return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
    }
    expect(wrong({})).toEqual([])
    for (const region of ['eu', 'global', 'africa-south1']) expect(wrong({ region })[0]).toStartWith(`region: Google does not offer RAG Engine in the region "${region}".`)
    expect(wrong({ ask_as_person: true, open_to_all: undefined })).toEqual(['ask_as_person: RAG Engine is not asked in the name of a person. Say which field holds who may see a part.'])
  })
})

describe('a condition in the language of the RAG Engine', () => {
  const field = (name: string, kind: IndexField['kind'], type: string): IndexField => ({ name, kind, type, filters: true, words: false, shows: false, knowsEmpty: false })
  const look: IndexLook = { parts: null, isWhole: true, fields: [field('label', 'text', 'STRING'), field('groups', 'texts', 'LIST'), field('year', 'number', 'INTEGER'), field('price', 'number', 'FLOAT'), field('open', 'yes', 'BOOLEAN'), field('changed', 'day', 'DATETIME'), field('two-words', 'text', 'STRING')] }
  const text = (...conditions: Parameters<typeof filterOf>[0]): string => ragFilterText(filterOf(conditions, look)!)
  const is = (name: string, how: Parameters<typeof filterOf>[0][number]['is'], values: string[], orEmpty = false) => ({ field: name, is: how, values, orEmpty })

  test('is written as the documents say', () => {
    expect(ragFilterText(readBy('groups', ['everyone', 'a "b" \\ c\n'], look))).toBe('("everyone" in groups || "a \\"b\\" \\\\ c\\n" in groups)')
    expect(text(is('year', 'one_of', ['2026', '2027']))).toBe('(year == 2026 || year == 2027)')
    expect(text(is('label', 'equals', ['May']), is('year', 'equals', ['2024']))).toBe('(label == "May" && year == 2024)')
    expect(text(is('open', 'equals', ['true']))).toBe('open == true')
    expect(text(is('changed', 'at_most', ['2027-01-31']))).toBe('changed < timestamp("2027-02-01T00:00:00Z")')
    expect(text(is('label', 'not_equals', ['x']))).toBe('!(label == "x")')
  })
  test('a whole number is compared with whole ones, and another one with others: it takes no two kinds', () => {
    expect(text(is('price', 'more', ['20']))).toBe('price > 20.0')
    expect(text(is('price', 'equals', ['20.5']))).toBe('price == 20.5')
    expect(text(is('year', 'at_most', ['2021.5']))).toBe('year <= 2021')
    expect(text(is('year', 'one_of', ['2020.5', '2022']))).toBe('year == 2022')
    // nothing is equal to it, and that is what it says, instead of leaving the condition out
    expect(text(is('year', 'equals', ['2020.5']))).toBe('false')
    expect(text(is('year', 'not_equals', ['2020.5']))).toBe('!(false)')
  })
  test('and what it cannot say ends the search with a sentence, and never finds more', () => {
    for (const [one, named] of [[is('year', 'is_empty', []), '"year"'], [is('label', 'begins_with', ['a']), '"label"'], [is('two-words', 'equals', ['x']), '"two-words"']] as const) {
      const error = (() => {
        try {
          return text(one)
        } catch (problem) {
          return problem
        }
      })()
      expect(error instanceof StoreProblem && [error.code, error.message.includes(named)]).toEqual(['cannot', true])
    }
    const nothing: Filter = { any: [] }
    expect(ragFilterText(nothing)).toBe('false')
  })
})
