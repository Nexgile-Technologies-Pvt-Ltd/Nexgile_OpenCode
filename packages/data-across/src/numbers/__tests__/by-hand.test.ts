/** Numbers of the map by chance (`counted-by-hand.ts`): what the map takes and refuses, by what each of them can be split, and its value, whole, by a field, by months and of some days. */
import { expect, test } from 'bun:test'
import { NoNumber, workOut } from '@nexgile/agent-ontology/numbers'
import { askableOf, type AskableTable, type CheckedQuestion, checkQuestion, objectsOf } from '@nexgile/agent-spec/asked'
import { checkAcross, type MapForNumbers, Reach, splitsOf } from '@nexgile/agent-spec/meanings'
import { dice, THREE_OBJECTS, THREE_TODAY } from '../../../bench/index.ts'
import { planQuestion } from '../../plan/index.ts'
import { MadeUpSources } from '../../run/__tests__/made-up-sources.ts'
import { runPlan } from '../../run/index.ts'
import { asking, isAcross } from '../index.ts'
import { aroundItsEnd, ByHand, conditionBy, FIELDS, mapWith, moneyBy, NotPossible, numberBy, numbersIn, rowsBy, seenBySales, shownField, type Wanted, whereText, type Written } from '../../../bench/numbers/counted-by-hand.ts'

const NUMBERS = Number(process.env.NUMBERS_BY_CHANCE ?? 30)
/** `SEEDS=7,8,9 NUMBERS_BY_CHANCE=80`: others, and more of them. */
const SEEDS = (process.env.SEEDS ?? '1,2').split(',').map(Number)
const tally: Record<string, number> = {}
const count = (what: string) => { tally[what] = (tally[what] ?? 0) + 1 }

for (const seed of SEEDS) for (const role of ['boss', 'sales'] as const) test(`a number made by chance is what somebody counts by hand (${seed}, ${role})`, async () => {
  const roll = dice(seed * 7_919 + role.length)
  const rows = rowsBy(seed, roll, 60)
  const seen = role === 'sales' ? seenBySales(rows) : rows
  const written: Written[] = []
  // a number of numbers of numbers, and no deeper: the map takes eight of them, and twelve sums
  const depths = new Map<string, number>()
  const isShallow = ({ id }: Written): boolean => depths.get(id)! < 2
  const wrong: string[] = []
  const all = new Map<string, Written>()
  for (let at = 0; at < NUMBERS; at++) {
    const before = written.slice(-12).filter(isShallow)
    const number = roll.chance(0.25) ? moneyBy(roll, `n-${at}`, before) : numberBy(roll, `n-${at}`, before)
    all.set(number.id, number)
    const map = mapWith([...written, number]) as unknown as MapForNumbers
    const { number: made, problems } = checkAcross(number.id, map)
    const hand = new ByHand(all, seen, THREE_TODAY)
    const refused = ((): string | null => { try { hand.check(number.id); return null } catch (error) { if (error instanceof NotPossible) return error.message; throw error } })()
    if ((refused === null) !== (made !== null)) wrong.push(`${JSON.stringify(map.numbers[number.id], ['object', 'thing', 'formula', 'where', 'day', 'looks_back'])}\n  by hand: ${refused ?? 'possible'}\n  the map: ${made ? made.parts.map(({ object }) => object).join(' ') : problems.map(({ message }) => message).join(' ')}`)
    count(made ? 'taken' : 'refused')
    if (made === null || refused !== null) { all.delete(number.id); continue }
    written.push(number)
    depths.set(number.id, Math.max(0, ...numbersIn(number.formula).map((id) => depths.get(id)! + 1)))
  }
  expect(wrong.slice(0, 6)).toEqual([])

  const entries = mapWith(written)
  const map = entries as unknown as MapForNumbers
  const askable = askableOf(entries, [...THREE_OBJECTS, 'rate'], () => true, [role], { things: Object.keys(entries.things!), connections: ['crm', 'erp', 'support'] })
  const reach = new Reach(map)
  const hand = new ByHand(all, seen, THREE_TODAY)
  const sources = await MadeUpSources.with([...objectsOf(askable.tables).values()].map(({ id, fields }) => ({ id, fields, rows: rows[id]! })))
  const run = async (question: CheckedQuestion, tables: readonly AskableTable[], fits?: ReadonlyMap<string, number>) => {
    const made = planQuestion({ question, tables, rowsOf: (id) => rows[id]?.length ?? null, ...(fits && { fits }) })
    if (!made.ok) throw new Error(made.message)
    if (made.plan.last === null) { const found = await sources.ask(made.plan.parts[0]!, null); return { rows: found.slice(0, question.limit), more: found.length > question.limit } }
    const found = await runPlan(made.plan, sources.source(), { asker: { id: 'u-1', email: 'mia@acme.test' } })
    if (!found.ok) throw new Error(found.message)
    return found.answer
  }
  const question = async (number: Written, wanted: Wanted): Promise<void> => {
    const name = number.id.replaceAll('-', '_')
    const keys = wanted.by.map((field) => shownField(field).name)
    const froms = [...new Set([...wanted.by, ...(wanted.where && 'field' in wanted.where ? [wanted.where.field] : [])].map((field) => shownField(field).from))]
    const conditions = [...(wanted.where ? [whereText(wanted.where)] : []), ...(wanted.span ? [`during('${wanted.span.from} to ${wanted.span.to}')`] : [])]
    const shown = [...keys, ...(wanted.months ? ["date_trunc('month')"] : [])]
    const text = `SELECT ${[...shown, name].join(', ')}${froms.length > 0 ? ` FROM ${froms[0]}` : ''}${conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''}${shown.length > 0 ? ` GROUP BY ${shown.map((_, at) => at + 1).join(', ')}` : ''}`
    const about = `${text}\n  ${JSON.stringify(map.numbers[number.id], ['object', 'thing', 'formula', 'where', 'day', 'looks_back', 'rates'])}`
    const checked = checkQuestion(text, askable, { today: THREE_TODAY, limit: 2_000 })
    if (!checked.ok) {
      const message = checked.problems[0]!.message
      // each month of one that looks back is a question of its own
      if (wanted.months && /These numbers are made of \d+ sums together/.test(message)) { count('too many sums'); return }
      wrong.push(`${about}\n  refused: ${checked.problems.map(({ message }) => message).join(' ')}`)
      return
    }
    if (!isAcross(checked.question)) { count('ordinary'); return }
    const { asked } = checked.question.across
    const work = () => workOut(asked.map((one) => one.number), asked.map((one) => one.wanted), asking({ map, tables: askable.tables, today: THREE_TODAY, run }))
    count('asked')
    const byHand = ((): ReturnType<typeof hand.count> | null => { try { return hand.count(number.id, wanted) } catch (error) { if (error instanceof NotPossible) return null; throw error } })()
    if (byHand === null) {
      // an amount without a rate gives no number, and never one that is too small
      count('without a rate')
      const said = await work().then(() => 'a number', (error: unknown) => (error instanceof NoNumber ? null : String(error)))
      if (said !== null) wrong.push(`${about}\n  there is no rate for an amount, and it gives ${said}`)
      return
    }
    const { lines, begins } = await work().catch((error: unknown) => { throw new Error(`${about}\n${String(error)}`) })
    const got = new Map(lines.map(({ keys: line, values: [value] }) => [JSON.stringify(line), value!]))
    for (const key of new Set([...got.keys(), ...byHand.keys()])) {
      const [value, right] = [got.get(key), byHand.get(key)]
      if (value?.why === 'not_begun') { count('not begun'); continue }
      const worth = value?.value ? Number(value.value.over) / Number(value.value.under) : null
      const same = right === undefined || value === undefined ? (worth ?? 0) === 0 && (right ?? 0) === 0 : worth === null || right === null ? worth === right : Math.abs(worth - right) <= 1e-9 * Math.max(1, Math.abs(right!))
      if (!same) { wrong.push(`${about}\n  ${key}: got ${worth} (${value === undefined ? 'no line' : value.why}), by hand ${right}; begins ${JSON.stringify(begins)}`); break }
      count(worth ? 'lines with a value' : 'lines with 0 or none')
      if (number.isMoney && worth) count('lines of money')
    }
  }
  for (const number of written) {
    const fields = hand.splitsOf(number.id)
    const { number: made } = checkAcross(number.id, map, reach)
    const offered = splitsOf(map, made!, reach).fields.filter(({ object, field }) => FIELDS.some((one) => one.table === object && one.name === field)).map(({ object, field }) => `${object}.${field}`).sort()
    if (JSON.stringify(offered) !== JSON.stringify(fields.map(({ table, name }) => `${table}.${name}`).sort())) wrong.push(`${number.id} can be split by ${offered.join(' ')}\n  by hand ${fields.map(({ table, name }) => `${table}.${name}`).sort().join(' ')}`)
    const whole: Wanted = { by: [], where: null, span: null, months: false }
    await question(number, whole)
    const words = fields.filter(({ kind }) => kind === 'text' || kind === 'flag' || kind === 'whole')
    if (words.length > 0) {
      const first = roll.one(words)
      const beside = words.filter((field) => shownField(field).from === shownField(first).from)
      await question(number, { ...whole, by: roll.chance(0.5) ? [first] : roll.some(beside, 2), ...(roll.chance(0.5) && { where: whereBy(beside) }) })
    }
    if (splitsOf(map, made!, reach).days.isPossible) {
      const span = roll.one([{ from: '2026-01-01', to: '2026-12-31' }, { from: '2026-06-01', to: '2026-10-31' }, { from: '2026-12-01', to: '2027-01-31' }])
      await question(number, { ...whole, span })
      if (number.back !== null) for (let at = 0; at < 3; at++) await question(number, { ...whole, span: aroundItsEnd(roll, number.back) })
      await question(number, { ...whole, span, months: true })
    }
  }
  function whereBy(fields: Wanted['by']): Wanted['where'] { for (;;) { const one = conditionBy(roll, fields, 9); if (one.is === 'compared' || one.is === 'missing') return one } }
  expect(wrong.slice(0, 6)).toEqual([])
}, 600_000)
test('most of them are numbers of several tables, and have a value', () => {
  const all = NUMBERS * SEEDS.length * 2
  expect(tally.taken).toBeGreaterThan(all / 2)
  expect(tally.asked).toBeGreaterThan(all)
  expect(tally['lines with a value']).toBeGreaterThan(all)
})
