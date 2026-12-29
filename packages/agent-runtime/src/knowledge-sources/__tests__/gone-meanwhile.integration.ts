/**
 * A page is erased, its source is taken away or its whole base is deleted, in the very moment in which the program that reads the website writes about it
 * (part of #1979). The program is held at each of its writes in turn (`gate.ts`).
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Gate } from '../../knowledge-bases/__tests__/gate.ts'
import { RULES } from '../../knowledge-bases/__tests__/world.ts'
import { ADA, AREA, OLGA, type SourcesWorld, sourcesWorld } from './world.ts'

/** It stands on one page of the site, and in no address: that of an erased page is kept, so that it does not come again. */
const WORD = 'Zwirbelmann'
const { signal } = new AbortController()

let w: SourcesWorld
let gate: Gate
let count = 0
let base = ''
let source = ''
beforeAll(async () => {
  const pages = new Map([
    ['/', { title: 'Help', main: '<p>Everything about a bill.</p><a href="/person">Whom to ask</a> <a href="/bills">How to pay</a>' }],
    ['/bills', { title: 'Bills', main: '<p>A bill is paid within 14 days.</p><a href="/person">Whom to ask</a>' }],
  ])
  w = await sourcesWorld({ site: { pages } })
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
const says = (more: string) => w.site.pages.set('/person', { title: `About ${WORD}`, main: `<p>${WORD} is the one whom you ask about a bill.${more}</p>` })
const erase = () => w.bases.erase(AREA, OLGA, base, `${w.origin}/person`)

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
    says(` This is number ${count}.`)
    await w.sources.read(AREA, OLGA, base, source)
  },
}
const PERSONS: Record<string, { does(): Promise<unknown>; isLeft?: boolean; onlyWhen?: string }> = {
  'the page is erased': { does: erase, onlyWhen: 'once more' },
  'its source is taken away with its documents': { does: () => w.sources.remove(AREA, OLGA, base, source, 'go'), isLeft: true, onlyWhen: 'for the first time' },
  'its source is taken away and its documents stay': { does: () => w.sources.remove(AREA, OLGA, base, source, 'stay'), isLeft: true, onlyWhen: 'once more' },
  'the base is deleted': { does: () => w.bases.remove(AREA, ADA, base) },
}

for (const [when, before] of Object.entries(BEFORE))
  for (const [what, { does, isLeft = false, onlyWhen = when }] of Object.entries(PERSONS))
    if (onlyWhen === when)
      test(`${what} while a website is read ${when}`, async () => {
        const { writes, wrong } = await gate.atEachWrite({
          async before() {
            says('')
            await newBase()
            source = (await w.sources.add(AREA, OLGA, base, { start: [`${w.origin}/`] })).id
            await before()
          },
          program: reads,
          person: does,
          async after() {
            await all()
            // older versions still have it, and that is right
            if (isLeft) await erase().catch(() => {})
          },
        })
        expect(wrong).toEqual([])
        if (process.env.SAY_WRITES) console.log(what, when, writes)
        expect(writes).toBeGreaterThan(5)
      }, 100_000)
