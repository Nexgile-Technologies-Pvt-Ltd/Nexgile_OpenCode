/**
 * Two made-up sources that do not agree about much: sales out of one and clients out of the other. Their rows hold what a last step can stumble over: nothing, a blank text, zero, amounts below
 * zero, 38 digits, days of 1900 and 9999, times on both sides of midnight, quotes, signs of a pattern, capitals, and names that SQL knows itself. And questions about them that are put together by chance.
 */
import { type Askable, type AskableTable, checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { Columns } from '@nexgile/agent-spec/meanings'
import type { Part, Row } from '../../src/join/index.ts'
import { Chance } from '../match/chance.ts'

export const STEPS_TODAY = '2027-06-01'
export const STEPS_ZONE = 'Europe/Berlin'
const free = { agents_may: ['show', 'group', 'add_up', 'join'] }
const [text, exact] = [{ type: 'string', ...free }, { type: 'string', format: 'decimal', ...free }]
const [whole, flag, day, time] = [{ type: 'integer', ...free }, { type: 'boolean', ...free }, { type: 'string', format: 'date', ...free }, { type: 'string', format: 'date-time', ...free }]
/** With a word that SQL knows itself, one in capitals, and one that the other source has too. */
export const SALE = { no: text, buyer: text, amount: exact, rate: exact, large: exact, pieces: whole, day, at: time, done: flag, select: text } as unknown as Columns
export const CLIENT = { no: text, name: text, CITY: text, since: day, credit: exact, vip: flag } as unknown as Columns

const table = (id: string, fields: Columns): AskableTable => ({ id, name: id, title: id, description: null, also: [], place: id, key: ['no'], fields, connection: id, zone: STEPS_ZONE, seen: { where: null } })
export const STEPS_MAP: Askable = {
  tables: [table('sale', SALE), table('client', CLIENT)],
  links: [{ id: 'buyer', from: { table: 'sale', fields: ['buyer'] }, to: { table: 'client', fields: ['no'] }, many: 'from', when: null }],
  numbers: [], examples: [],
}

const NUMBERS = Array.from({ length: 12 }, (_, at) => `C-${at}`)
const KEYS = [...NUMBERS, 'c-1', 'C-1 ', '', ' ', null, "C'; drop table sale; --", 'Ä-1', 'ä-1', 'nobody']
const WORDS = ['web', 'Web', 'trade', '', '  ', null, "O'Neill", '100%', 'a_b', 'back\\slash', '"quoted"', '/* no */', '-- no', '北京', 'Größe', 'GRÖSSE', '\u0001', 'line\nbreak', '$1', 'null', 'x'.repeat(3_000)]
const DAYS = ['1900-01-01', '9999-12-31', '2024-02-29', '2026-12-31', '2027-01-01', '2027-03-28', '2027-05-31', '2027-06-01', null]
// by the clock of UTC: just before and after midnight of Berlin, and on the days on which its clock changes
const TIMES = ['2026-12-31 22:59:59', '2026-12-31 23:00:00', '2027-03-28 00:59:00', '2027-03-28 01:00:00', '2026-10-25 00:30:00', '2026-10-25 01:30:00', '2027-05-31 21:59:59', '2027-05-31 22:00:00', '1999-06-15 12:00:00', null]
const AMOUNTS = ['0', '0.1', '0.2', '0.3', '-0.1', '19.9999', '-250.00', '1234567.89', '0.00', '100', '.5', '-.25', '99999999.9999', null]
/** 34 digits, so that a sum of some hundreds of them has room in the 38 that are kept. */
const LARGE = ['9999999999999999999999999999', '-9999999999999999999999999998', '12345678901234567890.123456', '0.000001', '1', null]

export function salesAndClients(seed: number, sales: number): { sale: Row[]; client: Row[] } {
  const random = new Chance(seed)
  const row = (fields: Columns, values: Record<string, string | null>): Row => Object.keys(fields).map((name) => values[name] ?? null)
  return {
    sale: Array.from({ length: sales }, (_, at) => row(SALE, {
      no: `S${String(at).padStart(5, '0')}`, buyer: random.one(KEYS), amount: random.one(AMOUNTS), rate: random.one(['1', '0.0001', '1.0825', '-3', '0', '7', null]), large: random.one(LARGE),
      pieces: random.one(['0', '1', '3', '-2', '2147483647', null]), day: random.one(DAYS), at: random.one(TIMES), done: random.one(['true', 'false', null]), select: random.one(WORDS),
    })),
    client: [...NUMBERS.slice(0, 9), 'c-1', 'C-1 ', '', "C'; drop table sale; --", 'Ä-1', 'alone', null].map((no) => row(CLIENT, { no, name: random.one(WORDS), CITY: random.one(['Wien', 'WIEN', 'Zürich', null, '']), since: random.one(DAYS), credit: random.one(AMOUNTS), vip: random.one(['true', 'false', null]) })),
  }
}
export const partsOf = ({ sale, client }: { sale: Row[]; client: Row[] }): Part[] => [
  { id: 'sale', name: 'the sales of the ERP', fields: SALE, zone: STEPS_ZONE, timesBy: 'UTC', seen: null, rows: [sale] },
  { id: 'client', name: 'the clients of the CRM', fields: CLIENT, zone: STEPS_ZONE, seen: null, rows: [client] },
]

const own = (value: string): string => `'${value.replaceAll("'", "''")}'`
function condition(random: Chance): string {
  switch (random.below(16)) {
    case 0: return `s.amount ${random.one(['>', '<', '>=', '<=', '=', '<>'])} ${random.one(['0', '0.1', '0.3', '19.9999', '100'])}`
    case 1: return `s.amount * ${random.one(['2', '0.5', '1.19'])} ${random.one(['<', '>'])} s.pieces + ${random.one(['0', '1.5'])}`
    case 2: return `s.day ${random.one(['>=', '<', '='])} ${own(random.one(['1900-01-01', '2027-01-01', '9999-12-31', '2024-02-29']))}`
    case 3: return `s.at ${random.one(['>=', '<', '='])} ${own(random.one(['2027-01-01', '2027-06-01', '2026-10-25']))}`
    case 4: return `s.${random.one(['select', 'buyer'])} ${random.one(['=', '<>'])} ${own(random.one(['web', 'Web', "O'Neill", '北京', '$1', "C'; drop table sale; --"]))}`
    case 5: return `c.name like ${own(random.one(['%e%', '100%', '%größe%', "O'N%"]))}`
    case 6: return random.one(['s.done', 'not s.done', 'c.vip', 'not c.vip', 's.done = c.vip'])
    case 7: return `${random.one(['s.select', 's.buyer', 's.amount', 's.day', 'c.name', 'c.city', 'c.credit'])} is ${random.one(['', 'not '])}null`
    case 8: return `s.buyer ${random.one(['', 'not '])}in ('C-1', 'C-2', 'c-1', 'Ä-1')`
    case 9: return `s.amount ${random.one(['<', '>='])} c.credit`
    case 10: return `days_between(s.day, c.since) ${random.one(['>', '<'])} ${random.one(['0', '30', '-400'])}`
    case 11: return `during(s.at, ${own(random.one(['last year', 'this month', 'last 7 days', 'last quarter']))})`
    case 12: return `month(s.at) in (${random.one(['1, 2', '3', '10, 12'])})`
    case 13: return `s.amount / s.rate ${random.one(['>', '<='])} ${random.one(['1', '100', '0'])}`
    case 14: return `s.large > ${random.one(['0', '1', '12345678901234567890.123456'])}`
    default: return `(s.pieces = 3 ${random.one(['or', 'and'])} not s.amount > 1)`
  }
}
const GROUPS = ['s.buyer', 's.select', 'c.name', 'c.city', 's.done', 'c.vip', "date_trunc('month', s.at)", "date_trunc('week', s.at)", "date_trunc('quarter', s.day)", 'year(s.day)', 'weekday(s.at)', 's.pieces', "case when s.amount > 1 then 'much' when s.amount < 0 then 'back' else 'little' end", 's.day', 's.amount']
const MADE = ['count(*)', 'sum(s.amount)', 'avg(s.amount)', 'min(s.amount)', 'max(s.amount)', 'sum(s.amount * s.rate)', 'sum(s.pieces)', 'count(distinct s.buyer)', 'count(distinct s.amount)', 'count(distinct c.no)', 'sum(s.large)', 'max(s.large)', 'min(s.day)', 'max(s.at)', 'sum(s.amount / s.rate)', 'sum(s.amount) / count(*)', 'round(100 * sum(case when s.done then s.amount else 0 end) / sum(s.amount), 2)', 'avg(days_between(s.at, s.day))', 'sum(s.amount) * 1.19 - sum(s.pieces)']
const SHOWN = ['s.buyer', 's.amount', 's.large', 's.pieces', 's.day', 's.at', 's.done', 's.select', 'c.name', 'c.city', 'c.since', 'c.credit', 'c.vip', 's.amount * s.rate', 's.amount / s.rate', 's.amount - c.credit', 'days_between(s.day, c.since)', "date_trunc('month', s.day)"]

/** A last step by chance. Each one has an order that says for every line where it stands. */
function query(random: Chance): string {
  const some = (all: readonly string[], most: number): string[] => random.shuffled(all).slice(0, random.below(most + 1))
  const where = some(Array.from({ length: 3 }, () => condition(random)), 2).join(random.one([' and ', ' and ', ' or ']))
  const from = `from sale s ${random.one(['join', 'left join'])} client c on s.buyer = c.no${where === '' ? '' : ` where ${where}`}`
  const way = (): string => random.one(['', ' desc'])
  if (random.below(3) === 0) {
    const shown = ['s.no', 'c.no as client_no', ...some(SHOWN, 5)]
    return `select ${shown.join(', ')} ${from} order by ${[...(random.below(2) === 0 && shown.length > 2 ? [`3${way()}`] : []), '1', '2'].join(', ')}${random.below(3) === 0 ? ` limit ${1 + random.below(20)}` : ''}`
  }
  const [by, asks] = [some(GROUPS, 2), some(MADE, 4)]
  if (asks.length === 0) asks.push('count(*)')
  const having = random.below(4) === 0 ? ` having ${random.one(['count(*) > 2', 'not avg(s.amount) > 10', 'sum(s.amount) / count(*) < 1000', 'max(s.amount) > 1 and count(*) < 50'])}` : ''
  const order = by.length > 0 && random.below(2) === 0 ? ` order by ${by.length + 1}${way()}${by.map((_, at) => `, ${at + 1}${way()}`).join('')}${random.below(2) === 0 ? ` limit ${1 + random.below(9)}` : ''}` : ''
  return `select ${[...by, ...asks].join(', ')} ${from}${by.length > 0 ? ` group by ${by.map((_, at) => at + 1).join(', ')}` : ''}${having}${order}`
}

/** So many questions that the map takes, with their text. The same ones for the same seed. */
export function stepsByChance(seed: number, count: number): Array<{ text: string; question: CheckedQuestion }> {
  const random = new Chance(seed)
  const made: Array<{ text: string; question: CheckedQuestion }> = []
  for (let tried = 0; made.length < count; tried++) {
    if (tried > count * 4) throw new Error('Most of these questions are refused.')
    const asked = query(random)
    const found = checkQuestion(asked, STEPS_MAP, { today: STEPS_TODAY, limit: 500 })
    if (found.ok) made.push({ text: asked, question: found.question })
  }
  return made
}
