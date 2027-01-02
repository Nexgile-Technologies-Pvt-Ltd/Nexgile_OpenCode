/**
 * Works out a number that is made of several sources (#2462). Each sum comes from its own table, for the same groups, and here they come together with exact
 * fractions. Nothing is rounded on the way, and no model has a part in it.
 *
 * A group that one of them does not have stays: no claims are 0 claims, and an average of nothing is no number. Divided by zero there is no number either,
 * and the line says why.
 */
import { exprChangedFrom, valueAt } from '@nexgile/agent-spec/asked'
import { startOf } from '@nexgile/agent-spec/cut'
import { parseDay, writeDay, type Expr } from '@nexgile/agent-spec/expr'
import { backFrom, daysOfPart, isCycle, linesBack, MOST_LINES_BACK, WHOLE, type AcrossNumber, type DaySplit, type FieldAt, type NumberPart, type WantedOf } from '@nexgile/agent-spec/meanings'
import { by, exactOf, minus, plus, times, type Exact } from '../questions/exact.ts'
import { callsFor, NoNumber, ofOwnRows, questionFor, type Ask, type PartCall, type PartKey, type PartLine, type PartQuestion } from './ask.ts'
import { noRateFor, Rates, type Unchanged } from './rates.ts'

/** Why a line has no number: nothing counts there, something is divided by zero, something has changed from 0 or from a loss, or one of the sources has nothing of that time yet, so that its 0 would be no answer. */
export type NoValue = 'nothing' | 'divided_by_zero' | 'from_nothing' | 'not_begun'
export type WorkedValue = { value: Exact; why: null } | { value: null; why: NoValue }
export interface WorkedLine {
  /** Of each split, and then of the day. */
  keys: readonly (string | null)[]
  /** One for each number. */
  values: WorkedValue[]
  /** For each number the values of its sums, by their names in the formulas: `p0.1`. */
  sums: Map<string, Exact | null>[]
}
export interface Worked {
  lines: WorkedLine[]
  /** The currency into which amounts were changed, and from which ones. */
  changed: Array<{ number: string; from: string[]; into: string; with: string }>
  /** The numbers whose source begins within the time that was asked about, or later: its first day. So a part of that time is missing in them. */
  begins: Array<{ number: string; first: string }>
}

type Sums = Map<string, Exact | null>
const isNone = (one: WorkedValue): one is Extract<WorkedValue, { value: null }> => one.value === null
const ZERO: Exact = { over: 0n, under: 1n }
const keyOf = (keys: readonly (string | null)[]): string => JSON.stringify(keys)
const read = (text: string | null | undefined): Exact | null => {
  if (text === null || text === undefined) return null
  const exact = exactOf(text)
  if (exact === null) throw new NoNumber(`A source has answered "${startOf(text, 40)}" where a number should be.`, 'not_possible', true)
  return exact
}
/** What a function gives over no rows. */
const ofNothing = (name: PartCall['name']): Exact | null => (name === 'min' || name === 'max' || name === 'percentile' ? null : ZERO)
const isLess = (a: Exact, b: Exact): boolean => a.over * b.under < b.over * a.under

/**
 * These numbers, for the same groups. `titleOf`: what people call a number, for the sentence that says why there is none. Two sums that are the same are asked once.
 */
export async function workOut(numbers: readonly AcrossNumber[], wanted: readonly WantedOf[], ask: Ask, titleOf: (id: string) => string = (id) => id): Promise<Worked> {
  const asked = new Map<string, Promise<readonly PartLine[]>>()
  const once = (question: PartQuestion): Promise<readonly PartLine[]> => {
    const key = sameText({ ...question, ways: [...question.ways] })
    const before = asked.get(key)
    if (before) return before
    const answer = ask.part(question)
    asked.set(key, answer)
    return answer
  }
  const changed: Worked['changed'] = []
  // all sources at the same time. One that refuses ends the others for whoever waits, and its sentence is the answer
  const parts = await Promise.all(numbers.map((number, index) => Promise.all(number.parts.map((part) => valuesOf(number, part, wanted[index]!, { part: once, rates: (question) => ask.rates(question), today: ask.today }, titleOf, changed)))))

  const lines = new Map<string, WorkedLine>()
  const hasKeys = wanted.some(({ splits, day }) => splits.length > 0 || day !== null)
  const lineOf = (keys: readonly (string | null)[]): WorkedLine => {
    const key = keyOf(keys)
    const line = lines.get(key) ?? { keys, values: [], sums: numbers.map(() => new Map()) }
    lines.set(key, line)
    return line
  }
  if (!hasKeys) lineOf([])
  for (const [index, all] of parts.entries()) for (const [at, groups] of all.entries()) for (const { keys, values } of groups) { const { sums } = lineOf(keys); for (const [name, value] of values) sums[index]!.set(`${numbers[index]!.parts[at]!.name}.${name}`, value) }
  for (const line of lines.values()) {
    for (const [index, number] of numbers.entries()) {
      const sums = line.sums[index]!
      for (const part of number.parts) for (const [at, { name }] of part.calls.entries()) if (!sums.has(`${part.name}.${at}`)) sums.set(`${part.name}.${at}`, name === 'average' ? null : ofNothing(name as PartCall['name']))
      line.values.push(formulaOf(number, sums))
    }
  }
  const begins = await beginnings(numbers, wanted, [...lines.values()], (at) => ask.firstDay(at), ask.today)
  return { lines: [...lines.values()], changed, begins }
}

/** So many days a table can begin later without a word about it: nobody orders on the first of January. */
const A_WEEK = 7
const daysFrom = (from: string, to: string): number => parseDay(to)! - parseDay(from)!

/**
 * Parcels since 2026 out of a turnover since 2024 are no share of anything, and no parcels in 2025 are not 0 parcels. So each source is asked for its first day where that could be: in a number
 * of several of them, where numbers of several stand beside each other, and where a single sum has found nothing. What lies before it gets no number, and of what lies around it the answer says
 * since when it counts.
 */
async function beginnings(numbers: readonly AcrossNumber[], wanted: readonly WantedOf[], lines: readonly WorkedLine[], firstDay: Ask['firstDay'], today: string): Promise<Worked['begins']> {
  const known = new Map<string, Promise<string | null>>()
  const firstOf = (at: FieldAt): Promise<string | null> => {
    const key = `${at.object}\n${at.field}`
    const first = known.get(key) ?? firstDay(at).then((day) => day?.slice(0, 10) ?? null)
    known.set(key, first)
    return first
  }
  const begins = new Map<string, string>()
  const withDay = numbers.map(({ parts }) => parts.filter(({ day }) => day !== null))
  const isSeveral = new Set(withDay.flat().map(({ day }) => `${day!.object}\n${day!.field}`)).size > 1
  const earliestOfAll = isSeveral ? (await Promise.all(withDay.flat().map(({ day }) => firstOf(day!)))).filter((first) => first !== null).sort()[0] : undefined
  await Promise.all(numbers.map(async (number, index) => {
    const { day: split, days, splits } = wanted[index]!
    const all = withDay[index]!
    const isNothing = (days !== null || all.some(({ looksBack }) => looksBack !== undefined)) && lines.every(({ sums }) => [...sums[index]!.values()].every((value) => value === null || value.over === 0n))
    if (all.length === 0 || !(isSeveral || isNothing)) return
    const firsts = await Promise.all(all.map(async (part) => ({ part, first: await firstOf(part.day!) })))
    const rows = firsts.flatMap(({ part, first }) => (first === null ? [] : [{ number: part.number, first, spans: linesBack(part, wanted[index]!, today)?.map(({ to }) => backFrom(part.looksBack!, to)) ?? daysOfPart(part, days, today) }]))
    // without a time every source is asked for all that it has, and the one that begins first says since when that is
    const whenever = earliestOfAll ?? rows.map(({ first }) => first).sort()[0]
    for (const line of lines) {
      const word = split === null ? null : line.keys[splits.length]
      if (split !== null && (word === null || word === undefined)) continue
      // all Mondays together have no last day of their own
      const end = split === null || isCycle(split) ? null : lastOf(word!, split)
      const isBefore = ({ first, spans }: (typeof rows)[number]): boolean => [end, spans?.map(({ to }) => to).sort().at(-1) ?? null].some((last) => last !== null && last < first)
      if (rows.some(isBefore)) line.values[index] = { value: null, why: 'not_begun' }
    }
    for (const { number: id, first, spans } of rows) if (daysFrom(spans?.map(({ from }) => from).sort()[0] ?? whenever!, first) > A_WEEK && (begins.get(id) ?? '') < first) begins.set(id, first)
  }))
  return [...begins].map(([number, first]) => ({ number, first }))
}

/** The last day of a span, from its word. */
function lastOf(word: string, split: DaySplit): string {
  const year = word.slice(0, 4)
  switch (split) {
    case 'year': return `${year}-12-31`
    case 'quarter': return lastDayOf(`${year}-${String(Number(word.slice(6)) * 3).padStart(2, '0')}`)
    case 'month': return lastDayOf(word)
    // the fourth of January lies in the first week
    case 'week': { const fourth = parseDay(`${year}-01-04`)!; return writeDay(fourth - ((fourth + 3) % 7) + Number(word.slice(6)) * 7 - 1) }
    default: return word
  }
}

type GroupValues = Array<{ keys: readonly (string | null)[]; values: Sums }>
/** The values of the functions of one sum, for each group. One that looks back is asked for each month by itself. */
async function valuesOf(number: AcrossNumber, part: NumberPart, wanted: WantedOf, ask: Pick<Ask, 'part' | 'rates' | 'today'>, titleOf: (id: string) => string, changed: Worked['changed']): Promise<GroupValues> {
  const lines = linesBack(part, wanted, ask.today)
  if (lines === null) return valuesIn(number, part, wanted, ask, titleOf, changed)
  if (wanted.days === null || lines.length > MOST_LINES_BACK) throw new NoNumber(`"${titleOf(part.number)}" looks back ${part.looksBack!} from the last day of each ${wanted.day!}, and one answer has ${MOST_LINES_BACK} of them at most. Ask for a shorter time.`, 'too_much')
  const all = await Promise.all(lines.map(async ({ word, to }) => (await valuesIn(number, part, { ...wanted, day: null, days: [{ from: to, to }] }, ask, titleOf, changed)).map(({ keys, values }) => ({ keys: [...keys, word], values }))))
  return all.flat()
}
async function valuesIn(number: AcrossNumber, part: NumberPart, wanted: WantedOf, ask: Pick<Ask, 'part' | 'rates' | 'today'>, titleOf: (id: string) => string, changed: Worked['changed']): Promise<GroupValues> {
  const question = questionFor(number, part, wanted, ask.today)
  const { calls, of } = callsFor(part)
  const groups = new Map<string, { keys: readonly (string | null)[]; values: (Exact | null)[] }>()
  const groupOf = (keys: readonly (string | null)[]) => {
    const key = keyOf(keys)
    const group = groups.get(key) ?? { keys, values: calls.map(({ name }) => ofNothing(name)) }
    groups.set(key, group)
    return group
  }
  // an average is a sum that is changed, and a count that is not: both are asked together, so that they go through the same rows
  const isChanged = calls.map((_, at) => of.some(({ call, currency, is }) => currency !== null && (at === call || (is === 'average' && at === call + 1))))
  const range = part.with && isChanged.some(Boolean) ? await currenciesOf(part, question, ask, titleOf) : []
  // everything is in the one currency already, and nothing has to be changed
  const needsRates = range.some(({ currency }) => currency !== part.with!.rates.into)
  const plain = calls.flatMap((call, at) => (needsRates && isChanged[at] ? [] : [{ call, at }]))
  const work: Promise<void>[] = askedApart(plain).map(async (some) => {
    const lines = await ask.part({ ...question, calls: some.map(({ call }) => call) })
    for (const { keys, values } of lines) { const group = groupOf(keys); for (const [index, { at }] of some.entries()) group.values[at] = read(values[index]) }
  })
  if (needsRates) work.push(inOneCurrency(part, question, { calls, isChanged, range }, ask, titleOf, groupOf, changed))
  await Promise.all(work)
  return [...groups.values()].map(({ keys, values }) => ({
    keys,
    values: new Map(of.map(({ call, is }, at) => [String(at), is === 'value' ? values[call]! : values[call] && values[call + 1] ? by(values[call], values[call + 1]!) : null])),
  }))
}

/** A source gives a line for each value, and with other functions beside it, or with the values of another formula, there would be many more of them. So each formula of which a place is asked is a question of its own. */
function askedApart<T extends { call: PartCall }>(calls: readonly T[]): T[][] {
  const groups = new Map<string, T[]>()
  for (const one of calls) {
    const key = one.call.name === 'percentile' ? sameText(one.call.args) : ''
    groups.set(key, [...(groups.get(key) ?? []), one])
  }
  return [...groups.values()]
}
const sameText = (value: unknown): string => JSON.stringify(value, (key, one: unknown) => ((key === 'from' || key === 'to') && typeof one === 'number' ? undefined : one))

interface InRange { currency: string | null; months: string[] }
/** Which currencies may be in these rows, and in which months. Some of them only stand in rows that other tables leave out: then there is a rate too many, and nothing else. */
async function currenciesOf(part: NumberPart, question: Omit<PartQuestion, 'calls'>, ask: Pick<Ask, 'part'>, titleOf: (id: string) => string): Promise<InRange[]> {
  const places = new Map(part.changed.flatMap((one) => (one === null || typeof one === 'string' ? [] : [[`${one.object}\n${one.field}`, one] as const])))
  const fixed = [...new Set(part.changed.filter((one) => typeof one === 'string'))]
  if (places.size + fixed.length > 1) throw new NoNumber(`"${titleOf(part.number)}" adds up amounts whose currencies stand in different places. Make a number of each of them.`)
  const [holder] = places.values()
  const keys = [...(holder === undefined ? [] : [{ by: 'field' as const, field: holder }]), { by: 'month' as const, field: part.with!.day }]
  const lines = await ask.part(ofOwnRows(question, keys, [{ name: 'count', args: [] }]))
  const found = new Map<string | null, string[]>()
  for (const { keys: [first, second] } of lines) {
    const [currency, month] = holder === undefined ? [fixed[0]!, first!] : [code(first), second!]
    const months = found.get(currency) ?? []
    found.set(currency, months)
    if (month !== null) months.push(month)
  }
  return [...found].map(([currency, months]) => ({ currency, months: months.sort() }))
}

/** A system that fills a code up with blanks means the same code. */
const code = (text: string | null | undefined): string | null => (text ?? '').trim() || null
/** December ends its year: the day after 9999-12-31, which many systems write for "without an end", cannot be written. */
const lastDayOf = (month: string): string => (month.endsWith('-12') ? `${month}-31` : writeDay(parseDay(`${month.slice(0, 5)}${String(Number(month.slice(5)) + 1).padStart(2, '0')}-01`)! - 1))
/** Nothing when that is before the first year: some systems write 0001-01-01 for "no day". */
const yearBefore = (month: string): string | null => (month < '0002' ? null : `${String(Number(month.slice(0, 4)) - 1).padStart(4, '0')}${month.slice(4)}-01`)

async function inOneCurrency(
  part: NumberPart, question: Omit<PartQuestion, 'calls'>, { calls, isChanged, range }: { calls: readonly PartCall[]; isChanged: readonly boolean[]; range: readonly InRange[] },
  ask: Pick<Ask, 'part' | 'rates'>, titleOf: (id: string) => string, groupOf: (keys: readonly (string | null)[]) => { values: (Exact | null)[] }, changed: Worked['changed'],
): Promise<void> {
  const { object, rates: table, where, day } = part.with!
  const { into } = table
  const others = range.flatMap(({ currency, months }) => (currency === null || currency === into || months.length === 0 ? [] : [{ currency, months }]))
  const currencies = others.map(({ currency }) => currency).sort()
  const months = others.flatMap((one) => one.months).sort()
  const ratesOf = async (of: readonly string[], from: string | null) => (of.length === 0 ? [] : ask.rates({ object, rates: table, where, currencies: of, from, to: lastDayOf(months.at(-1)!) }))
  let lines = await ratesOf(currencies, months.length === 0 ? null : yearBefore(months[0]!))
  let rates = new Rates(lines, into)
  // one that has had the same rate for longer
  const older = others.filter(({ currency, months: [first] }) => rates.on(currency, `${first!}-01`) === null).map(({ currency }) => currency)
  if (older.length > 0) {
    lines = [...lines.filter(({ currency }) => !older.includes(currency)), ...(await ratesOf(older, null))]
    rates = new Rates(lines, into)
  }

  const mine = calls.flatMap((call, at) => (isChanged[at] ? [{ call, at }] : []))
  const holder = part.changed.find((one) => one !== null && typeof one !== 'string')
  const fixed = part.changed.find((one) => typeof one === 'string')
  const own = question.keys.length
  const keys: PartKey[] = [...question.keys, { by: rates.areOfMonths ? 'month' : 'day', field: day, isOfRate: true }, ...(holder ? [{ by: 'field' as const, field: holder }] : [])]
  const without: Unchanged[] = []
  const from = new Set<string>()
  const placeOf = (all: readonly (string | null)[]) => {
    const [on, currency] = [all[own] ?? null, holder ? code(all[own + 1]) : (fixed as string)]
    return { on, currency, group: groupOf(all.slice(0, own)), rate: currency === into ? { over: 1n, under: 1n } : currency === null || on === null ? null : rates.on(currency, rates.areOfMonths ? `${on}-01` : on) }
  }
  /** Null: nobody knows what it is worth, and there will be no number. */
  const worthOf = (value: Exact, { on, currency, rate }: ReturnType<typeof placeOf>): Exact | null => {
    if (rate === null) { without.push({ currency, day: on }); return null }
    if (currency !== into) from.add(currency!)
    return times(value, rate)
  }
  await Promise.all(askedApart(mine).map(async (some) => {
    if (some[0]!.call.name === 'percentile') return ofValues(some, await ask.part({ ...question, keys, calls: [some[0]!.call], isOfValues: true }))
    for (const line of await ask.part({ ...question, keys, calls: some.map(({ call }) => call) })) {
      const place = placeOf(line.keys)
      const { values } = place.group
      for (const [index, { call, at }] of some.entries()) {
        const value = read(line.values[index])
        const before = values[at]!
        if (call.name === 'count') { values[at] = plus(before, value ?? ZERO); continue }
        // no amount, or 0 of them: there is nothing to change
        if (value === null || (value.over === 0n && call.name === 'sum')) continue
        const worth = worthOf(value, place)
        if (worth !== null) values[at] = call.name === 'sum' ? plus(before, worth) : before === null || (call.name === 'min' ? isLess(worth, before) : isLess(before, worth)) ? worth : before
      }
    }
  }))
  /** 100 dollars lie below 95 euros, so the place is found only after each amount has been changed. */
  function ofValues(some: readonly { call: PartCall; at: number }[], lines: readonly PartLine[]): void {
    const groups = new Map<(Exact | null)[], Parameters<typeof valueAt>[0][number][]>()
    for (const { keys: all, values: [many] } of lines) {
      const place = placeOf(all)
      const [value, count] = [read(all[keys.length]), read(many)]
      const known = groups.get(place.group.values) ?? []
      groups.set(place.group.values, known)
      // none of these rows counts
      if (value === null || count === null || count.over === 0n) continue
      const worth = value.over === 0n ? value : worthOf(value, place)
      if (worth !== null) known.push({ value: { num: worth.over, den: worth.under, digits: 0 }, many: count.over })
    }
    for (const [values, known] of groups) for (const { call, at } of some) { const found = valueAt(known, call.share!); values[at] = found && { over: found.num, under: found.den } }
  }
  if (without.length > 0) throw noRateFor(without, titleOf(part.number), into, mine.every(({ call }) => call.name === 'percentile'))
  const before = changed.find((one) => one.number === part.number && one.with === object)
  if (before) before.from = [...new Set([...before.from, ...from])].sort()
  else if (from.size > 0) changed.push({ number: part.number, from: [...from].sort(), into, with: object })
}

const NOTHING: WorkedValue = { value: null, why: 'nothing' }
const MATH = { '+': plus, '-': minus, '*': times } as const

/** A formula over values that are known already. One that is not there has none either, and the first reason counts. */
export function workFormula(formula: Expr, of: (path: readonly string[]) => WorkedValue): WorkedValue {
  switch (formula.kind) {
    case 'literal': { const value = exactOf(String(formula.value)); return value ? { value, why: null } : NOTHING }
    case 'minus': { const one = workFormula(formula.of, of); return isNone(one) ? one : { value: { ...one.value, over: -one.value.over }, why: null } }
    case 'reference': return of((formula.reference as { path: string[] }).path)
    case 'math': {
      const [left, right] = [workFormula(formula.left, of), workFormula(formula.right, of)]
      if (isNone(left)) return left
      if (isNone(right)) return right
      const before = exprChangedFrom(formula)
      if (before !== null) { const from = workFormula(before, of); if (from.value !== null && from.value.over <= 0n) return { value: null, why: 'from_nothing' } }
      if (formula.op !== '/') return { value: MATH[formula.op](left.value, right.value), why: null }
      const value = by(left.value, right.value)
      return value ? { value, why: null } : { value: null, why: 'divided_by_zero' }
    }
    default: throw new NoNumber('This formula is made of something else than numbers.')
  }
}

/** What the formulas make of the sums of one line: first the numbers in it, and then itself. */
function formulaOf(number: AcrossNumber, sums: ReadonlyMap<string, Exact | null>): WorkedValue {
  const known = new Map<string, WorkedValue>()
  let last = NOTHING
  for (const { name, formula } of number.values) {
    last = workFormula(formula, (path) => {
      if (path[0] === 'number') return known.get(path[1]!) ?? NOTHING
      const value = sums.get(path.join('.'))
      return value ? { value, why: null } : NOTHING
    })
    known.set(name, last)
  }
  return last
}

/** The whole, worked out without groups: what the groups have to add up to. */
export const wholeOf = (wanted: WantedOf): WantedOf => ({ ...wanted, splits: WHOLE.splits, day: null })

/**
 * Whether the groups of a number add up to the whole, for each sum and count in it: the second way to work it out. What is a part of a whole adds up in no other
 * way, so only sums and counts are compared. Gives the ones that do not.
 */
export function notAddedUp(number: AcrossNumber, groups: readonly Sums[], whole: Sums): Array<{ sum: string; groups: Exact; whole: Exact }> {
  return number.parts.flatMap((part) => part.calls.flatMap(({ name }, at) => {
    if (name !== 'sum' && name !== 'count') return []
    const sum = `${part.name}.${at}`
    const all = groups.reduce<Exact>((total, one) => plus(total, one.get(sum) ?? ZERO), ZERO)
    const said = whole.get(sum) ?? ZERO
    return all.over * said.under === said.over * all.under ? [] : [{ sum, groups: all, whole: said }]
  }))
}
