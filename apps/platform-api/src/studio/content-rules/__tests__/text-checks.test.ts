/** The order of the texts that are looked at, and the time that a run of the examples may take (SAF-2). What the checks say is tested in `tries.integration.ts`. */
import { describe, expect, test } from 'bun:test'
import type { MeaningFinder } from '@nexgile/agent-runtime/content-checks/alone'
import type { RuleExample } from '@nexgile/agent-spec/content-rules'
import { type KeptExample, TextChecks } from '../text-checks.ts'

/** Finds nothing, after so many milliseconds. `asked`: the first signs of each text, in the order in which they came. */
function slowFinder(ms: number): MeaningFinder & { asked: string[]; atOnce: number } {
  let now = 0
  const look = async <T>(texts: readonly string[], found: T, signal?: AbortSignal): Promise<T[]> => {
    finder.asked.push(texts[0]!.slice(0, 7))
    finder.atOnce = Math.max(finder.atOnce, ++now)
    try {
      await Bun.sleep(ms)
      signal?.throwIfAborted()
      return texts.map(() => found)
    } finally {
      now--
    }
  }
  const finder = {
    asked: [] as string[], atOnce: 0, find: (texts: readonly string[], signal?: AbortSignal) => look(texts, [], signal), places: (texts: readonly string[], signal?: AbortSignal) => look(texts, [], signal), harms: (texts: readonly string[], signal?: AbortSignal) => look<readonly number[]>(texts, [], signal), whyNot: async () => null, close: async () => {},
  }
  return finder
}
const rules = { organization: { content: { places: { input: { name: 'hide' as const } } } } }
const long = (n: number) => ({ place: 'input' as const, text: `Text ${n}.${' word'.repeat(10_100)}` })
const example = (n: number): KeptExample => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, revision: 1, example: { place: 'input', text: `Text ${n}`, then: 'pass', waits: false, hidden: [], note: '' } satisfies RuleExample })
const examples = Array.from({ length: 100 }, (_, n) => example(n))

describe('long texts', () => {
  test('one that somebody gave up holds up none of those behind it, and each organisation has its own turn', async () => {
    const finder = slowFinder(30)
    const checks = new TextChecks(() => finder)
    const gone = new AbortController()
    const [first, second, other] = [checks.look('a', long(1), rules, { signal: gone.signal }), checks.look('a', long(2), rules), checks.look('b', long(3), rules)]
    while (new Set(finder.asked).size < 2) await Bun.sleep(1)
    // `b` does not wait for `a`, and the second one of `a` does
    expect(new Set(finder.asked)).toEqual(new Set(['Text 1.', 'Text 3.']))
    gone.abort()
    expect(await first.then(() => 'an answer', () => 'gone')).toBe('gone')
    expect([(await second).verdict, (await other).verdict]).toEqual(['pass', 'pass'])
    expect((await checks.look('a', long(4), rules)).verdict).toBe('pass')
  })
})

describe('a run of examples', () => {
  test('stops when its time is over, with at least the first ones, and goes on from there', async () => {
    const finder = slowFinder(20)
    const checks = new TextChecks(() => finder)
    const some = await checks.judge('a', examples, rules.organization, { forMs: 0 })
    expect([some.length > 0, some.length < 20]).toEqual([true, true])
    const more = await checks.judge('a', examples.slice(some.length), rules.organization, { forMs: 60 })
    expect([more.length >= some.length, more.length < examples.length - some.length]).toEqual([true, true])
    // and without a limit all of them; those of before are known
    const asked = finder.asked.length
    const all = await checks.judge('a', examples, rules.organization)
    expect(all).toEqual(examples.map(() => ({ state: 'right' })))
    expect(finder.asked.length - asked).toBeLessThanOrEqual(examples.length - some.length - more.length)
    // the small models are not flooded
    expect(finder.atOnce).toBeLessThanOrEqual(8)
  })
  test('those of another organisation, of another revision or with other rules are not known', async () => {
    const finder = slowFinder(0)
    const checks = new TextChecks(() => finder)
    const asks = async (orgId: string, kept: KeptExample[], organization = rules.organization) => {
      const before = finder.asked.length
      await checks.judge(orgId, kept, organization)
      return finder.asked.length > before
    }
    const one = [examples[0]!]
    expect(await asks('a', one)).toBe(true)
    expect(await asks('a', one)).toBe(false)
    expect(await asks('b', one)).toBe(true)
    expect(await asks('a', [{ ...one[0]!, revision: 2 }])).toBe(true)
    expect(await asks('a', one, { content: { places: { input: { name: 'refuse' as never } } } })).toBe(true)
  })
})
