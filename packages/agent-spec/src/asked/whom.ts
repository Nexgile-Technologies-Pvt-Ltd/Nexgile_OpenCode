/**
 * "Which active customers had a claim": there is a number "Active customers", and a small model writes it as if it were a column of the customer (PRV-7, #2515). A number says how many and not who.
 * But whoever it counts can be read out of it: those with an order of the last 90 days that was not cancelled. So the program writes this condition, with its days, and nobody guesses them. In the same
 * way `overdue > 0` of a customer is an invoice that nobody has paid.
 */
import { type Askable, type AskableAcross, type AskableLink, type AskableNumber, type AskableTable, openColumns } from './askable.ts'
import { NAME, NO_COLUMN } from './names-in-text.ts'
import { conditionsOf, inAQuestion } from './usual.ts'

/** What the rows of such a number are called inside of EXISTS. */
const ROW = 'counted'
/** One function over one column, or over the rows. A share has rows above and below the line, and nobody knows which are meant. */
const PLAIN = /^(sum|count|count_different)\((?:(?:([\w-]+)\.)?([\w-]+))?\)$/

/** What a formula and a question call the same. */
const OF_ROWS = new Set(['days_between', 'working_days_between', 'hours_between', 'minutes_between', 'year', 'quarter', 'month', 'day', 'weekday', 'lower', 'today'])

export interface Whom {
  whom: AskableTable
  condition: string
  /** The number counts them. Else they are those who have a row that it counts, or whose amount it adds up. */
  isThem: boolean
}
type Side = AskableLink['from']
/** From a row to the one row of the other table. */
interface Way { mine: Side; theirs: Side }
const isOnly = (fields: readonly string[], field: string): boolean => fields.length === 1 && fields[0] === field

/** What the formula and the conditions of a number say about its rows and about one of them, each as a question writes it. */
interface Taken extends Omit<Whom, 'condition'> { from: string; joins: string[]; to: string[]; inside: string[]; outside: string[]; adds: string; /** The column that says in which currency each amount is. */ paidIn: string | null }

/** As a condition of a question about them. Null: nobody can say it in one, or the number is none of them, such as the one for how many countries there are. `asked`: the tables of the question. */
export function whomItCounts(askable: Askable, number: AskableNumber | AskableAcross, asked: readonly AskableTable[] = []): Whom | null {
  const found = takenApart(askable, number, asked)
  if (found === null) return null
  const { whom, isThem, from, joins, to, inside, outside } = found
  return { whom, isThem, condition: [...outside, `EXISTS (SELECT 1 FROM ${[from, ...joins].join(' ')} WHERE ${[...to, ...inside].join(' AND ')})`].join(' AND ') }
}

/**
 * "Who owes us more than their limit?" asked with the number of what is overdue: it leaves out the bills that nobody has paid and that are not due yet. Here is the same sum without what the number says
 * about today, held against the value of a field: a small model keeps the number as long as nobody writes the other way for it. Null: the number says nothing about today, or nobody can write it.
 */
export function sumWithoutToday(askable: Askable, number: AskableNumber | AskableAcross, asked: readonly AskableTable[], field: string): { without: string; query: string } | null {
  const found = takenApart(askable, number, asked)
  const key = found?.whom.key.length === 1 ? found.whom.key[0]! : undefined
  if (found === null || found.isThem || key === undefined) return null
  const { whom, from, joins, to, inside, outside, adds, paidIn } = found
  const all = [...outside, ...inside]
  const today = all.filter((one) => /\btoday\(\)/.test(one))
  if (today.length === 0) return null
  // "Overdue" changes dollars into euros. A sum of the rows cannot, and takes only the amounts in euros
  const rest = [...all.filter((one) => !today.includes(one)), ...(paidIn !== null && /^[A-Z]{3}$/.test(number.unit ?? '') ? [`${paidIn} = '${number.unit}'`] : [])]
  return {
    without: today.join(' AND '),
    query: `SELECT ${whom.name}.${key} FROM ${whom.name} JOIN ${from} ON ${to.join(' AND ')}${joins.map((one) => ` ${one}`).join('')}${rest.length === 0 ? '' : ` WHERE ${rest.join(' AND ')}`} GROUP BY ${whom.name}.${key} HAVING ${adds} > ${field}`,
  }
}

function takenApart({ tables, links }: Askable, number: AskableNumber | AskableAcross, asked: readonly AskableTable[]): Taken | null {
  const [, how, of, field] = PLAIN.exec(number.written.formula) ?? []
  const parts = 'number' in number ? (number.number?.parts ?? null) : []
  const open = (wanted: string | null | undefined): AskableTable | undefined => tables.find(({ id, seen }) => id === wanted && seen !== null)
  const rows = open(number.table)
  if (how === undefined || parts === null || parts.length > 1 || !rows) return null
  const both = links.filter(({ when }) => when === null).flatMap(({ from, to, many }) => [{ mine: from, theirs: to, isToOne: many === 'from' || many === 'none' }, { mine: to, theirs: from, isToOne: many === 'to' || many === 'none' }])
  const toOne = both.filter(({ mine, isToOne }) => isToOne && mine.table === rows.id)
  const isThem = how === 'count_different'
  // it counts by what stands for each of them: the key there, or the column here that holds it
  const ways = isThem ? toOne.filter(({ mine, theirs }) => (of === undefined || of === rows.id ? isOnly(mine.fields, field!) : of === theirs.table && (isOnly(theirs.fields, field!) || isOnly(open(of)?.key ?? [], field!)))) : toOne.filter(({ theirs }) => asked.some(({ id }) => id === theirs.table))
  // the table of a source and the thing to which it belongs are the same customers, and a question is about the thing
  const things = ways.filter(({ theirs }) => open(theirs.table)?.thing)
  const [way, ...others] = things.length > 0 ? things : ways
  const whom = open(way?.theirs.table)
  if (!way || others.length > 0 || !whom) return null

  const all = conditionsOf(number.written.where ?? '')
  // a choice between several conditions is not taken apart
  if (all.length === 0 && number.written.where !== null) return null
  const [inside, outside]: [string[], string[]] = [[], []]
  const joined = new Map<string, string>()
  /** What `invoice` is called in the query: it stands beside the rows when one link alone leads there. */
  const beside = (id: string): boolean => {
    if (joined.has(id)) return true
    const table = open(id)
    const [link, ...more] = both.filter(({ mine, theirs }) => mine.table === rows.id && theirs.table === id)
    if (!table || table === whom || !link || more.length > 0) return false
    joined.set(id, `JOIN ${table.name} ON ${link.mine.fields.map((one, at) => `${table.name}.${link.theirs.fields[at]!} = ${ROW}.${one}`).join(' AND ')}`)
    return true
  }
  const ofRow = (word: string): string => (!word.includes('.') ? `${ROW}.${word}` : word.startsWith(`${rows.id}.`) ? `${ROW}${word.slice(rows.id.length)}` : word)
  const own = new Set(openColumns(rows))
  const columns = new Set(tables.flatMap((table) => openColumns(table).map((name) => `${table.id}.${name}`)))
  for (const one of all.map(inAQuestion)) {
    // any other function of a formula is none of the columns, and then nobody knows how a question says the same
    const named = [...new Set([...one.matchAll(NAME)].flatMap(({ 0: word, index }) => (word.startsWith("'") || NO_COLUMN.has(word.toLowerCase()) || (OF_ROWS.has(word) && one[index + word.length] === '(') ? [] : [word])))]
    if (named.length === 0 || !named.every((word) => own.has(word) || columns.has(word))) return null
    const about = new Set(named.map((word) => (word.includes('.') ? word.slice(0, word.indexOf('.')) : rows.id)))
    if (about.size === 1 && about.has(whom.id)) { outside.push(one.replaceAll(`${whom.id}.`, `${whom.name}.`)); continue }
    if (about.has(whom.id) || ![...about].every((id) => id === rows.id || beside(id))) return null
    inside.push(one.replace(NAME, (word, at: number) => (!named.includes(word) || one[at + word.length] === '(' ? word : ofRow(word))))
  }
  // an order without an invoice has no amount of one
  if (!isThem && of !== undefined && of !== rows.id && !beside(of)) return null
  const [part] = parts
  if (part?.looksBack !== undefined && part.day !== null) {
    if (!own.has(part.day.field)) return null
    inside.push(`during(${ROW}.${part.day.field}, 'last ${part.looksBack} to date')`)
  }
  const to = way.mine.fields.map((one, at) => `${ROW}.${one} = ${whom.name}.${way.theirs.fields[at]!}`)
  const named = (name: string): string => ofRow(of === undefined ? name : `${of}.${name}`)
  const adds = field === undefined ? 'count(*)' : `${how === 'count_different' ? 'count(DISTINCT ' : `${how}(`}${named(field)})`
  const amount = field === undefined ? undefined : open(of ?? rows.id)?.fields[field]
  const paidIn = amount && 'currency_field' in amount && amount.currency_field && !amount.currency_field.includes('.') ? named(amount.currency_field) : null
  return { whom, isThem, from: `${rows.name} ${ROW}`, joins: [...joined.values()], to, inside, outside, adds, paidIn }
}
