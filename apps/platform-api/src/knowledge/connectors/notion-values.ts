/**
 * What the values of a Notion database say as text (SRC-12, #915): the lines at the top of a row's page, and the table with
 * a row for each page. Pure: `notion.ts` reads them. The shapes are the ones of
 * https://developers.notion.com/reference/page-property-values and https://developers.notion.com/reference/property-object.
 *
 * - **People** are their initials (`initialsOf`); without the capability to read users, Notion gives no name, and they are
 *   `somebody`. A day is `2026-03-31`, a moment is in UTC, a percentage is one.
 * - **Relations** are the titles of the pages, where this source has them. Notion gives the first 25.
 * - **Files** are named and not copied. A button has no value.
 * - **`rowDigest`** changes with what somebody wrote in the row, and with the names of its columns. Formulas and rollups are
 *   in the text as they were when it was copied, and not in the digest: `now()` would make a new version each hour.
 */
import { createHash } from 'node:crypto'
import { listOf, recordOf, textOf, type Json } from './connection-reader.ts'
import { cellOf, COLUMNS_MAX, initialsOf } from './sharepoint-list-text.ts'

export interface NotionColumn {
  name: string
  type: string
  /** The currency of a number, or that it is a percentage. */
  format: string | null
}
export interface NotionColumns {
  shown: NotionColumn[]
  /** The names of columns that the text does not have. */
  missing: string[]
}
/** The title of a page by its id; null for one that this source does not have. */
export type TitleOf = (id: string) => string | null

const TYPES = new Set([
  'title', 'rich_text', 'number', 'select', 'status', 'multi_select', 'date', 'people', 'files', 'checkbox', 'url', 'email', 'phone_number', 'formula', 'relation', 'rollup', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'unique_id',
  'verification', 'place',
])
/** They change without anybody writing in the row, or with everything that is written. */
const NOT_WRITTEN = new Set(['formula', 'rollup', 'last_edited_time', 'last_edited_by', 'button'])

/** The columns of a data source, its title first. */
export function notionColumns(properties: unknown): NotionColumns {
  const all = Object.entries(recordOf(properties)).map(([key, value]) => ({ key, column: recordOf(value) }))
  const shown: NotionColumn[] = []
  const missing: string[] = []
  for (const { key, column } of [...all.filter((c) => c.column.type === 'title'), ...all.filter((c) => c.column.type !== 'title')]) {
    const type = textOf(column.type) ?? ''
    if (type === 'button') continue
    if (!TYPES.has(type) || shown.length >= COLUMNS_MAX) missing.push(key)
    else shown.push({ name: key, type, format: type === 'number' ? textOf(recordOf(column.number).format) : null })
  }
  return { shown, missing }
}

// ── values ───────────────────────────────────────────────────────────────────

function moment(value: unknown): string {
  const text = textOf(value)
  if (text === null) return ''
  if (!text.includes('T')) return text
  const at = new Date(text)
  return Number.isFinite(at.getTime()) ? `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC` : text
}
const dates = (value: unknown): string => {
  const { start, end } = recordOf(value)
  return [moment(start), moment(end)].filter(Boolean).join(' to ')
}

/** The words of a text of Notion, whose parts carry their form and their links. */
export const notionWords = (parts: unknown): string =>
  listOf(parts)
    .map((part) => {
      const [words, href] = [textOf(part.plain_text) ?? '', textOf(part.href)]
      const mention = recordOf(part.mention)
      if (part.type === 'mention' && mention.type === 'user') return words.replace(/^@/, '') ? initialsOf(words.replace(/^@/, '')) : 'somebody'
      return href && /^https?:\/\//i.test(href) && href !== words && part.type === 'text' ? `${words} (${href})` : words
    })
    .join('')

function person(value: Json): string {
  const name = textOf(value.name)
  if (!name) return 'somebody'
  return value.object === 'group' || value.type === 'bot' ? name : initialsOf(name)
}

/** What a property of a page says; empty when nothing is in it. */
export function notionValue(property: unknown, titleOf: TitleOf = () => null, format: string | null = null): string {
  const given = recordOf(property)
  const type = textOf(given.type) ?? ''
  const value = given[type]
  const names = (values: unknown) => listOf(values).map((v) => textOf(v.name) ?? '').filter(Boolean).join(', ')
  switch (type) {
    case 'title':
    case 'rich_text':
      return notionWords(value)
    case 'number':
      if (typeof value !== 'number') return ''
      // 0.07 is 7 %, and not 7.000000000000001 %
      return format === 'percent' ? `${Number((value * 100).toPrecision(12))} %` : String(value)
    case 'select':
    case 'status':
      return textOf(recordOf(value).name) ?? ''
    case 'multi_select':
      return names(value)
    case 'date':
      return dates(value)
    case 'people':
      return listOf(value).map(person).join(', ')
    case 'created_by':
    case 'last_edited_by':
      return value === null || value === undefined ? '' : person(recordOf(value))
    case 'files':
      return listOf(value).map((f) => `${textOf(f.name) ?? 'a file'} (not included)`).join(', ')
    case 'checkbox':
      return value === true ? 'Yes' : value === false ? 'No' : ''
    case 'url':
    case 'email':
    case 'phone_number':
      return textOf(value) ?? ''
    case 'created_time':
    case 'last_edited_time':
      return moment(value)
    case 'unique_id': {
      const { prefix, number } = recordOf(value)
      return typeof number === 'number' ? [textOf(prefix), String(number)].filter(Boolean).join('-') : ''
    }
    case 'relation':
      return [...listOf(value).map((v) => titleOf(textOf(v.id)?.toLowerCase() ?? '') ?? 'another page'), ...(given.has_more === true ? ['…'] : [])].join(', ')
    case 'formula': {
      const formula = recordOf(value)
      if (formula.type === 'boolean') return notionValue({ type: 'checkbox', checkbox: formula.boolean })
      return formula.type === 'date' ? dates(formula.date) : (textOf(formula[textOf(formula.type) ?? '']) ?? '')
    }
    case 'rollup': {
      const rollup = recordOf(value)
      if (rollup.type === 'array') return listOf(rollup.array).map((v) => notionValue(v, titleOf)).filter(Boolean).join(', ')
      return rollup.type === 'date' ? dates(rollup.date) : (textOf(rollup[textOf(rollup.type) ?? '']) ?? '')
    }
    case 'verification':
      return textOf(recordOf(value).state) ?? ''
    case 'place': {
      const { name, address } = recordOf(value)
      return [...new Set([textOf(name), textOf(address)])].filter(Boolean).join(', ')
    }
    default:
      return ''
  }
}

/** The title of a page, which is one of its properties; empty when it has none. */
export const notionTitle = (page: Json): string => notionWords(recordOf(Object.values(recordOf(page.properties)).find((p) => recordOf(p).type === 'title')).title).replace(/\s+/g, ' ').trim()

/** The pages that the relations of a page name. */
export const relatedPages = (page: Json): string[] =>
  Object.values(recordOf(page.properties)).flatMap((property) => {
    const { type, relation, rollup } = recordOf(property)
    const lists = type === 'relation' ? [relation] : type === 'rollup' ? listOf(recordOf(rollup).array).map((v) => v.relation) : []
    return lists.flatMap((list) => listOf(list).map((v) => textOf(v.id)?.toLowerCase() ?? '')).filter(Boolean)
  })

export function rowDigest(page: Json): string {
  const written = Object.entries(recordOf(page.properties))
    .map(([name, property]) => {
      const { type, ...given } = recordOf(property)
      if (NOT_WRITTEN.has(String(type))) return [name, type]
      const value = given[String(type)]
      const ids = type === 'people' || type === 'relation' || type === 'created_by'
      return [name, type, ids ? (Array.isArray(value) ? listOf(value) : [recordOf(value)]).map((v) => textOf(v.id)) : notionValue(property)]
    })
    .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1))
  return createHash('sha256').update(JSON.stringify(written)).digest('hex').slice(0, 24)
}

// ── texts ────────────────────────────────────────────────────────────────────

const HOW = 'People are shown by their initials, and times in UTC.'
const heading = (title: string) => `# ${cellOf(title) || 'Untitled'}`

/** The top of a row's page: its values, one a line. A row without any other value has only its title. */
export function rowText({ page, table, columns, titleOf }: { page: Json; table: string | null; columns: NotionColumns; titleOf: TitleOf }): string {
  const properties = recordOf(page.properties)
  const lines = columns.shown.flatMap(({ name, type, format }) => {
    const value = type === 'title' ? '' : cellOf(notionValue(properties[name], titleOf, format)).replaceAll('\\|', '|')
    return value ? [`- ${name.replace(/\s+/g, ' ')}: ${value}`] : []
  })
  return [
    heading(notionTitle(page)),
    `This is a row of the Notion table${table ? ` "${table.replace(/\s+/g, ' ').trim()}"` : ''}. ${HOW}`,
    ...(lines.length > 0 ? [lines.join('\n')] : []),
  ].join('\n\n')
}

/** The rows of a table, or `part` of them. */
export function tableText({ title, description, part, columns, rows, titleOf }: { title: string; description: string; part: { from: number; to: number; of: number } | null; columns: NotionColumns; rows: readonly Json[]; titleOf: TitleOf }): string {
  const { shown, missing } = columns
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`
  const said = [
    part ? `This file has the rows ${part.from} to ${part.to} of ${part.of} of a Notion table, in the order in which they were made.` : 'This is a Notion table, with its rows in the order in which they were made.',
    HOW,
    ...(missing.length > 0 ? [`Not included: ${missing.map((name) => `the column "${cellOf(name)}"`).join(', ')}.`] : []),
  ].join(' ')
  return [
    heading(title),
    ...(description.trim() ? [description.trim()] : []),
    said,
    [
      line(shown.map((c) => cellOf(c.name + (c.format && !['number', 'percent', 'number_with_commas'].includes(c.format) ? ` (${c.format.replace(/_/g, ' ')})` : '')))),
      line(shown.map(() => '---')),
      ...rows.map((row) => line(shown.map((c) => cellOf(notionValue(recordOf(row.properties)[c.name], titleOf, c.format))))),
    ].join('\n'),
    '',
  ].join('\n\n')
}
