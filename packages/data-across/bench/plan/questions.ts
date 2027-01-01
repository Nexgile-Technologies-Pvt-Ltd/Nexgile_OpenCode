/** Questions over the three sources of `world.ts` that a program makes up. What the check of questions refuses is no question, and another one takes its place. */
import { dice, type Dice, MATERIALS, REGIONS, STATES } from './world.ts'

const inText = (text: string): string => `'${text.replaceAll("'", "''")}'`
type Sort = 'text' | 'number' | 'day' | 'time' | 'flag'
/** What a question may say about each table. */
type Field = readonly [sort: Sort, values?: readonly string[]]
const FIELDS: Readonly<Record<string, Readonly<Record<string, Field>>>> = {
  customer: { kunnr: ['text', ['0000000003', '0000000007']], name: ['text', ['Lumina 1', 'lumina 2', 'Nord 3']], country: ['text', ['DE', 'de', 'AT']], credit: ['number'], region: ['text', REGIONS], rating: ['number'], goal: ['number'], is_active: ['flag'], since: ['day'], changed: ['time'], language: ['text', ['de', 'en', 'fr']], score: ['number'] },
  account: { number: ['text', ['C-0003', '7']], name: ['text', ['Lumina 1', 'Nord 3']], region: ['text', REGIONS], rating: ['number'], goal: ['number'], is_active: ['flag'], since: ['day'], changed: ['time'] },
  contact: { surname: ['text', ['Öz', 'kern', "O'Neil"]], age: ['number'] },
  debtor: { kunnr: ['text', ['0000000004']], name: ['text', ['Debtor 1']], country: ['text', ['DE', 'AT']], credit: ['number'] },
  invoice: { company: ['text', ['10', '20']], booked: ['day'], posted: ['time'], amount: ['number'], state: ['text', STATES], is_paid: ['flag'] },
  invoice_line: { pos: ['number'], material: ['text', MATERIALS], qty: ['number'], value: ['number'] },
  ticket: { opened: ['time'], state: ['text', STATES], severity: ['number'], minutes: ['number'], surname: ['text', ['Öz', 'kern']], company: ['text', ['10', '20']] },
}
/** Which tables follow which, and by which columns. */
const LINKS: ReadonlyArray<readonly [from: string, to: string, on: ReadonlyArray<readonly [string, string]>]> = [
  ['contact', 'account', [['account_id', 'id']]], ['invoice', 'debtor', [['kunnr', 'kunnr']]], ['invoice', 'customer', [['kunnr', 'kunnr']]], ['invoice_line', 'invoice', [['company', 'company'], ['no', 'no']]],
  ['ticket', 'customer', [['client_no', 'kunnr']]], ['ticket', 'invoice', [['company', 'company'], ['invoice_no', 'no']]], ['ticket', 'contact', [['surname', 'surname']]], ['contact', 'customer', [['account_id', 'id']]], ['account', 'customer', [['number', 'kunnr']]],
]
const DAYS = ['2025-12-31', '2026-06-30', '2026-07-01', '2026-12-31', '2027-01-01', '1900-01-01']

function leaf(roll: Dice, table: string, as: string): string {
  const { one, below, chance } = roll
  const [name, [sort, values = []]] = one(Object.entries<Field>(FIELDS[table]!))
  const path = `${as}.${name}`
  if (chance(0.15)) return `${path} is ${chance(0.5) ? 'not ' : ''}null`
  switch (sort) {
    case 'text': return one([() => `${path} ${one(['=', '=', '<>'])} ${inText(one(values))}`, () => `${path} ${chance(0.3) ? 'not ' : ''}in (${Array.from({ length: 1 + below(3) }, () => inText(one(values))).join(', ')})`, () => `${path} like ${inText(`${one(values).slice(0, 2).replaceAll(/[%_]/g, '')}%`)}`])()
    case 'number': return one([() => `${path} ${one(['=', '<>', '<', '<=', '>', '>='])} ${below(400) / 4}`, () => `${path} between ${below(4)} and ${10 + below(500)}`, () => `${path} * 2 > ${below(300)}`])()
    case 'flag': return one([path, `not ${path}`, `${path} = ${one(['true', 'false'])}`])
    default: return one([() => `${path} ${one(['>=', '<', '=', '<>'])} date '${one(DAYS)}'`, () => `${path} >= current_date - interval '${1 + below(400)}' day`])()
  }
}
function condition(roll: Dice, tables: ReadonlyArray<readonly [string, string]>, depth = 2): string {
  const { chance, one } = roll
  if (depth === 0 || chance(0.5)) { const [table, as] = one(tables); return leaf(roll, table, as) }
  const [a, b] = [condition(roll, tables, depth - 1), condition(roll, tables, depth - 1)]
  return chance(0.15) ? `not (${a})` : chance(0.6) ? `${a} and ${b}` : `(${a} or ${b})`
}

/** One question. It may be wrong, as those of a model are. */
export function askThree(seed: number): string {
  const roll = dice(seed)
  const { one, some, chance, below } = roll
  const first = one(['customer', 'customer', 'ticket', 'invoice', 'invoice_line', 'contact', 'account'])
  const tables: Array<[table: string, as: string]> = [[first, 'a']]
  const joins: string[] = []
  const most = one([1, 1, 2, 2, 3])
  for (let tried = 0; joins.length < most && tried < 12; tried++) {
    const [table, as] = one(tables)
    const ways = LINKS.flatMap(([from, to, on]) => (from === table ? [{ to, on }] : to === table ? [{ to: from, on: on.map(([a, b]) => [b, a] as const) }] : []))
    if (ways.length === 0) continue
    const way = one(ways)
    const own = 'abcdef'[tables.length]!
    const pairs = way.on.map(([mine, theirs]) => `${own}.${theirs} = ${as}.${mine}`)
    // for some of them a condition that belongs to the link and not to the line
    if (chance(0.25)) pairs.push(condition(roll, chance(0.8) ? [[way.to, own]] : [[way.to, own], [table, as]], 1))
    joins.push(`${chance(0.45) ? 'left join' : 'join'} ${way.to} ${own} on ${pairs.join(' and ')}`)
    tables.push([way.to, own])
  }
  const where = chance(0.6) ? ` where ${condition(roll, tables)}` : ''
  const fields = tables.flatMap(([table, as]) => Object.entries(FIELDS[table]!).map(([name, [sort]]) => ({ path: `${as}.${name}`, sort, table, as })))
  const from = `from ${first} a ${joins.join(' ')}${where}`
  if (chance(0.25)) {
    const shown = some(fields, 4)
    const limit = chance(0.5) ? '' : ` limit ${one([3, 10, 25])}`
    // without an order that leaves nothing open, several answers would be right
    return `select ${chance(0.3) ? 'distinct ' : ''}${shown.map(({ path }, at) => `${path} as c${at}`).join(', ')} ${from}${limit === '' && chance(0.5) ? '' : ` order by ${shown.map((_, at) => `${at + 1}${chance(0.3) ? ' desc' : ''}`).join(', ')}`}${limit}`
  }
  const keys = chance(0.15) ? [] : some(fields, 2).map(({ path, sort, table, as }) => one([
    () => path, () => path,
    () => (sort === 'day' || sort === 'time' ? `${one(['date_trunc', 'date_trunc'])}('${one(['month', 'quarter', 'year', 'week'])}', ${path})` : path),
    () => (sort === 'day' || sort === 'time' ? `extract(${one(['year', 'month', 'dow'])} from ${path})` : path),
    () => `case when ${leaf(roll, table, as)} then 'yes' when ${leaf(roll, ...one(tables))} then 'perhaps' else 'no' end`,
  ])())
  const numbers = fields.filter(({ sort }) => sort === 'number')
  const over = (): string => {
    const number = numbers.length > 0 ? one(numbers) : null
    const other = numbers.length > 0 ? one(numbers) : null
    const when = (): string => leaf(roll, ...one(tables))
    return one([
      () => 'count(*)', () => `count(distinct ${one(fields).path})`, () => `count(*) filter (where ${when()})`, () => `count(${one(fields).path})`,
      ...(number ? [
        () => `sum(${number.path})`, () => `sum(${number.path})`, () => `avg(${number.path})`, () => `min(${number.path})`, () => `max(${number.path})`, () => `sum(${number.path} * 2 - 1)`, () => `avg(${number.path}) filter (where ${when()})`,
        () => `sum(case when ${when()} then ${number.path} else 0 end)`, () => `sum(${number.path}) / nullif(count(*), 0)`, () => `sum(${number.path} * ${other!.path})`, () => `avg(${number.path} - ${other!.path})`,
      ] : []),
    ])()
  }
  const sums = Array.from({ length: 1 + below(3) }, over)
  const having = chance(0.15) ? ` having ${over()} > ${below(50)}` : ''
  const isTop = keys.length > 0 && chance(0.3)
  return `select ${[...keys, ...sums].map((one, at) => `${one} as c${at}`).join(', ')} ${from}${keys.length > 0 ? ` group by ${keys.map((_, at) => at + 1).join(', ')}` : ''}${having}${isTop ? ` order by ${keys.length + 1} desc, ${keys.map((_, at) => at + 1).join(', ')} limit ${one([3, 10])}` : ''}`
}
