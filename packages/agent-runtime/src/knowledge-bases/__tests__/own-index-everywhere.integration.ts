/**
 * The same documents in every store in which a company can have an index for a knowledge base (#2118), once in an index that the Runtime keeps there and once in one that the
 * company fills by itself. The 60 questions of `scripts/knowledge-search-eval` find the right part among the first five in each, where the files of the real model are on this
 * machine (`bun run models:fetch`; the nightly run brings them), and in over 10,000 tries nobody finds a document that is not for them.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { devModelDir, hasModelFiles } from '@nexgile/text-vectors/model'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import { PROJECT, startRagEngine } from '../../../../../infra/dev/fake-indexes/index.ts'
import { MADE_UP } from '../../connectors/company-index/__tests__/made-up-stores.ts'
import { CompanyIndexLines, type CompanyIndexSettings, ownNamesOf } from '../../connectors/company-index/index.ts'
import { placesOf } from '../../search/__tests__/made-up-own.ts'
import { DocumentSearch, modelHere, OutsideSearch, OwnIndexSearch, type OwnIndexPlace, OwnIndexWriter, type OwnWork, QuestionVectors, SecondReader, type VectorModel } from '../../search/index.ts'
import { listOwnIndexes } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { filesPlace } from './files-at-google.ts'
import { type Databases, databaseWithVectors, openDatabases, placeIn, titleOf } from './in-databases.ts'
import { ADA, AREA, type BasesWorld, basesWorld, EDDIE, RULES } from './world.ts'

setDefaultTimeout(180_000)
const signal = new AbortController().signal
const SET = join(import.meta.dir, '../../../../../scripts/knowledge-search-eval')
interface Question { ask: string; file: string; section: string }
const { questions } = JSON.parse(readFileSync(join(SET, 'questions.json'), 'utf8')) as { questions: Question[] }
const FILES = [...new Set(questions.map(({ file }) => file))].sort()
const [FIRST, RIGHT] = [5, 54]
const BASE = 'everywhere'
/** Each document is for one of them, so for each question eleven people ask who may not read the answer. */
const ROLES = Array.from({ length: 12 }, (_, n) => `team-${n + 1}`)
const roleOf = (file: string): string => ROLES[FILES.indexOf(file) % ROLES.length]!

const folder = process.env.KNOWLEDGE_EMBED_MODEL_DIR || devModelDir()
const isReal = hasModelFiles(folder)
if (!isReal) console.log(`[everywhere] the model is not in ${folder}: the 60 questions are skipped (bun run models:fetch)`)
const first = isReal ? modelHere({ folder, processes: 2 }) : madeUpVectorModel({ least: null, atOnce: 100 })
/** Every place is asked the same, and what the model says to a question does not depend on the place. */
const said = new Map<string, ReturnType<VectorModel['question']>>()
const model: VectorModel = Object.assign(Object.create(first) as VectorModel, { question: (text: string, ends: AbortSignal) => said.getOrInsertComputed(text, () => first.question(text, ends)) })
const models = madeUpModels(model)

/** What is asked: whether the right part is there, and every document of which somebody has seen a part. */
type Ask = (question: string, role: string | null) => Promise<Array<{ file: string; section: string }>>
interface Place {
  title: string
  /** Where the store finds by words alone, a question in other words or in another language finds less. */
  byWordsAlone?: true
  open(): Promise<{ ask: Ask; close(): Promise<void> }>
}
/** The parts of all documents, as our own database has them. */
interface Row { id: string; file: string; place: string; text: string; vector: number[] }

let w: BasesWorld
let rows: Row[]
beforeAll(async () => {
  w = await basesWorld({ models })
  await w.bases.make(AREA, ADA, { id: BASE, ...RULES })
  await w.bases.change(AREA, EDDIE, BASE, { put: FILES.map((file) => ({ key: file, title: file.replace('.md', '').replaceAll('-', ' '), text: readFileSync(join(SET, 'files', file), 'utf8'), readers: [`role:${roleOf(file)}`] })) })
  while ((await w.bases.get(AREA, ADA, BASE)).waiting > 0) {
    await w.read()
    await w.indexer.round(AREA, signal)
  }
  rows = (await w.sql`select gen_random_uuid()::text as id, d.name as file, p.place, p.text, to_json(v.embedding::real[])::text as vector from search_documents d join search_parts p on p.document_id = d.id join search_vectors v on v.document_id = d.id and v.number = p.number
    where d.area_id = ${AREA} order by d.name, p.number`).map((row: Row & { vector: string }) => ({ ...row, vector: JSON.parse(row.vector) as number[] }))
})
afterAll(async () => {
  if ('close' in first) await first.close()
  await databases.close()
  await w?.drop()
})

const mayLeave = async (_: string, value: any) => value
const roles = (role: string | null): string[] | null => (role === null ? null : [`role:${role}`])

/** The base as people and agents ask it, wherever its vectors lie. */
const asked = (search: DocumentSearch): Ask => async (question, role) =>
  (await search.ask({ areaId: AREA, shelf: { kind: 'base', owner: BASE }, edition: 2, question, by: 'both', limit: FIRST, reader: roles(role) }))!.parts.map(({ of, place }) => ({ file: of.name, section: place }))

/** The Runtime keeps the index there. */
async function kept(place: OwnIndexPlace): Promise<Ask> {
  const without: string[] = []
  const common = { store: w.t.store, clock: w.clock, places: placesOf(new Map([[BASE, place]])), isHeld: async () => false, mayLeave }
  const writer = new OwnIndexWriter({ ...common, areas: () => [AREA], isStopped: async () => false, log: { info: () => {}, warn: () => {} } })
  for (let round = 0; round < 30 && (await writer.now(AREA, BASE))?.state !== 'ready'; round++) await writer.round(AREA, signal)
  expect((await w.t.store.inArea(AREA, (tx) => listOwnIndexes(tx, BASE))).at(-1)).toMatchObject({ state: 'ready', problem: null })
  const search = new DocumentSearch({ store: w.t.store, clock: w.clock, models, forVendor: async (_, text) => text, ownIndexes: new OwnIndexSearch({ ...common, log: { info: () => {}, warn: (_, details) => void without.push(String(details.why ?? details.code)) } }) })
  const ask = asked(search)
  return async (question, role) => {
    const found = await ask(question, role)
    // otherwise our own database would have answered in its place
    expect(without).toEqual([])
    return found
  }
}
const linesTo = (settings: object, secret: string | null) => new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: settings as CompanyIndexSettings, secret }) })
/** `store`: as its settings name it. */
function placeOver(lines: CompanyIndexLines, store: CompanyIndexSettings['store']): OwnIndexPlace {
  return {
    connection: 'vectors', title: store, whose: `${store} of the company`, place: `${store}/made-up`, texts: false, names: ownNamesOf(store)!,
    run: <T>({ timeoutMs, signal: ends, mayWrite }: { timeoutMs: number; signal?: AbortSignal; mayWrite?: true }, work: OwnWork<T>): Promise<T> =>
      lines.with(store, { areaId: AREA, connection: 'vectors', timeoutMs, ...(ends && { signal: ends }), ...(mayWrite && { mayWrite }) }, (one, line, until) => work(one.own!, line, until)),
  }
}

const USUAL = MADE_UP.filter(({ also }) => also === undefined)
const databases: Databases = await openDatabases()
const hasVector = await serverHasVector()
const HERE: Place = { title: 'our own database', open: async () => ({ ask: asked(w.search), close: async () => {} }) }
const KEPT: Place[] = [
  ...databases.all.map((database): Place => ({
    title: titleOf(database),
    async open() {
      const { place, close } = placeIn(database, AREA)
      return { ask: await kept(place), close: async () => close() }
    },
  })),
  ...(hasVector
    ? [{
        title: 'pgvector',
        async open() {
          const { url, name, drop } = await databaseWithVectors('made-up-password')
          const lines = linesTo({ base: BASE, use: 'write', store: 'pgvector', sign_in: 'password', host: new URL(url).hostname, port: Number(new URL(url).port), user: name, database: name, tls: 'off', at_once: 8 }, 'made-up-password')
          return { ask: await kept(placeOver(lines, 'pgvector')), async close() { lines.close(); await drop() } }
        },
      } satisfies Place]
    : []),
  ...USUAL.filter(({ store, without }) => !without?.own && !databases.all.some((one) => one.store === store)).map(({ store, open }): Place => ({
    title: store,
    async open() {
      const opened = await open(rows[0]!.vector.length)
      const lines = linesTo({ base: BASE, use: 'write', at_once: 8, ...(opened.settings.url !== undefined && { per_second: 1_000 }), ...opened.settings }, opened.secret)
      return { ask: await kept(placeOver(lines, store)), async close() { lines.close(); await opened.close?.() } }
    },
  })),
  {
    title: 'rag-engine',
    async open() {
      const fake = await startRagEngine()
      const { place, close } = filesPlace({ url: fake.url, project: PROJECT, keyFile: fake.keyFile() }, AREA)
      return { ask: await kept(place), async close() { close(); await fake.close() } }
    },
  },
]
const READ: Place[] = USUAL.map(({ store, without, open }): Place => ({
  title: store,
  ...(without?.meaning && { byWordsAlone: true }),
  async open() {
    const opened = await open(rows[0]!.vector.length)
    const lines = linesTo({ base: BASE, use: 'read', ...opened.settings }, opened.secret)
    const { index, fields } = await opened.fill({
      name: 'everywhere', size: rows[0]!.vector.length, element: 'float32',
      parts: rows.map(({ id, file, text, vector }, n) => ({ id, text, title: file.replace('.md', '').replaceAll('-', ' '), address: `https://files.example.test/${file}`, groups: [roleOf(file)], label: 'Rules', year: 2026, price: n, changed: '2026-12-01T08:00:00.000Z', open: true, vector })),
    })
    const search = new OutsideSearch({
      clock: w.clock, models, mayLeave, isHeld: async () => false, readers: { groups: async () => [], email: async () => null, known: async () => 0 },
      questions: new QuestionVectors({ clock: w.clock, forVendor: async (_, what) => what, withinMs: 10_000 }), second: new SecondReader({ clock: w.clock, models, forVendor: async (_, what) => what }),
    })
    return {
      async ask(question, role) {
        const { parts } = await search.ask({ connection: `index-${store}`, title: store, index, fields, model: null, digest: 'first', rights: { in: 'roles', everybody: null }, run: (around, work) => lines.with(store, { areaId: AREA, connection: `index-${store}`, ...around } as never, work as never) },
          { areaId: AREA, question, by: without?.meaning ? 'words' : without?.words ? 'meaning' : 'both', limit: FIRST, reader: roles(role) ?? ROLES.map((one) => `role:${one}`) })
        return parts.map(({ text }) => rows.find((row) => row.text === text)!).map(({ file, place }) => ({ file, section: place }))
      },
      async close() { lines.close(); await opened.close?.() },
    }
  },
}))

/** There, the company says who may read a part, and the Runtime changes nothing. */
const ELSEWHERE = 'an index that the company fills in '
let tries = 0
for (const [way, places] of [['', [HERE]], ['an index that the Runtime keeps in ', KEPT], [ELSEWHERE, READ]] as const) {
  describe.each(places.map((one) => [`${way}${one.title}`, one] as const))('%s', (title, { byWordsAlone = false, open }) => {
    let place: Awaited<ReturnType<Place['open']>>
    beforeAll(async () => {
      place = await open()
    })
    afterAll(() => place?.close())

    test.skipIf(!isReal)('the right part is among the first five', async () => {
      const missed: string[] = []
      for (const { ask, file, section } of questions) if (!(await place.ask(ask, null)).some((one) => one.file === file && one.section.split(' > ').includes(section))) missed.push(ask)
      console.log(`${title}: ${questions.length - missed.length} of ${questions.length}${byWordsAlone ? ', by words alone' : ''}`)
      if (!byWordsAlone) expect(missed.length).toBeLessThanOrEqual(questions.length - RIGHT)
    })
    test('nobody finds what is not for them', async () => {
      const wrong: unknown[] = []
      let own = 0
      const one = async ({ ask, file }: Question, role: string) => {
        if (role === roleOf(file)) return
        tries++
        for (const found of await place.ask(ask, role)) if (roleOf(found.file) === role) own++; else wrong.push([role, found.file])
      }
      for (const [at, question] of questions.entries()) await Promise.all(ROLES.filter((_, n) => n % 2 === at % 2).map((role) => one(question, role)))
      expect(wrong).toEqual([])
      // they are not kept from their own ones
      expect(own).toBeGreaterThan(questions.length / 2)
    })
    test.skipIf(way === ELSEWHERE)('a right that is taken away is gone with the next question, before the place hears of it', async () => {
      const [{ ask, file }] = questions as [Question]
      const [before, after] = [roleOf(file), 'somebody-else']
      const files = async (role: string) => new Set((await place.ask(ask, role)).map((one) => one.file))
      expect((await files(before)).has(file)).toBe(true)
      expect(await files(after)).toEqual(new Set())
      await w.bases.setReaders(AREA, EDDIE, BASE, file, [`role:${after}`])
      expect((await files(before)).has(file)).toBe(false)
      expect(await files(after)).toEqual(new Set([file]))
      await w.bases.setReaders(AREA, EDDIE, BASE, file, [`role:${before}`])
      expect((await files(before)).has(file)).toBe(true)
      expect(await files(after)).toEqual(new Set())
    })
  })
}
test('that were 10,000 tries and more', () => {
  console.log(`${tries} tries of somebody without the right`)
  // without pgvector in the PostgreSQL of the tests, two places are missing
  expect(tries).toBeGreaterThan(hasVector ? 10_000 : 9_000)
})
