/**
 * Numbers of the map made by chance, on the way of a number in Cowork: written and approved in the map, asked in a question, worked out in the sums of each source with the SQL of its system,
 * behind the check of statements and over real connections. Each value is held against a count by hand (`packages/data-across/src/numbers/__tests__/counted-by-hand.ts`), which shares no code
 * with the product. What the map takes and refuses, and by which fields a number can be split, is tried with many more of them in `by-hand.test.ts` beside that count.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { checkAcross, type MapForNumbers, splitsOf } from '@nexgile/agent-spec/meanings'
import { dice } from '@nexgile/data-across/bench'
import { aroundItsEnd, ByHand, conditionBy, mapWith, moneyBy, NotPossible, numberBy, numbersIn, rowsBy, shownField, type Wanted, whereText, type Written } from '../../../../../../packages/data-across/src/numbers/__tests__/counted-by-hand.ts'
import { type Company, inCowork, openCompany, type OpenShops } from './by-chance.ts'

const SEED = Number(process.env.TEST_CHANCE_SEED ?? 1)
const AT_ONCE = 4
/** No question here needs to know which day it is. */
const TODAY = '2026-12-31'

/** Words that differ from another one in capitals alone. */
const OTHER_WORDS: Readonly<Record<string, string>> = { west: 'East', Open: 'Opened', DE: 'DEU', kern: 'Kernig', lamp: 'Lampe' }
function withOtherWords<T>(value: T): T {
  if (typeof value === 'string') return (OTHER_WORDS[value] ?? value) as T
  if (Array.isArray(value)) return value.map(withOtherWords) as T
  return value !== null && typeof value === 'object' ? (Object.fromEntries(Object.entries(value).map(([name, one]) => [name, withOtherWords(one)])) as T) : value
}

/**
 * `ratesAt`: where the rates of the currencies lie. Without it, beside the customers of the CRM. `ignoresCase`: `Open` and `open` are one word in some of these systems, and the count by hand
 * holds every letter, so no two words may differ in capitals alone.
 */
export function numberTests(title: string, open: OpenShops, numbers: number, { ratesAt, ignoresCase = false }: { ratesAt?: 'desk'; ignoresCase?: boolean } = {}): void {
  const words = ignoresCase ? withOtherWords : <T>(value: T): T => value
  describe(`numbers by chance over ${title}`, () => {
    const roll = dice(SEED * 7_919)
    const written: Written[] = []
    const all = new Map<string, Written>()
    const rows = words(rowsBy(SEED, roll, 60))
    let company: Company
    beforeAll(async () => {
      const depths = new Map<string, number>()
      for (let at = 0; written.length < numbers; at++) {
        const before = written.slice(-12).filter(({ id }) => depths.get(id)! < 2)
        const number = words(roll.chance(0.25) ? moneyBy(roll, `n-${at}`, before) : numberBy(roll, `n-${at}`, before))
        if (checkAcross(number.id, mapWith([...written, number]) as unknown as MapForNumbers).number === null) continue
        written.push(number)
        all.set(number.id, number)
        depths.set(number.id, Math.max(0, ...numbersIn(number.formula).map((id) => depths.get(id)! + 1)))
      }
      const own = inCowork(mapWith(written))
      // a sale has two fields as its key, and the page wants to know how they are written as one
      Object.assign((own.things as unknown as Record<string, { in: Record<string, object> }>).sale!.in.books!, { join: '-' })
      if (ratesAt) Object.assign(own.objects.rate!.questions!, { connection: ratesAt })
      company = await openCompany(own, rows, open)
    }, 400_000)
    afterAll(() => company?.close(), 60_000)

    test('each is what somebody counts by hand', async () => {
      const map = mapWith(written) as unknown as MapForNumbers
      const hand = new ByHand(all, Object.fromEntries(Object.entries(company.rows).map(([id, lines]) => [id.replace('-', '_'), lines])), TODAY)
      const wrong: unknown[] = []
      const tally: Record<string, number> = {}
      const count = (what: string) => { tally[what] = (tally[what] ?? 0) + 1 }
      const looksBack = ({ back, formula }: Written): boolean => back !== null || numbersIn(formula).some((id) => looksBack(all.get(id)!))
      const wanted: Array<[Written, Wanted]> = []
      for (const number of written) {
        const fields = hand.splitsOf(number.id)
        const whole: Wanted = { by: [], where: null, span: null, months: false }
        // without days it counts back from today
        if (!looksBack(number)) wanted.push([number, whole])
        const words = fields.filter(({ kind }) => kind === 'text' || kind === 'flag' || kind === 'whole')
        const days = roll.one([{ from: '2026-01-01', to: '2026-12-31' }, { from: '2026-06-01', to: '2026-10-31' }, { from: '2026-12-01', to: '2026-12-31' }])
        const isOfDays = splitsOf(map, checkAcross(number.id, map).number!).days.isPossible
        if (words.length > 0 && (isOfDays || !looksBack(number))) {
          const first = roll.one(words)
          const beside = words.filter((field) => shownField(field).from === shownField(first).from)
          wanted.push([number, { ...whole, by: roll.chance(0.5) ? [first] : roll.some(beside, 2), ...(roll.chance(0.5) && { where: whereBy(beside) }), ...(looksBack(number) && { span: days }) }])
        }
        if (isOfDays) wanted.push([number, { ...whole, span: days }], [number, { ...whole, span: days, months: true }], ...(number.back === null ? [] : [[number, { ...whole, span: aroundItsEnd(roll, number.back) }] as [Written, Wanted]]))
      }
      function whereBy(fields: Wanted['by']): Wanted['where'] { for (;;) { const one = words(conditionBy(roll, fields, 9)); if (one.is === 'compared' || one.is === 'missing') return one } }

      const ask = async ([number, { by, where, span, months }]: [Written, Wanted]): Promise<void> => {
        const name = number.id.replaceAll('-', '_')
        const keys = by.map((field) => shownField(field).name)
        const froms = [...new Set([...by, ...(where && 'field' in where ? [where.field] : [])].map((field) => shownField(field).from))]
        const conditions = [...(where ? [whereText(where)] : []), ...(span ? [`during('${span.from} to ${span.to}')`] : [])]
        const shown = [...keys, ...(months ? ["date_trunc('month')"] : [])]
        const text = `SELECT ${[...shown, name].join(', ')}${froms.length > 0 ? ` FROM ${froms[0]}` : ''}${conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''}${shown.length > 0 ? ` GROUP BY ${shown.map((_, at) => at + 1).join(', ')}` : ''}`
        const about = `${text}  ${JSON.stringify(map.numbers[number.id], ['object', 'thing', 'formula', 'where', 'day', 'looks_back', 'rates'])}`
        const byHand = ((): ReturnType<typeof hand.count> | null => { try { return hand.count(number.id, { by, where, span, months }) } catch (error) { if (error instanceof NotPossible) return null; throw error } })()
        const { question, answer } = await company.a.ask(text)
        if (!answer) {
          // an amount without a rate gives no number, and never one that is too small
          if (byHand === null) { count('without a rate'); return }
          if (months && /These numbers are made of \d+ sums together/.test(question.message ?? '')) { count('too many sums'); return }
          wrong.push({ about, why: `${question.state} ${question.reason}: ${question.message}` })
          return
        }
        count('asked')
        if (process.env.TEST_CHANCE_SHOWS) console.log('[shown]', about, JSON.stringify(answer.rows).slice(0, 400), JSON.stringify(answer.notes), JSON.stringify([...(byHand ?? [])]).slice(0, 400))
        if (byHand === null) { wrong.push({ about, why: 'there is no rate for an amount, and it gives a number', got: answer.rows.slice(0, 3) }); return }
        const got = new Map(answer.rows.map((row) => [JSON.stringify(row.slice(0, -1)), row.at(-1)!]))
        for (const key of new Set([...got.keys(), ...byHand.keys()])) {
          const [value, right] = [got.get(key), byHand.get(key)]
          const same = right === undefined || value === undefined ? Number(value ?? 0) === 0 && (right ?? 0) === 0 : value === null || right === null ? value === null && right === null : Math.abs(Number(value) - right) <= (number.isMoney ? 0.005001 : 0.000051) + 1e-9 * Math.abs(right)
          // a source that has nothing of that time yet does not count for 0
          if (value === null && answer.notes.some((note) => note.includes('because one of its sources has nothing of that time yet'))) { count('not begun'); continue }
          if (!same) { wrong.push({ about, key, got: value, byHand: right, notes: answer.notes }); break }
          count(Number(value ?? 0) === 0 ? 'lines with 0 or none' : 'lines with a value')
        }
      }
      let next = 0
      await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let at = next++; at < wanted.length; at = next++) await ask(wanted[at]!) }))
      console.log(`[numbers] ${title}: ${written.length} numbers, ${wanted.length} questions, ${wrong.length} wrong`, JSON.stringify(tally))
      expect(wrong.slice(0, 6)).toEqual([])
      expect(tally['lines with a value']).toBeGreaterThan(numbers)
    }, Math.max(120_000, numbers * 10_000))
  })
}
