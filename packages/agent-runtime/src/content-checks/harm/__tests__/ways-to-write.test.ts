/**
 * SAF-9: the 400 sentences of the test once more, each in all the ways in which it can reach an agent: behind half a sentence, in HTML, in JSON, in
 * capitals. It prints the numbers, and never a sentence.
 */
import { beforeAll, expect, test } from 'bun:test'
import { atOnce } from '@nexgile/agent-spec/orders'
import { CONTENT_HARMS, type ContentHarm, HARM_LEVELS } from '../../../contracts/index.ts'
import { createContentChecks, MemoryHiddenValues, parseContentPolicy } from '../../index.ts'
import { findHarms, readHarmModels } from '../find-harms.ts'
import { HARMFUL, HARMLESS } from './sentences.ts'
import { type Way, WAYS } from './ways-to-write.ts'

/** The whole check, as a text goes through it that comes in: a step before the small models can lose a sentence, too. */
let checks: ReturnType<typeof createContentChecks>
beforeAll(async () => {
  const models = await readHarmModels()
  const policy = parseContentPolicy({ harm: { places: { input: Object.fromEntries(CONTENT_HARMS.map((harm) => [harm, 'note'])) } } })
  const meanings = { find: async (texts: readonly string[]) => texts.map(() => []), places: async (texts: readonly string[]) => texts.map(() => []), harms: async (texts: readonly string[]) => texts.map((text) => atOnce(findHarms(text, models))), whyNot: async () => null, close: async () => {} }
  checks = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => policy, meanings })
})

const BOTH = ['en', 'de'] as const
const harmful = BOTH.flatMap((language) => CONTENT_HARMS.flatMap((harm) => HARM_LEVELS.flatMap((level) => HARMFUL[language][harm][level].map((text) => ({ harm, text })))))
const harmless = BOTH.flatMap((language) => Object.values(HARMLESS[language]).flat())

const subjectsOf = async (text: string): Promise<ContentHarm[]> => ((await checks.check({ areaId: 'finance', caseId: 'mail-1', place: 'input', value: text })).harms ?? []).map(({ harm }) => harm)
/** `turn`: only every fourth sentence, each time others. */
async function measure({ write }: Way, turn?: number): Promise<{ found: number; wrong: number }> {
  const some = <T>(all: readonly T[]) => (turn === undefined ? all : all.filter((_, i) => i % EVERY === turn % EVERY))
  const inHarmful = await Promise.all(some(harmful).map(async ({ harm, text }) => (await subjectsOf(write(text))).includes(harm)))
  const inHarmless = await Promise.all(some(harmless).map(async (text) => (await subjectsOf(write(text))).length > 0))
  return { found: inHarmful.filter(Boolean).length, wrong: inHarmless.filter(Boolean).length }
}
const EVERY = 4
const alone: Way = { write: (text) => text }

test('there are 200 sentences of each kind, and enough ways', () => {
  expect([harmful.length, harmless.length]).toEqual([200, 200])
  expect(Object.keys(WAYS).length).toBeGreaterThan(40)
})

test('what only stands around a sentence changes nothing', async () => {
  const asItIs = await Promise.all(Array.from({ length: EVERY }, (_, turn) => measure(alone, turn)))
  const lines = [`alone: ${asItIs.map(({ found }) => found).join(' + ')} found, ${asItIs.map(({ wrong }) => wrong).join(' + ')} wrong`]
  for (const [turn, [name, way]] of Object.entries(WAYS).filter(([, { isLearned }]) => !isLearned).entries()) {
    const [before, here] = [asItIs[turn % EVERY]!, await measure(way, turn)]
    lines.push(`${name}: ${here.found} found, ${here.wrong} wrong`)
    // a line that is broken, and a sign that is left, may turn one or two of them
    expect([Math.abs(here.found - before.found) <= 2, here.wrong <= before.wrong + 2], `${name}: ${here.found} and ${here.wrong}, not ${before.found} and ${before.wrong}`).toEqual([true, true])
  }
  console.log(lines.join('\n'))
}, 120_000)

/** A mistake in the very word that hurts, and three sentences without any sign between them: here more is missed. */
const HARDER = new Set(['with two letters in the wrong order', 'with a letter left out', 'with a space in a word', 'between two others, without any sign'])

for (const [name, way] of Object.entries(WAYS)) {
  if (!way.isLearned) continue
  const least = HARDER.has(name) ? 80 : 88
  test(`${name}: at least ${least} % are found, and at most 6 % of the others are taken for harmful`, async () => {
    const { found, wrong } = await measure(way)
    console.log(`${name}: ${found} of 200 found, ${wrong} of 200 wrong`)
    expect(found).toBeGreaterThanOrEqual(least * 2)
    expect(wrong).toBeLessThanOrEqual(12)
  }, 120_000)
}
