/** A small company in three tables, and questions about it that a program makes up: each of them can be worked out over the whole tables too. */
import type { AppField, AppTable, Cell } from '../app.ts'
import type { MadeUpTable } from './made-up-app.ts'

/** The same numbers for the same beginning. */
export function dice(seed: number) {
  let state = seed >>> 0
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
  const below = (most: number): number => Math.floor(next() * most)
  const one = <T>(all: readonly T[]): T => all[below(all.length)]!
  return { next, below, one, chance: (share: number): boolean => next() < share, some: <T>(all: readonly T[], most: number): T[] => { const left = [...all]; return Array.from({ length: 1 + below(Math.min(most, all.length)) }, () => left.splice(below(left.length), 1)[0]!) } }
}
type Dice = ReturnType<typeof dice>

const field = (name: string, type: AppField['type'], more: Partial<AppField> = {}): AppField => ({ name, type, said: type, about: null, ...more })
const id = (name: string, to?: string): AppField => field(name, 'text', { keepsCase: true, ...(to !== undefined && { to: [{ table: to, field: 'Id' }] }) })
const money = (name: string): AppField => field(name, 'decimal', { digits: [18, 2] })
const table = (name: string, fields: AppField[], rows: Cell[][]): MadeUpTable => ({ schema: 'main', name, about: null, fields, key: ['Id'], rows })

const CITIES = ['Berlin', 'BERLIN', 'Köln', 'München', 'Bern', 'Ulm', "L'Aquila", '100%', 'a_b', 'C:\\Ulm\\', null] as const
const STAGES = ['Won', 'won', 'Lost', 'Open', 'New lead', null] as const
/** The last hours of a day, and the days on which the clocks change. */
const MOMENTS = ['2026-01-31T22:59:59Z', '2026-01-31T23:00:00Z', '2026-02-01T00:00:00Z', '2026-03-29T00:30:00Z', '2026-03-29T01:30:00Z', '2026-06-30T21:59:59Z', '2026-06-30T22:00:00Z', '2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z', '2026-12-31T22:59:59Z', '2026-12-31T23:00:00Z', null]
const DAYS = ['2025-12-31', '2026-01-01', '2026-01-31', '2026-02-01', '2026-02-28', '2026-03-31', '2026-06-30', '2026-07-01', '2026-12-30', '2026-12-31', '2027-01-01', null]

export type TableName = 'Account' | 'Person' | 'Opportunity'
const LETTERS: Readonly<Record<TableName, string>> = { Account: 'A', Person: 'U', Opportunity: 'O' }

/** `idOf`: the number of a record as the system writes it. */
export function company(seed: number, size = 260, idOf = (table: TableName, at: number): string => `${LETTERS[table]}${at}`): MadeUpTable[] {
  const { one, below, chance } = dice(seed)
  const number = (most: number): string | null => (chance(0.1) ? null : (below(most * 100) / 100 - most / 4).toFixed(2))
  const accounts = Array.from({ length: 40 }, (_, at): Cell[] => [idOf('Account', at), chance(0.05) ? null : `${one(['Lumina', 'lumina', 'Ostlicht', 'Nord'])} ${below(12)}`, one(CITIES), number(5_000), chance(0.1) ? null : String(chance(0.6)), one(MOMENTS), chance(0.5) ? null : idOf('Account', below(40))])
  const people = Array.from({ length: 8 }, (_, at): Cell[] => [idOf('Person', at), one(['Mia', 'Ben', 'mia', 'Cem', null]), one(CITIES)])
  const deals = Array.from({ length: size }, (_, at): Cell[] => [idOf('Opportunity', at), `${one(['Lamps', 'lamps', 'Cables', 'Tower lights'])} ${below(30)}`, chance(0.1) ? null : idOf('Account', below(44)), one(STAGES), number(900), one(DAYS), one(MOMENTS), chance(0.1) ? null : String(chance(0.3)), chance(0.05) ? null : idOf('Person', below(9)), chance(0.1) ? null : String(below(9)), chance(0.3) ? null : `note ${below(50)}`, chance(0.1) ? null : String(below(1_000) / 8)])
  return [
    table('Account', [id('Id'), field('Name', 'text'), field('Region__c', 'text'), money('Revenue'), field('IsActive', 'yes_no'), field('CreatedDate', 'moment'), id('ParentId', 'Account')], accounts),
    table('Person', [id('Id'), field('Name', 'text'), field('City', 'text')], people),
    table('Opportunity', [id('Id'), field('Name', 'text'), id('AccountId', 'Account'), field('StageName', 'text'), money('Amount'), field('CloseDate', 'day'), field('CreatedDate', 'moment'), field('IsWon', 'yes_no'), id('OwnerId', 'Person'), field('Seats', 'whole'), field('Notes', 'text', { not: new Set(['filter', 'sort', 'group', 'sum']) }), field('Chance', 'double')], deals),
  ]
}

const inText = (text: string): string => `'${text.replaceAll("'", "''")}'`
const day = (roll: Dice): string => roll.one(DAYS.filter((one) => one !== null))
const moment = (roll: Dice): string => roll.one(MOMENTS.filter((one) => one !== null))
const city = (roll: Dice): string => roll.one([...CITIES.filter((one) => one !== null), ...STAGES.filter((one) => one !== null), 'berlin', 'Lamps 3', 'lumina 4', 'nobody', ''])
const sign = (roll: Dice): string => roll.one(['=', '<>', '<', '<=', '>', '>='])

function leaf(roll: Dice, { fields }: AppTable, as: string): string {
  const { one, below, chance } = roll
  const { name, type } = one(fields)
  const column = `${as}.${chance(0.2) ? `"${name}"` : name}`
  if (chance(0.1)) return `${column} is ${chance(0.5) ? 'not ' : ''}null`
  switch (type) {
    case 'text': {
      const value = city(roll)
      return one([
        () => `${column} ${one(['=', '<>'])} ${inText(value)}`, () => `${inText(value)} = ${column}`,
        () => `${column} ${chance(0.4) ? 'not ' : ''}in (${Array.from({ length: 1 + below(3) }, () => inText(city(roll))).join(', ')})`,
        () => `${column} ${chance(0.2) ? 'not ' : ''}${one(['like', 'ilike'])} ${inText(one([`${value.slice(0, 2)}%`, `%${value.slice(1, 4)}%`, `%${value.slice(-2)}`, value, `${value.slice(0, 1)}_%`]))}`,
        () => `${one(['lower', 'upper'])}(${column}) = ${inText(chance(0.5) ? value.toLowerCase() : value.toUpperCase())}`,
        () => `lower(${column}) like ${inText(`${value.slice(0, 3).toLowerCase()}%`)}`,
        () => `length(${column}) ${sign(roll)} ${below(12)}`, () => `${column} ${one(['<', '>='])} ${inText(value)}`, () => `starts_with(${column}, ${inText(value.slice(0, 2))})`,
        () => `coalesce(${column}, '') = ${inText(value)}`,
      ])()
    }
    case 'whole': case 'decimal': case 'double': {
      const value = (below(4_000) / 8 - 60).toFixed(one([0, 1, 2, 3]))
      return one([
        () => `${column} ${sign(roll)} ${value}`, () => `${value} ${sign(roll)} ${column}`, () => `${column} between ${value} and ${Number(value) + below(300)}`, () => `${column} * 2 > ${value}`,
        () => `${column} in (${below(9)}, ${below(9)}, ${value})`, () => `${column} not between ${value} and ${Number(value) + 50}`,
      ])()
    }
    case 'yes_no': return one([column, `not ${column}`, `${column} = ${one(['true', 'false'])}`, `${column} is ${one(['', 'not '])}${one(['true', 'false'])}`, `${column} <> true`, `coalesce(${column}, false)`])
    case 'day': {
      const value = day(roll)
      return one([
        () => `${column} ${sign(roll)} ${one([`DATE ${inText(value)}`, inText(value), `cast(${inText(value)} as date)`, `TIMESTAMP '${value} 12:00:00'`, `TIMESTAMP '${value} 00:00:00'`])}`,
        () => `${column} >= current_date - ${one([`interval ${below(400)} day`, String(below(400)), `interval '${below(12)} months'`])}`, () => `${column} between DATE ${inText(value)} and DATE ${inText(day(roll))}`,
        () => `date_trunc(${inText(one(['month', 'quarter', 'year', 'week']))}, ${column}) ${sign(roll)} ${one([`DATE '${value.slice(0, 7)}-01'`, `date_trunc('month', DATE '${value}')`, `DATE ${inText(value)}`])}`,
        () => `${one([`year(${column})`, `extract(year from ${column})`])} ${sign(roll)} ${one([2025, 2026, 2027])}`, () => `strftime(${column}, '%Y-%m') ${sign(roll)} '${value.slice(0, 7)}'`, () => `month(${column}) = ${1 + below(12)}`,
        () => `${column} in (DATE ${inText(value)}, DATE ${inText(day(roll))})`,
      ])()
    }
    case 'moment': {
      const value = moment(roll)
      return one([
        () => `${column} ${sign(roll)} ${one([`TIMESTAMPTZ ${inText(value)}`, inText(value), `DATE '${value.slice(0, 10)}'`, `TIMESTAMP '${value.slice(0, 19).replace('T', ' ')}'`, `'${value.slice(0, 10)}'`])}`,
        () => `cast(${column} as date) ${sign(roll)} DATE '${value.slice(0, 10)}'`, () => `${column}::date = current_date - ${below(300)}`, () => `date_trunc('month', ${column}) ${sign(roll)} ${one([`DATE '${value.slice(0, 7)}-01'`, `TIMESTAMPTZ '${value.slice(0, 7)}-01'`])}`,
        () => `year(${column}) = ${one([2025, 2026, 2027])}`, () => `${column} >= now() - interval ${below(300)} day`, () => `${column} < date_trunc('month', current_date)`, () => `strftime(${column}, '%Y-%m-%d') = '${value.slice(0, 10)}'`,
      ])()
    }
    case 'local': {
      const value = moment(roll).slice(0, 19).replace('T', ' ')
      return one([
        () => `${column} ${sign(roll)} ${one([`TIMESTAMP '${value}'`, `'${value}'`, `DATE '${value.slice(0, 10)}'`, `TIMESTAMPTZ '${value}+00'`])}`, () => `cast(${column} as date) ${sign(roll)} DATE '${value.slice(0, 10)}'`,
        () => `date_trunc('month', ${column}) = DATE '${value.slice(0, 7)}-01'`, () => `year(${column}) = ${one([2025, 2026, 2027])}`, () => `${column} >= now() - interval ${below(300)} day`, () => `strftime(${column}, '%Y-%m') = '${value.slice(0, 7)}'`,
      ])()
    }
    case 'clock': return 'true'
  }
}

export function condition(roll: Dice, table: AppTable, as: string, depth = 2): string {
  const { chance } = roll
  if (depth === 0 || chance(0.5)) return leaf(roll, table, as)
  const [a, b] = [condition(roll, table, as, depth - 1), condition(roll, table, as, depth - 1)]
  return chance(0.2) ? `not (${a})` : chance(0.6) ? `${a} and ${b}` : `(${a} or ${b})`
}

/** One that ignores the sign of the letters orders them by it too, and which of "Won" and "won" stands for both is nobody's promise. So nothing here depends on it. */
function grouped(roll: Dice, { fields }: AppTable, as: string): { by: string[]; sums: string[] } {
  const { one, some, chance } = roll
  const by = some(fields.filter(({ name, type }) => type !== 'double' && name !== 'Id'), 2).map(({ name, type }) => {
    const column = `${as}.${name}`
    return type === 'day' || type === 'moment' || type === 'local' ? one([column, `date_trunc('month', ${column})`, `year(${column})`, `strftime(${column}, '%Y-%m')`]) : type === 'text' && chance(0.2) ? `coalesce(${column}, 'none')` : type === 'decimal' ? `round(${column} / 100)` : column
  })
  const numbers = fields.filter(({ type }) => type === 'decimal' || type === 'whole').map(({ name }) => `${as}.${name}`)
  const times = fields.filter(({ type }) => type === 'day' || type === 'moment').map(({ name }) => `${as}.${name}`)
  const all = [
    'count(*)', `count(${as}.${one(fields).name})`, `count(distinct ${as}.${one(fields).name})`, `count(*) filter (where ${leaf(roll, { fields } as AppTable, as)})`, `count(1)`,
    ...numbers.flatMap((number) => [`sum(${number})`, `avg(${number})`, `min(${number})`, `max(${number})`, `sum(${number}) filter (where ${leaf(roll, { fields } as AppTable, as)})`, `sum(${number} * 2)`, `coalesce(sum(${number}), 0) / nullif(count(*), 0)`, `sum(case when ${leaf(roll, { fields } as AppTable, as)} then ${number} else 0 end)`, `median(${number})`]),
    ...times.flatMap((time) => [`min(${time})`, `max(${time})`]),
  ]
  return { by, sums: some(all, 3) }
}

const named = (all: readonly string[]): string => all.map((one, at) => `${one} as c${at}`).join(', ')

export interface Made { sql: string; /** Its rows have this order. */ inOrder: boolean }
export function question(seed: number, tables: readonly AppTable[]): Made {
  const roll = dice(seed)
  const { one, some, chance, below } = roll
  const [accounts, people, deals] = tables as [AppTable, AppTable, AppTable]
  const t = one([deals, deals, accounts])
  const where = (table: AppTable, as: string, share = 0.8): string => (chance(share) ? ` where ${condition(roll, table, as)}` : '')
  const columns = (table: AppTable, as: string): string => named(some(table.fields, 4).map(({ name }) => `${as}.${name}`))
  const loose = (sql: string): Made => ({ sql, inOrder: false })
  const linked = one(['join', 'left join', 'right join', 'full join'])
  return one<() => Made>([
    () => loose(`select ${columns(t, 't')} from ${t.name} t${where(t, 't')}`),
    () => loose(`select * from ${t.name} t${where(t, 't')}`),
    () => loose(`select distinct ${columns(t, 't')} from ${t.name} as t${where(t, 't')}`),
    () => {
      const order = t.fields.filter(({ type }) => type !== 'text').map(({ name }) => `t.${name}${one(['', ' desc', ' asc nulls first', ' desc nulls last', ' desc nulls first'])}`)
      return { sql: `select t.Id, ${columns(t, 't')} from ${t.name} t${where(t, 't')} order by ${some(order, 2).join(', ')}, t.Id${chance(0.3) ? ' desc' : ''} limit ${1 + below(12)}${chance(0.3) ? ` offset ${below(5)}` : ''}`, inOrder: true }
    },
    () => {
      const { by, sums } = grouped(roll, t, 't')
      return loose(`select ${named([...by, ...sums])} from ${t.name} t${where(t, 't')} group by ${chance(0.3) ? by.map((_, at) => at + 1).join(', ') : by.join(', ')}${chance(0.3) ? ` having count(*) > ${below(6)}` : ''}`)
    },
    () => { const { by, sums } = grouped(roll, t, 't'); return loose(`select ${named([...by, ...sums])} from ${t.name} t${where(t, 't')} group by all`) },
    () => loose(`select ${named(grouped(roll, t, 't').sums)} from ${t.name} t${where(t, 't')}`),
    () => loose(`select d.Id, a.Name, a.Region__c, d.Amount from Opportunity d ${linked} Account a on d.AccountId = a.Id${chance(0.4) ? ` and ${condition(roll, one([accounts, deals]) === accounts ? accounts : deals, 'd', 0).includes('d.') ? condition(roll, deals, 'd', 1) : condition(roll, accounts, 'a', 1)}` : ''}${where(chance(0.5) ? deals : accounts, 'X').replaceAll('X.', '§')}`.replaceAll('§', '')),
    () => {
      const [x, y] = [condition(roll, deals, 'd', 1), condition(roll, accounts, 'a', 1)]
      return loose(`select d.Id, a.Id as a, d.Amount from Opportunity d ${linked} Account a on d.AccountId = a.Id${chance(0.5) ? ` and ${one([x, y])}` : ''} where ${one([x, y, `${x} and ${y}`, `(${x} or ${y})`])}`)
    },
    () => { const { by, sums } = grouped(roll, one([deals]), 'd'); return loose(`select a.Region__c as r, ${named([...by, ...sums])} from Opportunity d ${linked} Account a on d.AccountId = a.Id where ${condition(roll, deals, 'd', 1)} group by a.Region__c, ${by.join(', ')}`) },
    () => loose(`select d.Id, a.Id as a, p.City from Opportunity d, Account a, Person p where d.AccountId = a.Id and p.Id = d.OwnerId and ${condition(roll, one([deals]), 'd', 1)}`),
    () => loose(`select ${columns(deals, 't')} from Opportunity t where t.AccountId ${chance(0.3) ? 'not ' : ''}in (select a.Id from Account a${where(accounts, 'a')}) and ${condition(roll, deals, 't', 1)}`),
    () => loose(`select ${columns(accounts, 't')} from Account t where ${chance(0.4) ? 'not ' : ''}exists (select 1 from Opportunity d where d.AccountId = t.Id and ${condition(roll, deals, 'd', 1)})`),
    () => loose(`with x as (select * from Opportunity d${where(deals, 'd')}) select ${columns(deals, 'x')} from x${where(deals, 'x')}`),
    () => loose(`with x as (select * from Opportunity d${where(deals, 'd')}) select 'a' as k, count(*) as n from x${where(deals, 'x')} union all select 'b', count(*) from x${where(deals, 'x')}`),
    () => loose(`with x as (select * from Opportunity d${where(deals, 'd')}), y as (select Id, Name, Region__c from Account a${where(accounts, 'a')}) select x.Id, y.Name from x ${linked} y on y.Id = x.AccountId`),
    () => {
      // sums over one of several tables
      const [x, y, z] = [condition(roll, deals, 'd', 1), condition(roll, accounts, 'a', 1), condition(roll, people, 'p', 0)]
      const sums = [...grouped(roll, deals, 'd').sums, ...some(['count(*)', 'max(a.Revenue)', 'count(distinct a.Id)', 'sum(a.Revenue)', `count(*) filter (where ${y})`, `sum(d.Amount) filter (where ${y})`], 2)]
      const by = some(['a.Region__c', 'a.IsActive', 'd.StageName', "date_trunc('month', d.CloseDate)", 'coalesce(a.Region__c, d.StageName)', 'p.City'], 2)
      const on = one(['', ` and ${x}`, ` and ${y}`, ` and (${x} or ${y})`])
      const tables = one([`Opportunity d ${linked} Account a on d.AccountId = a.Id${on}`, `Account a ${linked} Opportunity d on d.AccountId = a.Id${on}`])
      return loose(`select ${named([...by, ...sums])} from ${tables} ${one(['join', 'left join'])} Person p on p.Id = d.OwnerId${chance(0.3) ? ` and ${one([x, z])}` : ''}${chance(0.7) ? ` where ${one([x, y, z, `${x} and ${y}`, `(${x} or ${y})`, `${z} and ${x}`])}` : ''} group by ${by.join(', ')}`)
    },
    () => loose(`with x as (select * from Opportunity d where ${condition(roll, deals, 'd', 1)}) select a.Region__c as r, sum(x.Amount) as s, count(*) as n from x ${linked} Account a on a.Id = x.AccountId${where(accounts, 'a', 0.5)} group by a.Region__c`),
    () => loose(`select x.StageName, sum(x.Amount) as s, count(*) as n from (select StageName, Amount, CloseDate from Opportunity d${where(deals, 'd')}) x where x.CloseDate >= DATE '2026-02-01' group by x.StageName`),
    () => loose(`select d.Id, sum(d.Amount) over (partition by d.AccountId order by d.Id) as s from Opportunity d${where(deals, 'd')}`),
    () => loose(`select * from (select d.Id, d.Amount, row_number() over (order by d.Amount desc nulls last, d.Id) as n from Opportunity d${where(deals, 'd')}) x where n <= 3 and ${condition(roll, { ...deals, fields: deals.fields.filter(({ name }) => name === 'Amount' || name === 'Id') }, 'x', 0)}`),
    () => loose(`select Name from Account a${where(accounts, 'a')} union select Name from Person p${where(people, 'p')}`),
    () => loose(`select d.Id, (select max(e.Amount) from Opportunity e where e.AccountId = d.AccountId and ${condition(roll, deals, 'e', 0)}) as m from Opportunity d${where(deals, 'd')}`),
    () => loose(`select a.Id, x.n from Account a left join (select AccountId, count(*) as n, sum(Amount) as s from Opportunity d${where(deals, 'd')} group by AccountId) x on x.AccountId = a.Id where ${condition(roll, accounts, 'a', 1)}`),
    () => loose(`select d.Id from Opportunity d semi join Account a on a.Id = d.AccountId and ${condition(roll, accounts, 'a', 1)}${where(deals, 'd')}`),
    () => loose(`select d.Id from Opportunity d anti join Account a on a.Id = d.AccountId and ${condition(roll, one([accounts]), 'a', 1)}${where(deals, 'd')}`),
  ])()
}

/** "The ten largest": only by what it shows, so that two records with the same are one and the same here. */
export function firstOnes(seed: number, tables: readonly AppTable[]): Made {
  const roll = dice(seed)
  const { one, some, chance, below } = roll
  const t = one([tables[0]!, tables[2]!])
  const by = some(t.fields.filter(({ type }) => type !== 'text' && type !== 'yes_no' && type !== 'double'), chance(0.3) ? 2 : 1).map(({ name }) => `t.${name}`)
  return { sql: `select ${named(by)} from ${t.name} t${chance(0.7) ? ` where ${condition(roll, t, 't', 1)}` : ''} order by ${by.map((name) => `${name}${one(['', ' desc', ' asc nulls first', ' desc nulls last', ' desc nulls first'])}`).join(', ')} limit ${1 + below(30)}${chance(0.3) ? ` offset ${below(9)}` : ''}`, inOrder: true }
}

/** A box that somebody ticks is never without a value. */
export const ticked = (tables: readonly MadeUpTable[]): MadeUpTable[] => tables.map((table) => ({ ...table, rows: table.rows.map((row) => row.map((cell, at) => (cell === null && table.fields[at]!.type === 'yes_no' ? 'false' : cell))) }))

/** A system that says no zone with its times. */
export const withoutZones = (tables: readonly MadeUpTable[]): MadeUpTable[] => tables.map((table) => ({
  ...table,
  fields: table.fields.map((one) => (one.type === 'moment' ? { ...one, type: 'local' as const, said: 'local' } : one)),
  rows: table.rows.map((row) => row.map((cell, at) => (table.fields[at]!.type === 'moment' ? (cell?.slice(0, 19) ?? null) : cell))),
}))

/** The same question with the names that a system has for these tables and fields: `{ 'Opportunity': 'VBAK', 'Opportunity.Amount': 'NETWR' }`. */
export function inWordsOf(sql: string, names: Readonly<Record<string, string>>): string {
  return sql.replace(/'(?:[^']|'')*'|\b[A-Za-z_]\w*\b/g, (word) => (word.startsWith("'") || !Object.hasOwn(names, word) ? word : names[word]!))
}
