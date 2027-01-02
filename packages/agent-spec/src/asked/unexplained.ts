/**
 * Columns that can say which rows do not count, and nobody has explained them (#2519). `LOEKZ` is "X" for a customer that was deleted, `KDGRP` is "X" for a branch of the company itself, `ABGDAT` is the
 * day on which a machine left. Whoever counts customers there gets 1,214 in place of 1,188, and nothing looks wrong. What the codes mean only a person knows. So an answer that looks at none of them says
 * so, and a model that asks hears it once before anybody gets the number.
 */
import type { Expr } from '../expr/tree.ts'
import { columnsIn, partsOf, rightsOf } from '../meanings/index.ts'
import { CURRENCIES, isCurrency, isExchangeRate, looksLikeUnits, namesMoney, nameWords, unitColumnOf } from '../names/index.ts'
import { isObjectLink } from '../schema/links.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable, AskableTable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { placeOf } from './things.ts'
import { columnsNamed, usualOf } from './usual.ts'
import { isFormOf } from './words.ts'

/** With this begins the note of an answer that counts rows whatever such a column says. */
export const UNEXPLAINED = 'Nobody has explained'

/** With this ends the note of an answer that counts what is over as well, although the map says which ones are. */
export const OVER_TOO = 'says which ones are gone or over, and they count here too.'

/** So many columns of one table are named, and so many tables: a list of everything that is unclear reads nobody. */
export const MOST_COLUMNS = 3
const MOST_TABLES = 2
/** A longer text is no code. */
const CODE = 3

export const word = (...all: string[]): RegExp => new RegExp(`(?:^|[^\\p{L}])(?:${all.join('|')})(?:$|[^\\p{L}])`, 'iu')
const sideOf = (path: string): string => path.slice(0, path.lastIndexOf('.'))
/** How far something has come. */
const STATE = word('status', 'state', 'stage', 'phase', 'zustand', 'statut', 'etat', 'état', 'estado', 'stato', 'situacao', 'situação')
/** That a row is over, was a mistake, or is none of the business. */
const MARK = word(
  '(?:is_?)?(?:soft_?)?deleted', 'deletion', 'removed', 'loekz', 'loevm', 'lvorm', 'gel(?:oe|ö)scht', 'l(?:oe|ö)schkennzeichen', 'l(?:oe|ö)schvormerkung', 'supprim(?:e|é)e?', 'borrado', 'eliminad[oa]', 'eliminat[oa]', 'exclu(?:i|í)do',
  'cancell?ed', 'cancellation', 'storno', 'storniert', 'annulliert', 'annul(?:e|é)e?', 'anulad[oa]', 'annullat[oa]', 'cancelad[oa]', 'void', 'voided', 'reversed', 'reversal',
  'blocked', 'block', 'gesperrt', 'sperre', 'sperrkennzeichen', 'bloqu(?:e|é)e?', 'bloquead[oa]', 'bloccat[oa]', 'locked', 'inactive', 'inaktiv', 'active', 'aktiv', 'actif', 'activ[oa]', 'attiv[oa]', 'ativ[oa]', 'disabled', 'deactivated', 'archived?', 'archiviert',
  'test', 'internal', 'intern', 'intercompany', 'dummy', 'hidden', 'invalid', 'ung(?:ue|ü)ltig', 'valid', 'g(?:ue|ü)ltig', 'obsolete', 'flag', 'kennzeichen', 'kennz', 'kz',
)
const TODAY = word('current', 'latest', 'newest', 'last', 'aktuell', 'neueste[rs]?', 'actuel(?:le)?', 'actual', 'attuale', 'atual', 'open', 'offen', 'ouvert[e]?', 'abiert[oa]', 'apert[oa]', 'abert[oa]')
/** The day on which it was over. Not the day on which it was done: an invoice that is paid is an invoice. */
const LEFT = word(
  'outgoing', 'disposal', 'disposed', 'deleted', 'deletion', 'removed', 'removal', 'leaving', 'exit', 'terminated', 'termination', 'cancell?ed', 'cancellation', 'retired', 'scrapped', 'deactivated', 'archived',
  'abgang', 'abgangsdatum', 'abgdat', 'austritt', 'austrittsdatum', 'l(?:oe|ö)schdatum', 'gel(?:oe|ö)scht', 'stornodatum', 'storniert', 'gek(?:ue|ü)ndigt', 'k(?:ue|ü)ndigung', 'verschrottet', 'sortie', 'd(?:e|é)part', 'baja', 'salida', 'uscita', 'sa(?:i|í)da',
)
/** `left_on`. What "left our house on" some day is a parcel, and it counts. */
const LEFT_ON = /^left(?:[ _](?:on|at|date|day))?$/i
/** Everybody knows these codes, or what they mean is asked elsewhere, as for a currency. */
const KNOWN = word(
  'country', 'land', 'pays', 'pa(?:i|í)s', 'paese', 'nation(?:ality)?', 'currency', 'waehr(?:ung)?', 'waers', 'währung', 'devise', 'moneda', 'valuta', 'moeda', 'language', 'sprache', 'spras', 'langue', 'idioma', 'lingua', 'locale',
  'unit', 'uom', 'einheit', 'meins', 'unit(?:e|é)', 'unidad(?:e)?', 'unit(?:a|à)', 'region', 'province', 'bundesland', 'month', 'monat', 'mois', 'mes', 'mese', 'year', 'jahr', 'quarter', 'week', 'woche', 'day', 'weekday', 'size', 'gr(?:oe|ö)(?:ss|ß)e', 'gender', 'geschlecht', 'salutation', 'anrede', 'initials',
)
/** The state of an address is the other kind of state. */
const ADDRESS = word('zip', 'zip_?code', 'postcode', 'postal(?:_?code)?', 'plz', 'city', 'ort', 'town', 'stadt')

/** `orderState` has the word "state" in it. */
export const apart = (name: string): string => name.replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2')
export const isState = (name: string, field: ObjectField): boolean => says(STATE, name, field)
/** That a row is over, a mistake or the one that counts today: whoever asks says nothing of it, and every good query looks at it. */
export const isMark = (name: string, field: ObjectField): boolean => says(MARK, name, field) || says(TODAY, name, field)
const says = (of: RegExp, name: string, { title }: ObjectField): boolean => of.test(apart(name)) || (title !== undefined && of.test(apart(title)))
/** "AN", "ST" and "X" stand for something, and "open" and "cancelled" say it. */
const areCodes = (values: readonly unknown[]): boolean => values.every((value) => String(value).length <= CODE)

const isDay = (field: ObjectField): boolean => field.type === 'string' && (field.format === 'date' || field.format === 'date-time')
export const isSeen = (name: string, field: ObjectField, { key }: Pick<AskableTable, 'key'>): boolean => field.personal !== true && rightsOf(field).includes('show') && !rightsOf(field).includes('join') && !key.includes(name)
/** The day on which something left. Many systems keep a day as a whole number. */
const isEnd = (name: string, field: ObjectField): boolean => (isDay(field) || field.type === 'integer') && (says(LEFT, name, field) || says(LEFT_ON, name, field))
/** Whether this column can say that a row does not count, and nobody has written down what stands there. */
function isUnexplained(name: string, field: ObjectField, table: Pick<AskableTable, 'key' | 'fields'>): boolean {
  const values = (field as { enum?: readonly unknown[] }).enum
  // `value_words`: "web" for 10, and somebody has said it
  if (field.description !== undefined || (values !== undefined && !areCodes(values)) || ('value_words' in field && (field.value_words?.length ?? 0) > 0)) return false
  return isSeen(name, field, table) && (isDay(field) || field.type === 'integer' ? isEnd(name, field) : saysWhichCount(name, field, table))
}
/** A state, a mark or a short code. `is_test` says by its name what it is, and holds no code. */
export function saysWhichCount(name: string, field: ObjectField, table: Pick<AskableTable, 'fields'>): boolean {
  if (field.type !== 'string' || field.format !== undefined || says(KNOWN, name, field)) return false
  if (says(STATE, name, field)) return !Object.entries(table.fields).some(([other, one]) => says(ADDRESS, other, one))
  const values = (field as { enum?: readonly unknown[] }).enum
  return says(MARK, name, field) || (values !== undefined && values.length > 1 && areCodes(values)) || (field.maxLength !== undefined && field.maxLength <= CODE)
}

/** "Y", "X" and "0" in a column that says by its name what it marks. */
const YES_NO = /^(?:[YNJXTFSO01]|YES|NO|JA|OUI|NON|SI|SIM)$/iu
/** Whether a description says what these codes stand for. "Which kind of customer this is" does not name "B", and a model that drafts a map writes such a line below each column. Who explains "B" need not explain "P" too. */
export function explainsCodes(description: string | null | undefined, values: readonly string[]): boolean {
  const named = tokensOf(description)
  return values.length > 0 && values.filter((value) => named.has(value)).length * 2 >= values.length
}
const tokensOf = (description: string | null | undefined): Set<string> =>
  new Set([...(description ?? '').matchAll(/[\p{L}\p{N}]+(?:[_-][\p{L}\p{N}]+)*/gu)].flatMap(([whole]) => [whole, ...whole.split(/[_-]/)]))
/** "P is a person" says what "B" is not, and there are often only two. "A" and "I" are words as well. */
const explainsAnother = (description: string | undefined, [value]: readonly string[]): boolean =>
  [...tokensOf(description)].some((one) => one.length === value?.length && /^[\p{Lu}\p{N}]+$/u.test(one) && !/^[AI]$/.test(one))
/** A column with texts that stand for something, and nobody has written down for what. `values`: some of them, as a query names them. A value that says what it is, is none. */
export function areUnexplained(values: readonly string[], name: string, field: ObjectField, table: Pick<AskableTable, 'key'>): boolean {
  if (field.type !== 'string' || field.format !== undefined || explainsCodes(field.description, values) || explainsAnother(field.description, values) || !isSeen(name, field, table) || says(KNOWN, name, field)) return false
  if ((field.enum !== undefined && !areCodes(field.enum)) || (field.value_words?.length ?? 0) > 0) return false
  return values.length > 0 && areCodes(values) && !values.every((value) => CURRENCIES.has(value.toLowerCase())) && !(says(MARK, name, field) && values.every((value) => YES_NO.test(value)))
}

export type Rows = Pick<AskableTable, 'id' | 'name' | 'title' | 'key' | 'fields'>
const lastOf = (path: string): string => path.slice(path.lastIndexOf('.') + 1).toLowerCase()
/** `t0.state` of a question to one source, and `order`, `state` of one over several. */
const pathsIn = (expr: Expr): Array<readonly string[]> => [...partsOf(expr)].flatMap((part) => (part.kind === 'reference' && part.reference.root === 'row' ? [part.reference.path] : []))
/** An amount of a table that a question adds up. `with`: every column that stands in the same sum. */
interface Added { of: string; name: string; with: Array<readonly [of: string, name: string]> }
const ADDS = new Set(['sum', 'average'])
/** The table whose rows are the lines of several ones: machines with their rentals are as many lines as there are rentals. */
function lineOf([first, ...joined]: CheckedQuestion['tables'], { links }: Askable): string[] {
  const ofMany = joined.findLast(({ as, id, on }) => links.some(({ from, to, many }) => (from.table === id && (many === 'from' || many === 'both') && from.fields.some((name) => on?.pairs.some(([own]) => own === `${as}.${name}`)))
    || (to.table === id && (many === 'to' || many === 'both') && to.fields.some((name) => on?.pairs.some(([own]) => own === `${as}.${name}`)))))
  return [ofMany ?? first].flatMap((one) => one?.id ?? [])
}
/** The tables whose rows a question counts or adds up, and not those of which it only takes a name or a region. `looked`: the columns at which its numbers look. */
function countedIn({ tables: used, columns, where: only, having, across }: CheckedQuestion, askable: Askable): { rows: Rows[]; looked: string[]; added: Added[] } {
  const ids = new Map(used.map(({ as, id }) => [as, id]))
  const formulas = [...columns.map(({ from }) => ('formula' in from ? from.formula : null)), having].filter((one) => one !== null)
  const parts = (across?.asked ?? []).flatMap(({ number }) => number.parts)
  const counted = [
    ...formulas.flatMap((one) => [...partsOf(one)].flatMap((part) => (part.kind === 'call' && part.name === 'count' && part.args.length === 0 ? lineOf(used, askable) : []))),
    ...formulas.flatMap((one) => columnsIn(one).map((path) => ids.get(sideOf(path)))),
    ...parts.map(({ object }) => object),
  ]
  const rows = [...new Set(counted)].flatMap((id) => (id === undefined ? [] : (tableAt(id, askable) ?? [])))
  // what every number of a question leaves out stands in its WHERE
  const looked = [...formulas, ...(only ? [only] : []), ...parts.flatMap(({ calls, where }) => [...calls, ...(where ? [where] : [])])].flatMap(pathsIn).map((path) => lastOf(path.at(-1)!))
  const sums = [...formulas.flatMap((one) => [...partsOf(one)]), ...parts.flatMap(({ calls }) => calls)]
  const added = sums.flatMap((one): Added[] => {
    if (one.kind !== 'call' || !ADDS.has(one.name) || one.args[0] === undefined) return []
    const all = pathsIn(one.args[0]).flatMap((path): Array<[string, string]> => { const of = path.length > 1 ? path[0]! : ids.get(sideOf(path[0]!)); return of === undefined ? [] : [[of, path.at(-1)!.slice(path.at(-1)!.lastIndexOf('.') + 1)]] })
    return all.map(([of, name]) => ({ of, name, with: all }))
  })
  return { rows, looked, added }
}
/** A table, or one of those that a thing is made of: nobody can ask for that by itself, and a number counts its rows. */
function tableAt(id: string, { tables, overThings }: Askable): Rows | null {
  const object = overThings?.map.objects[id]
  return tables.find((one) => one.id === id) ?? (object ? { id, name: id, title: object.title, key: object.key, fields: object.fields } : null)
}
/** What a query looks at, by the names of the columns. `text`: the query as it was written. */
export function lookedAt(text: string, question: CheckedQuestion, askable: Askable): { named: ReadonlySet<string>; rows: Rows[]; added: Added[] } {
  const { rows, looked, added } = countedIn(question, askable)
  const named = new Set([...columnsNamed(text), ...looked])
  // a thing has names of its own for the columns of its tables
  for (const table of question.tables.flatMap(({ id }) => askable.tables.find((one) => one.id === id && one.thing) ?? [])) {
    for (const name of Object.keys(table.fields)) if (named.has(name.toLowerCase())) named.add(lastOf(placeOf(table, name).field))
  }
  return { named, rows, added }
}

export const titleOf = (name: string, { title }: ObjectField): string => title ?? name
export const isNamed = (is: (text: string) => boolean, name: string, field: ObjectField): boolean => is(name) || (field.title !== undefined && is(field.title))
const hasCurrency = (field: ObjectField): boolean => ('currency' in field && field.currency !== undefined) || ('currency_field' in field && field.currency_field !== undefined)
/** An amount of which the map does not say in which currency it is. Many systems keep it as whole cents, and then its name says that it is money. */
function isOpenAmount(name: string, field: ObjectField | undefined): boolean {
  if (field === undefined || (field.type !== 'integer' && !(field.type === 'string' && field.format === 'decimal'))) return false
  return !hasCurrency(field) && isNamed(namesMoney, name, field)
}
/** A number of which the map does not say in what it is counted. */
const isOpenQuantity = (field: ObjectField): boolean => (field.type === 'integer' || (field.type === 'string' && field.format === 'decimal')) && !hasCurrency(field) && field.unit === undefined && field.unit_field === undefined
const isRate = (field: ObjectField | undefined, name: string, amount: string): boolean => field !== undefined && name !== amount && isNamed((text) => isExchangeRate(text, [amount]), name, field)
const LINE = word('lines?', 'items?', 'positions?', 'pos', 'posten', 'details?', 'zeilen?', 'lignes?', 'l(?:i|í)neas?', 'righe', 'riga', 'linhas?', 'regels?')
/** The invoices, when these are their lines: what stands on an invoice counts for each line of it, such as its currency and that it is a credit note. */
function wholesOf({ id, name, title, key }: Rows, askable: Askable): Rows[] {
  const links = [...askable.links, ...Object.values(askable.overThings?.map.links ?? {}).filter(isObjectLink).map(({ from, to, many }) => ({ from: { table: from.object, fields: from.fields }, to: { table: to.object, fields: to.fields }, many }))]
  const own = [name, title].map(nameWords)
  const found = links.flatMap(({ from, to, many }) => {
    const [line, head] = many === 'to' ? [to, from] : [from, to]
    const whole = many === 'both' || many === 'none' || line.table !== id ? null : tableAt(head.table, askable)
    if (whole === null) return []
    const isInKey = key.length > line.fields.length && line.fields.every((field) => key.includes(field))
    // `order_items` with a number of their own
    return isInKey || ([name, title].some((one) => LINE.test(apart(one))) && [whole.name, whole.title].some((one) => { const all = nameWords(one); return all.length > 0 && own.some((words) => all.every((each) => words.some((word) => isFormOf(word, each)))) })) ? [whole] : []
  })
  return [...new Map(found.map((whole) => [whole.id, whole])).values()]
}

/**
 * The tables whose rows decide what a question counts: those that it counts or adds up, the invoices of the lines whose amounts it adds up, because the lines of a credit note are added up like those of an
 * invoice, and those in which it looks for a row, because whoever has an open job is on the list for a cancelled one too. `open`: the columns of them at which it does not look, and that join nothing.
 */
export function notLookedAt(text: string, question: CheckedQuestion, askable: Askable): Array<{ table: Rows; open: Array<[string, ObjectField]> }> {
  const { named, tables } = countedTables(text, question, askable)
  const joined = new Set(askable.links.flatMap(({ from, to, when }) => [from, to].flatMap(({ table, fields }) => [...fields, ...(when ? [when.field] : [])].map((field) => `${table}.${field}`))))
  return tables.map((table) => ({ table, open: Object.entries(table.fields).filter(([name]) => !named.has(name.toLowerCase()) && !joined.has(`${table.id}.${name}`)) }))
}
/** Those tables. `adds`: amounts of theirs are added up, or of their lines. */
export function countedTables(text: string, question: CheckedQuestion, askable: Askable): { named: ReadonlySet<string>; tables: Rows[]; adds: ReadonlySet<string> } {
  const { named, rows, added } = lookedAt(text, question, askable)
  const ofMoney = new Set(added.filter(({ of, name }) => { const field = tableAt(of, askable)?.fields[name]; return field !== undefined && (hasCurrency(field) || isNamed(namesMoney, name, field)) }).map(({ of }) => of))
  const wholes = rows.filter(({ id }) => ofMoney.has(id)).flatMap((table) => wholesOf(table, askable))
  const looksFor = (question.chosen ?? []).flatMap(({ tables }) => tables.flatMap(({ id }) => tableAt(id, askable) ?? []))
  return { named, tables: [...new Map([...rows, ...wholes, ...looksFor].map((table) => [table.id, table])).values()], adds: new Set([...ofMoney, ...wholes.map(({ id }) => id)]) }
}

/** What a question counts whatever it says, each table once. `text`: the query as it was written. */
export function unexplainedIn(text: string, question: CheckedQuestion, askable: Askable): string[] {
  return notLookedAt(text, question, askable).flatMap(({ table, open: all }) => {
    const open = all.filter(([name, field]) => isUnexplained(name, field, table))
    if (open.length === 0) return []
    const titles = [...new Set(open.map(([name, field]) => titleOf(name, field)))].slice(0, MOST_COLUMNS).map((title) => `"${title}"`)
    return [`${UNEXPLAINED} ${titles.length < 2 ? titles.join('') : `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)!}`} of "${table.title}", and every row counts here, whatever stands there.`]
  }).slice(0, MOST_TABLES)
}

const OF_A_TIME = /\b(?:during|today)\s*\(|'\d{4}-\d{2}-\d{2}/i
/**
 * "How many machines do we have?" counted 318, and 32 of them were sold long ago. The map says what the day of disposal is, and whoever asks did not look there. Only for a question that names no time:
 * of those bought in 2025 some are gone by now, and they count. `text`: the query as it was written.
 */
export function overToo(text: string, question: CheckedQuestion, askable: Askable): string[] {
  // a customer who left and has an open claim is one with an open claim
  if (OF_A_TIME.test(text) || (question.chosen ?? []).length > 0) return []
  // "customers who owe more than their limit": the limit only chooses, and no customer is counted
  const { named, rows } = lookedAt(text, { ...question, having: null }, askable)
  return rows.flatMap((table) => {
    const all = Object.entries(table.fields)
    if (all.some(([name, field]) => isDay(field) && named.has(name.toLowerCase()))) return []
    const end = all.find(([name, field]) => field.description !== undefined && isSeen(name, field, table) && isEnd(name, field) && !named.has(name.toLowerCase()))
    return end ? [`"${titleOf(...end)}" of "${table.title}" ${OVER_TOO}`] : []
  }).slice(0, 1)
}

/** An amount that a question adds up as it stands, although a column says in which currency each of them is, or a quantity beside which a column says its unit. */
export interface AsItStands {
  /** The sentence for whoever reads the answer. */
  note: string
  /** What the column says of each of them. */
  says: 'currency' | 'unit'
  /** Where the currency or the unit stands, by the names that a query has for it. Null: nobody can ask for that table by itself. */
  saidIn: { table: string; column: string } | null
}
/** In the note of such an amount, and of such a quantity. */
export const AS_IT_STANDS = 'is added up as it stands, whatever currency'
export const IN_ANY_UNIT = 'is added up as it stands, whatever unit'
/**
 * 13,000 invoices in cents, 800 of them in Swiss francs: `sum(net)` adds francs to euros, and the number looks right (#2519). A whole number has no currency in the map, and the lines of an invoice do
 * not say theirs. Silent when the sum takes an exchange rate, and when the query looks at the currency.
 */
export function asItStandsIn(text: string, question: CheckedQuestion, askable: Askable): AsItStands[] {
  const { named, rows, added } = lookedAt(text, question, askable)
  const canBeAsked = ({ id }: Rows, field: ObjectField): boolean => askable.tables.some((one) => one.id === id) && rightsOf(field).includes('group')
  const found = rows.flatMap((table) => added.flatMap(({ of, name, with: beside }): AsItStands[] => {
    const field = table.fields[name]
    if (of !== table.id || field === undefined || !isOpenAmount(name, field) || beside.some(([where, other]) => isRate(tableAt(where, askable)?.fields[other], other, name))) return []
    for (const place of [table, ...wholesOf(table, askable)]) {
      const currencies = Object.entries(place.fields).filter(([other, one]) => one.type === 'string' && one.format === undefined && isNamed(isCurrency, other, one))
      if (currencies.length === 0) continue
      if (currencies.some(([other, one]) => named.has(other.toLowerCase()) || ('enum' in one && one.enum?.length === 1))) return []
      const [column, one] = currencies[0]!
      return [{ note: `"${titleOf(name, field)}" of "${table.title}" ${AS_IT_STANDS} "${titleOf(column, one)}" of "${place.title}" names.`, says: 'currency', saidIn: canBeAsked(place, one) ? { table: place.name, column } : null }]
    }
    return []
  }))
  // 200 boxes and 65 kilograms: only the table itself can say it, because the lines of an order have other units than the one before them
  for (const table of rows) {
    const units = Object.entries(table.fields).filter(([, one]) => one.type === 'string' && one.format === undefined && (one.enum === undefined ? one.examples === undefined || looksLikeUnits(one.examples.map(String)) : one.enum.length > 1 && looksLikeUnits(one.enum.map(String)))).map(([name]) => name)
    for (const { of, name, with: beside } of added) {
      const field = table.fields[name]
      if (of !== table.id || field === undefined || beside.length > 1 || !isOpenQuantity(field)) continue
      const column = unitColumnOf(name, units)
      if (column === null || named.has(column.toLowerCase())) continue
      const one = table.fields[column]!
      found.push({ note: `"${titleOf(name, field)}" of "${table.title}" ${IN_ANY_UNIT} "${titleOf(column, one)}" of "${table.title}" names.`, says: 'unit', saidIn: canBeAsked(table, one) ? { table: table.name, column } : null })
    }
  }
  return [...new Map(found.map((one) => [one.note, one])).values()].slice(0, MOST_TABLES)
}
