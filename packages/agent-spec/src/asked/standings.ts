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
import { historyOf, isCalledCopy, isNumberOf } from './histories.ts'
import { type KeptPeriods, orderAt, orderOf, periodsIn } from './kept-periods.ts'
import { QueryError } from './problem.ts'
import { both } from './rows.ts'
import { spaced, wordsOf } from './words.ts'

type Table = Pick<AskableTable, 'key' | 'fields' | 'name' | 'title'> & Partial<Pick<AskableTable, 'thing'>>
/**
 * `times`: the columns that say when it stood so: a day, a year and its month, or the time of a reading. `of`: what has one row at each time, as far as the key says it. `amounts`: what nobody adds up
 * over the times.
 */
export interface Standing {
  each: 'day' | 'period' | 'reading'
  times: string[]
  of: string[]
  amounts: string[]
  periods?: KeptPeriods
  /** Each row is a copy of one thing, such as an order, so that counting them counts the order again and again too. `amounts` can be empty then. */
  isCopy?: true
}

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
  turnover volume traded trades posted posting postings invoiced billed charged collected refunded settled produced production purchases written debit debits credit credits cost costs hours minutes duration time visits visitors calls clicks views tickets answered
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

/** A table of what somebody or something read at a time. What one reading says can be how it stood, or what came in since the last one. */
const READS = setOf(`
  reading readings measurement measurements telemetry sensor sensors messung messungen messwert messwerte ablesung ablesungen zahlerstand zahlerstande zaehlerstand zaehlerstaende
  releve releves mesure mesures lectura lecturas medicion mediciones leitura leituras medicao medicoes lettura letture misura misure misurazione misurazioni`)
const READS_IN = /測定|計測|検針|측정|검침|测量|读数|抄表/
/** What is read there is how much is in it. */
const HOLDS = setOf(`
  tank tanks silo silos cistern cisterns reservoir reservoirs battery batteries akku akkus batterie batterien behalter behaelter citerne citernes reservoirs cuve cuves tanque tanques cisterna cisternas
  bateria baterias serbatoio serbatoi cisterne`)
const HOLDS_IN = /タンク|電池|バッテリー|탱크|배터리|储罐|油罐|水箱|电池/
const ofEither = (name: string, title: string | undefined, words: ReadonlySet<string>, dense: RegExp): boolean => [spaced(name), title ?? ''].some((text) => wordsOf(text).some((word) => words.has(word)) || dense.test(text))

type Said = 'added up' | 'stands' | 'moves' | 'of a day' | 'nothing'
function says(words: readonly string[], text: string, isColumn: boolean): Said {
  const has = (one: ReadonlySet<string>, within?: RegExp, dense?: RegExp): boolean => words.some((word) => one.has(word) || within?.test(word)) || dense?.test(text) === true
  if (isColumn && has(ADDED_UP, undefined, DENSE.added)) return 'added up'
  if (has(MOVES, MOVES_WITHIN, DENSE.moves) || has(RATIOS)) return 'moves'
  const isPair = PAIRS.some(([one, other]) => words.some((word, at) => word === one && words[at + 1] === other))
  if (isPair || has(STANDS, STANDS_AT_END, DENSE.stands) || has(STANDS, STANDS_AT_BEGIN) || (isColumn && has(STANDS_IN_COLUMN))) return 'stands'
  return has(OF_A_DAY, OF_A_DAY_WITHIN, DENSE.ofADay) ? 'of a day' : 'nothing'
}
const IN_OUT = new Set(['in', 'out'])
/** "qty_in" came in. "Pieces in stock" and "Value in EUR" did not. */
const wentInOrOut = (words: readonly string[]): boolean => words.length > 1 && (IN_OUT.has(words.at(-1)!) || IN_OUT.has(words[0]!)) && !(words[0] === 'in' && words[1] === 'stock')
function saysOf(name: string, title: string | undefined, isColumn: boolean): Said {
  const own = wordsOf(spaced(name))
  if (isColumn && wentInOrOut(own)) return 'moves'
  const all = [says(own, name, isColumn), ...(title === undefined ? [] : [says(wordsOf(title), title, isColumn)])]
  return (['added up', 'moves', 'of a day', 'stands'] as const).find((one) => all.includes(one)) ?? 'nothing'
}

/** A day without a time of day. Several readings of one day are another thing. */
const isDate = (field: ObjectField | undefined): boolean => field?.type === 'string' && field.format === 'date'
const isMoment = (field: ObjectField | undefined): boolean => field?.type === 'string' && field.format === 'date-time'
/** The name of a day for which a whole table was written down, where the key does not say so. */
const OF_ALL = /\b(?:snapshot|as of|stichtag|month end|monatsende|period end|year end|balance date|stock date|inventory date|monthend|fin de mois|fin de mes|fine mese|fim do mes)\b|基準日|月末|기준일|월말|截至/
const isOfAll = (name: string, { title }: ObjectField): boolean => [spaced(name), title ?? ''].some((text) => OF_ALL.test(text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()) || OF_ALL.test(text))

/** The number of a place is no amount, also in a table about the stock. */
const NAMES_SOMETHING = /(?:^|\s)(?:id|no|nr|num|number|nummer|code|key|line|position|pos|year|month|week|jahr|monat|woche)$/i

const isAmount = (field: ObjectField): boolean => (field.type === 'integer' || (field.type === 'string' && field.format === 'decimal')) && rightsOf(field).includes('add_up')
/** Null: every other table, one whose rows hold from a day until another one, and one that has no amount of this kind. */
export function standingOf(table: Table): Standing | null {
  const { key, fields, name, title } = table
  // what several systems say of one thing has no time in its key
  if (table.thing || historyOf(table)) return null
  const time = timeOf(table)
  if (!time) return null
  const ofTable = saysOf(name, title, false)
  const isOfHolder = ofEither(name, title, READS, READS_IN) && ofEither(name, title, HOLDS, HOLDS_IN)
  const of = key.some((one) => time.times.includes(one)) ? key.filter((one) => !time.times.includes(one)) : []
  const isCopy = [[name, title] as const, ...time.times.map((one) => [one, fields[one]!.title] as const)].some(([own, other]) => isCalledCopy(own, other)) && of.some((one) => isNumberOf(one, name) || isNumberOf(one, title))
  const amounts = Object.entries(fields).flatMap(([own, field]) => {
    if (key.includes(own) || time.times.includes(own) || !isAmount(field)) return []
    const said = saysOf(own, field.title, true)
    // the readings of a table "inventory" can be what came in each time, so there the amount has to say it itself
    return said === 'stands' || said === 'added up' || (isCopy && said === 'of a day') || (said === 'nothing' && (isCopy || isOfHolder || (ofTable === 'stands' && time.each !== 'reading')) && !NAMES_SOMETHING.test(spaced(own))) ? [own] : []
  })
  return amounts.length === 0 && !isCopy ? null : { ...time, of, amounts, ...(isCopy && { isCopy }) }
}
function timeOf({ key, fields }: Table): Pick<Standing, 'each' | 'times' | 'periods'> | null {
  const moments = key.filter((one) => isMoment(fields[one]))
  const days = key.filter((one) => isDate(fields[one]))
  if (moments.length > 0) return moments.length === 1 && days.length === 0 ? { each: 'reading', times: moments } : null
  const named = days.length > 0 ? days : Object.keys(fields).filter((one) => isDate(fields[one]) && isOfAll(one, fields[one]!))
  if (named.length > 0) return named.length === 1 ? { each: 'day', times: named } : null
  const periods = periodsIn(key.length > 0 ? key : Object.keys(fields), fields)
  return periods && { each: 'period', times: periods.names, periods }
}

/** What a model is told of such a table before it writes a query. */
export function sayStanding(table: AskableTable): string {
  const standing = standingOf(table)
  if (!standing) return ''
  const { each, times, amounts, of, isCopy } = standing
  const [time, named] = [times.join(', '), amounts.slice(0, MOST_SAID).join(', ')]
  if (isCopy) {
    const begins = ` Each row is a copy of one ${of.join(', ')} ${IN_TIME[each]} (${time}), so each of them stands there again and again.`
    return mayFind(standing) ? `${begins} A count, a sum and a list take the last ${times.at(-1)} by themselves when you name no time. So for how it is now name none. For a line for each write GROUP BY ${time}.` : `${begins} ${howToName(table.name, standing)}`
  }
  const begins = ` Each row says how it stood ${IN_TIME[each]} (${time}), so nobody adds ${named} up over several of them.`
  if (each === 'day') return ` Each row says how it stood on one ${time}, so nobody adds ${named} up over several of them. A sum takes the last ${time} of the time that you ask for by itself, and the last one of each month with GROUP BY date_trunc('month', ${time}). So for how it is now name no time. For the average over the days write sum(${amounts[0]!}) / count(DISTINCT ${time}).`
  return mayFind(standing)
    ? `${begins} A sum takes the last one by itself: of the rows that WHERE leaves, and of each ${times[0]!} with GROUP BY ${times[0]!}. So for how it is now name no time. For a line for each write GROUP BY ${time}.`
    : `${begins} ${howToName(table.name, standing)}`
}
const MOST_SAID = 4
const IN_TIME: Readonly<Record<Standing['each'], string>> = { day: 'on one day', period: 'in one period', reading: 'at the time of one reading' }

/** The program finds the last one by itself: a day, and a year and a month that are numbers. */
export const mayFind = ({ each, periods }: Pick<Standing, 'each' | 'periods'>): boolean => each === 'day' || periods?.isInOrder === true
/** How somebody asks for one of them, where no program finds the last one. */
/** What somebody would write for how much there is. */
const sumIn = ({ amounts: [first] }: Pick<Standing, 'amounts'>): string => (first === undefined ? 'count(*)' : `sum(${first})`)
function howToName(name: string, { each, times, of, amounts, isCopy }: Standing): string {
  const [time, amount, all] = [times.join(', '), amounts[0] ?? of[0]!, sumIn({ amounts })]
  if (each !== 'reading') return `Name one, as in WHERE ${times.map((one) => `${one} = …`).join(' AND ')}, or make a line for each with GROUP BY ${time}. The newest one is the first of these lines with ORDER BY ${times.map((one) => `${one} DESC`).join(', ')} LIMIT 1.`
  if (of.length === 0) return `The newest one is SELECT ${time}, ${amount} FROM ${name} ORDER BY ${time} DESC LIMIT 1, and average, min and max go over all of them.`
  const own = of.join(', ')
  return `Take the newest ${isCopy ? 'copy' : 'reading'} of each: SELECT ${all}${amounts.length === 0 ? '' : ` AS ${amount}`} FROM (SELECT ${own}, ${time}${amounts.length === 0 ? '' : `, ${amount}`}, rank() OVER (PARTITION BY ${own} ORDER BY ${time} DESC) AS place FROM ${name}) AS newest WHERE place = 1. Average, min and max go over all of them.`
}
/** Nobody knows which one is the last, and the sum would count the same again and again. */
export class NoLastTime extends QueryError {
  constructor(message: string) { super('not_allowed', message, 0, 0) }
}

/** The condition on a row: its day is the last one among those for which the third one holds, of each of the times that the second one names. */
export const ON_LAST_DAY = 'on_last_day'
/** The same for a year and a month: the number that grows with the time, which rows, and the columns of which each has a last one of its own. */
export const ON_LAST_PERIOD = 'on_last_period'
/** With this begins the note of an answer that took the last one. */
export const LAST_DAY = 'Each row of'
const SPOT = { from: 0, to: 0 }
const refTo = (path: string): Expr => ({ kind: 'reference', reference: { root: 'row', path: [path] }, ...SPOT })
const callOf = (name: string, args: Expr[]): Expr => ({ kind: 'call', name, args, ...SPOT })

interface Used { table: AskableTable; standing: Standing; as: string; isOptional: boolean; paths: readonly string[]; amounts: ReadonlySet<string> }
type Call = Extract<Expr, { kind: 'call' }>
const OVER_ROWS: ReadonlySet<string> = new Set(['sum', 'average', 'min', 'max', 'count', 'count_different', 'percentile'])
const isOnly = (expr: Expr, paths: readonly string[]): boolean => { const all = columnsIn(expr); return all.length > 0 && all.every((one) => paths.includes(one)) }
const partsOnly = (expr: Expr | null | undefined, paths: readonly string[]): Expr[] => (expr ? allOf(expr).filter((one) => isOnly(one, paths)) : [])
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

/** These leave one month, or one reading. */
const isOfOneTime = (conditions: readonly Expr[], { standing, paths }: Pick<Used, 'standing' | 'paths'>): boolean => standing.each === 'day'
  ? isOfOneDay(conditions, paths[0]!)
  : paths.every((path) => conditions.some((one) => one.kind === 'compare' && one.op === '==' && [[one.left, one.right], [one.right, one.left]].some(([column, value]) => columnOf(column!) === path && value!.kind === 'literal')))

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
  said: Array<{ table: AskableTable; standing: Standing; isOfEach: boolean }>
}
const usedOf = ({ as, id, isOptional }: CheckedTable, tableAt: (id: string) => AskableTable | undefined): Used[] => {
  const table = tableAt(id)
  const standing = table ? standingOf(table) : null
  return table && standing ? [{ table, standing, as, isOptional, paths: standing.times.map((one) => `${as}.${one}`), amounts: new Set(standing.amounts.map((one) => `${as}.${one}`)) }] : []
}
/** The same question, where nothing is added up over the days on which it stood there. `averages`: its columns that are one half of an average, which goes over all days. */
export function atLastDays(question: CheckedQuestion, tableAt: (id: string) => AskableTable | undefined, averages: ReadonlySet<number> = new Set()): AtLastDays {
  if (question.across) return { question, said: [] }
  const said: AtLastDays['said'] = []
  let made = question
  for (const used of question.tables.flatMap((one) => usedOf(one, tableAt))) made = ofTable(made, used, said, averages)
  if (made.chosen) {
    const chosen = made.chosen.map((choice) => choice.tables.flatMap((one) => usedOf(one, tableAt)).reduce((one, used) => ofChoice(one, used, made.today, said), choice))
    made = { ...made, chosen }
  }
  return { question: made, said }
}

/** `times`: the columns of the lines that say of which time each of them is. Null: one that says it is not among them. */
export interface StandsInLines { times: number[] | null; isNewest(order: ReadonlyArray<{ at: number; isDescending: boolean }>): boolean; says: string }
/**
 * For each column of its lines what a sum over them has to know. A line for each day says how it stood on that day, and the sum of these lines counts the same pallet once more for each of them, whoever
 * adds them up. Undefined: the lines are of one time, or the amount came in on its day.
 */
export function standsInLines(question: CheckedQuestion, tableAt: (id: string) => AskableTable | undefined): Array<StandsInLines | undefined> {
  const all = question.columns.map((): StandsInLines | undefined => undefined)
  if (question.across) return all
  const keyAt = ({ from }: CheckedColumn): CheckedKey | null => ('key' in from ? question.keys[from.key]! : null)
  const ofKey = (key: CheckedKey): string[] => (key.kind === 'number' ? columnsIn(key.expr) : key.kind === 'choice' ? key.cases.flatMap(({ when }) => columnsIn(when)) : key.kind === 'level' ? key.fields : 'field' in key ? [key.field] : [])
  for (const used of question.tables.flatMap((one) => usedOf(one, tableAt))) {
    const { table, standing, paths, amounts } = used
    const isOfTime = (key: CheckedKey): boolean => ofKey(key).some((path) => paths.includes(path))
    if (isOfOneTime(partsOnly(question.where, paths), used)) continue
    const ofTime = question.keys.filter(isOfTime)
    // without a time beside it each group has taken its last day already, and so has a list that shows none
    const isOnLast = question.where !== null && [...partsOf(question.where)].some((one) => one.kind === 'call' && (one.name === ON_LAST_DAY || one.name === ON_LAST_PERIOD) && columnsIn(one.args[0]!)[0] === paths[0])
    if (ofTime.length === 0 && (question.isGrouped || isOnLast)) continue
    const shown = question.columns.flatMap((column, at) => { const key = keyAt(column); return key && isOfTime(key) ? [{ at, key }] : [] })
    const isSaid = question.isGrouped ? ofTime.every((key) => shown.some((one) => one.key === key)) : paths.every((path) => shown.some(({ key }) => ofKey(key).includes(path)))
    const times = isSaid ? shown.map(({ at }) => at) : null
    const time = standing.times.join(', ')
    const says = `Each line says how ${table.name} stood ${IN_TIME[standing.each]} (${time}), and a sum over these lines counts the same again and again. ${mayFind(standing)
      ? `For how it stands leave ${time} out: ${standing.isCopy ? 'a count and a sum take the last one by themselves' : `${sumIn(standing)} takes the last one by itself`}. For the average of the lines write avg() around them.` : howToName(table.name, standing)}`
    question.columns.forEach((column, at) => {
      const key = keyAt(column)
      let stands = key !== null && !isOfTime(key) && ofKey(key).some((path) => amounts.has(path))
      if ('formula' in column.from) withFunctions(column.from.formula, (one, isAveraged) => { stands ||= !isAveraged && ((one.name === 'sum' && touches(one.args[0], amounts)) || (one.name === 'count' && standing.isCopy === true && !used.isOptional)); return one })
      if (stands) all[at] = { times, says, isNewest: (order) => times !== null && times.every((time) => order.some((one) => one.at === time && one.isDescending)) }
    })
  }
  return all
}

/** With this begins the note of an answer that added up all readings. */
export const EVERY_READING = 'Every reading of'
/**
 * The readings of a meter for each quarter of an hour are added up, and those of a level are not. Where no name says which one it is, the sum stays as it is written, and the answer says what was added up.
 * A title such as "Litres used" says it, and nothing more is said then.
 */
export function everyReading({ across, tables, where, columns, having }: CheckedQuestion, all: readonly AskableTable[]): string[] {
  if (across) return []
  return tables.flatMap(({ as, id }) => {
    const table = all.find((one) => one.id === id)
    const time = table && ofEither(table.name, table.title, READS, READS_IN) ? timeOf(table) : null
    if (!table || time?.each !== 'reading') return []
    const path = `${as}.${time.times[0]!}`
    const known = new Set(standingOf(table)?.amounts)
    const open = new Map(Object.entries(table.fields).filter(([name, field]) => !table.key.includes(name) && !known.has(name) && isAmount(field) && saysOf(name, field.title, true) === 'nothing' && !NAMES_SOMETHING.test(spaced(name))).map(([name]) => [`${as}.${name}`, name]))
    const standing: Standing = { ...time, of: table.key.filter((one) => one !== time.times[0]), amounts: [] }
    if (isOfOneTime(partsOnly(where, [path]), { standing, paths: [path] })) return []
    const added = new Set<string>()
    for (const formula of [...columns.flatMap(({ from }) => ('formula' in from ? [from.formula] : [])), ...(having ? [having] : [])]) {
      withFunctions(formula, (one, isAveraged) => { if (one.name === 'sum' && !isAveraged) for (const own of columnsIn(one.args[0]!)) if (open.has(own)) added.add(open.get(own)!); return one })
    }
    const [amount] = added
    if (amount === undefined) return []
    return [`${EVERY_READING} "${table.title}" counts here, and "${table.fields[amount]!.title ?? amount}" is added up over all of them. That is right when a reading says what came in since the one before, and wrong when it says how it stood. ${howToName(table.name, { ...standing, amounts: [amount] })}`]
  })
}

/** Up to today: what somebody plans for later does not stand there yet. Of a period whose year can begin in July nobody knows whether it lies ahead. */
function untilToday({ standing, paths }: Used, today: string): Expr {
  const until = standing.periods ? orderAt(standing.periods, today) : { kind: 'literal' as const, type: 'date' as const, value: today, ...SPOT }
  return until ? { kind: 'compare', op: '<=', left: timeIn(paths), right: until, ...SPOT } : { kind: 'not', of: callOf('is_missing', [refTo(paths[0]!)]), ...SPOT }
}
const timeIn = (paths: readonly string[]): Expr => orderOf(paths.map(refTo))
/** `parts`: of a day the times that have a last one each, such as "month", and of a period those of its columns. */
const onLast = ({ standing, paths }: Used, parts: readonly string[], when: Expr): Expr => standing.each === 'day'
  ? callOf(ON_LAST_DAY, [refTo(paths[0]!), { kind: 'literal', type: 'text', value: parts.join(' '), ...SPOT }, when])
  : callOf(ON_LAST_PERIOD, [timeIn(paths), when, ...parts.map(refTo)])
const touches = (expr: Expr | null | undefined, amounts: ReadonlySet<string>): boolean => expr != null && columnsIn(expr).some((path) => amounts.has(path))

function ofTable(question: CheckedQuestion, used: Used, said: AtLastDays['said'], averages: ReadonlySet<number>): CheckedQuestion {
  const { paths, amounts, standing, as } = used
  const { keys, today } = question
  const shown = new Set(keys.flatMap((key) => (key.kind === 'field' || (key.kind === 'part' && key.part === 'day') ? [key.field] : key.kind === 'number' ? columnsIn(key.expr) : [])))
  // each line is of one time, or shows it. GROUP BY a time of day makes a line for each day, and a day has many readings
  if (standing.each === 'day' ? keys.some((key) => (key.kind === 'field' || (key.kind === 'part' && key.part === 'day')) && key.field === paths[0]) : (standing.each === 'period' || !question.isGrouped) && paths.every((path) => shown.has(path))) return question
  const parts = standing.each === 'day' ? keys.flatMap((key) => (key.kind === 'part' && key.field === paths[0] ? [key.part] : [])) : paths.filter((path) => shown.has(path))
  const ofWhere = partsOnly(question.where, paths)
  if (isOfOneTime(ofWhere, used)) return question
  const mayLook = mayFind(standing)
  const note = (): void => { if (!said.some((one) => one.table === used.table)) said.push({ table: used.table, standing, isOfEach: parts.length > 0 }) }
  const lastOf = (own: readonly Expr[]): Expr => onLast(used, parts, both([...ofWhere, ...own]) ?? untilToday(used, today))

  const formulas = [
    ...question.columns.flatMap(({ from }, at) => ('formula' in from ? [{ formula: from.formula, isAverage: averages.has(at) }] : [])),
    ...[...question.order.flatMap(({ by }) => ('formula' in by ? [by.formula] : [])), ...(question.having ? [question.having] : [])].map((formula) => ({ formula, isAverage: false })),
  ]
  if (formulas.length === 0) {
    // "which products have run out" is asked of today, and each line that shows no day would stand there once for each of them
    const isShown = keys.some((key) => (key.kind === 'field' ? amounts.has(key.field) : key.kind === 'number' && touches(key.expr, amounts)))
    if (!mayLook || ofWhere.length > 0 || used.isOptional || !(standing.isCopy || isShown || touches(question.where, amounts))) return question
    const last = lastOf([])
    note()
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
    // whoever names no time asks for the things as they are now, and so do an average and the highest of them
    const isOfNow = standing.isCopy === true && !used.isOptional && parts.length === 0 && ofWhere.length === 0 && partsOnly(when, paths).length === 0 && !isOfOne(when)
    const isMeant = isOfNow && !(value && isOnly(value, paths)) ? true : one.name === 'sum' ? touches(value, amounts)
      : one.name === 'count' && standing.isCopy && !used.isOptional ? !isOfOne(when)
      : one.name === 'count' || one.name === 'count_different' ? !paths.includes(columnOf(value ?? one) ?? '') && mayLook && (touches(when, amounts) || touches(question.where, amounts)) && !(one.name === 'count' && isOfOne(when))
      : false
    const own = partsOnly(when, paths)
    if (!isMeant || isOfOneTime([...ofWhere, ...own], used)) return null
    if (!mayLook) throw new NoLastTime(`${used.table.name} says how it stood ${IN_TIME[standing.each]} (${standing.times.join(', ')}), and a sum over several of them counts the same again and again. ${howToName(used.table.name, standing)}`)
    return lastOf(own)
  }
  const found: Array<Expr | null> = []
  for (const { formula, isAverage } of formulas) withFunctions(formula, (one, isAveraged) => { found.push(lastFor(one, isAveraged)); return one }, isAverage)
  const wanted = found.filter((one) => one !== null)
  const [last] = wanted
  if (!last) return question
  // "this month" and "last month" as texts of a CASE: each of them has a last day of its own, and only the text says which one
  if (keys.some((key) => key.kind === 'choice' && key.cases.some(({ when }) => columnsIn(when).some((one) => paths.includes(one))))) {
    throw new NoLastTime(`${used.table.name} says how it stood ${IN_TIME[standing.each]} (${standing.times.join(', ')}), and these times are made with CASE, so nobody knows the last one of each. Take a column for each of them: ${sumIn(standing)} FILTER (WHERE ${standing.each === 'day' ? "during('…')" : standing.times.map((one) => `${one} = …`).join(' AND ')}).`)
  }
  note()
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
function ofChoice(choice: NonNullable<CheckedQuestion['chosen']>[number], used: Used, today: string, said: AtLastDays['said']): NonNullable<CheckedQuestion['chosen']>[number] {
  const { table, standing, paths, amounts } = used
  const conditions = [choice.where, ...choice.tables.map(({ on }) => on?.only ?? null)]
  if (!mayFind(standing) || !(standing.isCopy || conditions.some((one) => touches(one, amounts))) || conditions.some((one) => one !== null && columnsIn(one).some((path) => paths.includes(path)))) return choice
  if (!said.some((one) => one.table === table)) said.push({ table, standing, isOfEach: false })
  return { ...choice, where: both([...(choice.where ? [choice.where] : []), onLast(used, [], untilToday(used, today))]) }
}

/** What an answer says of each of them. */
export function sayLastDay({ table, standing: { each }, isOfEach }: AtLastDays['said'][number]): string {
  const [time, inOne] = each === 'day' ? ['day', 'on one day'] : ['period', 'in one period']
  return `${LAST_DAY} "${table.title}" says how it stood ${inOne}, so the ${time}s are not added up. ${isOfEach ? `In each line its last ${time} counts.` : `The last ${time} that there is counts.`}`
}

/** What to ask beside the answer to know which one it was, and the note with it. `withTime`: the cells of its one line. */
export interface LastTimeToSay { note: string; asks: CheckedQuestion; withTime: (cells: ReadonlyArray<string | null>) => string }
/** Not for the last day of each month, which the lines say themselves. */
export function lastDaysToSay(question: CheckedQuestion, tableAt: (id: string) => AskableTable | undefined): LastTimeToSay[] {
  const found = new Map<string, { as: string; id: string; when: Map<string, Expr>; isOfEach: boolean }>()
  const ids = new Map([...question.tables, ...(question.chosen ?? []).flatMap(({ tables }) => tables)].map(({ as, id }) => [as, id]))
  const all = [
    question.where, question.having, ...question.columns.map(({ from }) => ('formula' in from ? from.formula : null)),
    ...(question.chosen ?? []).flatMap(({ where, tables }) => [where, ...tables.map(({ on }) => on?.only ?? null)]),
  ]
  for (const one of all.flatMap((expr) => (expr ? [...partsOf(expr)] : []))) {
    if (one.kind !== 'call' || (one.name !== ON_LAST_DAY && one.name !== ON_LAST_PERIOD)) continue
    const isDay = one.name === ON_LAST_DAY
    const [time, second, third] = one.args as [Expr, Expr, Expr?]
    const when = isDay ? third! : second
    const as = columnsIn(time)[0]!.split('.')[0]!
    const at = found.get(as) ?? { as, id: ids.get(as)!, when: new Map<string, Expr>(), isOfEach: false }
    at.when.set(bare(when), when)
    at.isOfEach ||= isDay ? (second as Extract<Expr, { kind: 'literal' }>).value !== '' : third !== undefined
    found.set(as, at)
  }
  const several = [...found.values()].map(({ id }) => id)
  return [...found.values()].flatMap(({ as, id, when, isOfEach }) => {
    const table = tableAt(id)
    const standing = table && standingOf(table)
    if (!standing || isOfEach || when.size > 1 || several.filter((one) => one === id).length > 1) return []
    const note = sayLastDay({ table, standing, isOfEach: false })
    if (!question.notes.includes(note)) return []
    const isDay = standing.each === 'day'
    const column = (key: number): CheckedColumn => ({ title: standing.times[key]!, isOwnTitle: false, how: null, kind: isDay ? 'day' : 'whole', unit: null, digits: null, isPersonal: false, number: null, from: { key } })
    const asks: CheckedQuestion = {
      tables: [{ as, id, isOptional: false, on: null }], where: [...when.values()][0]!, isGrouped: false, having: null, limit: 1, today: question.today, used: { numbers: [], links: [], periods: [], partly: [] }, notes: [],
      keys: standing.times.map((time): CheckedKey => (isDay ? { kind: 'part', part: 'day', field: `${as}.${time}` } : { kind: 'field', field: `${as}.${time}` })), columns: standing.times.map((_, at) => column(at)),
      order: standing.times.map((_, at) => ({ by: { key: at }, isDescending: true })),
    }
    const titled = (time: string, value: string): string => `${table.fields[time]!.title ?? spaced(time)} ${value}`
    const inWords = (cells: readonly string[]): string => (isDay ? cells[0]!.slice(0, 10) : standing.times.map((time, at) => titled(time, cells[at]!)).join(', '))
    return [{ note, asks, withTime: (cells) => { const there = cells.filter((one) => one !== null); return there.length < standing.times.length ? note : `${note.slice(0, -1)}: ${inWords(there)}.` } }]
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
