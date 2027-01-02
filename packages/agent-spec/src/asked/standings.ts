/**
 * Tables that say for each day how something stood: the stock of each product on each day, the balance of each account at the end of each month (#2481). Nearly every company has one, and nearly every
 * sum over it is wrong: whoever adds the days up counts the same pallet again on each of them, and the number looks like any other. So a sum takes the last day of the time that is asked for, and of
 * each month where the answer has a line for each, and the answer says so.
 *
 * Nobody has to say it in the map. The key of the table says that there is a row for each day, and a name says that the amount is one that stands there and not one that came in on that day.
 */
import { parseDay } from '../expr/dates.ts'
import type { Expr } from '../expr/tree.ts'
import { allOf, columnOf, columnsIn, mapColumns, partsOf, rightsOf } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { AskableTable } from './askable.ts'
import type { CheckedColumn, CheckedKey, CheckedQuestion, CheckedTable } from './check.ts'
import { historyOf } from './histories.ts'
import { QueryError } from './problem.ts'
import { both } from './rows.ts'
import { wordsOf } from './words.ts'

type Table = Pick<AskableTable, 'key' | 'fields' | 'name' | 'title'> & Partial<Pick<AskableTable, 'thing'>>
/** `of`: what has one row on each day, as far as the key says it. `amounts`: what nobody adds up over the days. */
export interface Standing { day: string; of: string[]; amounts: string[] }

const setOf = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/).filter(Boolean))
/** What stands there at the end of a day, as a word of a column or of a table. */
const STANDS = setOf(`
  level levels stock stocks balance balances inventory inventories onhand backlog backlogs outstanding holding holdings headcount headcounts receivables payables liabilities
  saldo salden saldos saldi vorrat vorrate guthaben kontostand kontostande personalstand verbindlichkeiten schulden
  solde soldes encours effectif effectifs inventaire inventaires existencia existencias inventario inventarios plantilla deuda deudas estoque estoques efetivo giacenza giacenze scorta scorte organico`)
/** The same, and it says so only as the name of a column: a table about the staff has hours too. */
const STANDS_IN_COLUMN = setOf(`
  fte ftes employees staff members subscribers followers assets debt debts equity mrr arr
  mitarbeiter mitarbeitende abonnenten mitglieder abonnes salaries empleados suscriptores funcionarios assinantes dipendenti abbonati`)
/** Added up already, since the first of January or for ever: "sales_ytd". */
const ADDED_UP = setOf(`
  ytd mtd qtd cumulative cumulated kumuliert kumulierte kumulierter cumul cumule cumulee acumulado acumulada cumulato cumulata cumulativo cumulativa`)
/** What came in or went out on that day, whatever it came to or left: that is added up. */
const MOVES = setOf(`
  movement movements change changes changed delta diff difference inbound outbound incoming outgoing inflow inflows outflow outflows received receipt receipts issued issue issues sold shipped delivered
  added addition additions removed removals adjustment adjustments transfer transfers transferred consumption consumed used usage returned returns scrap scrapped lost new hired hires hiring left leavers
  joined joiners churn churned purchased bought spent paid
  neu neue neuer bestellt gebucht gezahlt verbraucht geliefert
  mouvement mouvements variation variations entree entrees sortie sorties vendu vendus recu recus consommation nouveau nouveaux nouvelle nouvelles movimiento movimientos variacion variaciones entrada entradas
  salida salidas vendido vendidos recibido recibidos consumo nuevo nuevos nueva nuevas alta altas baja bajas movimento movimentos movimentacao variacao saida saidas recebido recebidos novo novos nova novas
  movimenti variazione variazioni entrata entrate uscita uscite venduto ricevuto nuovo nuovi nuova nuove`)
/** What is added up as well, unless a word beside it says that it stands there: "orders", and not "backlog of orders". */
const OF_A_DAY = setOf(`
  sale sales revenue order orders ordered booking bookings booked shipment shipments delivery deliveries payment payments deposit deposits withdrawal withdrawals interest fee fees transaction transactions
  turnover volume traded trades produced production purchases written debit debits credit credits cost costs hours minutes duration time visits visitors calls clicks views tickets answered
  umsatz umsatze bestellung bestellungen produziert produktion kosten stunden minuten soll haben
  vente ventes livraison livraisons commande commandes achat achats paiement paiements heures cout couts venta ventas entrega entregas pedido pedidos compra compras pago pagos horas costo costos coste costes
  venda vendas pagamento pagamentos custo custos vendita vendite acquisto acquisti pagamenti ore costi`)
/** Nobody adds them up, also not on one day. */
const RATIOS = setOf(`
  service sla price prices rate rates percent pct percentage ratio share quote days cover coverage preis preise kurs kurse satz anteil tage prozent prix taux precio precios tasa porcentaje preco precos taxa prezzo prezzi tasso`)
/** German writes its words together. What somebody has "bestanden" is an exam. */
const STANDS_AT_END = /(?:bestand|bestae?nde|saldo|salden|guthaben|kontostae?nde?|vorrae?te?)$/
const STANDS_AT_BEGIN = /^(?:bestands|lagerbestands|saldo)/
const MOVES_WITHIN = /(?:bewegung|verae?nderung|(?:zu|ab|ein|aus)gae?ng|verbrauch|differenz|bestandteil|preis|prozent|anteil|reichweite)/
const OF_A_DAY_WITHIN = /(?:umsatz|buchung|lieferung|verkauf|zahlung|stunden|kosten)/
/** Languages that write without spaces, or put an ending on each word. */
const DENSE = {
  added: /累計|누계|누적|累计|\bto date\b/i,
  moves: /入庫|出庫|入荷|出荷|増減|変動|入金|出金|新規|単価|価格|率|입고|출고|증감|변동|입금|출금|신규|단가|가격|비율|入库|出库|变动|增减|入账|出账|新增|发货|收货|单价|价格/,
  stands: /在庫|残高|残数|従業員数|会員数|재고|잔액|잔고|직원\s?수|회원\s?수|库存|余额|结存|存量|员工数|会员数/,
  ofADay: /売上|販売|매출|판매|销售|收入|支出/,
}
const PAIRS = [['on', 'hand'], ['in', 'stock']]

type Said = 'added up' | 'stands' | 'moves' | 'nothing'
function says(words: readonly string[], text: string, isColumn: boolean): Said {
  const has = (one: ReadonlySet<string>, within?: RegExp, dense?: RegExp): boolean => words.some((word) => one.has(word) || within?.test(word)) || dense?.test(text) === true
  if (isColumn && has(ADDED_UP, undefined, DENSE.added)) return 'added up'
  if (has(MOVES, MOVES_WITHIN, DENSE.moves) || has(RATIOS)) return 'moves'
  const isPair = PAIRS.some(([one, other]) => words.some((word, at) => word === one && words[at + 1] === other))
  if (isPair || has(STANDS, STANDS_AT_END, DENSE.stands) || has(STANDS, STANDS_AT_BEGIN) || (isColumn && has(STANDS_IN_COLUMN))) return 'stands'
  return has(OF_A_DAY, OF_A_DAY_WITHIN, DENSE.ofADay) ? 'moves' : 'nothing'
}
const IN_OUT = new Set(['in', 'out'])
/** "qty_in" came in. "Pieces in stock" and "Value in EUR" did not. */
const wentInOrOut = (words: readonly string[]): boolean => words.length > 1 && (IN_OUT.has(words.at(-1)!) || IN_OUT.has(words[0]!)) && !(words[0] === 'in' && words[1] === 'stock')
const spaced = (name: string): string => name.replaceAll('_', ' ').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
function saysOf(name: string, title: string | undefined, isColumn: boolean): Said {
  const own = wordsOf(spaced(name))
  if (isColumn && wentInOrOut(own)) return 'moves'
  const all = [says(own, name, isColumn), ...(title === undefined ? [] : [says(wordsOf(title), title, isColumn)])]
  return (['added up', 'moves', 'stands'] as const).find((one) => all.includes(one)) ?? 'nothing'
}

/** A day without a time of day. Several readings of one day are another thing. */
const isDate = (field: ObjectField | undefined): boolean => field?.type === 'string' && field.format === 'date'
const isMoment = (field: ObjectField | undefined): boolean => field?.type === 'string' && field.format === 'date-time'
/** The name of a day for which a whole table was written down, where the key does not say so. */
const OF_ALL = /\b(?:snapshot|as of|stichtag|month end|monatsende|period end|year end|balance date|stock date|inventory date|monthend|fin de mois|fin de mes|fine mese|fim do mes)\b|基準日|月末|기준일|월말|截至/
const isOfAll = (name: string, { title }: ObjectField): boolean => [spaced(name), title ?? ''].some((text) => OF_ALL.test(text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()) || OF_ALL.test(text))

/** The number of a place is no amount, also in a table about the stock. */
const NAMES_SOMETHING = /(?:^|\s)(?:id|no|nr|num|number|nummer|code|key|line|position|pos|year|month|week|jahr|monat|woche)$/i

/** Null: every other table, one whose rows hold from a day until another one, and one that has no amount of this kind. */
export function standingOf(table: Table): Standing | null {
  const { key, fields, name, title } = table
  // what several systems say of one thing has no day in its key
  if (table.thing || key.some((one) => isMoment(fields[one])) || historyOf(table)) return null
  const inKey = key.filter((one) => isDate(fields[one]))
  const named = inKey.length > 0 ? [] : Object.keys(fields).filter((one) => isDate(fields[one]) && isOfAll(one, fields[one]!))
  const [day, ...more] = inKey.length > 0 ? inKey : named
  if (day === undefined || more.length > 0) return null
  const ofTable = saysOf(name, title, false)
  const amounts = Object.entries(fields).flatMap(([own, field]) => {
    if (key.includes(own) || !(field.type === 'integer' || (field.type === 'string' && field.format === 'decimal')) || !rightsOf(field).includes('add_up')) return []
    const said = saysOf(own, field.title, true)
    return said === 'stands' || said === 'added up' || (said === 'nothing' && ofTable === 'stands' && !NAMES_SOMETHING.test(spaced(own))) ? [own] : []
  })
  return amounts.length === 0 ? null : { day, of: inKey.length > 0 ? key.filter((one) => one !== day) : [], amounts }
}

/** What a model is told of such a table before it writes a query. */
export function sayStanding(table: AskableTable): string {
  const standing = standingOf(table)
  if (!standing) return ''
  const { day, amounts } = standing
  return ` Each row says how it stood on one ${day}, so nobody adds ${amounts.slice(0, MOST_SAID).join(', ')} up over several of them. A sum takes the last ${day} of the time that you ask for by itself, and the last one of each month with GROUP BY date_trunc('month', ${day}). So for how it is now name no time. For the average over the days write sum(${amounts[0]!}) / count(DISTINCT ${day}).`
}
const MOST_SAID = 4

/** The condition on a row: its day is the last one among those for which the third one holds, of each of the times that the second one names. */
export const ON_LAST_DAY = 'on_last_day'
/** With this begins the note of an answer that took the last day. */
export const LAST_DAY = 'Each row of'
const SPOT = { from: 0, to: 0 }
const onLastDay = (path: string, parts: readonly string[], when: Expr): Expr =>
  ({ kind: 'call', name: ON_LAST_DAY, args: [refTo(path), { kind: 'literal', type: 'text', value: parts.join(' '), ...SPOT }, when], ...SPOT })
const refTo = (path: string): Expr => ({ kind: 'reference', reference: { root: 'row', path: [path] }, ...SPOT })

interface Used { table: AskableTable; standing: Standing; as: string; isOptional: boolean; path: string; amounts: ReadonlySet<string> }
type Call = Extract<Expr, { kind: 'call' }>
const OVER_ROWS: ReadonlySet<string> = new Set(['sum', 'average', 'min', 'max', 'count', 'count_different'])
const isOnly = (expr: Expr, path: string): boolean => { const all = columnsIn(expr); return all.length === 1 && all[0] === path }
const partsOnly = (expr: Expr | null | undefined, path: string): Expr[] => (expr ? allOf(expr).filter((one) => isOnly(one, path)) : [])
const bare = (expr: unknown): string => JSON.stringify(expr, (key, value: unknown) => (key === 'from' || key === 'to' ? undefined : value))

/** These conditions leave one day alone. */
function isOfOneDay(conditions: readonly Expr[], path: string): boolean {
  let [first, last] = [-Infinity, Infinity]
  for (const one of conditions) {
    if (one.kind !== 'compare' || one.op === '!=') continue
    const isLeft = columnOf(one.left) === path
    const [column, day] = isLeft ? [one.left, one.right] : [one.right, one.left]
    if (columnOf(column) !== path || day.kind !== 'literal' || day.type !== 'date') continue
    const at = parseDay(String(day.value))!
    const op = isLeft ? one.op : ({ '==': '==', '<': '>', '<=': '>=', '>': '<', '>=': '<=' } as const)[one.op]
    if (op === '==' || op === '>=' || op === '>') first = Math.max(first, op === '>' ? at + 1 : at)
    if (op === '==' || op === '<=' || op === '<') last = Math.min(last, op === '<' ? at - 1 : at)
  }
  return first === last
}

/**
 * Each function of a formula, and whether it is added up over the days on purpose: what is divided by the number of the days, or by that of the rows, is an average of them.
 * Divided by 100 or 1000 it is in another unit.
 */
function withFunctions(expr: Expr, to: (one: Call, isAveraged: boolean) => Expr, isAveraged = false): Expr {
  switch (expr.kind) {
    case 'call': return OVER_ROWS.has(expr.name) ? to(expr, isAveraged) : { ...expr, args: expr.args.map((one) => withFunctions(one, to, isAveraged)) }
    case 'not': case 'minus': return { ...expr, of: withFunctions(expr.of, to, isAveraged) }
    case 'logic': case 'compare': return { ...expr, left: withFunctions(expr.left, to, isAveraged), right: withFunctions(expr.right, to, isAveraged) }
    case 'math': return { ...expr, left: withFunctions(expr.left, to, isAveraged || (expr.op === '/' && countsDays(expr.right))), right: withFunctions(expr.right, to, isAveraged) }
    default: return expr
  }
}
const countsDays = (by: Expr): boolean => {
  const parts = [...partsOf(by)]
  if (parts.some((one) => one.kind === 'call' && (one.name === 'count' || one.name === 'count_different'))) return true
  return by.kind === 'literal' && !/^10*(?:\.0*)?$/.test(String(by.value))
}

export interface AtLastDays {
  question: CheckedQuestion
  /** The tables of which the last day was taken. `isOfEach`: the last one of each month, or whatever the lines stand for. */
  said: Array<{ table: AskableTable; path: string; isOfEach: boolean; when: Expr }>
}
/** The same question, where nothing is added up over the days on which it stood there. `averages`: its columns that are one half of an average, which goes over all days. */
export function atLastDays(question: CheckedQuestion, tableAt: (id: string) => AskableTable | undefined, averages: ReadonlySet<number> = new Set()): AtLastDays {
  const usedOf = ({ as, id, isOptional }: CheckedTable): Used[] => {
    const table = tableAt(id)
    const standing = table ? standingOf(table) : null
    return table && standing ? [{ table, standing, as, isOptional, path: `${as}.${standing.day}`, amounts: new Set(standing.amounts.map((one) => `${as}.${one}`)) }] : []
  }
  if (question.across) return { question, said: [] }
  const said: AtLastDays['said'] = []
  let made = question
  for (const used of question.tables.flatMap(usedOf)) made = ofTable(made, used, said, averages)
  if (made.chosen) {
    const chosen = made.chosen.map((choice) => choice.tables.flatMap(usedOf).reduce((one, used) => ofChoice(one, used, made.today, said), choice))
    made = { ...made, chosen }
  }
  return { question: made, said }
}

/** Up to today: what somebody plans for later does not stand there yet. */
const untilToday = (path: string, today: string): Expr => ({ kind: 'compare', op: '<=', left: refTo(path), right: { kind: 'literal', type: 'date', value: today, ...SPOT }, ...SPOT })
const touches = (expr: Expr | null | undefined, amounts: ReadonlySet<string>): boolean => expr != null && columnsIn(expr).some((path) => amounts.has(path))

function ofTable(question: CheckedQuestion, used: Used, said: AtLastDays['said'], averages: ReadonlySet<number>): CheckedQuestion {
  const { path, amounts, standing, as } = used
  const { keys, today } = question
  const isOnDay = (key: CheckedKey): boolean => (key.kind === 'field' || key.kind === 'part') && key.field === path
  // each line is of one day, or shows it
  if (keys.some((key) => isOnDay(key) && (key.kind === 'field' || (key.kind === 'part' && key.part === 'day')))) return question
  const parts = keys.flatMap((key) => (key.kind === 'part' && key.field === path ? [key.part] : []))
  const ofWhere = partsOnly(question.where, path)
  if (isOfOneDay(ofWhere, path)) return question
  const note = (when: Expr): void => { if (!said.some((one) => one.table === used.table)) said.push({ table: used.table, path, isOfEach: parts.length > 0, when }) }
  const lastOf = (own: readonly Expr[]): Expr => onLastDay(path, parts, both([...ofWhere, ...own]) ?? untilToday(path, today))

  const formulas = [
    ...question.columns.flatMap(({ from }, at) => ('formula' in from ? [{ formula: from.formula, isAverage: averages.has(at) }] : [])),
    ...[...question.order.flatMap(({ by }) => ('formula' in by ? [by.formula] : [])), ...(question.having ? [question.having] : [])].map((formula) => ({ formula, isAverage: false })),
  ]
  if (formulas.length === 0) {
    // "which products have run out" is asked of today, and each line that shows no day would stand there once for each of them
    const isShown = keys.some((key) => (key.kind === 'field' ? amounts.has(key.field) : key.kind === 'number' && touches(key.expr, amounts)))
    if (ofWhere.length > 0 || used.isOptional || !(isShown || touches(question.where, amounts))) return question
    const last = lastOf([])
    note(untilToday(path, today))
    return { ...question, where: both([...(question.where ? [question.where] : []), last]) }
  }

  /** Of a count: the rows that it counts are days of the same one, such as the days on which a product had run out. */
  const isOfOne = (when: Expr | undefined): boolean => {
    const fixed = new Set([question.where, when].flatMap((one) => (one ? allOf(one) : [])).flatMap((one) => (one.kind === 'compare' && one.op === '==' ? [columnOf(one.left), columnOf(one.right)] : [])).filter((one) => one !== null))
    return standing.of.every((name) => fixed.has(`${as}.${name}`) || keys.some((key) => key.kind === 'field' && key.field === `${as}.${name}`))
  }
  const lastFor = (one: Call, isAveraged: boolean): Expr | null => {
    if (isAveraged) return null
    const [value, when] = one.name === 'count' ? [undefined, one.args[0]] : one.args
    const isMeant = one.name === 'sum' ? touches(value, amounts)
      : one.name === 'count' || one.name === 'count_different' ? columnOf(value ?? one) !== path && (touches(when, amounts) || touches(question.where, amounts)) && !(one.name === 'count' && isOfOne(when))
      : false
    const own = partsOnly(when, path)
    return !isMeant || isOfOneDay([...ofWhere, ...own], path) ? null : lastOf(own)
  }
  const found: Array<Expr | null> = []
  for (const { formula, isAverage } of formulas) withFunctions(formula, (one, isAveraged) => { found.push(lastFor(one, isAveraged)); return one }, isAverage)
  const wanted = found.filter((one) => one !== null)
  const [last] = wanted
  if (!last) return question
  // "this month" and "last month" as texts of a CASE: each of them has a last day of its own, and only the text says which one
  if (keys.some((key) => key.kind === 'choice' && key.cases.some(({ when }) => columnsIn(when).includes(path)))) {
    throw new QueryError('not_allowed', `${used.table.name} says how it stood on each ${standing.day}, and these times are made with CASE, so nobody knows the last day of each. Take a column for each of them: sum(${standing.amounts[0]!}) FILTER (WHERE during('…')).`, 0, 0)
  }
  note((last as Call).args[2]!)
  // what holds for every function is a condition of the rows, so that an index can help and no other day is read
  if (!used.isOptional && wanted.length === found.length && wanted.every((one) => bare(one) === bare(last))) {
    return { ...question, where: both([...(question.where ? [question.where] : []), last]), columns: question.columns.map((column) => withMark(column, parts.length > 0)) }
  }
  const inPlace = (formula: Expr, isAverage = false): Expr => withFunctions(formula, (one, isAveraged) => {
    const own = lastFor(one, isAveraged)
    if (own === null) return one
    const values = one.name === 'count' ? [] : one.args.slice(0, 1)
    const when = one.args[values.length]
    return { ...one, args: [...values, both([...(when ? [when] : []), own])!] }
  }, isAverage)
  return {
    ...question, having: question.having && inPlace(question.having),
    columns: question.columns.map((column, at) => { if (!('formula' in column.from)) return column; const formula = inPlace(column.from.formula, averages.has(at)); return bare(formula) === bare(column.from.formula) ? column : withMark({ ...column, from: { formula } }, parts.length > 0) }),
    order: question.order.map((one) => ('formula' in one.by ? { ...one, by: { formula: inPlace(one.by.formula) } } : one)),
  }
}
const withMark = (column: CheckedColumn, isOfEach: boolean): CheckedColumn => ('formula' in column.from ? { ...column, isLast: isOfEach ? 'of each' : 'of all' } : column)

/** "Customers whose balance is above 1,000": the balance of today, and not that of any day. */
function ofChoice(choice: NonNullable<CheckedQuestion['chosen']>[number], { table, path, amounts }: Used, today: string, said: AtLastDays['said']): NonNullable<CheckedQuestion['chosen']>[number] {
  const conditions = [choice.where, ...choice.tables.map(({ on }) => on?.only ?? null)]
  if (!conditions.some((one) => touches(one, amounts)) || conditions.some((one) => one !== null && columnsIn(one).includes(path))) return choice
  const when = untilToday(path, today)
  if (!said.some((one) => one.table === table)) said.push({ table, path, isOfEach: false, when })
  return { ...choice, where: both([...(choice.where ? [choice.where] : []), onLastDay(path, [], when)]) }
}

/** What an answer says of each of them. */
export const sayLastDay = ({ table, isOfEach }: AtLastDays['said'][number]): string =>
  `${LAST_DAY} "${table.title}" says how it stood on one day, so the days are not added up. ${isOfEach ? 'In each line its last day counts.' : 'The last day that there is counts.'}`

/** Which day it was: what to ask beside the answer, and the note with that day. Not for the last day of each month, which the lines say themselves. */
export function lastDaysToSay(question: CheckedQuestion, tableAt: (id: string) => AskableTable | undefined): Array<{ note: string; asks: CheckedQuestion; withDay: (day: string) => string }> {
  const found = new Map<string, { path: string; id: string; when: Map<string, Expr>; isOfEach: boolean }>()
  const ids = new Map([...question.tables, ...(question.chosen ?? []).flatMap(({ tables }) => tables)].map(({ as, id }) => [as, id]))
  const all = [
    question.where, question.having, ...question.columns.map(({ from }) => ('formula' in from ? from.formula : null)),
    ...(question.chosen ?? []).flatMap(({ where, tables }) => [where, ...tables.map(({ on }) => on?.only ?? null)]),
  ]
  for (const one of all.flatMap((expr) => (expr ? [...partsOf(expr)] : []))) {
    if (one.kind !== 'call' || one.name !== ON_LAST_DAY) continue
    const [day, parts, when] = one.args as [Expr, Extract<Expr, { kind: 'literal' }>, Expr]
    const path = columnOf(day)!
    const at = found.get(path) ?? { path, id: ids.get(path.slice(0, path.indexOf('.')))!, when: new Map<string, Expr>(), isOfEach: false }
    at.when.set(bare(when), when)
    at.isOfEach ||= parts.value !== ''
    found.set(path, at)
  }
  const several = [...found.values()].map(({ id }) => id)
  return [...found.values()].flatMap(({ path, id, when, isOfEach }) => {
    const table = tableAt(id)
    const note = table && sayLastDay({ table, isOfEach: false, path, when: [...when.values()][0]! })
    if (!note || isOfEach || when.size > 1 || several.filter((one) => one === id).length > 1 || !question.notes.includes(note)) return []
    const column: CheckedColumn = { title: 'day', isOwnTitle: false, how: null, kind: 'day', unit: null, digits: null, isPersonal: false, number: null, from: { key: 0 } }
    const asks: CheckedQuestion = {
      tables: [{ as: path.slice(0, path.indexOf('.')), id, isOptional: false, on: null }], where: [...when.values()][0]!, keys: [{ kind: 'part', part: 'day', field: path }], isGrouped: false, columns: [column], having: null,
      order: [{ by: { key: 0 }, isDescending: true }], limit: 1, today: question.today, used: { numbers: [], links: [], periods: [], partly: [] }, notes: [],
    }
    return [{ note, asks, withDay: (day: string) => `${note.slice(0, -1)}: ${day.slice(0, 10)}.` }]
  })
}

/** The same for a number of the map over its own table, as its page and its known answer have it: no table stands in front of a column. `days`: only these, by the day of the number. */
export function numberAtLastDays<T extends { formula: Expr | null; where: Expr | null; knownWhere: Expr | null }>(
  number: T, table: Pick<AskableTable, 'key' | 'fields' | 'title'>, { today, days, known = false }: { today: string; days?: { of: string; from: string; to: string } | undefined; known?: boolean | undefined },
): T {
  if (!number.formula) return number
  const own = { ...table, id: 'own', name: table.title } as unknown as AskableTable
  const inTable = (expr: Expr): Expr => mapColumns(expr, ([name]) => [`t0.${name!}`])
  const bareAgain = (expr: Expr): Expr => mapColumns(expr, ([path]) => [path!.slice(3)])
  const dayOf = (op: '>=' | '<=', day: string): Expr => ({ kind: 'compare', op, left: refTo(`t0.${days!.of}`), right: { kind: 'literal', type: 'date', value: day, ...SPOT }, ...SPOT })
  const conditions = [number.where, known ? number.knownWhere : null].flatMap((one) => (one ? [inTable(one)] : []))
  const column: CheckedColumn = { title: '', isOwnTitle: false, how: null, kind: 'number', unit: null, digits: null, isPersonal: false, number: null, from: { formula: inTable(number.formula) } }
  const { question, said } = atLastDays({
    tables: [{ as: 't0', id: 'own', isOptional: false, on: null }], where: both([...conditions, ...(days ? [dayOf('>=', days.from), dayOf('<=', days.to)] : [])]), keys: [], isGrouped: true, columns: [column], having: null,
    order: [], limit: 1, today, used: { numbers: [], links: [], periods: [], partly: [] }, notes: [],
  }, () => own)
  if (said.length === 0) return number
  const [{ from }] = question.columns as [CheckedColumn]
  return { ...number, formula: 'formula' in from ? bareAgain(from.formula) : number.formula, where: question.where && bareAgain(question.where) }
}
