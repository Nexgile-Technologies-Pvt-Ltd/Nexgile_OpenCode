/**
 * A knowledge base goes from our own database into a database of the company and back again, for each of Neo4j, SingleStore, YugabyteDB and ArangoDB (KNW-2, #2156), while
 * agents ask all the time: nobody ever gets an empty answer, or one with a part that is not for them.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { DocumentSearch, OwnIndexSearch, type OwnIndexPlace, OwnIndexWriter } from '../../search/index.ts'
import { placesOf } from '../../search/__tests__/made-up-own.ts'
import { listOwnIndexes } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { type Databases, openDatabases, placeIn, titleOf } from './in-databases.ts'
import { ADA, AREA, type BasesWorld, basesWorld, EDDIE, RULES } from './world.ts'

const signal = new AbortController().signal
const first = madeUpVectorModel({ least: null })
const models = madeUpModels(first)
const [DOCUMENTS, ASKERS] = [40, 3]
const HEAD = ['role:finance-head']
/** Every fourth one is for the head of finance alone. */
const isSecret = (n: number): boolean => n % 4 === 3
const SOUNDS = ['ka', 'lo', 'mi', 'ne', 'pu', 'ra', 'so', 'te']
/** What a document is about, in words that no other one has. */
const topic = (n: number): string => [0, 3, 5].map((by) => SOUNDS[(n + by) % 8]! + SOUNDS[Math.floor(n / 8)]! + SOUNDS[by]!).join(' ')
const text = (n: number): string => Array.from({ length: 5 }, (_, i) => `## Rule ${n}.${i}\n\nNumber ${i} of the rules about ${topic(n)} says what holds there.`).join('\n\n')

const databases: Databases = await openDatabases()
let w: BasesWorld
beforeAll(async () => {
  w = await basesWorld({ models })
})
afterAll(async () => {
  await databases.close()
  await w.drop()
})

for (const database of databases.all) test(`into ${titleOf(database)} and back, with changes, another model and the way back in between`, async () => {
  models.now = first
  const base = `moves-${database.store}`
  const { place, asked, partsOf, close } = placeIn(database, AREA)
  const places = new Map<string, OwnIndexPlace>()
  const common = { store: w.t.store, clock: w.clock, places: placesOf(places), isHeld: async () => false, mayLeave: async (_: string, value: any) => value }
  const without: string[] = []
  const writer = new OwnIndexWriter({ ...common, areas: () => [AREA], isStopped: async () => false, log: { info: () => {}, warn: () => {} } })
  const search = new DocumentSearch({ store: w.t.store, clock: w.clock, models, forVendor: async (_, one) => one, ownIndexes: new OwnIndexSearch({ ...common, log: { info: () => {}, warn: (event) => void without.push(event) } }) })
  const rows = () => w.t.store.inArea(AREA, (tx) => listOwnIndexes(tx, base))
  const bring = async (put: Array<{ key: string; text: string; readers?: string[] }>) => {
    await w.bases.change(AREA, EDDIE, base, { put })
    for (let i = 0; i < 40; i++) {
      await w.read()
      await w.indexer.round(AREA, signal)
      if ((await w.bases.get(AREA, ADA, base)).waiting === 0) break
    }
    await w.read()
  }
  const until = async (is: () => Promise<boolean>) => {
    for (let i = 0; i < 60; i++) {
      await writer.round(AREA, signal)
      if (await is()) return
    }
    throw new Error(`It does not come to an end: ${JSON.stringify((await rows()).map(({ state, model, problem }) => ({ state, model, problem })))}`)
  }
  const isReady = (model: string) => async () => (await rows()).some((row) => row.state === 'ready' && row.model === model && row.problem === null)

  /** What went wrong for somebody who asked, and how often somebody did. */
  const wrong: unknown[] = []
  let [answers, isOver] = [0, false]
  // by words too, as an agent asks: a document that has just changed has no vectors for a moment
  const asks = async (asker: number): Promise<void> => {
    for (let at = asker; !isOver; at += ASKERS) {
      const [n, reader] = [(at * 7) % DOCUMENTS, at % 2 === 0 ? HEAD : ['role:clerk']]
      const { latest } = await w.bases.get(AREA, ADA, base)
      const found = await search.ask({ areaId: AREA, shelf: { kind: 'base', owner: base }, edition: latest, question: `What do the rules about ${topic(n)} say?`, by: 'both', limit: 5, reader }).catch((error: Error) => error)
      const names = found instanceof Error || found === null ? [] : found.parts.map(({ of }) => Number(of.name.slice(4)))
      answers++
      if (names.length === 0) wrong.push(found instanceof Error ? found.message : [n, reader, 'nothing'])
      if (reader !== HEAD && names.some(isSecret)) wrong.push([n, reader, names])
      // where the meaning was not looked at, the words alone have answered
      if (found !== null && !(found instanceof Error) && found.without !== null) wrong.push([n, reader, found.without])
      if ((reader === HEAD || !isSecret(n)) && !names.includes(n)) wrong.push([n, reader, names])
      await Bun.sleep(1)
    }
  }
  /** So long that everybody who asks has been answered by what holds now. */
  const goesOn = async (more = 30): Promise<void> => {
    for (const enough = answers + more; answers < enough; ) await Bun.sleep(5)
  }

  await w.bases.make(AREA, ADA, { id: base, ...RULES })
  await bring(Array.from({ length: DOCUMENTS }, (_, n) => ({ key: `doc-${n}`, text: text(n), ...(isSecret(n) && { readers: HEAD }) })))
  const everybody = Array.from({ length: ASKERS }, (_, n) => asks(n))
  try {
    await goesOn()
    expect(asked()).toBe(0)

    places.set(base, place)
    await until(isReady('made-up@1:384'))
    const once = asked()
    await goesOn()
    expect(asked()).toBeGreaterThan(once + 20)
    const before = (await rows())[0]!.name!
    expect((await partsOf(before))!.length).toBe(DOCUMENTS * 5)

    // documents change while people ask
    for (let change = 1; change <= 3; change++) {
      await bring(Array.from({ length: 6 }, (_, i) => ({ key: `doc-${change * 6 + i}`, text: `${text(change * 6 + i)}\n\n## More\n\nThis came with change ${change}.`, ...(isSecret(change * 6 + i) && { readers: HEAD }) })))
      await until(async () => (await rows()).every(({ wholeTo }) => wholeTo === change + 1))
    }
    await goesOn()

    // another model makes the vectors: a new index stands beside the old one until it is whole
    models.now = madeUpVectorModel({ name: 'made-up@2:512', size: 512, least: null })
    for (let i = 0; i < 40 && !(await isReady('made-up@2:512')()); i++) {
      await w.indexer.round(AREA, signal)
      await writer.round(AREA, signal)
    }
    await until(async () => (await isReady('made-up@2:512')()) && (await rows()).length === 1)
    await goesOn()
    const { name: now } = (await rows())[0]! as { name: string }
    expect([now === before, await partsOf(before)]).toEqual([false, null])

    // and back: nothing of ours stays over there
    expect(await writer.takeAway(AREA, base, signal)).toEqual({ dropped: 1 })
    places.clear()
    await writer.round(AREA, signal)
    const last = asked()
    await goesOn()
    expect([asked(), await rows(), await partsOf(now)]).toEqual([last, [], null])
  } finally {
    isOver = true
    await Promise.all(everybody)
    for (const { name } of await rows()) if (name !== null) await place.run({ timeoutMs: 60_000, mayWrite: true }, (own, line, ends) => own.drop(line, name, ends)).catch(() => {})
    close()
  }
  expect({ wrong: wrong.slice(0, 5), without }).toEqual({ wrong: [], without: [] })
  expect(answers).toBeGreaterThan(150)
  console.log(`${titleOf(database)}: ${answers} answers while the base moved, ${asked()} of them by the database`)
}, 110_000)
