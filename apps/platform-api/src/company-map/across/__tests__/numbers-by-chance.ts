/**
 * Numbers of the map made by chance, on the way of a number in Cowork: written and approved in the map, asked in a question, worked out in the sums of each source with the SQL of its system,
 * behind the check of statements and over real connections. Each value is held against a count by hand (`packages/data-across/bench/numbers`). An agent in a Runtime is
 * asked the same in `packages/agent-runtime/src/connectors/sql/__tests__/across-by-chance.ts`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { keptCompany, type NumberAsked, NumbersByChance, rowsInFull, togetherOf } from '@nexgile/data-across/bench'
import { type Company, inCowork, openCompany, type OpenShops } from './by-chance.ts'

const SEED = Number(process.env.TEST_CHANCE_SEED ?? 1)
const AT_ONCE = 4

/**
 * `ratesAt`: where the rates of the currencies lie. Without it, beside the customers of the CRM. `ignoresCase`: `Open` and `open` are one word in some of these systems, and the count by hand
 * holds every letter.
 */
export function numberTests(title: string, open: OpenShops, count: number, { ratesAt, ignoresCase = false, isKept = false }: { ratesAt?: 'desk'; ignoresCase?: boolean; /** The sources have cents and thousands, and the smallest coins of each currency. */ isKept?: boolean } = {}): void {
  describe(`numbers by chance over ${title}`, () => {
    const numbers = new NumbersByChance(SEED, count, ignoresCase)
    const kept = isKept ? keptCompany(numbers.map(), numbers.rows, { isPlain: true }) : null
    let company: Company
    beforeAll(async () => {
      const own = inCowork(kept?.map ?? numbers.map())
      // a sale has two fields as its key, and the page wants to know how they are written as one
      Object.assign((own.things as unknown as Record<string, { in: Record<string, object> }>).sale!.in.books!, { join: '-' })
      if (ratesAt) Object.assign(own.objects.rate!.questions!, { connection: ratesAt })
      company = await openCompany(own, kept?.rows ?? numbers.rows, open)
    }, 400_000)
    afterAll(() => company?.close(), 60_000)

    /** `who`: what stands in the line that says how it went. */
    const held = async (rows: Company['rows'], who: string): Promise<NumbersByChance> => {
      const now = numbers.again()
      const there = Object.fromEntries(Object.entries(rows).map(([id, lines]) => [id.replace('-', '_'), lines]))
      const wanted = now.questions(kept ? rowsInFull(kept.map, there) : there)
      const ask = async (one: NumberAsked): Promise<void> => {
        const { question, answer } = await company.a.ask(one.text)
        now.hold(one, answer ? { lines: answer.rows, notes: answer.notes } : { why: `${question.state} ${question.reason}: ${question.message}` })
        // "West" and "west" are never two lines of one list
        const keys = (answer?.rows ?? []).map((row) => JSON.stringify(row.slice(0, -1).map(togetherOf)))
        if (new Set(keys).size < keys.length) now.wrong.push({ about: one.about, why: 'two lines for one thing', got: answer!.rows.slice(0, 6), notes: answer!.notes })
      }
      let next = 0
      await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let at = next++; at < wanted.length; at = next++) await ask(wanted[at]!) }))
      console.log(`[numbers] ${title}${who}: ${count} numbers, ${wanted.length} questions, ${now.wrong.length} wrong`, JSON.stringify(now.tally))
      return now
    }

    test('each is what somebody counts by hand', async () => {
      const { wrong, tally } = await held(company.rows, '')
      expect(wrong.slice(0, 6)).toEqual([])
      expect(tally['lines with a value']).toBeGreaterThan(count)
    }, Math.max(120_000, count * 10_000))

    test('and for somebody who gets only some rows of each source, what they count in those', async () => {
      const { wrong, tally } = await held(await company.seesSome(), ', for somebody who gets only some rows')
      expect(wrong.slice(0, 6)).toEqual([])
      expect(tally['lines with a value']).toBeGreaterThan(count / 2)
    }, Math.max(120_000, count * 10_000))
  })
}
