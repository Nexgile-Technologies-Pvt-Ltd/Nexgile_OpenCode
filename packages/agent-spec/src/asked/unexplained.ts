/**
 * Columns that can say which rows do not count, and nobody has explained them (#2519). `LOEKZ` is "X" for a customer that was deleted, `KDGRP` is "X" for a branch of the company itself, `ABGDAT` is the
 * day on which a machine left. Whoever counts customers there gets 1,214 in place of 1,188, and nothing looks wrong. What the codes mean only a person knows. So an answer that looks at none of them says
 * so, and a model that asks hears it once before anybody gets the number.
 */
import type { Expr } from '../expr/tree.ts'
import { columnsIn, partsOf, rightsOf } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable, AskableTable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { placeOf } from './things.ts'
import { columnsNamed } from './usual.ts'

/** With this begins the note of an answer that counts rows whatever such a column says. */
export const UNEXPLAINED = 'Nobody has explained'

/** So many columns of one table are named, and so many tables: a list of everything that is unclear reads nobody. */
const MOST_COLUMNS = 3
const MOST_TABLES = 2
/** A longer text is no code. */
const CODE = 3

const word = (...all: string[]): RegExp => new RegExp(`(?:^|[^\\p{L}])(?:${all.join('|')})(?:$|[^\\p{L}])`, 'iu')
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
const apart = (name: string): string => name.replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2')
const says = (of: RegExp, name: string, { title }: ObjectField): boolean => of.test(apart(name)) || (title !== undefined && of.test(apart(title)))
/** "AN", "ST" and "X" stand for something, and "open" and "cancelled" say it. */
const areCodes = (values: readonly unknown[]): boolean => values.every((value) => String(value).length <= CODE)

/** Whether this column can say that a row does not count, and nobody has written down what stands there. */
function isUnexplained(name: string, field: ObjectField, table: Pick<AskableTable, 'key' | 'fields'>): boolean {
  if (field.description !== undefined || field.personal === true || !rightsOf(field).includes('show') || rightsOf(field).includes('join') || table.key.includes(name)) return false
  const values = (field as { enum?: readonly unknown[] }).enum
  // `value_words`: "web" for 10, and somebody has said it
  if ((values !== undefined && !areCodes(values)) || ('value_words' in field && (field.value_words?.length ?? 0) > 0)) return false
  const isDay = field.type === 'string' && (field.format === 'date' || field.format === 'date-time')
  // many systems keep a day as a whole number
  if (isDay || field.type === 'integer') return says(LEFT, name, field) || says(LEFT_ON, name, field)
  // `is_test` says by its name what it is, and holds no code
  if (field.type !== 'string' || field.format !== undefined || says(KNOWN, name, field)) return false
  if (says(STATE, name, field)) return !Object.entries(table.fields).some(([other, one]) => says(ADDRESS, other, one))
  return says(MARK, name, field) || (values?.length ?? 0) > 1 || (field.maxLength !== undefined && field.maxLength <= CODE)
}

type Rows = Pick<AskableTable, 'id' | 'title' | 'key' | 'fields'>
const lastOf = (path: string): string => path.slice(path.lastIndexOf('.') + 1).toLowerCase()
/** `t0.state` of a question to one source, and `order`, `state` of one over several. */
const namesIn = (expr: Expr): string[] => [...partsOf(expr)].flatMap((part) => (part.kind === 'reference' && part.reference.root === 'row' ? [lastOf(part.reference.path.at(-1)!)] : []))
/** The tables whose rows a question counts or adds up, and not those of which it only takes a name or a region. `looked`: the columns at which its numbers look. */
function countedIn({ tables: used, columns, where: only, having, across }: CheckedQuestion, { tables, overThings }: Askable): { rows: Rows[]; looked: string[] } {
  const ids = new Map(used.map(({ as, id }) => [as, id]))
  const formulas = [...columns.map(({ from }) => ('formula' in from ? from.formula : null)), having].filter((one) => one !== null)
  const parts = (across?.asked ?? []).flatMap(({ number }) => number.parts)
  const counted = [
    ...formulas.flatMap((one) => [...partsOf(one)].flatMap((part) => (part.kind === 'call' && part.name === 'count' && part.args.length === 0 ? used.slice(0, 1).map(({ id }) => id) : []))),
    ...formulas.flatMap((one) => columnsIn(one).map((path) => ids.get(sideOf(path)))),
    ...parts.map(({ object }) => object),
  ]
  const rows = [...new Set(counted)].flatMap((id) => {
    const table = tables.find((one) => one.id === id)
    const object = id === undefined ? undefined : overThings?.map.objects[id]
    return table ?? (id !== undefined && object ? { id, title: object.title, key: object.key, fields: object.fields } : [])
  })
  // what every number of a question leaves out stands in its WHERE
  const looked = [...formulas, ...(only ? [only] : []), ...parts.flatMap(({ calls, where }) => [...calls, ...(where ? [where] : [])])].flatMap(namesIn)
  return { rows, looked }
}

/** What a question counts whatever it says, each table once. `text`: the query as it was written. */
export function unexplainedIn(text: string, question: CheckedQuestion, askable: Askable): string[] {
  const { rows, looked } = countedIn(question, askable)
  const named = new Set([...columnsNamed(text), ...looked])
  // a thing has names of its own for the columns of its tables
  for (const table of question.tables.flatMap(({ id }) => askable.tables.find((one) => one.id === id && one.thing) ?? [])) {
    for (const name of Object.keys(table.fields)) if (named.has(name.toLowerCase())) named.add(lastOf(placeOf(table, name).field))
  }
  const joined = new Set(askable.links.flatMap(({ from, to, when }) => [from, to].flatMap(({ table, fields }) => [...fields, ...(when ? [when.field] : [])].map((field) => `${table}.${field}`))))
  return rows.flatMap((table) => {
    const open = Object.entries(table.fields).filter(([name, field]) => !named.has(name.toLowerCase()) && !joined.has(`${table.id}.${name}`) && isUnexplained(name, field, table))
    if (open.length === 0) return []
    const titles = [...new Set(open.map(([name, { title }]) => title ?? name))].slice(0, MOST_COLUMNS).map((title) => `"${title}"`)
    return [`${UNEXPLAINED} ${titles.length < 2 ? titles.join('') : `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)!}`} of "${table.title}", and every row counts here, whatever stands there.`]
  }).slice(0, MOST_TABLES)
}
