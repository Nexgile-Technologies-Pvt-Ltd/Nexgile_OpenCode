/**
 * The search in documents against PostgreSQL (#1994), with pgvector and without it: what it finds by words, by meaning and by both, that the index
 * gives the same parts as the search in memory, and that nobody finds what stands on another shelf or in another area.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { searchDocuments, wordsOf } from '@nexgile/agent-spec/documents'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import { systemClock } from '../../clock/index.ts'
import { makeSearchIndexes } from '../../store/vector-indexes.ts'
import { addShelfModel, addVectors, type AreaTx, endSearchWork, nearestParts, partsWithoutVector, sizeOfEdition, StoreError, takeSearchWork, takeShelf } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { madeUpMeaning, madeUpModels, madeUpVectorModel, randomFrom } from '../../testing/index.ts'
import { askedFor, DocumentSearch, findByWords, ofLengthOne, type SearchQuestion, Shelves, type ShelvedDocument, VectorProblem } from '../index.ts'

const hasVector = await serverHasVector()
const at = new Date('2026-12-28T10:00:00Z')
const HOLDER = 'a test'

let t: TestStore
let owner: SQL
const model = madeUpVectorModel()
const models = madeUpModels(model)

const document = (name: string, title: string, ...parts: Array<string | [place: string, text: string]>): ShelvedDocument => ({
  name, title, about: { address: `https://files.acme.test/${name}` }, parts: parts.map((one) => (typeof one === 'string' ? { place: '', text: one } : { place: one[0], text: one[1] })),
})

/** Puts the documents on a shelf of its own and gives each part its vector, as the program does it. */
async function shelve(ownerName: string, documents: readonly ShelvedDocument[], { area = 'finance', withVectors = true, meaning = madeUpMeaning as (text: string) => Float32Array } = {}): Promise<SearchQuestion['shelf']> {
  const id = (await new Shelves({ store: t.store, clock: systemClock }).fill(area, 'release', ownerName, documents))!
  if (withVectors) {
    await t.store.inArea(area, async (tx) => {
      await addShelfModel(tx, id, { model: model.name, uses: {} }, at)
      for (;;) {
        const work = await takeSearchWork(tx, model.name, HOLDER, at, new Date(at.getTime() + 1000))
        if (!work) break
        const parts = await partsWithoutVector(tx, work, 0, 100_000)
        await addVectors(tx, work, parts.map(({ number, place, text }) => ({ number, vector: meaning([work.title, place, text].filter(Boolean).join('\n')) })))
        await endSearchWork(tx, work, HOLDER, at)
      }
    })
  }
  return { kind: 'release', owner: ownerName }
}

const searchWith = (more: Partial<ConstructorParameters<typeof DocumentSearch>[0]> = {}) => new DocumentSearch({ store: t.store, clock: systemClock, models, forVendor: async (_area, text) => text, ...more })
const titles = (answer: Awaited<ReturnType<DocumentSearch['ask']>>) => answer!.parts.map(({ of, number }) => `${of.title}#${number}`)

const HANDBOOK = [
  document('refund', 'Refund rules', ['Limits', 'We reimburse at most 80 euros a night.'], ['Time', 'The money is there after 14 days.']),
  document('kunden', 'Kundenhandbuch', ['Frist', 'Die Erstattung erfolgt binnen 14 Tagen.'], ['Versand', 'Die Lieferung dauert drei Tage.']),
  document('absence', 'Absence', ['Days', 'Everyone has 25 days of annual leave.']),
  document('parts', 'Spare parts', ['P-20', 'The pump P-20 has a warranty of two years.'], ['P-200', 'The pump P-200 has a warranty of five years.'], ['P-21', 'The pump P-21 has a warranty of one year.']),
]

const withPgvector = async (): Promise<void> => {
  await owner`create extension if not exists vector`
  expect((await makeSearchIndexes(t.ownerUrl)).problem).toBeNull()
}

beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

describe('the words', () => {
  const inMemory = async (question: string, documents: readonly ShelvedDocument[], most: number) => {
    const { chosen, more } = await searchDocuments(question, documents.map((of) => ({ ...of, parts: of.parts.map((part, i) => ({ ...part, number: i + 1 })) })), most)
    return { more, parts: chosen.map(({ of, text, place }) => ({ name: of.name, place, text })) }
  }

  test('of the index give the same parts in the same order as in memory', async () => {
    const random = randomFrom(1994)
    const vocabulary = ['refund', 'refunds', 'refunded', 'customer', 'customers', 'invoice', 'invoices', 'warranty', 'warranties', 'Erstattung', 'Erstattungen', 'Kunde', 'Kunden', 'Rechnung', 'Rechnungen', 'P-20', 'P-21', '4711', 'the', 'and', 'night', 'nightly', 'pay', 'payment', 'payments', '東京', 'Größe', 'Größen', 'x', 'it']
    const some = (many: number) => Array.from({ length: many }, () => random.pick(vocabulary))
    const documents = Array.from({ length: 60 }, (_, i) => document(`doc-${String(i).padStart(3, '0')}`, `${some(2).join(' ')} ${i}`, ...Array.from({ length: 1 + random.below(6) }, (_, n): [string, string] => [n % 2 === 0 ? some(1).join(' ') : '', `${some(3 + random.below(40)).join(' ')} number ${i} ${n}`])))
    const shelf = await shelve('random', documents, { withVectors: false })
    const { id } = (await t.store.inArea('finance', (tx) => takeShelf(tx, shelf.kind, shelf.owner)))!
    let asked = 0
    for (let i = 0; i < 80; i++) {
      const question = some(1 + random.below(5)).join(' ')
      const found = await t.store.inArea('finance', async (tx) => findByWords(tx, { shelf: id, edition: 1, question, most: 50, size: await sizeOfEdition(tx, id, 1) }))
      const got = { more: found.more, parts: found.parts.map(({ of, place, text }) => ({ name: of.name, place, text })) }
      expect({ question, got }).toEqual({ question, got: await inMemory(question, documents, 50) })
      if (got.parts.length > 0) asked++
    }
    expect(asked).toBeGreaterThan(60)
  })

  test('that nothing has give nothing, and so does a question without a word', async () => {
    const shelf = await shelve('words-nothing', HANDBOOK)
    for (const question of ['zebra', '???', '', '   ', "' & | ! :* \\ ' ( ) <->"]) {
      const answer = await searchWith().ask({ areaId: 'finance', shelf, question, by: 'words', limit: 10 })
      expect({ question, parts: titles(answer), more: answer!.more }).toEqual({ question, parts: [], more: false })
    }
  })

  test('are found with signs that mean something to PostgreSQL', async () => {
    const shelf = await shelve('words-signs', [document('a', "O'Brien & Sons", "The contract of O'Brien: 100% | a:b*c \\ d, C++ and C#, a_b, <b>bold</b>")])
    for (const question of ["O'Brien", "contract' & 'x", 'a:b*', 'C++', '100%', 'bold</b>']) expect({ question, found: titles(await searchWith().ask({ areaId: 'finance', shelf, question, by: 'words', limit: 10 })).length }).toEqual({ question, found: 1 })
  })
})

describe('the words of a large shelf (#1964)', () => {
  /** As if 100 parts were very many. */
  const limits = { ofAWord: 100, counted: 200, look: 100, read: 50 }
  type Asked = Partial<Parameters<typeof findByWords>[1]>
  const idOf = async (shelf: SearchQuestion['shelf']) => (await t.store.inArea('finance', (tx) => takeShelf(tx, shelf.kind, shelf.owner)))!.id
  const ask = (shelf: string, question: string, more: Asked = {}) =>
    t.store.inArea('finance', async (tx) => findByWords(tx, { shelf, edition: 1, question, most: 5, size: await sizeOfEdition(tx, shelf, 1), limits, ...more }))
  const named = ({ parts }: Awaited<ReturnType<typeof ask>>) => parts.map(({ of, number }) => `${of.name}#${number}`)
  /** Every part says "office", most say "printer" or "invoice", and only one says both and "toner" too. */
  const office = (name: string) =>
    shelve(name, Array.from({ length: 40 }, (_, d) => document(`d${String(d).padStart(2, '0')}`, `Text ${d}`, ...Array.from({ length: 20 }, (_, i) =>
      d === 31 && i === 7 ? 'In this office the toner of the printer stands on the invoice.' : `The office ${d % 2 === 0 ? 'printer' : 'invoice'} has the number ${1000 + d * 20 + i}.${d < 6 ? ' Its toner is black.' : ''}`,
    ))), { withVectors: false })

  test('most of the best parts are found, although nobody counts the parts of a frequent word', async () => {
    const random = randomFrom(1964)
    const vocabulary = Array.from({ length: 1500 }, () => Array.from({ length: 4 + random.below(7) }, () => 'abcdefghijklmnopqrstuvwxyz'[random.below(26)]).join(''))
    // as in a language: a few words are nearly everywhere, and most are rare. And each document has words that it says again and again
    const word = () => vocabulary[Math.floor(vocabulary.length ** (random.below(1_000_000) / 1_000_000)) - 1]!
    const documents = Array.from({ length: 100 }, (_, d) => {
      const subject = Array.from({ length: 6 }, word)
      return document(`d${String(d).padStart(3, '0')}`, 'Text', ...Array.from({ length: 20 }, () => Array.from({ length: 20 + random.below(40) }, () => (random.below(5) === 0 ? random.pick(subject) : word())).join(' ')))
    })
    const shelf = await idOf(await shelve('large', documents, { withVectors: false }))
    await owner`analyze search_parts`
    const inMemory = documents.map((of) => ({ ...of, parts: of.parts.map((part, i) => ({ ...part, number: i + 1 })) }))
    let [all, found, first] = [0, 0, 0]
    for (let i = 0; i < 60; i++) {
      const text = random.pick(random.pick(documents).parts).text.split(' ')
      const question = [...Array.from({ length: 1 + random.below(4) }, () => random.pick(text)), ...Array.from({ length: random.below(4) }, word)].join(' ')
      const best = (await searchDocuments(question, inMemory, 5)).chosen.map(({ of, text }) => `${of.name} ${text}`)
      const got = (await ask(shelf, question)).parts.map(({ of, text }) => `${of.name} ${text}`)
      expect(got).toHaveLength(5)
      all += best.length
      found += got.filter((one) => best.includes(one)).length
      if (got[0] === best[0]) first++
    }
    // as each word was looked up by itself, and only some of its parts were taken, these were 45 of 100 and 54 of 100
    expect(found / all).toBeGreaterThan(0.75)
    expect(first / 60).toBeGreaterThan(0.75)
  }, 60_000)

  test('of parts with a rare word, those that have the frequent ones as well come first', async () => {
    const shelf = await idOf(await office('rare and frequent'))
    await owner`analyze search_parts`
    // 121 parts have "toner". The one with all three words is the last of them, and would not be among those that are looked at
    expect(named(await ask(shelf, 'toner of the printer on an invoice', { limits: { ...limits, ofAWord: 200, look: 60 } }))[0]).toBe('d31#8')
    // a word that nobody has written changes nothing
    expect(named(await ask(shelf, 'toner of the printer on an invoice of zebras', { limits: { ...limits, ofAWord: 200, look: 60 } }))[0]).toBe('d31#8')
    // only these parts have the rare word, and all say "office"
    const answer = await ask(shelf, 'office 1005')
    expect(named(answer)[0]).toBe('d00#6')
    expect(answer).toMatchObject({ more: true })
  })

  test('a question of frequent words alone finds the parts that have all of them, also right after the documents came, when PostgreSQL knows nothing of them yet', async () => {
    await owner`delete from pg_statistic where starelid = 'search_parts'::regclass`
    const shelf = await idOf(await office('only frequent'))
    for (const known of [false, true]) {
      if (known) await owner`analyze search_parts`
      expect({ known, best: named(await ask(shelf, 'printer invoice'))[0] }).toEqual({ known, best: 'd31#8' })
      expect({ known, best: named(await ask(shelf, 'invoice toner printer office'))[0] }).toEqual({ known, best: 'd31#8' })
      // a single word that is everywhere: some of the parts, and that there are more
      const office = await ask(shelf, 'office')
      expect({ known, parts: office.parts.length, more: office.more }).toEqual({ known, parts: 5, more: true })
    }
  }, 20_000)

  test('nobody finds what they may not read or what does not fit, whichever way it goes', async () => {
    const shelf = await idOf(await office('for some'))
    await owner`update search_documents set readers = case name when 'd31' then array['role:hr'] when 'd01' then array['role:hr', 'role:it'] else array['role:it'] end, fields = jsonb_build_object('even', jsonb_build_array((right(name, 1)::int % 2 = 0)::text)) where shelf_id = ${shelf}::uuid`
    await owner`analyze search_parts`
    const even = [{ field: 'even', is: 'equals', orEmpty: false, values: ['true'] }]
    for (const question of ['printer invoice', 'toner printer invoice office', '1005 office', 'office', 'toner 1627']) {
      const it = await ask(shelf, question, { reader: ['role:it'], most: 50 })
      expect(it.parts.length).toBeGreaterThan(0)
      expect({ question, hidden: named(it).filter((one) => one.startsWith('d31')) }).toEqual({ question, hidden: [] })
      expect({ question, odd: named(await ask(shelf, question, { where: even, most: 50 })).filter((one) => Number(one.slice(1, 3)) % 2 === 1) }).toEqual({ question, odd: [] })
      // two of the 40 documents: each part is looked at, or the index is asked, and both say the same
      const [each, index] = [await ask(shelf, question, { reader: ['role:hr'], most: 50, fits: 40 }), await ask(shelf, question, { reader: ['role:hr'], most: 50 })]
      expect({ question, others: named(each).filter((one) => !/^d(31|01)/.test(one)) }).toEqual({ question, others: [] })
      expect({ question, best: named(index).slice(0, 1) }).toEqual({ question, best: named(each).slice(0, 1) })
      expect({ question, nobody: named(await ask(shelf, question, { reader: ['role:nobody'] })) }).toEqual({ question, nobody: [] })
    }
  }, 20_000)

  test('a code is found, although each of its words is everywhere', async () => {
    const shelf = await idOf(await shelve('codes everywhere', Array.from({ length: 30 }, (_, d) => document(`d${d}`, `Text ${d}`, ...Array.from({ length: 20 }, (_, i) => (d === 17 && i === 3 ? 'The rule AB-12 holds.' : i % 2 === 0 ? 'The rule AB says so.' : 'It takes 12 days.')))), { withVectors: false }))
    await owner`analyze search_parts`
    expect(named(await ask(shelf, 'What does AB-12 say?'))[0]).toBe('d17#4')
  })

  test('what is asked for: the rare words, how much the frequent ones say, and these together', () => {
    const words = ['toner', 'printer', 'invoice', 'office']
    const { few, often, together, some } = askedFor(words, [0], new Map([[3, 1000], [1, 500], [2, 100]]), 1000)
    expect(few).toEqual(["'tone':*"])
    expect(often.map(({ asked }) => asked)).toEqual(["'invoi':*", "'print':*", "'offic':*"])
    // each says less than the one before, and what is in every part says nearly nothing, so nobody waits for it
    expect(often.map(({ says }) => Math.round(says * 100) / 100)).toEqual([2.3, 0.69, 0])
    expect(together).toBe("'invoi':* & 'print':*")
    expect(some).toEqual(["'invoi':* & 'print':* & 'offic':*", "'invoi':* & 'print':*", "'invoi':* & 'offic':*", "'invoi':*", "'print':* & 'offic':*", "'print':*", "'offic':*"])
    // no more than four of them are taken together, however long the question is
    const long = askedFor(Array.from({ length: 12 }, (_, i) => `word${i}`), [], new Map(Array.from({ length: 12 }, (_, i) => [i, 100 + i])), 1000)
    expect([long.often.length, long.together!.split(' & ').length, long.some.length]).toEqual([12, 4, 15])
    expect(askedFor(['toner'], [0], new Map(), 1000)).toEqual({ few: ["'tone':*"], often: [], together: null, some: [] })
  })
})

describe('in the order of the settings of a base (KBS-4)', () => {
  const how = { meaning: 0.6, least: 0, once: false, sort: false }
  let shelf: SearchQuestion['shelf']
  beforeAll(async () => {
    shelf = await shelve('ordered', [...HANDBOOK, document('times', 'Times', 'Missing entries are reported on the next morning.'), document('night', 'Night', 'The night watch opens the door.', 'The night bell rings twice.')])
  })
  const asked = async (question: string, more: Partial<SearchQuestion> = {}, search = searchWith()) => (await search.ask({ areaId: 'finance', shelf, question, by: 'words', limit: 5, how, ...more }))!
  const scoreOf = async (question: string) => (await asked(question)).parts[0]?.score ?? 0

  test('a rare word of the question says more than one that is in many parts, and one that nobody has written says the most', async () => {
    // both have one of two words, and the other word is in no document
    expect(await scoreOf('weather morning')).toBeGreaterThan(0)
    expect(await scoreOf('weather morning')).toBeLessThan(0.5)
    expect(await scoreOf('weather night')).toBeLessThan(await scoreOf('weather morning'))
    expect(await scoreOf('missing morning')).toBe(1)
    expect((await asked('night warranty P-20')).parts[0]).toMatchObject({ place: 'P-20' })
  })

  test('the model of a vendor that reads the best parts again gets only what the rules of the area let through', async () => {
    const read: Array<{ question: string; texts: readonly string[] }> = []
    const sorting = { name: 'vendor-1', isHere: false, labels: [], reads: 50, letters: null, withinMs: 500, scores: async (question: string, texts: readonly string[]) => (read.push({ question, texts }), texts.map((_, at) => at)) }
    const all = Object.assign(madeUpModels(model), { sorter: sorting })
    const sorted = { how: { ...how, sort: true }, limit: 10 }
    expect(await asked('night warranty', sorted, searchWith({ models: all, forVendor: async () => null }))).toMatchObject({ sortedBy: null, notSorted: 'kept' })
    expect(read).toEqual([])
    const hidden = await asked('night warranty', sorted, searchWith({ models: all, forVendor: async (_area, what) => JSON.parse(JSON.stringify(what).replaceAll('two years', '[hidden]')) as typeof what }))
    expect(hidden).toMatchObject({ sortedBy: 'vendor-1', notSorted: null })
    expect(JSON.stringify(read)).toContain('[hidden]')
    expect(JSON.stringify(read)).not.toContain('two years')
    // who asked still gets the text itself: it is theirs
    expect(JSON.stringify(hidden.parts)).toContain('two years')
    expect(await asked('night warranty', sorted, searchWith({ models: all, forVendor: async () => { throw new VectorProblem('away', 'The check does not answer.') } }))).toMatchObject({ notSorted: 'away' })
  })

  test('for the run of a package, what goes to a vendor is held to the rules of its release: the question, the draft and the parts', async () => {
    const sorting = { name: 'vendor-1', isHere: false, labels: [], reads: 50, letters: null, withinMs: 500, scores: async (_question: string, texts: readonly string[]) => texts.map((_, at) => at) }
    const away = madeUpModels({ ...model, isHere: false })
    const all = Object.assign(away, { sorter: sorting })
    const looked: Array<[unknown, string | undefined]> = []
    const search = searchWith({ models: all, forVendor: async (_area, what, _model, release) => (looked.push([typeof what === 'string' ? what : 'parts', release]), what) })
    await asked('night warranty', { how: { ...how, sort: true }, limit: 10, by: 'both', draft: 'A pump has one', forRelease: 'digest-1' }, search)
    expect(looked).toEqual([['night warranty', 'digest-1'], ['A pump has one', 'digest-1'], ['parts', 'digest-1']])
    looked.length = 0
    await asked('night warranty', { how: { ...how, sort: true }, by: 'both', limit: 10 }, search)
    expect(looked.map(([, release]) => release)).toEqual([undefined, undefined])
  })
})

describe.each([['with pgvector', false], ['without pgvector', true]] as const)('%s', (_name, neverPgvector) => {
  const skips = !neverPgvector && !hasVector
  const search = () => searchWith({ neverPgvector })
  const ask = (shelf: SearchQuestion['shelf'], question: string, by: SearchQuestion['by'], limit = 10, areaId = 'finance') => search().ask({ areaId, shelf, question, by, limit })
  const own = (name: string) => `${name} ${neverPgvector ? 'one by one' : 'pgvector'}`

  beforeAll(async () => {
    if (skips) return
    if (!neverPgvector) await withPgvector()
  })

  test.skipIf(skips)('the meaning finds what the words do not, in another language, too', async () => {
    const shelf = await shelve(own('meaning'), HANDBOOK)
    expect(await search().hasPgvector('finance')).toBe(!neverPgvector)
    expect(titles(await ask(shelf, 'vacation', 'words'))).toEqual([])
    const answer = await ask(shelf, 'How much vacation do I get?', 'both')
    expect(titles(answer)).toEqual(['Absence#1'])
    expect(answer).toMatchObject({ more: false, without: null, model: model.name, counts: { words: 0, meaning: 1, both: 0 } })
    expect(answer!.parts[0]).toMatchObject({ by: 'meaning', inWords: null, inMeaning: 1, place: 'Days', text: 'Everyone has 25 days of annual leave.', of: { name: 'absence', about: { address: 'https://files.acme.test/absence' } } })
    expect(answer!.parts[0]!.likeness).toBeGreaterThan(0.5)
    // asked in German, found in English: its title says "refund", and the text of each part something like it
    expect(titles(await ask(shelf, 'Erstattung', 'meaning')).sort()).toEqual(['Kundenhandbuch#1', 'Refund rules#1', 'Refund rules#2'])
  })

  test.skipIf(skips)('both lists come together: what is in both stands above what is in one', async () => {
    const shelf = await shelve(own('both'), HANDBOOK)
    const answer = (await ask(shelf, 'Erstattung in 14 Tagen', 'both'))!
    expect(answer.parts[0]).toMatchObject({ of: { title: 'Kundenhandbuch' }, number: 1, by: 'both', inWords: 1 })
    expect(answer.counts.both).toBeGreaterThanOrEqual(1)
    expect(answer.counts.meaning).toBeGreaterThanOrEqual(1)
    expect(answer.parts.map(({ score }) => score)).toEqual([...answer.parts.map(({ score }) => score)].sort((a, b) => b - a))
    // the meaning alone gives the order of the likeness, and no part that only shares a word
    const meaning = (await ask(shelf, 'Erstattung in 14 Tagen', 'meaning'))!
    expect(meaning.parts.map(({ likeness }) => likeness)).toEqual([...meaning.parts.map(({ likeness }) => likeness!)].sort((a, b) => b - a))
    expect(meaning.parts.every(({ by, inWords }) => by === 'meaning' && inWords === null)).toBe(true)
  })

  test.skipIf(skips)('a code comes first when a text has exactly this one', async () => {
    const shelf = await shelve(own('codes'), HANDBOOK)
    for (const [question, first] of [['P-20', 'Spare parts#1'], ['p-21 warranty', 'Spare parts#3'], ['What is the warranty of P-200?', 'Spare parts#2'], ['P‑20', 'Spare parts#1']] as const) {
      expect({ question, first: titles(await ask(shelf, question, 'both'))[0] }).toEqual({ question, first })
    }
    model.questions.length = 0
    expect((await ask(shelf, 'P-20', 'both'))!.without).toBe('only_codes')
    expect(model.questions).toEqual([])

    // also where both lists have another part above it: that one says more of the question, and is about another pump
    const above = await shelve(own('codes below'), [document('all', 'Warranty of a pump', 'The warranty period of a pump, and how long the warranty is.'), document('box', 'Boxes', 'P-20 comes in a box.')])
    const question = 'How long is the warranty period of the pump P-20?'
    expect((await ask(above, question, 'both'))!.parts.map(({ of, inWords, inMeaning }) => [of.title, inWords, inMeaning === null])).toEqual([['Boxes', 2, true], ['Warranty of a pump', 1, false]])
  })

  test.skipIf(skips)('one source under two names is one answer, which names the other one', async () => {
    const text = ['Rules', 'We reimburse travel within 30 days.'] as [string, string]
    const shelf = await shelve(own('doubles'), [document('b-copy', 'Travel (copy)', text), document('a-travel', 'Travel', text), document('c', 'Something else', 'Nothing about it')])
    for (const [question, by] of [['travel', 'words'], ['Erstattung', 'meaning'], ['travel reimburse', 'both']] as const) {
      const { parts } = (await ask(shelf, question, by))!
      expect({ by, parts: parts.map(({ of, alsoIn }) => [of.name, alsoIn.map(({ name }) => name)]) }).toEqual({ by, parts: [['a-travel', ['b-copy']]] })
    }
  })

  test.skipIf(skips)('the answer has at most `limit` parts and says that there are more', async () => {
    const shelf = await shelve(own('limit'), Array.from({ length: 30 }, (_, i) => document(`d${i}`, `Note ${i}`, `The refund number ${i} was paid.`)))
    for (const by of ['words', 'meaning', 'both'] as const) {
      const answer = (await ask(shelf, 'refund', by, 3))!
      expect({ by, parts: answer.parts.length, more: answer.more }).toEqual({ by, parts: 3, more: true })
      expect(new Set(titles(answer)).size).toBe(3)
    }
    expect((await ask(shelf, 'refund', 'both', 30))!.more).toBe(false)
  })

  test.skipIf(skips)('nobody finds what stands on another shelf, in another area, or in another edition', async () => {
    const [mine, other] = [await shelve(own('mine'), [document('a', 'Mine', 'We refund within 7 days.')]), await shelve(own('other'), [document('a', 'Other', 'We refund within 9 days.')])]
    await shelve(own('mine'), [document('a', 'Sales', 'We refund within 11 days.')], { area: 'sales' })
    for (const by of ['words', 'meaning', 'both'] as const) {
      expect(titles(await ask(mine, 'refund', by))).toEqual(['Mine#1'])
      expect(titles(await ask(other, 'refund', by))).toEqual(['Other#1'])
      expect(titles(await ask(mine, 'refund', by, 10, 'sales'))).toEqual(['Sales#1'])
      expect(await ask(other, 'refund', by, 10, 'sales')).toBeNull()
      expect(titles(await search().ask({ areaId: 'finance', shelf: mine, question: 'refund', by, limit: 10, edition: 1 }))).toEqual(['Mine#1'])
    }
    await owner`update search_documents set editions = '{[2,)}' where title = 'Mine'`
    for (const by of ['words', 'meaning', 'both'] as const) {
      expect(titles(await ask(mine, 'refund', by))).toEqual([])
      expect(titles(await search().ask({ areaId: 'finance', shelf: mine, question: 'refund', by, limit: 10, edition: 2 }))).toEqual(['Mine#1'])
    }
  })

  test.skipIf(skips)('those that are equally near always come in the same order', async () => {
    const shelf = await shelve(own('equal'), Array.from({ length: 40 }, (_, i) => document(`equal-${i}`, `Equal ${i}`, `The text of number ${i}.`)), { meaning: () => madeUpMeaning('the same') })
    const inOrder = async () => (await search().ask({ areaId: 'finance', shelf, question: 'What is the same?', by: 'meaning', limit: 20 }))!.parts.map(({ document: id }) => id)
    const first = await inOrder()
    expect(first).toHaveLength(20)
    expect(first).toEqual(first.toSorted())
    // from then on PostgreSQL reads the documents in the order of the table, where a changed one stands at another place
    await owner`update search_documents set editions = '{[1,9)}' where id = any(array(select jsonb_array_elements_text(${JSON.stringify(first.slice(0, 7))}::text::jsonb)::uuid))`
    await owner`analyze search_documents, search_work`
    expect(await inOrder()).toEqual(first)
  })

  test.skipIf(skips)('both ways of comparing give the same parts', async () => {
    const random = randomFrom(50)
    const others = ['apple', 'river', 'stone', 'cloud', 'paper', 'glass', 'metal', 'wood', 'sand', 'wind', 'grass', 'snow', 'rain', 'fire', 'salt', 'milk', 'bread', 'lamp', 'door', 'roof']
    const vocabulary = ['refund', 'urlaub', 'outage', 'cancel', 'delivery', 'price', ...others]
    const shelf = await shelve(own('same'), Array.from({ length: 40 }, (_, i) => document(`d${i}`, `Text ${i}`, ...Array.from({ length: 10 }, (_, n) => `${Array.from({ length: 8 }, () => random.pick(vocabulary)).join(' ')} ${i} ${n}`))))
    for (const question of ['urlaub apple', 'price of delivery', 'refund stone cloud paper']) {
      const [a, b] = [await searchWith({ neverPgvector: true }).ask({ areaId: 'finance', shelf, question, by: 'meaning', limit: 20 }), await ask(shelf, question, 'meaning', 20)]
      expect(b!.parts.map(({ likeness }) => likeness!.toFixed(3))).toEqual(a!.parts.map(({ likeness }) => likeness!.toFixed(3)))
    }
  })
})

describe('the indexes of PostgreSQL', () => {
  const scans = async (index: string): Promise<number> => Number((await owner`select idx_scan::int as n from pg_stat_user_indexes where indexrelname = ${index}`)[0]?.n ?? 0)
  const usedBy = async (index: string, work: () => Promise<unknown>): Promise<boolean> => {
    const before = await scans(index)
    await work()
    // a connection hands in what it has counted at the end of a transaction, a second later or so: one that nobody uses keeps it for ten seconds, so each of them gets one
    for (let i = 0; i < 40; i++) {
      if ((await scans(index)) > before) return true
      await Promise.all(Array.from({ length: 20 }, () => t.store.inArea('finance', (tx) => takeShelf(tx, 'release', 'nothing'))))
      await Bun.sleep(100)
    }
    return false
  }

  test('find the words, although row-level security holds every table to its area', async () => {
    const shelf = await shelve('index of words', Array.from({ length: 300 }, (_, i) => document(`d${i}`, `Text ${i}`, ...Array.from({ length: 10 }, (_, n) => `This part ${n} says something about topic${i}.`))), { withVectors: false })
    expect(await usedBy('search_parts_words_idx', async () => expect(titles(await searchWith().ask({ areaId: 'finance', shelf, question: 'topic77', by: 'words', limit: 3 }))).toHaveLength(3))).toBe(true)
  }, 20_000)

  test.skipIf(!hasVector)('give the nearest vectors of a large shelf, and still as many as were asked for on a small one beside it', async () => {
    await withPgvector()
    // as a real model does it: every number says something, and what shares a word is nearer than what shares none
    const ofWord = new Map<string, Float32Array>()
    const meaning = (text: string): Float32Array => {
      const sum = new Float32Array(384)
      for (const word of wordsOf(text)) {
        if (!ofWord.has(word)) {
          const random = randomFrom(Bun.hash.crc32(word))
          ofWord.set(word, Float32Array.from({ length: 384 }, () => random.below(2000) / 1000 - 1))
        }
        ofWord.get(word)!.forEach((n, i) => (sum[i]! += n))
      }
      return ofLengthOne(sum)!
    }
    const names = Array.from({ length: 200 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`)
    // texts that are nearly the same, on this shelf and on another one: the index comes to such a group and finds no way out of it when it looks at too few
    const nearlyTheSame = (thing: string) => Array.from({ length: 6 }, (_, i) => document(`${thing}${i}`, thing, ...Array.from({ length: 100 }, (_, n) => `${`${thing} `.repeat(12)}${names[(i * 100 + n) % 200]}`)))
    await shelve('nearly the same texts', [...nearlyTheSame('confirmation'), ...nearlyTheSame('reminder')], { meaning })
    const large = await shelve('index of vectors', [
      ...nearlyTheSame('receipt'),
      ...Array.from({ length: 200 }, (_, i) => document(`d${i}`, names[i]!, ...Array.from({ length: 10 }, (_, n) => `${names[(i + n) % 200]} and ${names[(i * n) % 200]}`))),
    ], { meaning })
    const small = await shelve('small beside it', [document('a', 'Holiday', 'Everyone has 25 days.'), document('b', 'Leave', 'Ask your manager.')], { meaning })
    const near = async (shelf: SearchQuestion['shelf'], question: string, parts: number) =>
      t.store.inArea('finance', async (tx) => nearestParts(tx, { shelf: (await takeShelf(tx, shelf.kind, shelf.owner))!.id, edition: 1, model: model.name, vector: meaning(question), most: 10, parts }))
    // the index is quick because it does not look at everything: now and then it takes the next one for the nearest, and never one that is far away
    // each index is another one, because chance decides who gets the long ways: six of them, and none may lead somewhere else
    for (let index = 0; index < 6; index++) {
      await owner`drop index search_vectors_near_384`
      // one that ties each vector to fewer others is made again, as if it was missing
      if (index === 0) await owner`create index search_vectors_near_384 on search_vectors using hnsw ((embedding::halfvec(384)) halfvec_cosine_ops) where cardinality(embedding) = 384`
      expect((await makeSearchIndexes(t.ownerUrl)).made).toEqual(['search_vectors_near_384'])
      expect((await makeSearchIndexes(t.ownerUrl)).made).toEqual([])
      let found = 0
      for (let i = 0; i < 20; i++) {
        const question = `${names[i * 7]} ${names[i * 3 + 50]}`
        const [quick, exact] = [await near(large, question, 100_000), await near(large, question, 1)]
        expect([quick.length, exact.length]).toEqual([10, 10])
        expect(quick.map(({ likeness }) => likeness)).toEqual(quick.map(({ likeness }) => likeness).sort((a, b) => b - a))
        found += quick.filter(({ likeness }) => likeness >= exact.at(-1)!.likeness - 1e-6).length
      }
      expect(found).toBeGreaterThanOrEqual(190)
    }
    expect(await near(small, 'holiday', 100_000)).toHaveLength(2)
  }, 180_000)
})

describe('without the meaning, the words answer', () => {
  let shelf: SearchQuestion['shelf']
  beforeAll(async () => {
    shelf = await shelve('fallback', HANDBOOK)
  })
  const asked = async (search: DocumentSearch, by: SearchQuestion['by'] = 'both') => {
    const answer = (await search.ask({ areaId: 'finance', shelf, question: 'annual leave', by, limit: 5 }))!
    return { first: titles(answer)[0], without: answer.without, by: answer.parts[0]?.by, model: answer.model }
  }

  test('when nobody named a model', async () => {
    for (const by of ['both', 'meaning'] as const) expect(await asked(searchWith({ models: madeUpModels(null) }), by)).toEqual({ first: 'Absence#1', without: 'no_model', by: 'words', model: null })
  })
  test('while the vectors are being made', async () => {
    const fresh = await shelve('fallback without vectors', HANDBOOK, { withVectors: false })
    const answer = await searchWith().ask({ areaId: 'finance', shelf: fresh, question: 'annual leave', by: 'both', limit: 5 })
    expect({ first: titles(answer)[0], without: answer!.without }).toEqual({ first: 'Absence#1', without: 'not_ready' })
  })
  test('when the model does not answer, or refuses', async () => {
    const heard: string[] = []
    const away = madeUpVectorModel({ before: () => { throw new VectorProblem('away', 'There is no connection.') } })
    expect(await asked(searchWith({ models: madeUpModels(away), onWithout: (area, why, details) => heard.push(`${area} ${why} ${details}`) }))).toEqual({ first: 'Absence#1', without: 'away', by: 'words', model: null })
    expect(heard).toEqual(['finance away There is no connection.'])
    // what it says about this one question is no word about the model, and what is no answer of a model is not repeated
    const refuses = madeUpVectorModel({ before: () => { throw new VectorProblem('bad_request', 'It refused.') } })
    expect(await asked(searchWith({ models: madeUpModels(refuses) }))).toMatchObject({ first: 'Absence#1', without: 'no_vector' })
    expect(await asked(searchWith({ models: madeUpModels({ ...madeUpVectorModel(), question: async () => null }) }))).toMatchObject({ first: 'Absence#1', without: 'no_vector' })
    const breaks = madeUpVectorModel({ before: () => { throw new Error('annual leave of Mia') } })
    heard.length = 0
    expect(await asked(searchWith({ models: madeUpModels(breaks), onWithout: (area, why, details) => heard.push(`${area} ${why} ${details}`) }))).toMatchObject({ without: 'away' })
    expect(heard).toEqual(['finance away The model did not answer.'])
  })
  test('when the vector of the question comes too late, and the next time it is there', async () => {
    let let_go = () => {}
    const slow = madeUpVectorModel({ before: (kind) => (kind === 'question' ? new Promise((resolve) => (let_go = resolve)) : undefined) })
    const search = searchWith({ models: madeUpModels(slow) })
    const begun = performance.now()
    expect(await asked(search)).toMatchObject({ first: 'Absence#1', without: 'late' })
    expect(performance.now() - begun).toBeLessThan(6_500)
    let_go()
    await Bun.sleep(5)
    expect(await asked(search)).toMatchObject({ first: 'Absence#1', without: null, by: 'both' })
    expect(slow.questions).toHaveLength(1)
  }, 15_000)
  test('when the database takes too long to compare the parts, and then nobody asks it again for a minute', async () => {
    let asks = 0
    const code = { now: 'too_slow' as 'too_slow' | 'busy' }
    // a base with a million parts and no index: PostgreSQL ends the comparison after its time
    const store = Object.create(t.store, { inArea: { value: (area: string, work: (tx: AreaTx) => Promise<unknown>, label: string) => {
      if (label !== 'search.near' && label !== 'search.one_by_one') return t.store.inArea(area, work, label)
      asks++
      return Promise.reject(new StoreError(code.now, 'The database took too long.'))
    } } }) as typeof t.store
    const heard: string[] = []
    const search = searchWith({ store, onWithout: (_area, why) => heard.push(why) })
    for (const by of ['both', 'meaning'] as const) expect(await asked(search, by)).toEqual({ first: 'Absence#1', without: 'too_slow', by: 'words', model: null })
    expect({ asks, heard }).toEqual({ asks: 1, heard: ['too_slow', 'too_slow'] })
    // another shelf is another matter
    const other = await shelve('fallback of another', HANDBOOK)
    expect((await search.ask({ areaId: 'finance', shelf: other, question: 'annual leave', by: 'both', limit: 5 }))!.without).toBe('too_slow')
    expect(asks).toBe(2)
    // a database that is away has no words either
    code.now = 'busy'
    await expect(asked(searchWith({ store }))).rejects.toMatchObject({ code: 'busy' })
  })
  test('a model that is late three times in a row is not there', async () => {
    let isSlow = true
    const slow = madeUpVectorModel({ before: (kind) => (kind === 'question' && isSlow ? new Promise(() => {}) : undefined) })
    const search = searchWith({ models: madeUpModels(slow), questionWithinMs: 300 })
    const ways: unknown[] = []
    for (const question of ['annual leave a', 'annual leave b']) ways.push((await search.ask({ areaId: 'finance', shelf, question, by: 'both', limit: 1 }))!.without)
    isSlow = false
    ways.push((await search.ask({ areaId: 'finance', shelf, question: 'annual leave c', by: 'both', limit: 1 }))!.without)
    isSlow = true
    for (const question of ['annual leave d', 'annual leave e', 'annual leave f', 'annual leave g']) ways.push((await search.ask({ areaId: 'finance', shelf, question, by: 'both', limit: 1 }))!.without)
    expect(ways).toEqual(['late', 'late', null, 'late', 'late', 'away', 'away'])
  })
  test('a question that the area keeps from vendors is not sent, and one with a hidden value goes without it', async () => {
    const vendor = madeUpVectorModel({ isHere: false })
    const models = madeUpModels(vendor)
    expect(await asked(searchWith({ models, forVendor: async () => null }))).toMatchObject({ first: 'Absence#1', without: 'kept' })
    expect(vendor.questions).toEqual([])
    expect(await asked(searchWith({ models, forVendor: async (_area, what) => JSON.parse(JSON.stringify(what).replace('annual', '[own]')) as typeof what }))).toMatchObject({ without: null })
    expect(vendor.questions).toEqual(['[own] leave'])
  })
  test('a model that is not ready yet leaves the questions to the one before', async () => {
    const next = madeUpModels(model)
    next.now = madeUpVectorModel({ name: 'made-up@2:384' })
    expect(await asked(searchWith({ models: next }))).toMatchObject({ without: null, model: model.name })
  })
  test('whoever stops gets no answer', async () => {
    const stopped = AbortSignal.abort(new Error('stopped'))
    await expect(searchWith().ask({ areaId: 'finance', shelf, question: 'leave', by: 'both', limit: 5, signal: stopped })).rejects.toThrow('stopped')
  })
})
