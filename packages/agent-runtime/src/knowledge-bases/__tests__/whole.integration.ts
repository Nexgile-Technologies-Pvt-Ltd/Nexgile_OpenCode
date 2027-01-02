/** A knowledge base as a file (docs/agents/knowledge-bases.md, "A base as a file"): what goes along, what stays out, and who gets one. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { unzipSync } from 'fflate'
import type { Files } from '../../files/index.ts'
import { FileLost } from '../../files/parts.ts'
import { pdfFile } from '../../testing/made-up-documents.ts'
import { type Asker, BaseRefused, type GivenDocument, WHOLE_LIMITS, WholeBases, type WholeLimits } from '../index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, BRITTA, EDDIE, NILS, OLGA, ROBOT, RULES, SVEN } from './world.ts'
import { ONLY_HERE } from '../there.ts'

interface Said {
  kind: string
  format: number
  area: string
  version: number
  base: Record<string, unknown>
  part: { after: string | null; to: string | null; documents: number }
  whole: Record<string, number>
  lost: string[]
  documents: Array<{ name: string; title: string; readers: string[] | 'all'; file: { at: string; name: string; type: string; bytes: number; digest: string } } & Record<string, unknown>>
}

let w: BasesWorld
let count = 0
let base = ''
beforeAll(async () => {
  w = await basesWorld()
})
afterAll(() => w.drop())
beforeEach(async () => {
  base = `whole-${++count}`
  await w.bases.make(AREA, ADA, { id: base, ...RULES, labels: ['service'], examples: ['What do I get back?'] })
})

const QUESTIONS = new TextEncoder().encode('question,document\r\nWhat do I get back?,refunds\r\n')
const whole = (limits: Partial<WholeLimits> = {}, files: Pick<Files, 'read'> = w.files, outside: ConstructorParameters<typeof WholeBases>[0]['outside'] = { of: () => null }) =>
  new WholeBases({ store: w.t.store, clock: w.clock, files, there: ONLY_HERE, outside }, { ...WHOLE_LIMITS, ...limits })
const text = (key: string, words = `# ${key}\n\nWords of ${key}.`, more: Partial<GivenDocument> = {}): GivenDocument => ({ key, text: words, ...more })
const put = async (...documents: GivenDocument[]) => {
  await w.bases.change(AREA, OLGA, base, { put: documents })
  await w.read()
}
const putFile = async (key: string, name: string, bytes: Uint8Array) => {
  await w.bases.put(AREA, OLGA, base, { key }, { name, size: bytes.length, bytes: (async function* () { yield bytes })() })
  await w.read()
}
const bytesOf = async (pieces: AsyncIterable<Uint8Array>): Promise<Uint8Array> => new Uint8Array(await Bun.readableStreamToArrayBuffer(new ReadableStream({ async start(stream) { for await (const one of pieces) stream.enqueue(one); stream.close() } })))
const saved = async (by: Asker = OLGA, { from = whole(), ...range }: { from?: WholeBases; after?: string | null; to?: string | null; version?: number } = {}) => {
  const { bytes } = await from.save(AREA, by, base, { after: null, to: null, version: undefined, ...range, questions: async () => ({ table: QUESTIONS, count: 1 }) })
  const entries = unzipSync(await bytesOf(bytes))
  const said = JSON.parse(new TextDecoder().decode(entries['knowledge-base.json'])) as Said
  return { entries, said, names: said.documents.map(({ name }) => name) }
}
const refused = async (work: Promise<unknown>) => {
  const err = await work.then(() => null, (one: unknown) => one)
  if (!(err instanceof BaseRefused)) throw err ?? new Error('It was not refused.')
  return [err.code, err.message]
}

describe('A base as a file', () => {
  test('has each document as it was given, with everything that is said about it and who may read it, and last what the base is', async () => {
    const pdf = pdfFile([{ lines: ['Hotels up to 120 euros.'] }])
    await put(
      text('refunds', '---\ncountry: DE\n---\n# Money back\n\nWithin 30 days.', { title: 'Refunds', address: 'https://intranet.example/refunds', fields: { team: ['service'] }, changedOn: new Date('2026-11-02T08:00:00Z'), madeOn: new Date('2026-01-05T08:00:00Z') }),
      text('travel/für alle 🙂', '# Travel', { readers: ['role:clerk', 'person:olga', 'role:finance-head'] }),
    )
    await putFile('travel/hotels', 'hotels 2027.pdf', pdf)
    const { entries, said } = await saved()
    expect(Object.keys(entries)).toEqual([...said.documents.map(({ file }) => file.at), 'questions.csv', 'knowledge-base.json'])
    expect(entries['questions.csv']).toEqual(QUESTIONS)
    expect(said).toMatchObject({
      kind: 'nexgile.knowledge-base', format: 1, area: AREA, version: 2, part: { after: null, to: null, documents: 3 }, questions: 1, lost: [],
      whole: { documents: 3, hidden: 0, fromSources: 0, fromCases: 0, lost: 0 },
      base: { id: base, title: 'Refund rules', about: 'What a customer gets back, and when.', labels: ['service'], examples: ['What do I get back?'], needsApproval: false, keepDays: 365, reading: null },
    })
    expect(said.base.settings).toMatchObject({ by: 'both', length: 1600 })
    // who owns it and who may do what is another matter in another area
    expect(Object.keys(said.base)).not.toContainAnyValues(['owner', 'editors', 'searchers', 'agents', 'writers'])
    const [refunds, hotels, travel] = [said.documents.find(({ name }) => name === 'refunds')!, said.documents.find(({ name }) => name === 'travel/hotels')!, said.documents.find(({ name }) => name === 'travel/für alle 🙂')!]
    // what its own head says is read out of it again
    expect(refunds).toMatchObject({ title: 'Refunds', address: 'https://intranet.example/refunds', fields: { team: ['service'] }, readers: 'all', class: null })
    expect([Date.parse(refunds.changedOn as string), Date.parse(refunds.madeOn as string)]).toEqual([Date.parse('2026-11-02T08:00:00Z'), Date.parse('2026-01-05T08:00:00Z')])
    expect([...travel.readers].toSorted()).toEqual(['person:olga', 'role:clerk', 'role:finance-head'])
    expect(hotels.file).toMatchObject({ name: 'hotels 2027.pdf', type: 'application/pdf', bytes: pdf.length })
    expect(Buffer.from(entries[hotels.file.at]!).equals(pdf)).toBeTrue()
    for (const { file } of said.documents) expect([entries[file.at]!.length, new Bun.CryptoHasher('sha256').update(entries[file.at]!).digest('hex')]).toEqual([file.bytes, file.digest])
  })

  test('is for whoever reads in the base and changes its documents, and the record says who has taken it', async () => {
    await put(text('one'), text('for-clerks', '# A', { readers: ['role:clerk'] }))
    for (const [by, code] of [[SVEN, 'not_allowed'], [ADA, 'not_allowed'], [BRITTA, 'not_allowed'], [NILS, 'not_there']] as const) {
      expect((await refused(whole().look(AREA, by, base)))[0]).toBe(code)
      expect((await refused(saved(by)))[0]).toBe(code)
    }
    await saved(EDDIE)
    await saved(ROBOT)
    expect((await w.record()).filter(({ type, details }) => type === 'base.saved' && details.base === base)).toEqual([
      { type: 'base.saved', by: 'eddie', details: { base, version: 1, documents: 1 } }, { type: 'base.saved', by: 'key-1', details: { base, version: 1, documents: 1 } },
    ])
  })

  test('has nothing of a document that this one may not read, and says only how many they are', async () => {
    await put(text('open'), text('salaries', '# Pay of the board', { readers: ['person:olga'] }))
    expect(await whole().look(AREA, EDDIE, base)).toMatchObject({ documents: 1, hidden: 1, parts: [{ documents: 1 }] })
    const { entries, said, names } = await saved(EDDIE)
    expect([names, said.whole.hidden]).toEqual([['open'], 1])
    expect(JSON.stringify(said)).not.toContain('salaries')
    expect(Object.values(entries).some((bytes) => new TextDecoder().decode(bytes).includes('board'))).toBe(false)
    expect((await saved(OLGA)).names).toEqual(['open', 'salaries'])
  })

  test('leaves out what a source brings, and what a workflow has kept out of a case', async () => {
    await put(text('by-hand'), text('https://example.com/a'), text('of-case'), text('by-workflow'), text('there', '# There', { readers: ['person:olga'] }))
    const about = (name: string, set: string) => w.sql.unsafe(`update search_documents set ${set} where name = '${name}' and shelf_id = (select shelf_id from knowledge_bases where id = '${base}')`)
    await about('https://example.com/a', `about = jsonb_set(about, '{source}', '"01950000-0000-7000-8000-0000000000aa"')`)
    await about('there', `about = jsonb_set(about, '{source}', '"01950000-0000-7000-8000-0000000000aa"'), readers = array['there:x:group-1']`)
    await about('of-case', `about = jsonb_set(about, '{kept}', '{"package":"helpdesk","case":"case-1","run":"r"}')`)
    // a person has put it right since then, so it is theirs
    await about('by-workflow', `about = jsonb_set(about, '{kept}', '{"package":"helpdesk"}')`)
    // the document of another system that this one may not read there is not even counted
    expect(await whole().look(AREA, OLGA, base)).toMatchObject({ documents: 2, fromSources: 1, fromCases: 1, hidden: 0, lost: 0 })
    expect((await saved()).names).toEqual(['by-hand', 'by-workflow'])
  })

  test('goes on without a file that is not there any more, and names its document', async () => {
    await put(text('a'), text('b'), text('c'))
    const isB = (file: { name: string }) => file.name.startsWith('b')
    const from = whole({}, { read: (area, file) => (isB(file as unknown as { name: string }) ? (async function* () { yield* []; throw new FileLost('b') })() : w.files.read(area, file)) })
    const { said, names, entries } = await saved(OLGA, { from })
    expect([names, said.lost, Object.keys(entries).length]).toEqual([['a', 'c'], ['b'], 4])
  })

  test('breaks off when the store for files goes away in the middle, so that nobody takes the beginning for the whole', async () => {
    await put(text('a'), text('b'))
    const from = whole({}, { read: async function* (area, file) { yield* w.files.read(area, file); throw new Error('The store for files is away.') } })
    expect(await saved(OLGA, { from }).then(() => 'it came', (error: Error) => error.message)).toBe('The store for files is away.')
  })

  test('comes in several files when it is too large for one, and all together have each document once, whatever comes meanwhile', async () => {
    await put(...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((key) => text(key)))
    const from = whole({ documents: 3, page: 2 })
    const { parts, version } = await from.look(AREA, OLGA, base)
    expect(parts.map(({ after, to, documents }) => [after, to, documents])).toEqual([[null, 'c', 3], ['c', 'f', 3], ['f', 'g', 1]])
    await put(text('aa'), text('c', '# Another one'))
    const all = []
    for (const { after, to } of parts) all.push(await saved(OLGA, { from, after, to, version }))
    expect(all.map(({ names, said }) => [names, said.part.documents, said.whole.documents, said.version])).toEqual([[['a', 'b', 'c'], 3, 7, 1], [['d', 'e', 'f'], 3, 7, 1], [['g'], 1, 7, 1]])
    expect((await refused(saved(OLGA, { from })))[0]).toBe('too_many')
    // without limits it is one file, page by page
    expect((await saved(OLGA, { from: whole({ page: 2 }) })).names).toEqual(['a', 'aa', 'b', 'c', 'd', 'e', 'f', 'g'])
  })

  test('has nothing when no version answers yet, and also gives the one that waits for the owner', async () => {
    expect(await whole().look(AREA, OLGA, base)).toMatchObject({ version: 0, documents: 0, parts: [] })
    expect(await saved()).toMatchObject({ names: [], said: { version: 0, base: { settings: { length: 1600 } } } })
    await w.bases.set(AREA, OLGA, base, { needsApproval: true })
    await put(text('waits'))
    expect((await saved()).names).toEqual([])
    expect((await saved(OLGA, { version: 1 })).names).toEqual(['waits'])
    expect((await refused(saved(OLGA, { version: 9 })))[0]).toBe('not_there')
  })

  test('is not there for a base whose documents stand in an index of the company', async () => {
    const from = whole({}, w.files, { of: () => ({ title: 'Our search', index: 'rules' }) })
    expect((await refused(from.look(AREA, OLGA, base)))[0]).toBe('stands_outside')
    expect((await refused(saved(OLGA, { from })))[0]).toBe('stands_outside')
  })
})
