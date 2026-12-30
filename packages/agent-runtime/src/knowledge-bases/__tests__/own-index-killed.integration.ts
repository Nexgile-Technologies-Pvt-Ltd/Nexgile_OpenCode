/** The program that writes the vectors of a base into a store of the company is killed 50 times at a random moment, while documents come, change and go (KBS-7, KNW-1): in the end the store has each part once, as it is here. */
import { afterAll, expect, test } from 'bun:test'
import { PROJECT, startRagEngine } from '../../../../../infra/dev/fake-indexes/index.ts'
import { MadeUpOwn } from '../../search/__tests__/made-up-own.ts'
import { listOwnIndexes } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel, randomFrom } from '../../testing/index.ts'
import type { AtGoogle } from './files-at-google.ts'
import { areReal, type Databases, type InDatabase, openDatabases, placeIn, titleOf } from './in-databases.ts'
import { ADA, AREA, type BasesWorld, basesWorld, EDDIE, OLGA, RULES } from './world.ts'

const KILLS = 50
/** The made-up databases do what the made-up store does, which is killed 50 times already. The programs of the vendors are, too (`bun run test:indexes`). */
const KILLS_IN_DATABASES = areReal ? KILLS : 20
const HELD_MS = 300

/** `clear`: somebody takes the whole index away over there. `check`: what is there in the end. */
async function killed(w: BasesWorld, to: { at?: string; google?: AtGoogle; database?: InDatabase }, { clear, check }: { clear(): void | Promise<void>; check(): Promise<void> }, most = KILLS): Promise<void> {
  const program = async () => {
    const one = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/own-writer-program.ts`], { env: { ...process.env, WRITER: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, heldMs: HELD_MS, ...to, base: 'rules' }) }, stdout: 'pipe', stderr: 'inherit' })
    // so that it works already when it is killed
    await one.stdout.getReader().read()
    return one
  }
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  try {
    await w.bases.make(AREA, ADA, { id: 'rules', ...RULES })
    const random = randomFrom(50)
    const text = (n: number, change: number) => Array.from({ length: 6 }, (_, i) => `## Rule ${n}.${i}\n\nNumber ${i} of the rules in chapter ${n} says ${change === 0 ? 'what holds there' : `something else since change ${change}`}.`).join('\n\n')
    const bring = async (change: number, numbers: number[], remove: string[] = []) => {
      await w.bases.change(AREA, EDDIE, 'rules', { put: numbers.map((n) => ({ key: `doc-${n}`, text: text(n, change) })), ...(remove.length > 0 && { remove }) })
      await w.read()
      do await w.indexer.round(AREA, new AbortController().signal)
      while ((await w.bases.get(AREA, ADA, 'rules')).waiting > 0)
      await w.read()
    }
    await bring(0, Array.from({ length: 80 }, (_, n) => n))
    programs = await Promise.all([program(), program()])
    const at = (kills: number): number => Math.round((kills / KILLS) * most)
    for (let kills = 1; kills <= most; kills++) {
      if (kills % 5 === 0) await bring(kills, [...new Set(Array.from({ length: 12 }, () => random.below(80)))], kills % 10 === 0 ? [`doc-${80 - kills / 10}`] : [])
      if (kills === at(22)) await w.bases.back(AREA, OLGA, 'rules', 1)
      if (kills === at(31)) await w.bases.erase(AREA, OLGA, 'rules', 'doc-3')
      if (kills === at(38)) await w.bases.setReaders(AREA, EDDIE, 'rules', 'doc-5', ['role:finance-head'])
      if (kills === at(44)) await clear()
      await Bun.sleep(Math.random() * 120)
      const killed = programs.shift()!
      killed.kill('SIGKILL')
      await killed.exited
      programs.push(await program())
    }
    const latest = (await w.bases.get(AREA, ADA, 'rules')).latest
    const row = async () => (await w.t.store.inArea(AREA, (tx) => listOwnIndexes(tx, 'rules')))[0]!
    // whoever looks for it finds out that it is gone, and until then the program compares all documents only now and then
    for (const until = performance.now() + 30_000; performance.now() < until && !((await row()).state === 'ready' && (await row()).wholeTo === latest); ) await Bun.sleep(50)
    expect(await row()).toMatchObject({ state: 'ready', wholeTo: latest })
    await check()
  } finally {
    for (const one of programs) one.kill('SIGKILL')
  }
}

const databases: Databases = await openDatabases()
afterAll(() => databases.close())
const small = () => basesWorld({ models: madeUpModels(madeUpVectorModel({ size: 16, least: null })) })
interface Wanted { document: string; number: number; since: number; until: number; readers: number }
const wantedOf = async (w: BasesWorld) =>
  (await w.sql`
    select v.document_id::text as document, v.number, lower(d.editions) as since, coalesce(upper(d.editions), 2147483647) as until, coalesce(cardinality(d.readers), 0) as readers
    from search_vectors v join search_documents d on d.area_id = v.area_id and d.id = v.document_id where v.area_id = ${AREA} and not isempty(d.editions)`) as Wanted[]

test('50 kills while an index is made and filled: nothing is lost, nothing is there twice, and nothing stays that is gone here', async () => {
  const w = await small()
  const made = new MadeUpOwn()
  made.before = () => Bun.sleep(Math.random() * 6)
  const over = made.serve()
  try {
    await killed(w, { at: over.url }, {
      clear: () => made.indexes.clear(),
      async check() {
        const wanted = await wantedOf(w)
        const inOrder = (all: Array<Omit<Wanted, 'readers'>>) => all.map(({ document, number, since, until }) => `${document} ${String(number).padStart(3, '0')} ${since}-${until}`).sort()
        expect(made.indexes.size).toBe(1)
        const there = [...made.indexes.values()].flatMap(({ parts }) => [...parts.values()])
        expect(wanted.length).toBeGreaterThan(500)
        expect(inOrder(there)).toEqual(inOrder(wanted))
        expect(there.filter(({ readers }) => readers.join() !== '*').length).toBe(wanted.filter(({ readers }) => readers > 0).length)
        // one that was killed can still have a request on its way. Two programs that live never write at the same time
        expect(made.mistakes.filter((one) => !one.startsWith('two write'))).toEqual([])
      },
    })
  } finally {
    await over.stop()
    await w.drop()
  }
}, 110_000)

test('the same with whole files, which have no id of ours: each document is one file there, and no file is of nobody', async () => {
  const w = await small()
  const fake = await startRagEngine()
  try {
    await killed(w, { google: { url: fake.url, project: PROJECT, keyFile: fake.keyFile() } }, {
      async clear() {
        for (const { id } of fake.corpora()) await fetch(`${fake.url}/v1beta1/projects/${PROJECT}/locations/europe-west3/ragCorpora/${id}?force=true`, { method: 'DELETE', headers: fake.signedIn() })
      },
      async check() {
        // the last file that was taken out is there for another moment
        await Bun.sleep(100)
        const documents = [...new Set((await wantedOf(w)).map(({ document }) => document))].sort()
        expect(documents.length).toBeGreaterThan(90)
        const corpora = fake.corpora()
        expect(corpora).toHaveLength(1)
        expect(fake.filesOf(corpora[0]!.id).map(({ title }) => title).sort()).toEqual(documents)
      },
    })
  } finally {
    await fake.close()
    await w.drop()
  }
}, 110_000)

for (const database of databases.all) test(`the same in ${titleOf(database)}: each part once, with its versions and its readers, and nothing of nobody`, async () => {
  const w = await small()
  const { place, partsOf, close } = placeIn(database, AREA)
  const rows = async () => (await w.t.store.inArea(AREA, (tx) => listOwnIndexes(tx, 'rules'))).filter(({ name }) => name !== null)
  const names = new Set<string>()
  try {
    await killed(w, { database }, {
      async clear() {
        for (const { name } of await rows()) {
          names.add(name!)
          await place.run({ timeoutMs: 60_000, mayWrite: true }, (own, line, signal) => own.drop(line, name!, signal))
        }
      },
      async check() {
        const wanted = await wantedOf(w)
        expect(wanted.length).toBeGreaterThan(500)
        const name = (await rows())[0]!.name!
        const there = (await partsOf(name))!
        const inOrder = (all: ReadonlyArray<Omit<Wanted, 'readers'>>) => all.map(({ document, number, since, until }) => `${document} ${String(number).padStart(3, '0')} ${since}-${until}`).sort()
        expect(inOrder(there)).toEqual(inOrder(wanted))
        expect(new Set(there.map(({ id }) => id)).size).toBe(there.length)
        expect(there.filter(({ readers }) => readers.join() !== '*').length).toBe(wanted.filter(({ readers }) => readers > 0).length)
        names.delete(name)
        for (const other of names) expect([other, await partsOf(other)]).toEqual([other, null])
      },
    }, KILLS_IN_DATABASES)
  } finally {
    for (const { name } of await rows()) await place.run({ timeoutMs: 60_000, mayWrite: true }, (own, line, signal) => own.drop(line, name!, signal))
    close()
    await w.drop()
  }
}, 110_000)
