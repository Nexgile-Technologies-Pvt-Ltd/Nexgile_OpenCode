/** The whole graph of 100,000 facts and one thing with 20,000 more (KNW-5): each step of a person in under a second, also for ten people at once. `FACTS` makes it larger. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { manyFacts, timed } from '../../__tests__/many.ts'
import { AREA, EDDIE, type FactsWorld, factsWorld, SVEN } from '../../__tests__/world.ts'
import { savedAsJson } from '../file.ts'

const FACTS = Number(process.env.FACTS ?? 100_000)
const HUB = 20_000
const TIMES = 20

let w: FactsWorld
beforeAll(async () => {
  w = await factsWorld()
  await manyFacts(w, { facts: FACTS, hub: HUB })
}, 300_000)
afterAll(() => w.drop())

test(`every step over ${FACTS + HUB} facts takes less than a second`, async () => {
  const { whole } = w.facts
  const at = [AREA, EDDIE, 'big'] as const
  const first = await whole.picture(...at, {})
  expect(first.facts).toBeGreaterThan((FACTS + HUB) * 0.95)
  const kinds = first.circles.map(({ kind }) => kind)
  const groups = (await whole.picture(...at, {}, { open: ['k1'] })).circles.filter(({ inside }) => inside === 'k1').map(({ place }) => place)
  const steps: Record<string, () => Promise<unknown>> = {
    'the first picture': () => whole.picture(...at, {}),
    'inside of a kind with 20,000 things around one': () => whole.picture(...at, {}, { open: ['k1', ...groups.slice(0, 5)] }),
    'every kind open': () => whole.picture(...at, {}, { open: kinds }),
    'flying to a thing': () => whole.picture(...at, {}, { open: kinds, things: [String(100_000_000 + HUB)] }),
    'one relation, sure and by a person': () => whole.picture(...at, { links: ['l3'], confirmed: 'person' }),
    'the facts of a kind': () => whole.facts(...at, { kinds: ['k2'] }),
    'the last facts': () => whole.facts(...at, {}, { after: String(FACTS) }),
    'the things by name': () => whole.things(...at, {}, { by: 'name', after: 3_000 }),
    'a thing by its name': () => whole.things(...at, {}, { find: 'hub 1999' }),
    'what to look at': () => whole.looks(...at),
    'the shortest way': () => whole.way(...at, {}, String(100_000_000 + HUB), '15000'),
  }
  const took: Record<string, number> = {}
  for (const [name, step] of Object.entries(steps)) took[name] = Math.round(await timed(TIMES, step))
  const together = performance.now()
  await Promise.all(Array.from({ length: 10 }, (_, one) => whole.picture(AREA, one % 2 === 0 ? EDDIE : SVEN, 'big', {}, { open: [kinds[one % kinds.length]!] })))
  took['ten people at once'] = Math.round(performance.now() - together)
  const begun = performance.now()
  let bytes = 0
  for await (const piece of savedAsJson(await whole.save(...at, {}, 'json'))) bytes += piece.length
  console.log(`Over ${FACTS + HUB} facts, p95 in ms: ${Object.entries(took).map(([name, ms]) => `${name} ${ms}`).join(', ')}. A file with all of them: ${Math.round(bytes / 1_000_000)} MB in ${((performance.now() - begun) / 1000).toFixed(1)} s`)
  const { 'ten people at once': all, ...each } = took
  expect(Object.entries(each).filter(([, ms]) => ms >= 1_000)).toEqual([])
  expect(all).toBeLessThan(5_000)
}, 200_000)
