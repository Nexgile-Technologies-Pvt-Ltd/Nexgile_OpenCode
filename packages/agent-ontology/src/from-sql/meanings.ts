/**
 * What a draft proposes for questions in plain language (DAT-4): what agents may do with each column of a table. It looks at names, kinds and
 * keys, never at values.
 *
 * A person decides about it. So where a name leaves a doubt, nothing is proposed: whatever is not said is not allowed, and the person is
 * asked. Personal data is "never" from the beginning.
 */
import type { ColumnRight, ColumnType } from '@nexgile/agent-spec/schema'
import { namesMoney } from '@nexgile/agent-spec/names'
import { isMasked, type ColumnDescription, type TableDescription } from './describe.ts'
import { wordsOf } from './names.ts'
import { FREE_TEXT, looksPersonal } from './personal.ts'
import { holdsDay } from './written-days.ts'

/** They hold a number of each row whose sum says nothing: the price of one piece, a share, a rate. */
const NOT_ADDED = new Set(['price', 'preis', 'rate', 'satz', 'kurs', 'percent', 'percentage', 'prozent', 'share', 'anteil', 'ratio', 'quote', 'factor', 'faktor', 'score', 'rating', 'average', 'avg', 'latitude', 'longitude', 'version', 'level', 'rank', 'limit'])
/** Whole numbers that count something. Every other one is a number of a thing, a year or a rank. */
const COUNTED = new Set(['quantity', 'qty', 'menge', 'count', 'anzahl', 'pieces', 'units', 'stueck', 'stuck', 'hours', 'stunden', 'minutes', 'minuten', 'days', 'tage', 'items', 'visits', 'clicks', 'calls', 'total', 'sum', 'summe'])
/** Texts that put rows together, such as a state or a country. */
const GROUPED = new Set([
  'state', 'status', 'type', 'typ', 'kind', 'art', 'category', 'kategorie', 'class', 'klasse', 'group', 'gruppe', 'segment', 'region', 'gebiet', 'country', 'land', 'currency', 'waehrung', 'wahrung', 'channel', 'kanal', 'priority', 'prioritaet',
  'prioritat', 'unit', 'einheit', 'language', 'sprache', 'department', 'abteilung', 'industry', 'branche', 'brand', 'marke', 'size', 'groesse', 'grosse', 'color', 'colour', 'farbe', 'stage', 'phase', 'method', 'tier', 'zone', 'year', 'jahr',
  'quarter', 'quartal', 'month', 'monat', 'week', 'woche',
])
/** Whole numbers that name something. Nobody adds them up. */
const NAMED = new Set(['id', 'no', 'nr', 'number', 'nummer', 'num', 'code', 'key', 'schluessel', 'schlussel', 'zip', 'plz', 'postcode', 'postleitzahl', 'line', 'zeile', 'position', 'pos', 'account', 'konto', 'day', 'tag', 'ref', 'reference'])
/** A cost centre and a price list have a number, and it is no amount. */
const PLACES = new Set(['center', 'centre', 'stelle', 'unit', 'list', 'liste', 'element', 'object', 'objekt', 'order', 'auftrag', 'plan', 'book', 'buch'])
/** A text that is no longer than this is a code: `DE`, `EUR`, `A-1`. */
const CODE_LENGTH = 3

export type ProposedRight = 'never' | ColumnRight[]

/** `joins`: the column is a part of the key or of a link to another table. Null: nobody can say it from here, and the person is asked. */
export function proposedRight(table: Pick<TableDescription, 'name'>, column: ColumnDescription, joins: boolean): ProposedRight | null {
  // somebody has decided already that this account does not see it
  if (looksPersonal(table, column) || isMasked(column)) return 'never'
  // by month, also where a table of the days stands beside it
  if (joins) return holdsDay(column) ? ['show', 'group', 'join'] : ['show', 'join']
  const words = wordsOf(column.name)
  const has = (list: ReadonlySet<string>): boolean => words.some((word) => list.has(word))
  switch (holdsDay(column) ? 'date' : column.kind) {
    case 'text':
      if (has(FREE_TEXT)) return null
      return column.choices !== undefined || has(GROUPED) || (column.maxLength !== undefined && column.maxLength <= CODE_LENGTH) ? ['show', 'group'] : ['show']
    case 'integer':
      if (column.choices !== undefined || has(GROUPED)) return ['show', 'group']
      // many systems keep an amount as whole cents, and its name says that it is one
      return (has(COUNTED) || (namesMoney(column.name) && !has(NAMED) && !has(PLACES))) && !has(NOT_ADDED) ? ['show', 'add_up'] : ['show']
    case 'decimal': return has(NOT_ADDED) ? ['show'] : ['show', 'add_up']
    case 'boolean':
    case 'date':
    case 'moment': return ['show', 'group']
    case 'time':
    case 'uuid': return ['show']
    // nobody has looked at what is inside
    default: return null
  }
}

/** The same for a column of a file that a person adds: they have it before them and look at each column, so nobody has to be asked. What is shown can also be counted by. */
export function rightInFile({ name, type }: { name: string; type: ColumnType }, isKey: boolean): ColumnRight[] {
  const words = wordsOf(name)
  const has = (list: ReadonlySet<string>): boolean => words.some((word) => list.has(word))
  // "Number of visits"
  const isCount = has(COUNTED) || ['number', 'no', 'nr'].some((word) => words.includes(word) && words[words.indexOf(word) + 1] === 'of')
  switch (type) {
    case 'decimal': return has(NOT_ADDED) ? ['show'] : ['show', 'add_up']
    case 'whole': return isKey || has(NOT_ADDED) || has(GROUPED) || (has(NAMED) && !isCount) ? ['show', 'group', 'join'] : ['show', 'add_up']
    case 'text': return ['show', 'group', 'join']
    default: return ['show', 'group']
  }
}
