/** What a number asks of three sources, by chance and by hand. Each answer is held against one database that has all tables. */
import { describe, expect, test } from 'bun:test'
import { NoNumber, type PartQuestion, WHOLE, workOut } from '@nexgile/agent-ontology/numbers'
import { type Askable, type AskableTable, askableOf, type CheckedQuestion, checkQuestion, objectsOf, tablesOfSums } from '@nexgile/agent-spec/asked'
import { type Expr, parseExpression } from '@nexgile/agent-spec/expr'
import { checkAcross, DAY_SPLITS, isWay, mapColumns, type MapForNumbers, objectPlace, Reach, splitsOf } from '@nexgile/agent-spec/meanings'
import { choice, dice, inOneDatabase, THREE_ACROSS, THREE_MAP, THREE_MOVED_MAP, THREE_OBJECTS, THREE_TODAY, threeSources, withMoves } from '../../../bench/index.ts'
import { putTogether, type Row } from '../../join/index.ts'
import { planQuestion } from '../../plan/index.ts'
import { runPlan } from '../../run/index.ts'
import { MadeUpSources } from '../../run/__tests__/made-up-sources.ts'
import { apart, takenAway } from '../apart.ts'
import { asking, mayAsk, questionOf } from '../index.ts'

const QUESTIONS = Number(process.env.QUESTIONS_BY_CHANCE ?? 300)
const AT_ONCE = 150
const asker = { id: 'u-1', email: 'mia@acme.test' }
const map = THREE_MAP as unknown as MapForNumbers
const expr = (text: string): Expr => { const made = parseExpression(text, { inRows: true, ofTables: true }); if (!made.ok) throw new Error(made.problem.message); return made.expr }

async function company(role: string, rows = threeSources(1), entries = THREE_MAP) {
  const askable = askableOf(entries, THREE_OBJECTS, () => true, [role], THREE_ACROSS)
  const { tables } = askable
  const objects = [...objectsOf(tables).values()]
  const sources = await MadeUpSources.with(objects.map(({ id, fields }) => ({ id, fields, rows: rows[id]! })))
  const run = async (question: CheckedQuestion, over: readonly AskableTable[], more: Partial<Parameters<typeof planQuestion>[0]> = {}): Promise<{ rows: readonly Row[]; more: boolean }> => {
    const made = planQuestion({ question, tables: over, rowsOf: (id) => rows[id]?.length ?? null, ...more })
    if (!made.ok) throw new Error(made.message)
    if (made.plan.last === null) { const all = await sources.ask(made.plan.parts[0]!, null); return { rows: all.slice(0, question.limit), more: all.length > question.limit } }
    const found = await runPlan(made.plan, sources.source(), { asker })
    if (!found.ok) throw new Error(found.message)
    return found.answer
  }
  return { askable, tables, objects, sources, rows, run }
}

/** A sum of one table with splits, a condition, days and functions over everything to which its rows lead. */
function byChance(seed: number, reach: Reach, map: MapForNumbers, askable: Askable): PartQuestion {
  const roll = dice(seed)
  const { one, some, chance, below } = roll
  const object = one(['invoice', 'invoice_line', 'ticket', 'contact', 'client', 'debtor', 'account'])
  const reached = THREE_OBJECTS.flatMap((id) => { const way = reach.to(object, id); return isWay(way) ? [[id, way] as const] : [] })
  const others = reached.filter(([id]) => id !== object)
  const ways = new Map(others.length > 0 && chance(0.85) ? some(others, 3) : [])
  const near = [object, ...ways.keys()]
  const fieldsOf = (fits: (kind: string) => boolean) => near.flatMap((id) => Object.entries(map.objects[id]!.fields).flatMap(([field, { type, ...more }]) => (fits(('format' in more && more.format) || type) ? [{ object: id, field }] : [])))
  const [days, numbers, texts, all] = [fieldsOf((kind) => kind === 'date' || kind === 'date-time'), fieldsOf((kind) => kind === 'decimal' || kind === 'integer'), fieldsOf((kind) => kind === 'string'), fieldsOf(() => true)]
  const name = (at: { object: string; field: string }): string => `${at.object}.${at.field}`
  const condition = (): string => {
    const at = one(all)
    const field = map.objects[at.object]!.fields[at.field]! as { type: string; format?: string }
    if (chance(0.15)) return `${chance(0.5) ? 'not ' : ''}is_missing(${name(at)})`
    if (field.type === 'boolean') return `${chance(0.5) ? 'not ' : ''}${name(at)}`
    if (field.type === 'integer' || field.format === 'decimal') return `${name(at)} ${one(['<', '>=', '!='])} ${below(60)}`
    if (field.format !== undefined) return `${name(at)} ${one(['<', '>=', '=='])} ${one(['2026-07-01', '2026-12-31', '2027-01-01'])}`
    return `${name(at)} ${one(['==', '!='])} ${JSON.stringify(one(['West', 'DE', 'open', 'Lamp', 'de', 'kern', "'; DROP TABLE x; --", '100%', '']))}`
  }
  const calls = some(['count', 'count_if', 'sum', 'sum_if', 'count_different', 'min', 'max'], 4).map((kind): PartQuestion['calls'][number] => {
    const value = numbers.length > 0 ? name(one(numbers)) : null
    if (kind === 'count' || (value === null && kind !== 'count_different')) return { name: 'count', args: [] }
    if (kind === 'count_if') return { name: 'count', args: [expr(condition())] }
    if (kind === 'count_different') return { name: 'count_different', args: [expr(name(one(all.filter(({ object: id, field }) => map.objects[id]!.fields[field]!.type !== 'boolean'))))] }
    if (kind === 'sum') return { name: 'sum', args: [expr(chance(0.3) ? `${value} * 2 - ${name(one(numbers))}` : value!)] }
    return kind === 'sum_if' ? { name: 'sum', args: [expr(value!), expr(condition())] } : { name: kind as 'min' | 'max', args: [expr(value!)] }
  })
  /** As somebody writes it for the object alone, with its name taken out again. */
  const chosen = (chance(0.4) ? some(near, 2) : []).flatMap((id, at): NonNullable<PartQuestion['chosen']>[number][] => {
    const text = choice(roll, [[id, 'a']], at)
    const asked = text === null ? null : checkQuestion(`select count(*) from ${id} a where ${text}`, askable, { today: THREE_TODAY, limit: 10 })
    const own = asked?.ok ? asked.question.chosen?.[0] : undefined
    if (!own) return []
    const named = (path: string): string => (path.startsWith('t0.') ? path.slice(3) : `${path.replace('.', `_${at}.`)}`)
    return [{ at: { object: id }, choice: { ...own, where: own.where && mapColumns(own.where, ([path]) => [named(path!)]), tables: own.tables.map(({ as, id: table, on, ...more }) => ({ ...more, as: `${as}_${at}`, id: askable.tables.find((known) => known.id === table)!.thing ? `thing/${table}` : table, on: on && { ...on, only: on.only && mapColumns(on.only, ([path]) => [named(path!)]), pairs: on.pairs.map(([mine, other]) => [named(mine), named(other)] as const) } })) } }]
  })
  const isPart = Object.values(map.things.customer!.in).some((part) => part.object === object && (part.moved_to ?? part.first_by) !== undefined)
  return {
    object, ways, calls, ...(chosen.length > 0 && { chosen }), ...(isPart && chance(0.6) && { once: 'customer' }),
    where: chance(0.6) ? expr(Array.from({ length: 1 + below(2) }, condition).join(one([' and ', ' or ']))) : null,
    days: days.length > 0 && chance(0.3) ? { of: one(days), spans: [{ from: '2026-03-01', to: one(['2026-06-30', '2026-12-31', '2027-01-01']) }, ...(chance(0.3) ? [{ from: '2025-01-01', to: '2025-06-30' }] : [])] } : null,
    keys: [...(texts.length > 0 && chance(0.7) ? some(texts, 2).map((field) => ({ by: 'field' as const, field })) : []), ...(days.length > 0 && chance(0.4) ? [{ by: one(DAY_SPLITS), field: one(days) }] : [])],
  }
}

describe('what a number asks of one table', () => {
  for (const [role, seed, isMoved] of [['boss', 1, false], ['sales', 2, false], ['boss', 3, true], ['sales', 4, true]] as const) {
    test(`gives what one database gives that holds all tables (${role}${isMoved ? ', and numbers that changed' : ''})`, async () => {
      const entries = isMoved ? THREE_MOVED_MAP : THREE_MAP
      const map = entries as unknown as MapForNumbers
      const { askable, tables, sources, rows, run } = await company(role, isMoved ? withMoves(threeSources(seed), seed) : threeSources(seed), entries)
      const named = tablesOfSums(tables)
      const around = { map, tables: objectsOf(tables), today: THREE_TODAY, limit: 2_000 }
      const reach = new Reach(map)
      const questions = Array.from({ length: QUESTIONS / 2 }, (_, at) => questionOf(byChance(seed * 1_000_000 + at, reach, map, askable), around))
      const wrong: string[] = []
      for (let from = 0; from < questions.length; from += AT_ONCE) {
        const some = questions.slice(from, from + AT_ONCE)
        const right = await putTogether(inOneDatabase(some, named, rows, role))
        if (!right.ok) throw new Error(right.message)
        let next = 0
        const work = async (): Promise<void> => {
          for (let at = next++; at < some.length; at = next++) {
            const [got, wanted] = [(await run(some[at]!, named, { canChoose: () => at % 4 !== 0, limits: at % 3 === 1 ? { keys: 10 } : {} })).rows, right.answers[at]!.rows].map((lines) => lines.map((line) => JSON.stringify(line)).sort())
            if (JSON.stringify(got) !== JSON.stringify(wanted)) wrong.push(`${from + at} ${some[at]!.tables.map(({ id }) => id).join(' ')}\n  got ${got!.slice(0, 3).join(' ')} (${got!.length})\n  not ${wanted!.slice(0, 3).join(' ')} (${wanted!.length})`)
          }
        }
        await Promise.all(Array.from({ length: 4 }, work))
      }
      expect(wrong.slice(0, 5)).toEqual([])
      // most of them lie in several sources
      expect(new Set(sources.asked.map(({ connection }) => connection)).size).toBe(3)
      // and many of them have their rows chosen by those of other tables
      expect(questions.filter(({ chosen }) => chosen).length).toBeGreaterThan(QUESTIONS / 12)
      expect(questions.filter((question) => new Set(question.tables.map(({ id }) => around.tables.get(id)!.connection)).size > 1).length).toBeGreaterThan(QUESTIONS / 6)
    }, Math.max(120_000, QUESTIONS * 400))
  }
})

describe('rows that only another source takes out', () => {
  /** As `byChance`, but what is asked can be added up, and the last condition is one of a table that says nothing else. */
  const withOut = (seed: number, reach: Reach, map: MapForNumbers, askable: Askable): PartQuestion => {
    const { chosen: _, ...made } = byChance(seed, reach, map, askable)
    const { one, chance } = dice(seed + 7)
    const objects = THREE_OBJECTS.filter((id) => id !== made.object && !made.ways.has(id) && isWay(reach.to(made.object, id)))
    if (objects.length === 0) return { ...made, calls: made.calls.filter(({ name }) => name === 'sum' || name === 'count') }
    const id = one(objects)
    const fields = Object.entries(map.objects[id]!.fields) as [string, { type: string; format?: string }][]
    const [field, { type, format }] = one(fields)
    const text = type === 'boolean' ? `not ${id}.${field}` : type === 'integer' || format === 'decimal' ? `not (${id}.${field} > 20)` : format !== undefined ? `not (${id}.${field} < 2026-07-01)` : `${id}.${field} != ${JSON.stringify(one(['West', 'DE', 'open', 'de', '']))}`
    const calls = made.calls.filter(({ name }) => name === 'sum' || name === 'count')
    return {
      ...made, calls: calls.length > 0 ? calls : [{ name: 'count', args: [] }], ways: new Map([...made.ways, [id, reach.to(made.object, id) as never]]),
      where: made.where && chance(0.5) ? { kind: 'logic', op: 'and', left: made.where, right: expr(text), from: 0, to: 0 } : expr(text),
    }
  }
  for (const [role, seed, isMoved] of [['boss', 11, false], ['sales', 12, true], ['boss', 13, true]] as const) {
    test(`are counted apart, and the numbers stay the same (${role}${isMoved ? ', and numbers that changed' : ''})`, async () => {
      const entries = isMoved ? THREE_MOVED_MAP : THREE_MAP
      const map = entries as unknown as MapForNumbers
      const { askable, tables, rows, run } = await company(role, isMoved ? withMoves(threeSources(seed), seed) : threeSources(seed), entries)
      const named = tablesOfSums(tables)
      const around = { map, tables: objectsOf(tables), today: THREE_TODAY, limit: 2_000 }
      const reach = new Reach(map)
      const all = Array.from({ length: QUESTIONS / 2 }, (_, at) => questionOf(withOut(seed * 1_000_000 + at, reach, map, askable), around)).flatMap((question) => { const two = apart(question, around.tables); return two ? [{ question, two }] : [] })
      expect(all.length).toBeGreaterThan(QUESTIONS / 8)
      const right = await putTogether(inOneDatabase(all.map(({ question }) => question), named, rows, role))
      if (!right.ok) throw new Error(right.message)
      const wrong: string[] = []
      let taken = 0
      for (const [at, { question, two }] of all.entries()) {
        // a table of unknown size is never asked for everything, so with few keys it is rightly refused
        const limits = at % 3 === 1 && at % 4 !== 0 ? { limits: { keys: 10 } } : {}
        const fits = new Map([[two.other, Number((await run(two.size, named)).rows[0]![1])]])
        const [every, out] = await Promise.all([two.all, two.out].map(async (one) => (await run(one, named, { ...limits, ...(at % 2 === 0 && { fits }), ...(at % 4 === 0 && { rowsOf: () => null }) })).rows))
        if (out!.some((row) => row.at(-1) !== '0')) taken++
        const keys = question.keys.length
        // no amount and 0 are the same in a sum
        const [got, wanted] = [takenAway(every!, out!, keys), right.answers[at]!.rows].map((lines) => lines.map((line) => JSON.stringify(line.map((value, index) => (index < keys ? value : Number(value ?? 0).toFixed(6))))).sort())
        if (JSON.stringify(got) !== JSON.stringify(wanted)) wrong.push(`${at} ${question.tables.map(({ id }) => id).join(' ')}\n  got ${got!.slice(0, 3).join(' ')} (${got!.length})\n  not ${wanted!.slice(0, 3).join(' ')} (${wanted!.length})`)
      }
      expect(wrong.slice(0, 5)).toEqual([])
      expect(taken).toBeGreaterThan(QUESTIONS / 20)
      // who is not there takes nothing out, so a row without a partner is never said to be missing for the sake of a table that only takes rows out
      const said = all.flatMap(({ two }) => {
        const made = planQuestion({ question: two.out, tables: named, rowsOf: () => 100, partners: { extraParts: 6 } })
        if (!made.ok) return []
        const inAll = new Set(two.all.tables.map(({ id }) => id))
        return (made.plan.partners ?? []).filter(({ partner }) => two.out.tables.some(({ id }) => id === partner.object) && !inAll.has(partner.object)).map(({ kind }) => kind)
      })
      expect([said.length > QUESTIONS / 20, new Set(said)]).toEqual([true, new Set(['empty'])])
    }, Math.max(120_000, QUESTIONS * 400))
  }
})

const ticket = (id: number, client: string | null, company_ = '10', invoice = '1', opened: string | null = '2026-12-01 12:00:00', state = 'open'): Row => [String(id), client, opened, state, '1', '10', company_, invoice, 'Kern']
const small = (): Record<string, Row[]> => ({
  // two accounts of the customer 12, and one without a number
  account: [['A1', 'C-0012', 'Lumina', 'North', '1', '1', 'true', '2026-01-01', null], ['A2', 'c-12', 'Lumina', 'South', '2', '2', 'true', '2026-01-01', null], ['A3', null, 'Nobody', 'West', '3', '3', 'true', null, null], ['A4', 'C-0013', 'Nord', 'West', '4', '4', 'false', null, null]],
  contact: [], client: [],
  debtor: [['0000000012', 'Lumina', 'DE', '5'], ['0000000013', 'Nord', 'AT', '6'], ['0000000014', 'Only here', 'IT', '7']],
  invoice: [['10', '1', '0000000012', '2026-11-30', null, '100.10', 'open', 'false'], ['10', '2', '0000000013', '2026-12-01', null, '20', 'open', 'true'], ['10', '3', '0000000014', '2026-12-02', null, '3', 'closed', 'true']],
  invoice_line: [], ticket: [ticket(1, '12'), ticket(2, '13', '10', '2', '2027-01-01 04:30:00'), ticket(3, null), ticket(4, '99', '10', '3', null)],
})
const entry = (id: string, more: Record<string, unknown>) => ({ ...THREE_MAP.numbers!.turnover!, title: id, where: undefined, day: undefined, object: undefined, id, ...more }) as never
type Changing = { [K in Exclude<keyof MapForNumbers, 'matches' | 'words'>]: Record<string, MapForNumbers[K][string]> }
const withNumbers = (numbers: Record<string, Record<string, unknown>>, change?: (own: Changing) => void): MapForNumbers => {
  const own = structuredClone({ ...map, numbers: Object.fromEntries(Object.entries(numbers).map(([id, more]) => [id, entry(id, more)])) }) as Changing
  own.things.invoice = { ...own.things.customer!, id: 'invoice', title: 'Invoice', leads: undefined, leading: undefined, in: { erp: { object: 'invoice', key: ['company', 'no'] } } } as never
  change?.(own)
  return own
}
/** One number, as `{ 'North|2026-12': '1/2' }`. */
async function worth(own: MapForNumbers, id: string, { by = [], day = null, role = 'boss', limit, tables: shown }: { by?: string[]; day?: (typeof WHOLE)['day']; role?: string; limit?: number; tables?: (tables: readonly AskableTable[]) => AskableTable[] } = {}, rows = small()) {
  const reach = new Reach(own)
  const { number, problems } = checkAcross(id, own, reach)
  if (!number) throw new Error(problems.map(({ message }) => message).join('\n'))
  const { tables, sources, run } = await company(role, rows)
  const known = shown ? shown(tables) : tables
  mayAsk([number], objectsOf(known), (one) => own.numbers[one]!.title)
  const splits = by.map((name) => splitsOf(own, number, reach).fields.find((one) => one.name === name)!)
  const { lines, begins } = await workOut([number], [{ ...WHOLE, splits, day }], asking({ map: own, tables: known, today: THREE_TODAY, run: (one, over, fits) => run(one, over, fits && { fits }), ...(limit !== undefined && { limit }) }))
  return { values: Object.fromEntries(lines.map(({ keys, values: [value] }) => [keys.join('|'), value!.value ? Number(value!.value.over) / Number(value!.value.under) : value!.why])), begins, sources }
}

describe('a number of three sources', () => {
  const numbers = { turnover: { thing: 'invoice', formula: 'sum(amount)', where: 'state != "closed"', day: 'booked' }, tickets: { object: 'ticket', formula: 'count()', day: 'opened' }, each: { thing: 'customer', formula: 'tickets / turnover' } }
  test('counts a row once, also when its customer stands in a source twice', async () => {
    const { values } = await worth(withNumbers(numbers), 'turnover', { by: ['customer.region'] })
    // one of the two accounts counts, and it is the same one each time
    expect(values).toEqual({ North: 100.1, West: 20 })
  })
  test('has a line for what one of them alone has, and for what leads to nobody', async () => {
    const { values } = await worth(withNumbers(numbers), 'tickets', { by: ['customer.country'] })
    expect(values).toEqual({ DE: 1, AT: 1, '': 2 })
    expect((await worth(withNumbers(numbers), 'turnover', { by: ['customer.country', 'customer.rating'] })).values).toEqual({ 'DE|1': 100.1, 'AT|4': 20 })
  })
  test('has its rows chosen by those that belong to any record of a customer, and not only to the one that stands for it', async () => {
    const rows = small()
    // only the second account of the customer 12 has somebody, and Nord has a child
    rows.contact = [['P1', 'A2', 'Kern', '50'], ['P2', 'A4', 'Li', '8']]
    const { askable, tables, run } = await company('boss', rows)
    const around = { map, tables: objectsOf(tables), today: THREE_TODAY, limit: 100 }
    const ways = new Map([['account', new Reach(map).to('invoice', 'account') as never]])
    const sumOf = async (text: string, keys: PartQuestion['keys'] = []) => {
      const checked = checkQuestion(`select count(*) from account a where ${text}`, askable, { today: THREE_TODAY, limit: 10 })
      if (!checked.ok) throw new Error(JSON.stringify(checked.problems))
      // as somebody asks for a number of the customers: a name without a table in front is a field of the account
      const own = checked.question.chosen!.map((one) => ({ ...one, tables: one.tables.map(({ on, ...table }) => ({ ...table, on: on && { ...on, pairs: on.pairs.map(([mine, theirs]) => [mine, theirs.replace(/^t0\./, '')] as const) } })) }))
      const question = questionOf({ object: 'invoice', ways, where: null, days: null, chosen: own.map((choice) => ({ at: { object: 'account' }, choice })), keys, calls: [{ name: 'sum', args: [expr('invoice.amount')] }] }, around)
      return { rows: (await run(question, tables)).rows.map((line) => line.map((value, at) => (at === keys.length ? String(Number(value)) : value))), tables: [...question.tables, ...question.chosen!.flatMap((one) => one.tables)].map(({ id }) => id) }
    }
    // the account is looked for beside the contact, and nobody needs the one that stands for the customer
    expect(await sumOf('exists (select 1 from contact c where c.account_id = a.id and c.age > 20)')).toEqual({ rows: [['100.1']], tables: ['invoice', 'debtor', 'account', 'contact'] })
    expect((await sumOf('not exists (select 1 from contact c where c.account_id = a.id and c.age > 20)')).rows).toEqual([['23']])
    expect((await sumOf('exists (select 1 from contact c where c.account_id = a.id)')).rows).toEqual([['120.1']])
    // whose region is asked for too: that is the one that stands for the customer
    const byRegion = await sumOf('exists (select 1 from contact c where c.account_id = a.id)', [{ by: 'field', field: { object: 'account', field: 'region' } }])
    expect(byRegion.rows.map((line) => line.join(' ')).sort()).toEqual(['North 100.1', 'West 20'])
    expect(byRegion.tables).toEqual(['invoice', 'debtor', 'account', 'account', 'contact'])
  })
  test('has the day of each source by its own clock, and refuses months of two', async () => {
    // half past four of UTC is the evening before in New York
    expect((await worth(withNumbers(numbers), 'tickets', { day: 'day' })).values).toEqual({ '2026-12-01': 2, '2026-12-31': 1, '': 1 })
    const utc = withNumbers({ ...numbers, posted: { object: 'invoice', formula: 'count()', day: 'posted' }, both: { thing: 'customer', formula: 'tickets / posted' } })
    await expect(worth(utc, 'both', { day: 'month' })).rejects.toThrow('has times, and nobody has said by which clock a day begins there')
    expect((await worth(withNumbers(numbers), 'each', { day: 'month' })).values).toEqual({ '2026-11': 'not_begun', '2026-12': 0.15, '': 'divided_by_zero' })
  })
  test('has a line for each day of a field that is a date or a time', async () => {
    const { values } = await worth(withNumbers(numbers), 'turnover', { by: ['customer.since'] })
    expect(values).toEqual({ '2026-01-01': 100.1, '': 20 })
    // by the clock of its source: half past four of UTC is the evening before
    expect((await worth(withNumbers(numbers), 'tickets', { by: ['ticket.opened'] })).values).toEqual({ '2026-12-01': 2, '2026-12-31': 1, '': 1 })
  })
  test('follows a link only for the rows that it is about', async () => {
    const some = withNumbers({ tickets: { object: 'ticket', formula: 'count()', where: undefined } }, (own) => { own.links['ticket-invoice'] = { ...own.links['ticket-invoice']!, when: { field: 'state', equals: 'about invoice' } } })
    const rows = small()
    rows.ticket = [ticket(1, '12', '10', '1', null, 'about invoice'), ticket(2, '12', '10', '1'), ticket(3, '12', '10', '2', null, 'about invoice')]
    expect((await worth(some, 'tickets', { by: ['invoice.is_paid'] }, rows)).values).toEqual({ false: 1, true: 1, '': 1 })
  })
  test('goes from a thing to what belongs to it once, and is no part of it', async () => {
    const one = (when?: object) => withNumbers(numbers, (own) => { own.links['ticket-customer'] = { ...own.links['ticket-customer']!, many: 'none', ...(when && { when }) } as never })
    const rows = small()
    rows.ticket = [ticket(1, '12', '10', '1', null, 'first'), ticket(2, '13', '10', '2', null, 'second'), ticket(3, null)]
    expect((await worth(one(), 'turnover', { by: ['ticket.state'] }, rows)).values).toEqual({ first: 100.1, second: 20 })
    expect((await worth(one({ field: 'state', equals: 'second' }), 'turnover', { by: ['ticket.state'] }, rows)).values).toEqual({ '': 100.1, second: 20 })
  })
  test('counts who did something once, and who never did is the difference', async () => {
    const rows = small()
    rows.debtor!.push(['0000000015', 'Never bought', 'DE', '1'])
    rows.invoice!.push(['10', '4', '0000000012', '2026-12-05', null, '7', 'open', 'false'], ['10', '5', '0000000099', '2026-12-05', null, '7', 'open', 'false'])
    const all = 'count_different(debtor.kunnr)'
    const own = withNumbers(Object.fromEntries(Object.entries({
      bought: { formula: all, where: 'invoice.state != "closed"' }, 'by-day': { formula: all, day: 'invoice.booked' }, never: { formula: `${all} - count_different(debtor.kunnr, not is_missing(invoice.no))` }, smallest: { formula: 'min(debtor.credit)', where: 'invoice.state == "open"' },
    }).map(([id, more]) => [id, { thing: 'customer', unit: undefined, ...more }])))
    const of = async (id: string, more: Parameters<typeof worth>[2] = {}) => (await worth(own, id, more, rows)).values
    expect(await of('bought')).toEqual({ '': 2 })
    expect(await of('bought', { by: ['customer.country'] })).toEqual({ DE: 1, AT: 1, '': 0 })
    // one customer with two invoices is there in each of their months, and once in all
    expect(await of('by-day', { day: 'month' })).toEqual({ '2026-11': 1, '2026-12': 3 })
    expect(await of('by-day')).toEqual({ '': 3 })
    expect(await of('never')).toEqual({ '': 1 })
    expect(await of('smallest')).toEqual({ '': 5 })
  })
  test('asks nothing when a part of it lies where this person may not ask, and does not say where', async () => {
    const own = withNumbers({ ...numbers, 'of-each': { thing: 'customer', formula: '1 + each' }, 'of-of-each': { thing: 'customer', formula: 'of_each * 2' } })
    for (const id of ['each', 'of-each', 'of-of-each']) {
      const asked = worth(own, id, { tables: (tables) => tables.filter(({ connection, thing }) => !thing && connection !== 'support') })
      await expect(asked).rejects.toThrow(NoNumber)
      await expect(asked).rejects.toThrow(`"${id}" is made of several sources, and you may not ask all of them. So there is no number for you: a part of it would look like the whole.`)
    }
  })
  test('has only the rows of whoever asks', async () => {
    expect((await worth(withNumbers(numbers), 'turnover', { by: ['customer.region'], role: 'boss' })).values).toHaveProperty('West')
    // the sellers do not see the account of the West, so its turnover is of no region that they know
    expect((await worth(withNumbers(numbers), 'turnover', { by: ['customer.region'], role: 'sales' })).values).toEqual({ North: 100.1, '': 20 })
  })
  test('gives none when it has too many groups', async () => {
    await expect(worth(withNumbers(numbers), 'tickets', { by: ['customer.country'], limit: 2 })).rejects.toThrow('There are more than 2 groups, which is more than one answer puts together.')
    expect(Object.keys((await worth(withNumbers(numbers), 'tickets', { by: ['customer.country'], limit: 3 })).values)).toHaveLength(3)
  })
  test('says since when a source counts', async () => {
    const rows = small()
    rows.ticket = [ticket(1, '12', '10', '1', '2027-01-01 05:00:00')]
    expect(await worth(withNumbers(numbers), 'each', {}, rows)).toMatchObject({ begins: [{ number: 'tickets', first: '2027-01-01' }] })
  })
})

test('how often each value is there is counted apart too, and 12.50 of the one answer is 12.5 of the other', async () => {
  expect(takenAway([['12.50', '3', '3'], ['7', '1', '1'], ['1.10', '2', '2']], [['12.5', '1', '1'], ['7.00', '1', '1']], 1, [true])).toEqual([['12.50', '2'], ['1.10', '2']])
  // the same as texts are two things: nobody takes version 1.1 for 1.10
  expect(takenAway([['1.10', '2', '2']], [['1.1', '1', '1']], 1, [false])).toEqual([['1.10', '2']])
  const { tables, rows, run } = await company('boss')
  const reach = new Reach(map)
  const seen: string[] = []
  const ask = asking({ map, tables, today: THREE_TODAY, run: (one, over, fits) => { seen.push(one.tables.map(({ id }) => id).join(' ')); return run(one, over, fits && { fits }) } })
  const share = { at: '0.5', isOne: false }
  const names = rows.account!.map((row) => row[Object.keys(THREE_MAP.objects.account.fields).indexOf('name')]!)
  const [name] = [...Map.groupBy(names, (one) => one)].sort(([, a], [, b]) => a.length - b.length)[0]!
  const question = (more: Partial<PartQuestion>): PartQuestion => ({
    ...WHOLE, object: 'invoice', calls: [{ name: 'percentile', args: [expr('invoice.amount')], share }], where: expr(`account.name != ${JSON.stringify(name)}`), keys: [], splits: [], ways: new Map([['account', reach.to('invoice', 'account') as never]]), ...more,
  }) as unknown as PartQuestion
  const values = await ask.part(question({ isOfValues: true }))
  expect(seen).toEqual(['account', 'invoice', 'invoice debtor account'])
  seen.length = 0
  const [all] = await ask.part(question({}))
  // how many accounts there are is known already
  expect(seen).toEqual(['invoice', 'invoice debtor account'])
  const [many] = await ask.part(question({ calls: [{ name: 'count', args: [expr('not is_missing(invoice.amount)')] }] }))
  const there = values.filter(({ keys: [value] }) => value !== null)
  expect(String(there.reduce((sum, { values: [often] }) => sum + Number(often), 0))).toBe(many!.values[0]!)
  const sorted = there.flatMap(({ keys: [value], values: [often] }) => Array.from({ length: Number(often) }, () => Number(value))).sort((a, b) => a - b)
  expect(Number(all!.values[0])).toBeCloseTo((sorted[(sorted.length - 1) >> 1]! + sorted[sorted.length >> 1]!) / 2, 6)
})
test('the few that go are counted first and give their keys, none of them are not asked for at all, and with many of them everything is asked in one go', async () => {
  const { tables, rows, run } = await company('boss')
  const reach = new Reach(map)
  const question = (text: string): PartQuestion => ({
    ...WHOLE, object: 'invoice', calls: [{ name: 'sum', args: [expr('invoice.amount')] }], where: expr(text), keys: [], splits: [], ways: new Map([['account', reach.to('invoice', 'account') as never]]),
  }) as unknown as PartQuestion
  const asked = async (text: string) => {
    const seen: Array<[objects: string, fits: number | null]> = []
    const ask = asking({ map, tables, today: THREE_TODAY, run: (one, over, fits) => { seen.push([one.tables.map(({ id }) => id).join(' '), fits?.get('account') ?? null]); return run(one, over, fits && { fits }) } })
    return { lines: await ask.part(question(text)), seen }
  }
  const names = rows.account!.map((row) => row[Object.keys(THREE_MAP.objects.account.fields).indexOf('name')]!)
  const sumOf = async (one: PartQuestion) => (await run(questionOf(one, { map, tables: objectsOf(tables), today: THREE_TODAY, limit: 100 }), tablesOfSums(tables))).rows.map((row) => Number(row[0]))
  const [name] = [...Map.groupBy(names, (one) => one)].sort(([, a], [, b]) => a.length - b.length)[0]!
  const many = names.filter((one) => one === name).length
  expect(names.length).toBeGreaterThan(many * 4)
  for (const [text, seen] of [
    [`account.name != ${JSON.stringify(name)}`, [['account', null], ['invoice', null], ['invoice debtor account', many]]],
    ['account.name != "no such name"', [['account', null], ['invoice', null]]],
    ['is_missing(account.name)', [['account', null], ['invoice debtor account', null]]],
  ] as const) {
    const got = await asked(text)
    expect(got.seen).toEqual(seen as never)
    expect(got.lines.map(({ values }) => Number(values[0]))).toEqual(await sumOf(question(text)))
  }
})
