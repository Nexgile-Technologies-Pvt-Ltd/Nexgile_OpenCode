/**
 * The text of a SharePoint list (SRC-14, #917): a Markdown table with a row for each entry, so that a search for one
 * country finds its row with the values under their headings. Pure: `sharepoint-lists.ts` reads the list.
 *
 * - **Which columns**: the ones people see in SharePoint, which are neither hidden nor made by SharePoint itself. Microsoft
 *   Graph does not tell which of them the list's default view shows. A calculated column is in, though nobody writes it.
 * - **At most `LOOKUP_COLUMNS_MAX` columns that look something up** (people, terms, entries of other lists), which is all that
 *   SharePoint answers at once, and `COLUMNS_MAX` columns. The text names the ones that are left out.
 * - **Values**: people as their initials, a day as `2026-03-31`, a moment in UTC, a number as it is stored, a percentage
 *   as one, several values with a comma between them, formatted text as plain text.
 */
import { decodeEntities } from './entities.ts'
import { recordOf, textOf, type Json } from './calls.ts'

export const LOOKUP_COLUMNS_MAX = 12
export const COLUMNS_MAX = 60
/** A longer value is cut, and says so. */
export const CELL_MAX_CHARS = 10_000
/** What SharePoint adds to each list, and does not hide. */
const OWN_COLUMNS: ReadonlySet<string> = new Set(['ContentType', 'Attachments', 'ComplianceAssetId', 'Edit', 'DocIcon', 'LinkTitle', 'LinkTitleNoMenu', 'ID'])

export interface ListColumn {
  /** Its name in an entry's `fields`. */
  name: string
  heading: string
  show(value: unknown): string
}

export interface ListColumns {
  shown: ListColumn[]
  /** The headings of columns that people see in SharePoint, and that the text does not have. */
  missing: string[]
}

// ── values ───────────────────────────────────────────────────────────────────

/** "Mia Member" is `MM`, "Member, Mia (Extern)" too, and `mia.member@contoso.com` as well. A name is not in the text. */
export function initialsOf(name: string): string {
  const bare = name.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').trim()
  const [last = '', first] = bare.split(',')
  const words = bare.includes('@') ? bare.split('@')[0]!.split(/[._-]+/) : (first === undefined ? bare : `${first} ${last}`).split(/\s+/)
  const letters = words.flatMap((word) => [...word].find((c) => /[\p{L}\p{N}]/u.test(c)) ?? [])
  return letters.slice(0, 4).join('').toUpperCase() || '?'
}

/** SharePoint stores a day as midnight at the site, in UTC: 1 April in Berlin is `2026-03-31T22:00:00Z`. */
const SITE_AHEAD_MS = 13 * 3_600_000
const dayOf = (at: Date) => new Date(at.getTime() + SITE_AHEAD_MS).toISOString().slice(0, 10)
const momentOf = (at: Date) => `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`

function dateText(value: unknown, format: unknown): string {
  const text = textOf(value)
  if (text === null) return ''
  const at = new Date(text)
  if (!Number.isFinite(at.getTime())) return text
  return format === 'dateOnly' ? dayOf(at) : momentOf(at)
}

function numberText(value: unknown, displayAs?: unknown): string {
  const text = textOf(value)
  const n = Number(text)
  if (text === null || text.trim() === '' || !Number.isFinite(n)) return text ?? ''
  // 0.07 is 7 %, and not 7.000000000000001 %
  return displayAs === 'percentage' ? `${Number((n * 100).toPrecision(12))} %` : String(n)
}

const yesNo = (value: unknown): string => (value === true || value === 'true' || value === 1 || value === '1' ? 'Yes' : value === false || value === 'false' || value === 0 || value === '0' ? 'No' : '')

/** Formatted text as SharePoint stores it, without its tags. */
const plainText = (html: string): string => {
  const said = upToLast(upToLast(html, /<\/style\s*>/gi, /<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ''), /<\/script\s*>/gi, /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
  return decodeEntities(upToLast(upToLast(said, />/g, /<br\b[^>]*>|<\/(?:p|div|li|tr|h[1-6])\s*>/gi, '\n'), />/g, /<[^>]*>/g, '')).replace(/[\u200b\ufeff]/g, '')
}
/** Replaces up to the last of these ends only. Behind it there is no end, and each beginning would look for one up to the end of the text. */
function upToLast(text: string, end: RegExp, what: RegExp, by: string): string {
  const last = [...text.matchAll(end)].at(-1)
  const to = last ? last.index + last[0].length : 0
  return text.slice(0, to).replace(what, by) + text.slice(to)
}

const several = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value])
/** What an entry of another list, a person or a term is called: a text, or an object that says it. */
const nameIn = (value: unknown): string => textOf(value) ?? textOf(recordOf(value).LookupValue) ?? textOf(recordOf(value).Label) ?? textOf(recordOf(value).displayName) ?? textOf(recordOf(value).Email) ?? ''
const names = (value: unknown, show: (name: string) => string = (name) => name): string => several(value).map(nameIn).filter(Boolean).map(show).join(', ')

function linkText(value: unknown): string {
  const { Url, Description } = recordOf(value)
  const [url, words] = [textOf(Url) ?? textOf(value) ?? '', textOf(Description)]
  return words && words !== url ? `${words} (${url})` : url
}

function placeText(value: unknown): string {
  const place = recordOf(value)
  const at = [place.latitude ?? place.Latitude, place.longitude ?? place.Longitude].map(textOf)
  return at.every((n) => n !== null) ? at.join(', ') : nameIn(value)
}

function calculatedText(column: Json, value: unknown): string {
  const { outputType, format } = column
  if (outputType === 'boolean') return yesNo(value)
  if (outputType === 'dateTime') return dateText(value, format)
  return outputType === 'number' || outputType === 'currency' ? numberText(value) : anything(value)
}

/** A value of a kind we do not know: what can be read of it. */
const anything = (value: unknown): string => (typeof value === 'boolean' ? yesNo(value) : several(value).map(nameIn).filter(Boolean).join(', '))

// ── columns ──────────────────────────────────────────────────────────────────

/** What a column shows; null: nothing that is text. */
function shownBy(column: Json): ((value: unknown) => string) | null {
  const of = (facet: string): Json | null => (column[facet] === undefined || column[facet] === null ? null : recordOf(column[facet]))
  if (of('thumbnail')) return null
  if (of('personOrGroup')) return (value) => names(value, initialsOf)
  const [date, number, calculated, text] = [of('dateTime'), of('number'), of('calculated'), of('text')]
  if (date) return (value) => dateText(value, date.format)
  if (number) return (value) => numberText(value, number.displayAs)
  if (of('currency')) return (value) => numberText(value)
  if (of('boolean')) return yesNo
  if (calculated) return (value) => calculatedText(calculated, value)
  if (of('hyperlinkOrPicture')) return linkText
  if (of('geolocation')) return placeText
  if (text?.textType === 'richText') return (value) => plainText(textOf(value) ?? '')
  if (text) return (value) => textOf(value) ?? ''
  if (of('choice') || of('lookup') || of('term')) return names
  return anything
}

const looksUp = (column: Json): boolean => ['lookup', 'personOrGroup', 'term'].some((facet) => column[facet] !== undefined && column[facet] !== null)
/** SharePoint's own names begin with `_`; a name that begins with a letter such as Ü is written `_x00dc_…`. */
const isOwn = (name: string): boolean => OWN_COLUMNS.has(name) || /^_(?!x[0-9a-f]{4}_)/i.test(name)
/** Nobody can write it, and it is not SharePoint's own: it is calculated, or comes with a column that looks something up. */
const isDerived = (column: Json): boolean => (column.calculated !== undefined && column.calculated !== null) || textOf(recordOf(column.lookup).primaryLookupColumnId) !== null

export function listColumnsOf(given: readonly Json[]): ListColumns {
  const shown: ListColumn[] = []
  const missing: string[] = []
  let lookups = 0
  for (const column of given) {
    const name = textOf(column.name)
    if (!name || column.hidden === true || column.columnGroup === '_Hidden' || isOwn(name) || (column.readOnly === true && !isDerived(column))) continue
    const heading = textOf(column.displayName) ?? name
    const locale = textOf(recordOf(column.currency).locale)
    const show = shownBy(column)
    if (!show || shown.length >= COLUMNS_MAX || (looksUp(column) && lookups >= LOOKUP_COLUMNS_MAX)) {
      missing.push(heading)
      continue
    }
    if (looksUp(column)) lookups++
    shown.push({ name, heading: locale ? `${heading} (currency of ${locale})` : heading, show })
  }
  return { shown, missing }
}

/** The query that asks for these columns: a column that looks something up answers a number unless it is named. */
export const fieldsQuery = ({ shown }: ListColumns): string => `$expand=fields($select=${['id', ...shown.map((c) => c.name)].map(encodeURIComponent).join(',')})`

// ── the text ─────────────────────────────────────────────────────────────────

/** A value on one line of a table. */
export function cellOf(text: string): string {
  const line = text
    .toWellFormed()
    .split(/[\r\n\u2028\u2029\v\f]+/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' / ')
  const chars = [...line]
  return (chars.length > CELL_MAX_CHARS ? `${chars.slice(0, CELL_MAX_CHARS).join('')} [cut after ${CELL_MAX_CHARS} characters]` : line).replaceAll('|', '\\|')
}
const lineOf = (cells: readonly string[]) => `| ${cells.join(' | ')} |`

/**
 * What a row says in a column. A value that looks something up is only a number when SharePoint does not name it (any
 * more): it is `?`, and not an empty cell, which would say that nothing is there.
 */
function valueOf(fields: Json, { name, show }: ListColumn): string {
  // SharePoint's own service writes a name that begins with `_` with `OData_` in front
  const value = fields[name] ?? fields[`OData_${name}`]
  if (value !== undefined && value !== null) return show(value)
  const numbers = fields[`${name}LookupId`]
  return several(numbers).some((n) => textOf(n) !== null) ? '?' : ''
}

export interface ListText {
  name: string
  description: string | null
  /** The ids of the rows in this file, when the list is split. */
  ids: { from: number; to: number } | null
  columns: ListColumns
  rows: ReadonlyArray<{ id: number; fields: Json }>
}

export function listMarkdown({ name, description, ids, columns, rows }: ListText): string {
  const said = [
    ids ? `This file has the rows of the SharePoint list with the IDs ${ids.from} to ${ids.to}.` : 'This is a SharePoint list.',
    'ID is the number of a row in SharePoint. People are shown by their initials, and times in UTC.',
    ...(columns.missing.length > 0 ? [`Not included: ${columns.missing.map((heading) => `the column "${cellOf(heading)}"`).join(', ')}.`] : []),
  ].join(' ')
  return [
    `# ${cellOf(name)}`,
    ...(description?.trim() ? [description.trim()] : []),
    said,
    [lineOf(['ID', ...columns.shown.map((c) => cellOf(c.heading))]), lineOf(['---', ...columns.shown.map(() => '---')]), ...rows.map((row) => lineOf([String(row.id), ...columns.shown.map((c) => cellOf(valueOf(row.fields, c)))]))].join('\n'),
    '',
  ].join('\n\n')
}
