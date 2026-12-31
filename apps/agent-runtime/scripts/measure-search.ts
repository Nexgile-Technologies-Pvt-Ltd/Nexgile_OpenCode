/**
 * Measures how long a search in many documents takes (#1994, docs/agents/search.md#measured): made-up parts with made-up vectors on one shelf,
 * asked by words, by meaning and by both, through the search that agents use. Then by both as a knowledge base can want it (#1997): in the order of
 * its settings, with no part twice, with only a tenth of the documents, or a single one of them, and for somebody who may read one in a hundred.
 * Last, the same questions with and without the age of the documents (KNW-9): nine of ten are three to twelve years old.
 *
 *     TEST_DATABASE_URL=postgres://… bun run apps/agent-runtime/scripts/measure-search.ts              100,000 parts
 *     … --parts 50000   another number        --without-pgvector   as on a server that has none        --most 200   the target in milliseconds
 *     … --parts 1000000 --most 300            (#1964) takes half an hour, 10 GB of disk, and a server with 2.3 GB in `maintenance_work_mem`
 *     … --read docs     how long the model on this machine reads 1,000 pages (of 1,800 characters) of the Markdown files in a folder, and how many
 *                       of the nearest parts the index of PostgreSQL finds there. --pages 200   another number        --processes 2   others work too
 *
 * It makes a database of its own and drops it at the end. The exit code is 0 when 95 of 100 searches of each kind by both take less than the target and
 * the age adds less than 5 ms, or when the pages are read within 5 minutes, 1 when not, and 2 for a wrong call. The vector of the question is not in the numbers: the model on this
 * machine takes 20 to 40 ms for it.
 */
import { Glob, SQL } from 'bun'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { DocumentSearch, type HowToOrder, modelHere, SearchIndexer, type SearchQuestion, type ShelvedDocument, type VectorModel } from '@nexgile/agent-runtime/search'
import { partsOfDocument } from '@nexgile/agent-spec/documents'
import { SEARCH_WAYS, type SearchWay } from '@nexgile/agent-spec/schema'
import { buildSearchIndexes, migrateStore, nearestParts, shelfWord, type Store, takeShelf } from '@nexgile/agent-runtime/store'
import { createTestStore } from '@nexgile/agent-runtime/store/testing'
import { devModelDir } from '@nexgile/text-vectors/model'

const PARTS_IN_A_DOCUMENT = 100
const WORDS_IN_A_PART = 200
const AT_ONCE = 10_000
const SIZE = 384
/** 30 lines of 60 characters. */
const CHARACTERS_ON_A_PAGE = 1_800
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'

/** What somebody could ask about the documentation of this repository. */
const QUESTIONS = [
  'How do I back up the database?', 'Who may approve a release?', 'What happens when the model does not answer?', 'Wie richte ich die Anmeldung ein?', 'Where are secrets kept?', 'How long is a record kept?', 'Wie stoppe ich einen Agenten?',
  'What does a limit do?', 'How is a connection tested?', 'Wie bekomme ich eine E-Mail bei einem Fehler?', 'How do I install it without internet?', 'What is written to the log?', 'Which roles are there?', 'Wie teste ich ein Paket?', 'How do I go back to the version before?',
  'What does an agent hear of a document?', 'How are costs counted?', 'Welche Datenbank brauche ich?', 'How do I restore a backup?', 'What is a rule?', 'How does a person sign in?', 'Wie lange dauert eine Suche?', 'How do I add a language?', 'Who sees a run?', 'What is a workflow?',
]

/** The same numbers in each run (mulberry32), so that two runs measure the same texts. */
function numbersFrom(seed: number): (end: number) => number {
  let state = seed
  return (end) => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * end)
  }
}

async function measure({ parts, most, neverPgvector }: { parts: number; most: number; neverPgvector: boolean }): Promise<boolean> {
  const below = numbersFrom(1994)
  const anyOf = <T,>(list: readonly T[]): T => list[below(list.length)]!
  const vocabulary = Array.from({ length: 20_000 }, () => Array.from({ length: 4 + below(7) }, () => LETTERS[below(LETTERS.length)]).join(''))
  /** As in a language: a few words come in nearly every part, and most in very few. */
  const word = (): string => vocabulary[Math.floor(vocabulary.length ** (below(1_000_000) / 1_000_000)) - 1]!
  /** Texts about the same thing lie near to each other, and there are many things. */
  const things = Array.from({ length: 500 }, () => Array.from({ length: SIZE }, () => below(2000) / 1000 - 1))
  const about = (thing: readonly number[]): Float32Array => {
    const vector = thing.map((n) => n + (below(2000) / 1000 - 1) * 0.6)
    const length = Math.hypot(...vector)
    return Float32Array.from(vector, (n) => n / length)
  }
  const said = (what: string, begun: number) => console.log(`${what}: ${((performance.now() - begun) / 1000).toFixed(1)} s`)

  const t = await createTestStore({ statementTimeoutMs: 60_000 })
  const owner = new SQL(t.ownerUrl, { max: 1 })
  try {
    let begun = performance.now()
    const shelf = Bun.randomUUIDv7()
    const model = 'made-up@1:384'
    await t.store.inArea('finance', (tx) => takeShelf(tx, 'release', 'large', { id: shelf, at: new Date() }))
    await owner`select set_config('agent_runtime.area_id', '*', false)`
    await owner`insert into search_models (area_id, shelf_id, model, uses, made_at, ready_at) values ('finance', ${shelf}, ${model}, '{}', now(), now())`
    for (let first = 0; first < parts; first += AT_ONCE) {
      const documents = Array.from({ length: Math.ceil(Math.min(AT_ONCE, parts - first) / PARTS_IN_A_DOCUMENT) }, () => Bun.randomUUIDv7())
      await owner`insert into search_documents (area_id, id, shelf_id, name, title, digest, parts, words, fields, about, readers)
        select 'finance', x::uuid, ${shelf}, x, 'Text', x, ${PARTS_IN_A_DOCUMENT}, ${PARTS_IN_A_DOCUMENT * WORDS_IN_A_PART}, jsonb_build_object('tenth', jsonb_build_array((n % 10)::text), 'number', jsonb_build_array((n + ${first / PARTS_IN_A_DOCUMENT})::text)),
          jsonb_build_object('notes', '[]'::jsonb, 'changedAt', to_jsonb(now() - make_interval(days => case when n % 10 = 3 then 1 + floor(random() * 300)::int else 1100 + floor(random() * 3300)::int end))), array['role:most'] || case when n % 100 = 1 then array['role:few'] else '{}' end
        from jsonb_array_elements_text(${JSON.stringify(documents)}::text::jsonb) with ordinality o (x, n)`
      for (let from = 0; from < documents.length; from += 10) {
        const rows = documents.slice(from, from + 10).flatMap((id) =>
          Array.from({ length: PARTS_IN_A_DOCUMENT }, (_, i) => {
            const words = Array.from({ length: WORDS_IN_A_PART }, word)
            return { d: id, n: i + 1, t: words.join(' '), w: [...new Set(words), shelfWord(shelf)].map((one) => `'${one}'`).join(' '), v: `{${Array.from(about(anyOf(things)), (n) => n.toFixed(5)).join(',')}}` }
          }),
        )
        const some = JSON.stringify(rows)
        await owner`insert into search_parts (area_id, document_id, number, shelf_id, length, place, text, words) select 'finance', d, n, ${shelf}, ${WORDS_IN_A_PART}, '', t, w::tsvector from jsonb_to_recordset(${some}::text::jsonb) as r (d uuid, n int, t text, w text)`
        await owner`insert into search_vectors (area_id, document_id, model, number, shelf_id, embedding) select 'finance', d, ${model}, n, ${shelf}, v::real[] from jsonb_to_recordset(${some}::text::jsonb) as r (d uuid, n int, v text)`
      }
    }
    said(`${parts.toLocaleString('en-US')} parts written`, begun)
    begun = performance.now()
    if (!neverPgvector) {
      await owner`create extension vector`
      const { left, problem } = await buildSearchIndexes(t.ownerUrl, { onProgress: ({ index, percent }) => console.log(`${index}: ${percent ?? '?'} %`) })
      if (left.length > 0) throw new Error(`No index: ${left.join(', ')}. ${problem ?? ''}`)
      said('the indexes over the vectors', begun)
    }
    for (const table of ['search_parts', 'search_vectors', 'search_documents']) await owner.unsafe(`vacuum analyze ${table}`)
    const [size] = await owner`
      select sum(pg_table_size(c.oid))::float8 as rows, sum(pg_indexes_size(c.oid))::float8 as indexes, max(pg_relation_size(to_regclass('search_vectors_near_384')))::float8 as near
      from pg_class c where c.relname in ('search_parts', 'search_vectors', 'search_documents')`
    const kb = (bytes: number | null) => `${((bytes ?? 0) / parts / 1000).toFixed(1)} kB`
    console.log(`one part takes ${kb(size.rows)} in the tables and ${kb(size.indexes)} in the indexes, of which the one of pgvector has ${kb(size.near)}`)

    if (!neverPgvector) console.log(`the index of PostgreSQL finds ${(await foundByIndex(t.store, { shelf, model, questions: Array.from({ length: 50 }, () => about(anyOf(things))) })).toFixed(1)} of 100 of the nearest parts`)
    let vector = about(things[0]!)
    const asked: VectorModel = { name: model, called: [model], isHere: true, labels: [], least: null, scale: null, atOnce: 1, sideBySide: 1, question: async () => vector, passages: () => Promise.reject(new Error('All parts have their vectors.')) }
    const search = new DocumentSearch({ store: t.store, clock: systemClock, models: { of: () => ({ model: asked, uses: { connection: 'made-up', model } }), again: () => null, by: () => null, sorting: () => null, close: async () => {} }, forVendor: async (_area, what) => what, neverPgvector })
    let isFast = true
    const how: HowToOrder = { meaning: 0.6, least: 0, once: true, sort: false, age: null }
    const only = (field: string, value: string) => ({ how, where: [{ field, is: 'equals' as const, orEmpty: false, values: [value] }] })
    const ways: Array<[string, Pick<SearchQuestion, 'by' | 'how' | 'where' | 'reader'>]> = [
      ...SEARCH_WAYS.map((by): [string, { by: SearchWay }] => [by, { by }]),
      ['both, by settings', { by: 'both', how }], ['both, in a tenth of the documents', { by: 'both', ...only('tenth', '3') }], ['both, in one document', { by: 'both', ...only('number', '7') }],
      ['both, for one who may read each', { by: 'both', reader: ['role:most'] }], ['both, for one who may read one in a hundred', { by: 'both', reader: ['role:few'] }],
    ]
    for (const [name, asks] of ways) {
      const times: number[] = []
      // the first ones bring the pages of the indexes into memory
      for (let i = -5; i < 100; i++) {
        vector = about(anyOf(things))
        const { ms, without } = (await search.ask({ areaId: 'finance', shelf: { kind: 'release', owner: 'large' }, question: `${Array.from({ length: 2 + below(6) }, word).join(' ')} q${i + 5}?`, ...asks, limit: 10 }))!
        if (without !== null) throw new Error(`The meaning was not compared: ${without}`)
        if (i >= 0) times.push(ms)
      }
      times.sort((a, b) => a - b)
      const [half, nearlyAll, longest] = [times[49]!, times[94]!, times[99]!].map(Math.round)
      console.log(`${name}: half of the searches within ${half} ms, 95 of 100 within ${nearlyAll} ms, the longest ${longest} ms`)
      if (asks.by === 'both') isFast &&= nearlyAll! < most
    }
    const age = { days: 400, floor: 0.3, day: 'changed' as const, field: null, today: new Date().toISOString().slice(0, 10), timeZone: 'UTC' }
    const [without, withIt, more]: [number[], number[], number[]] = [[], [], []]
    for (let i = -5; i < 100; i++) {
      vector = about(anyOf(things))
      const question = `${Array.from({ length: 2 + below(6) }, word).join(' ')} a${i + 5}?`
      const ask = async (its: typeof age | null): Promise<number> => (await search.ask({ areaId: 'finance', shelf: { kind: 'release', owner: 'large' }, question, by: 'both', how: { ...how, age: its }, limit: 10 }))!.ms
      // the second one finds more in the memory, so each is the second one as often as the other
      const [none, some] = i % 2 === 0 ? [await ask(null), await ask(age)] : (([some, none]) => [none, some])([await ask(age), await ask(null)] as [number, number])
      if (i < 0) continue
      without.push(none!)
      withIt.push(some!)
      more.push(some! - none!)
    }
    const at = (all: number[], share: number): string => all.toSorted((a, b) => a - b)[Math.floor(all.length * share)]!.toFixed(1)
    console.log(`the same questions without the age: half within ${at(without, 0.5)} ms, 95 of 100 within ${at(without, 0.95)} ms. With it: ${at(withIt, 0.5)} ms and ${at(withIt, 0.95)} ms. It adds ${at(more, 0.5)} ms in the middle`)
    const isAgeQuick = Number(at(more, 0.5)) < 5
    return isFast && isAgeQuick
  } finally {
    await owner.close()
    await t.drop()
  }
}

/** Of the ten parts that are the nearest, how many the index of PostgreSQL finds, out of 100. It is quick because it does not look at all of them. */
async function foundByIndex(store: Store, { shelf, model, questions }: { shelf: string; model: string; questions: readonly ArrayLike<number>[] }): Promise<number> {
  const near = (vector: ArrayLike<number>, parts: number) => store.inArea('finance', (tx) => nearestParts(tx, { shelf, edition: 1, model, vector, most: 10, parts }))
  let found = 0
  for (const vector of questions) {
    const [quick, exact] = [await near(vector, Number.MAX_SAFE_INTEGER), await near(vector, 1)]
    // two parts can be equally near: then either of them is right
    found += quick.filter(({ likeness }) => likeness >= exact.at(-1)!.likeness - 1e-6).length / exact.length
  }
  return (found / questions.length) * 100
}

/** Reads real texts with the real model, as a Runtime does it after a release was installed. */
async function read({ folder, pages, processes }: { folder: string; pages: number; processes: number | undefined }): Promise<boolean> {
  const documents: ShelvedDocument[] = []
  let left = pages * CHARACTERS_ON_A_PAGE
  for (const file of [...new Glob('**/*.md').scanSync(folder)].sort()) {
    if (left <= 0) break
    const body = (await Bun.file(join(folder, file)).text()).slice(0, left)
    left -= body.length
    const { parts, notes } = partsOfDocument({ body })
    if (parts.length > 0) documents.push({ name: file, title: file, about: { notes }, parts })
  }
  if (left > 0) console.log(`The files in ${folder} have only ${Math.floor(pages - left / CHARACTERS_ON_A_PAGE)} pages.`)
  const t = await createTestStore({ statementTimeoutMs: 60_000 })
  const model = modelHere({ folder: process.env.KNOWLEDGE_EMBED_MODEL_DIR || devModelDir(), ...(processes && { processes }) })
  const models = { of: () => ({ model, uses: {} }), again: () => null, by: () => null, sorting: () => null, close: () => model.close() }
  try {
    const { signal } = new AbortController()
    await model.question('ready', signal)
    const base = { store: t.store, clock: systemClock, models, forVendor: async <T extends Json>(_area: string, what: T) => what }
    const indexer = new SearchIndexer({ ...base, areas: () => ['finance'], releases: async () => [{ digest: 'pages', name: 'pages 1.0.0', documents: async () => documents }], isStopped: async () => false, hasPgvector: async () => true, log: { info() {}, warn: (event, details) => console.log(event, details) } })
    const begun = performance.now()
    await indexer.round('finance', signal)
    const seconds = (performance.now() - begun) / 1000
    const parts = documents.reduce((sum, document) => sum + document.parts.length, 0)
    console.log(`${pages.toLocaleString('en-US')} pages in ${documents.length} documents, which are ${parts.toLocaleString('en-US')} parts: read in ${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s, ${(parts / seconds).toFixed(1)} parts in a second`)
    const owner = new SQL(t.ownerUrl, { max: 1 })
    try {
      await owner`create extension vector`
      await migrateStore({ url: t.ownerUrl, version: '0.0.0-test' })
      const [{ id }] = await owner`select id::text from search_shelves where owner = 'pages'`
      const questions = (await Promise.all(QUESTIONS.map((question) => model.question(question, signal)))).filter((vector) => vector !== null)
      console.log(`the index of PostgreSQL finds ${(await foundByIndex(t.store, { shelf: id, model: model.name, questions })).toFixed(1)} of 100 of the nearest parts`)
    } finally {
      await owner.close()
    }
    return seconds < 300
  } finally {
    await model.close()
    await t.drop()
  }
}

let values
try {
  values = parseArgs({
    options: {
      parts: { type: 'string', default: '100000' }, most: { type: 'string', default: '200' }, 'without-pgvector': { type: 'boolean', default: false },
      read: { type: 'string' }, pages: { type: 'string', default: '1000' }, processes: { type: 'string' },
    },
  }).values
} catch {
  console.error('Usage: measure-search.ts [--parts <number>] [--most <milliseconds>] [--without-pgvector]\n       measure-search.ts --read <folder> [--pages <number>] [--processes <number>]')
  process.exit(2)
}
const isGood = values.read
  ? await read({ folder: values.read, pages: Number(values.pages), processes: values.processes ? Number(values.processes) : undefined })
  : await measure({ parts: Number(values.parts), most: Number(values.most), neverPgvector: values['without-pgvector'] })
process.exit(isGood ? 0 : 1)
