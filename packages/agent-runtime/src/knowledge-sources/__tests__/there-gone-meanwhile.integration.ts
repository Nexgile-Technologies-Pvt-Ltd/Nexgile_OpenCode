/**
 * A page is erased, its source is taken away or its whole base is deleted, in the very moment in which the program that reads a document system writes about
 * it (part of #1979). The program is held at each of its writes in turn (`gate.ts`).
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Gate } from '../../knowledge-bases/__tests__/gate.ts'
import { RULES } from '../../knowledge-bases/__tests__/world.ts'
import { ADA, AREA, OLGA, type ThereWorld, thereWorld, type Wiki } from './there-world.ts'

/** It stands on one page of a wiki, also as a heading with an address of its own. */
const WORD = 'Zwirbelmann'
const { signal } = new AbortController()

let w: ThereWorld
let wiki: Wiki
let page = ''
let gate: Gate
let count = 0
let base = ''
let source = ''
let name = ''
beforeAll(async () => {
  w = await thereWorld()
  const made = w.wiki('datacenter')
  wiki = made.wiki
  const space = wiki.space('BILLS', 'Bills', { readers: [{ person: made.users.olga! }, { person: made.users.ada! }, { person: made.reader }] })
  space.addPage({ title: 'How to pay', body: '<p>A bill is paid within 14 days.</p>' })
  page = space.addPage({ title: 'Person', body: BODY() })
  gate = await Gate.open(w.sql, { of: /^(knowledge|search)_/, word: WORD })
})
afterAll(() => w.drop())

const reads = () => w.reads.round(AREA, signal)
async function all(): Promise<void> {
  for (let i = 0; i < 2; i++) {
    await reads()
    await w.read()
  }
}
const BODY = (more = '') => `<h2 id="about">About ${WORD}</h2><p>${WORD} is the one whom you ask about a bill.${more}</p>`
const erase = () => w.bases.erase(AREA, OLGA, base, name)

/** A new base, and the one before goes: the programs look at each base that there is, and the test counts what they write. */
async function newBase(): Promise<void> {
  if (base !== '') await w.bases.remove(AREA, ADA, base).catch(() => {})
  base = `base-${++count}`
  await w.bases.make(AREA, ADA, { id: base, ...RULES })
}

const BEFORE: Record<string, () => Promise<unknown>> = {
  'for the first time': async () => {},
  'once more': async () => {
    await all()
    name = (await w.bases.documents(AREA, OLGA, base, {})).documents.find(({ title }) => title === 'Person')!.name
    wiki.change(page, { body: BODY(` This is number ${count}.`) })
    await w.sources.read(AREA, ADA, base, source)
  },
}
const PERSONS: Record<string, { does(): Promise<unknown>; isLeft?: boolean; onlyWhen?: string }> = {
  'the page is erased': { does: erase, onlyWhen: 'once more' },
  'its source is taken away with its documents': { does: () => w.sources.remove(AREA, ADA, base, source, 'go'), isLeft: true, onlyWhen: 'once more' },
  'the base is deleted': { does: () => w.bases.remove(AREA, ADA, base) },
}

for (const [when, before] of Object.entries(BEFORE))
  for (const [what, { does, isLeft = false, onlyWhen = when }] of Object.entries(PERSONS))
    if (onlyWhen === when)
      test(`${what} while a wiki is read ${when}`, async () => {
        const { writes, wrong } = await gate.atEachWrite({
          async before() {
            await newBase()
            source = (await w.sources.addSystem(AREA, ADA, base, { connection: 'own-wiki', place: await w.placeOf('own-wiki', 'Bills') })).id
            await before()
          },
          program: reads,
          person: does,
          async after() {
            await all()
            // older versions still have it until they are forgotten, and nobody can ask there any more who may see it
            if (isLeft) await w.bases.remove(AREA, ADA, base)
          },
        })
        expect(wrong).toEqual([])
        if (process.env.SAY_WRITES) console.log(what, when, writes)
        expect(writes).toBeGreaterThan(5)
      }, 100_000)
