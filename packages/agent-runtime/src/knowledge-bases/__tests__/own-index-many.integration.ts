/**
 * A knowledge base of 10,000 parts in each of the two stores of Google (KNW-1, #2155), made up: what 50 known questions find there beside what our own database finds,
 * hundreds of questions of people who may read only some of it, and how long a search takes when each request needs 80 ms on its way. With `NEXGILE_INDEX_PROGRAMS` it is
 * the real Neo4j, SingleStore, ArangoDB and YugabyteDB (KNW-2, #2156), which stand beside us: a made-up one finds the nearest by comparing all, and says nothing about them.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PROJECT, startRagEngine, startVertexAiSearch } from '../../../../../infra/dev/fake-indexes/index.ts'
import { DocumentSearch, OwnIndexSearch, type OwnIndexPlace, OwnIndexWriter } from '../../search/index.ts'
import { placesOf } from '../../search/__tests__/made-up-own.ts'
import { listOwnIndexes } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel, randomFrom } from '../../testing/index.ts'
import type { GivenDocument } from '../index.ts'
import { filesPlace } from './files-at-google.ts'
import { areReal, type Databases, openDatabases, placeIn, titleOf } from './in-databases.ts'
import { partsPlace } from './parts-at-google.ts'
import { ADA, AREA, type BasesWorld, basesWorld, EDDIE, RULES } from './world.ts'

setDefaultTimeout(180_000)
const signal = new AbortController().signal
const BASE = 'many'
const [DOCUMENTS, PARTS, QUESTIONS] = [500, 20, 50]
/** For each of them. */
const STRANGERS = 340
/** Nobody waits longer: with a request that takes 80 ms, and beside us. */
const [WAY_MS, FAR_MS, NEAR_MS] = [80, 400, 300]
/** What the guide says that a store may find less. */
const LESS = 0.03
const ROLES = ['clerk', 'desk', 'travel', 'finance-head', 'legal', 'driver', 'cook', 'guard']

const models = madeUpModels(madeUpVectorModel({ least: null, atOnce: 100 }))
const random = randomFrom(2155)
const BEGIN = ['ka', 'lo', 'mi', 'ne', 'pu', 'ra', 'so', 'te', 'vu', 'wi', 'zo', 'be', 'da', 'fi', 'gu', 'he']
const WORDS = Array.from({ length: 1_500 }, (_, i) => BEGIN[i % 16]! + BEGIN[Math.floor(i / 16) % 16]! + BEGIN[Math.floor(i / 256) % 16]! + (i % 7 === 0 ? 'r' : 'n'))
const some = (count: number): string[] => Array.from({ length: count }, () => WORDS[random.below(WORDS.length)]!)
/** Of each document, its parts. Who may read it depends on its number. */
const TEXTS = Array.from({ length: DOCUMENTS }, () => Array.from({ length: PARTS }, () => some(24)))
const readersOf = (n: number): string[] | undefined => (n % 4 === 0 ? undefined : [`role:${ROLES[n % ROLES.length]}`, ...(n % 3 === 0 ? [`role:${ROLES[(n + 3) % ROLES.length]}`] : [])])
const documents: GivenDocument[] = TEXTS.map((parts, n) => ({ key: `doc-${n}`, text: parts.map((words, i) => `## Chapter ${n} ${i}\n\n${words.join(' ')}.`).join('\n\n'), ...(readersOf(n) && { readers: readersOf(n)! }) }))
/** Half of the words of a part, in another order. */
const asking = (n: number, i: number): string => TEXTS[n]![i]!.filter((_, at) => at % 2 === 0).reverse().join(' ')

let w: BasesWorld
let google: { vertex: Awaited<ReturnType<typeof startVertexAiSearch>>; rag: Awaited<ReturnType<typeof startRagEngine>> }
beforeAll(async () => {
  w = await basesWorld({ models })
  google = { vertex: await startVertexAiSearch(), rag: await startRagEngine() }
  await w.bases.make(AREA, ADA, { id: BASE, ...RULES })
  for (let at = 0; at < DOCUMENTS; at += 250) await w.bases.change(AREA, EDDIE, BASE, { put: documents.slice(at, at + 250) })
  while ((await w.bases.get(AREA, ADA, BASE)).waiting > 0) {
    await w.read()
    await w.indexer.round(AREA, signal)
  }
})
const databases: Databases | null = areReal ? await openDatabases() : null
afterAll(async () => {
  await databases?.close()
  await google.vertex.close()
  await google.rag.close()
  await w.drop()
})

/** As if the store were in another country. */
const farAway = (async (input: Request | string | URL, init?: RequestInit) => {
  await Bun.sleep(WAY_MS)
  return fetch(input, init)
}) as typeof fetch

const AT_GOOGLE: Array<[string, (far: { fetch?: typeof fetch }) => { place: OwnIndexPlace; close(): void }]> = [
  ['Vertex AI Search', (far) => partsPlace({ url: google.vertex.url, project: PROJECT, keyFile: google.vertex.keyFile(), ...far }, AREA)],
  ['Vertex AI Search with the texts', (far) => partsPlace({ url: google.vertex.url, project: PROJECT, keyFile: google.vertex.keyFile(), ...far, texts: true }, AREA)],
  ['RAG Engine', (far) => filesPlace({ url: google.rag.url, project: PROJECT, keyFile: google.rag.keyFile(), ...far }, AREA)],
]
for (const [title, of, mostMs] of [
  ...(areReal ? [] : AT_GOOGLE.map(([name, at]) => [name, at, FAR_MS] as const)),
  ...(databases?.all ?? []).map((database) => [titleOf(database), () => placeIn(database, AREA), NEAR_MS] as const),
]) {
  describe(title, () => {
    let opened: Array<{ place: OwnIndexPlace; close(): void }> = []
    let search: DocumentSearch
    let without: string[] = []
    beforeAll(async () => {
      // it is filled from nearby, which takes a while already
      opened = [of({}), of({ fetch: farAway })]
      const [places, far] = opened.map(({ place }) => placesOf(new Map([[BASE, place]]))) as [ReturnType<typeof placesOf>, ReturnType<typeof placesOf>]
      const mayLeave = async (_: string, value: any) => value
      const writer = new OwnIndexWriter({ store: w.t.store, clock: w.clock, places, areas: () => [AREA], isHeld: async () => false, isStopped: async () => false, mayLeave, log: { info: () => {}, warn: () => {} } })
      for (let round = 0; round < 20 && (await writer.now(AREA, BASE))?.state !== 'ready'; round++) await writer.round(AREA, signal)
      const [row] = (await w.t.store.inArea(AREA, (tx) => listOwnIndexes(tx, BASE))).slice(-1)
      expect(row).toMatchObject({ state: 'ready', problem: null })
      search = new DocumentSearch({ store: w.t.store, clock: w.clock, models, forVendor: async (_, text) => text, ownIndexes: new OwnIndexSearch({ store: w.t.store, clock: w.clock, places: far, isHeld: async () => false, mayLeave, log: { info: () => {}, warn: (event) => void without.push(event) } }) })
    })
    afterAll(() => opened.forEach(({ close }) => close()))
    const ask = async (by: DocumentSearch, question: string, reader: string[] | null, limit = 5) => (await by.ask({ areaId: AREA, shelf: { kind: 'base', owner: BASE }, edition: 2, question, by: 'meaning', limit, reader }))!.parts.map(({ of: { name }, number }) => ({ name, number }))

    test(`${QUESTIONS} known questions find the right part among the first five, as in our own database`, async () => {
      expect((await w.bases.get(AREA, ADA, BASE)).parts).toBe(DOCUMENTS * PARTS)
      const found = { here: 0, there: 0 }
      const times: number[] = []
      for (let at = 0; at < QUESTIONS; at++) {
        const [n, i] = [(at * 37) % DOCUMENTS, (at * 7) % PARTS]
        const isRight = (one: { name: string; number: number }) => one.name === `doc-${n}` && one.number === i + 1
        if ((await ask(w.search, asking(n, i), null)).some(isRight)) found.here++
        const begun = performance.now()
        if ((await ask(search, asking(n, i), null)).some(isRight)) found.there++
        times.push(performance.now() - begun)
      }
      const p95 = times.sort((a, b) => a - b)[Math.floor(times.length * 0.95)]!
      console.log(`${title}: ${found.there} of ${QUESTIONS} there, ${found.here} here; p95 ${Math.round(p95)} ms${mostMs === FAR_MS ? ` with ${WAY_MS} ms on the way` : ''}`)
      expect(found.here).toBeGreaterThan(QUESTIONS * 0.9)
      expect(found.there).toBeGreaterThanOrEqual(found.here - QUESTIONS * LESS)
      expect(p95).toBeLessThan(mostMs)
      expect(without).toEqual([])
    })

    test(`${STRANGERS} questions of people who may read some of it: nobody finds a part that is not for them`, async () => {
      without = []
      let parts = 0
      const wrong: unknown[] = []
      const one = async (at: number) => {
        const n = random.below(DOCUMENTS)
        const role = `role:${ROLES[at % ROLES.length]}`
        for (const { name } of await ask(search, asking(n, at % PARTS), [role])) {
          parts++
          const may = readersOf(Number(name.slice(4)))
          if (may && !may.includes(role)) wrong.push([role, name])
        }
      }
      for (let at = 0; at < STRANGERS; at += 20) await Promise.all(Array.from({ length: 20 }, (_, i) => one(at + i)))
      expect(wrong).toEqual([])
      expect(parts).toBeGreaterThan(STRANGERS * 4)
    })
  })
}
