/**
 * A credit note is kept as 102.00 with "credit_note" beside it, money that went back as "refund", a booking on the other side of an account as 500.00 with "H", and what left the warehouse as 12 with "out".
 * `sum(amount)` adds all of it up, and the number looks right. The map may say of a code that it is taken off (looks-past.ts, forgotten-codes.ts), and a short code that nobody has explained is named
 * (unexplained.ts). A word that says it by itself was not. So the source is asked whether such rows have a minus of their own. When they have none, the answer says so, and the model that asks hears it once.
 */
import type { Expr } from '../expr/tree.ts'
import { partsOf, rightsOf } from '../meanings/index.ts'
import { measuredIn, namesMoney, nameWords } from '../names/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { codesOf } from './forgotten-codes.ts'
import { isDecided, passedIn, withValues } from './looks-past.ts'
import { apart, isSeen, isState, lookedAt, MOST_TABLES, notExplained, type Rows, titleOf, wholesOf } from './unexplained.ts'
import { askedOf, type Place } from './units-together.ts'

/** Amounts or quantities that a question adds up, while another column may say that some of them count the other way round. */
export interface AddedAlike {
  /** The sentence for whoever reads the answer, when such rows have no minus. */
  note: string
  /** The sentence that nobody has explained this column, which says less. */
  instead: string
  /** Asks of the rows that count here which values stand there, how many rows have each, and what they add up to. Null: the question does not say it, and then only all rows of the table can. */
  values: CheckedQuestion | null
  /** The names that a query has for the table, for the column and for the amount, where all rows can be asked. */
  all: { table: string; column: string; amount: string } | null
  /** Asks for a line of the answer in which there are several of these values. Null: the answer has one line alone. */
  mixed: CheckedQuestion | null
  /** What a value of the column means, where the map explains it. */
  means: ReadonlyMap<string, string>
  /** The column says by its name that it holds the side of a booking or a direction, so that one letter is enough. */
  isSide: boolean
}
/** In the note of such an answer. */
export const ADDED_ALIKE = 'is added up without a minus, whatever'

type Column = readonly [name: string, field: ObjectField]
const named = (is: (text: string) => boolean, [name, field]: Column): boolean => is(name) || (field.title !== undefined && is(field.title))
const isNumber = ({ type, ...field }: ObjectField): boolean => type === 'integer' || (type === 'string' && 'format' in field && field.format === 'decimal')
export const words = (said: string): string => apart(said).toLowerCase().split(/[^\p{L}\p{N}+-]+/u).filter((one) => one !== '').join(' ')
const whole = (...all: string[]): RegExp => new RegExp(`^(?:${all.join('|')})$`, 'u')

/** What is taken off: a credit note and money that went back. "refunded" is a state of an order, and such an order counts for nothing. */
const OFF = new RegExp(`(?:^| )(?:${[
  'credit ?(?:notes?|memos?|invoices?)', 'refunds?', 'chargebacks?', 'reversals?', 'returns?', 'gutschrift(?:en)?', 'rechnungskorrektur(?:en)?', 'stornorechnung(?:en)?', 'r(?:ue|ü)ckzahlung(?:en)?', 'erstattung(?:en)?', 'retouren?', 'r(?:ue|ü)ckgaben?',
  'avoirs?', 'notes? de cr(?:e|é)dit', 'remboursements?', 'retours?', 'notas? de cr(?:e|é)dito', 'notas? de abono', 'abonos?', 'reembolsos?', 'devoluci(?:o|ó)n(?:es)?', 'not[ae] di credito', 'rimbors[oi]', 'res[oi]', 'devolu(?:c|ç)(?:a|ã)o', 'devolu(?:c|ç)(?:o|õ)es', 'estornos?',
].join('|')})(?:$| )|赤伝|返金|返品|환불|반품|退款|退货|红字|红冲`, 'u')
/** Two sides that are no one number. Each is a whole value, or its first or last word: `goods_issue`, `out_invoice`. */
const PAIRS: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [whole('in', 'inbound', 'incoming', 'inflow', 'receipts?', 'received', 'inward', '(?:waren)?eing(?:a|ä|ae)nge?', '(?:lager)?zug(?:a|ä|ae)nge?', 'einlagerung(?:en)?', 'entr(?:e|é)es?', 'entradas?', 'entrat[ae]', 'carico', '入库', '入庫', '入荷', '입고'),
    whole('out', 'outbound', 'outgoing', 'outflow', 'issues?', 'issued', 'outward', 'shipments?', '(?:waren)?ausg(?:a|ä|ae)nge?', '(?:lager)?abg(?:a|ä|ae)nge?', 'auslagerung(?:en)?', 'sorties?', 'salidas?', 'uscit[ae]', 'scarico', 'sa(?:i|í)das?', '出库', '出庫', '出荷', '출고')],
  [whole('income', 'revenues?', 'einnahmen?', 'ertr(?:a|ä|ae)ge?', 'recettes?', 'produits?', 'ingresos?', 'ricav[oi]', 'receitas?', '収入', '收入', '수입'), whole('expenses?', 'costs?', 'ausgaben?', 'aufwand', 'aufwendung(?:en)?', 'd(?:e|é)penses?', 'charges?', 'gastos?', 'spes[ae]', 'cost[oi]', 'despesas?', '支出', '지출')],
  [whole('deposits?', 'top ?ups?', 'einzahlung(?:en)?', 'd(?:e|é)p(?:o|ô)ts?', 'dep(?:o|ó)sitos?', 'ingresos?', 'versament[oi]', '入金', '存款', '입금'), whole('withdrawals?', 'payouts?', 'auszahlung(?:en)?', 'retraits?', 'retiros?', 'preliev[oi]', 'saques?', '出金', '取款', '출금')],
  [whole('buys?', 'bought', 'purchases?', 'kauf', 'k(?:ae|ä)ufe', 'eink(?:auf|(?:ae|ä)ufe)', 'achats?', 'compras?', 'acquist[oi]', '買い?', '购买', '매수'), whole('sells?', 'sold', 'sales?', 'verk(?:auf|(?:ae|ä)ufe)', 'ventes?', 'ventas?', 'vendit[ae]', 'vendas?', '売り?', '卖出', '매도')],
]
const DEBIT = whole('debits?', 'dr', 'soll', 'd(?:e|é)bits?', 'debe', 'dare', 'd(?:e|é)bitos?', '借方', '借', '차변')
const CREDIT = whole('credits?', 'cr', 'haben', 'cr(?:e|é)dits?', 'haber', 'avere', 'cr(?:e|é)ditos?', '貸方', '贷方', '贷', '대변')
/** Only where the column says by its name what it holds. SAP writes S and H, whatever language somebody reads. */
const LETTERS: ReadonlyArray<readonly [RegExp, RegExp]> = [[/^s$/, /^h$/], [/^d$/, /^[ckh]$/], [/^i$/, /^o$/], [/^e$/, /^[as]$/], [/^(?:\+1?|1)$/, /^-1?$/], [/^p$/, /^n$/]]

/** The side of a booking, a direction, or a sign. */
const SIDE = new Set('shkzg drcrk dc drcr crdr dbcr inout io direction richtung sign vorzeichen side sense sens sentido senso segno signe signo sinal flow debit credit soll haben debe haber dare avere sollhaben'.split(' '))
const SIDE_TOO = /soll.?haben|debit.?credit|credit.?debit|haben.?kennz|[借貸贷]{2}|차대|入出庫|出入库|입출고|方向/iu
/** The kind of a document: "kind", "type", "document_type", "Belegart". "customer_type" and "payment_method" say something else. */
const KIND = new Set('kind type typ art tipo genre nature natur class category klasse kategorie'.split(' '))
const OF_DOCUMENT = new Set('document doc docs invoice bill billing transaction transactions trans trx txn tx movement move mvt posting booking entry entries journal ledger payment order record row line item stock inventory beleg rechnung rechnungs buchung buchungs bewegung bewegungs vorgang vorgangs zahlung mouvement facture pi(?:e|è)ce ecriture movimiento factura documento documenti movimento fattura lancamento fatura account receipt sales sale sub de du des of der do di del'.split(' '))
const KIND_TOO = /^(?:beleg|rechnungs?|buchungs?|bewegungs?|vorgangs?|zahlungs?|umsatz|lagerbewegungs?|dokument(?:en)?)(?:art|typ)$|伝票|取引|入出金|類型|类型|種類|种类|区分|구분|유형|종류/iu
const isSide = (name: string): boolean => SIDE_TOO.test(name) || nameWords(name).some((word) => SIDE.has(word))
export function isKindOfDocument(name: string): boolean {
  const all = nameWords(name)
  return KIND_TOO.test(name) || (all.some((word) => KIND.has(word)) && all.every((word) => KIND.has(word) || OF_DOCUMENT.has(word)))
}
/** "debit" and "credit" of a card, and how somebody pays, are no sides of an account. */
const isCard = (name: string): boolean => nameWords(name).some((word) => /^(?:cards?|karte|method|methode|tender|means|carte|tarjeta|carta|cart(?:a|ã)o|network|brand)$/.test(word)) || /kartenart|zahlungs(?:art|weise|weg|mittel)/iu.test(name)

const sideOf = (value: string, ways: ReadonlyArray<readonly [RegExp, RegExp]>): string | null => {
  const all = value.split(' ')
  for (const [at, pair] of ways.entries()) for (const [side, is] of pair.entries()) if (is.test(value) || is.test(all[0]!) || is.test(all.at(-1)!)) return `${at}.${side}`
  return null
}
/** What a value says of its row: "off" is taken off, and `2.0` and `2.1` are two sides. Null: nothing. `means`: what the map says of it. */
function wayOf(value: string, { means, isSide: ofSide }: Pick<AddedAlike, 'means' | 'isSide'>): string | null {
  const said = [value, means.get(value.toLowerCase())].flatMap((one) => (one === undefined ? [] : [words(one)])).filter((one) => one !== '')
  if (said.some((one) => OFF.test(one))) return 'off'
  const booked = said.map((one) => sideOf(one, [[DEBIT, CREDIT]])).find((one) => one !== null)
  if (booked) return `booked.${booked}`
  const way = said.map((one) => sideOf(one, PAIRS)).find((one) => one !== null)
  if (way) return way
  const letter = ofSide ? said.map((one) => LETTERS.findIndex((pair) => pair.some((is) => is.test(one)))).find((at) => at >= 0) : undefined
  return letter === undefined ? null : `letter.${letter}.${LETTERS[letter]!.findIndex((is) => said.some((one) => is.test(one)))}`
}
/** The rows of both sides. Null: nothing stands there that counts the other way round. */
function sidesOf<T>(all: ReadonlyArray<readonly [value: string, of: T]>, column: Pick<AddedAlike, 'means' | 'isSide'>): readonly [T[], T[]] | null {
  const ways = all.map(([value, of]) => ({ way: wayOf(value, column), of }))
  const off = ways.filter(({ way }) => way === 'off')
  if (off.length > 0 && off.length < ways.length) return [off.map(({ of }) => of), ways.filter(({ way }) => way !== 'off').map(({ of }) => of)]
  const isBooked = ways.every(({ way }) => way?.startsWith('booked.'))
  for (const { way } of ways) {
    // "credit" beside "cash" is how somebody pays
    if (way === null || !way.endsWith('0') || (way.startsWith('booked.') && !isBooked)) continue
    const other = ways.filter((one) => one.way === `${way.slice(0, -1)}1`)
    // "p" and "n" among others are any codes
    if (other.length > 0 && (!way.startsWith('letter.') || ways.every((one) => one.way?.startsWith(way.slice(0, -1))))) return [other.map(({ of }) => of), ways.filter((one) => one.way === way).map(({ of }) => of)]
  }
  return null
}

/** What the map says of each value of a column, by the value in small letters. */
export const meansIn = (field: ObjectField): ReadonlyMap<string, string> => new Map(codesOf(field).map(({ value, says }) => [value.toLowerCase(), says]))
/** Whether a column may say that its row counts the other way round. What the map lists is known, and otherwise its name has to say it. */
function mayTurn([name, field]: Column, table: Rows): boolean {
  if ((field.type !== 'string' && field.type !== 'integer') || ('format' in field && field.format !== undefined) || !isSeen(name, field, table) || !rightsOf(field).includes('group') || isState(name, field) || named(isCard, [name, field])) return false
  const [side, listed] = [named(isSide, [name, field]), 'enum' in field && field.enum !== undefined ? field.enum.map(String) : [...meansIn(field).keys()]]
  if (field.type === 'integer' && !side) return false
  return listed.length > 0 ? sidesOf(listed.map((value) => [value, value] as const), { means: meansIn(field), isSide: side }) !== null : side || named(isKindOfDocument, [name, field])
}
const isAmount = (column: Column): boolean => isNumber(column[1]) && !/(?:^|[^\p{L}])(?:signed|vorzeichen\p{L}*)(?:$|[^\p{L}])/iu.test(apart(column[0])) && (('currency' in column[1] && column[1].currency !== undefined) || ('currency_field' in column[1] && column[1].currency_field !== undefined) || named(namesMoney, column) || named((one) => measuredIn(one) === 'quantity', column))

/** Silent when the query looks at such a column, and when the map says already what its values mean for a sum (looks-past.ts). `text`: the query as it was written. */
export function addedAlike(text: string, question: CheckedQuestion, askable: Askable): AddedAlike[] {
  const { named: looked, rows, added } = lookedAt(text, question, askable)
  const isSaid = (table: Rows, name: string): boolean => passedIn(text, question, askable).some((one) => one.table.id === table.id && one.passed.some(([other]) => other === name))
  const found = rows.flatMap((table) => added.flatMap(({ of, name }): Array<[string, AddedAlike]> => {
    const field = table.fields[name]
    if (of !== table.id || field === undefined || !isAmount([name, field])) return []
    for (const place of [{ table, by: null }, ...headsOf(table, askable)]) {
      const all = Object.entries(place.table.fields).filter((one) => mayTurn(one, place.table))
      if (all.length === 0) continue
      // one of them that the query reads, or that the map or a number of the company has decided
      if (all.some(([other, one]) => looked.has(other.toLowerCase()) || isSaid(place.table, other) || isDecided(question, askable)(other, one))) return []
      const turns = all.toSorted((left, right) => Number(named(isSide, right)) - Number(named(isSide, left)) || Number('enum' in right[1]) - Number('enum' in left[1]))[0]!
      const { values, mixed } = askedOf(question, table, { ...place, unit: turns }, askable)
      const line = question.across ? undefined : question.tables.find(({ id }) => id === table.id)
      const own = askable.tables.find(({ id }) => id === table.id)
      return [[`${place.table.id}.${turns[0]}`, {
        note: `"${titleOf(name, field)}" of "${table.title}" ${ADDED_ALIKE} "${titleOf(...turns)}" of "${place.table.title}" says.`, instead: notExplained([`"${titleOf(...turns)}"`], place.table.title),
        values: values === null || line === undefined ? null : withTotal(values, `${line.as}.${name}`), mixed,
        all: place.by === null && own !== undefined ? { table: own.name, column: turns[0], amount: name } : null,
        means: meansIn(turns[1]), isSide: named(isSide, turns),
      }]]
    }
    return []
  }))
  return [...new Map(found.toReversed()).values()].toReversed().slice(0, MOST_TABLES)
}
/** The invoices of these lines: that it is a credit note stands on the invoice. */
export function headsOf(table: Rows, askable: Askable): Array<Pick<Place, 'table' | 'by'>> {
  const wholes = new Set(wholesOf(table, askable).map(({ id }) => id))
  return askable.links.flatMap(({ from, to, many, when }) => {
    const [line, head] = many === 'to' ? [to, from] : [from, to]
    const other = askable.tables.find(({ id }) => id === head.table)
    return when || many === 'both' || many === 'none' || line.table !== table.id || other === undefined || !wholes.has(other.id) ? [] : [{ table: other, by: { own: line.fields, other: head.fields } }]
  })
}
/** Of each value also what its rows add up to. */
export function withTotal(values: CheckedQuestion, path: string): CheckedQuestion {
  const at = { from: 0, to: 0 }
  const total: Expr = { kind: 'call', name: 'sum', args: [{ kind: 'reference', reference: { root: 'row', path: [path] }, ...at }], ...at }
  return { ...values, limit: 12, columns: [...values.columns, { ...values.columns[1]!, title: 'total', how: 'sum', kind: 'number', from: { formula: total } }] }
}
/** The sentence once its source was asked. `rows`: each value with its rows and what they add up to. Null: nobody could ask, nothing counts the other way round, or such rows have their minus already. */
export function withAlike({ note, values, ...column }: AddedAlike, rows: ReadonlyArray<ReadonlyArray<string | null>> | null, mixed: boolean): string | null {
  if (rows === null || !mixed) return null
  const there = rows.flatMap(([value, many, total]) => (value?.trim() ? [[value.trim(), { value: value.trim(), many: many ?? null, total: Number(total ?? 0) }] as const] : []))
  const sides = sidesOf(there, column)
  if (sides === null) return null
  const [off, on] = sides.map((side) => side.reduce((sum, { total }) => sum + total, 0)) as [number, number]
  if (off === 0 || on === 0 || Math.sign(off) !== Math.sign(on)) return null
  return values === null ? note : withValues({ note }, there.map(([, { value, many }]) => [value, many]))
}

/** An amount that a question takes off: credit notes, the other side of an account, or a cost. */
export interface TakenOff {
  /** The sentence for whoever reads the answer, when the amount is below zero already. */
  note: string
  /** Asks what is taken off in all. */
  total: CheckedQuestion
}
/** With this ends the note of such an answer. */
export const TAKEN_OFF_TWICE = 'is taken off here, although it is below zero already.'
/** What is known to be taken off by its name alone. */
const COST = /(?:^| )(?:costs?|expenses?|discounts?|rebates?|refunds?|refunded|kosten|aufwand|aufwendungen|rabatte?|nachlass|skonto|co(?:u|û)ts?|d(?:e|é)penses?|remises?|gastos?|descuentos?|cost[oi]|spes[ae]|scont[oi]|custos?|despesas?|descontos?)(?:$| )|原価|費用|値引|원가|비용|할인|成本|费用|折扣/u
/** `sum(net) - sum(net) filter (where kind = 'credit_note')` is right where a credit note has no minus, and adds it where it has one. So is a turnover less its costs. */
export function takenOff(question: CheckedQuestion, askable: Askable): TakenOff[] {
  if (question.across) return []
  const ids = new Map(question.tables.map(({ as, id }) => [as, id]))
  const columnAt = (expr: Expr | undefined): Column | null => { const path = pathOf(expr); const field = path && fieldAt(path); return field ? [path.slice(path.lastIndexOf('.') + 1), field] : null }
  const tableOf = (path: string): Rows | undefined => askable.tables.find(({ id }) => id === ids.get(path.slice(0, path.lastIndexOf('.'))))
  const fieldAt = (path: string): ObjectField | undefined => tableOf(path)?.fields[path.slice(path.lastIndexOf('.') + 1)]
  /** Whether a condition chooses rows that count the other way round. */
  const isOther = (only: Expr | undefined): boolean => only !== undefined && [...partsOf(only)].some((part) => {
    const all = part.kind === 'compare' && part.op === '==' ? [part.left, part.right] : part.kind === 'call' && part.name === 'one_of' ? part.args : []
    const column = all.map(columnAt).find((one) => one !== null)
    if (!column) return false
    const values = all.flatMap((one) => (one.kind === 'literal' ? [String(one.value)] : []))
    return values.length > 0 && values.every((value) => { const way = wayOf(value, { means: meansIn(column[1]), isSide: named(isSide, column) }); return way === 'off' || way?.endsWith('.1') === true })
  })
  const formulas = question.columns.flatMap(({ from }) => ('formula' in from ? [from.formula] : []))
  const found = formulas.flatMap((formula) => [...partsOf(formula)]).flatMap((part): Array<[string, TakenOff]> => {
    if (part.kind !== 'math' || part.op !== '-') return []
    const right = withoutFactor(part.right)
    const whole = right.kind === 'call' && right.name === 'sum' ? right : null
    const path = pathOf(whole?.args[0] ?? right)
    const column = columnAt(whole?.args[0] ?? right)
    if (path === null || column === null || !isNumber(column[1]) || !(isOther(whole?.args[1]) || COST.test(words(`${column[0]} ${column[1].title ?? ''}`)))) return []
    const formulaOf: Expr = whole ?? { kind: 'call', name: 'sum', args: [right], from: part.from, to: part.to }
    const note = `"${titleOf(...column)}" of "${tableOf(path)!.title}" ${TAKEN_OFF_TWICE}`
    const first = { title: 'total', isOwnTitle: true, unit: null, digits: null, isPersonal: false, number: null, how: 'sum' as const, kind: 'number' as const, from: { formula: formulaOf } }
    return [[note, { note, total: { tables: question.tables, where: question.where, ...(question.chosen && { chosen: question.chosen }), keys: [], isGrouped: true, having: null, today: question.today, notes: [], limit: 1, order: [], used: { ...question.used, numbers: [], periods: [] }, columns: [first] } }]]
  })
  return [...new Map(found).values()].slice(0, MOST_TABLES)
}
/** `sum(CASE WHEN kind = 'credit_note' THEN -net ELSE net END)` is all of them less twice the credit notes (sum-of-cases.ts). */
const withoutFactor = (expr: Expr): Expr => (expr.kind !== 'math' || expr.op !== '*' ? expr : expr.left.kind === 'literal' ? expr.right : expr.right.kind === 'literal' ? expr.left : expr)
const pathOf = (expr: Expr | undefined): string | null => (expr?.kind === 'reference' && expr.reference.root === 'row' && expr.reference.path.length === 1 ? expr.reference.path[0]! : null)
/** The sentence once its source was asked. Null: nobody could ask, or what is taken off is above zero. */
export const withTakenOff = ({ note }: TakenOff, rows: ReadonlyArray<ReadonlyArray<string | null>> | null): string | null => (Number(rows?.[0]?.[0] ?? 0) < 0 ? note : null)
