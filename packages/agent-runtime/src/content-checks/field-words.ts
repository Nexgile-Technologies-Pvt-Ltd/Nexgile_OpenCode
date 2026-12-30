/**
 * What the name of a field says about its value: in `{ "passport_number": 12345678 }` and `{ "customer": { "name": "Klein" } }` the word that
 * makes the value personal data stands beside it and not in it.
 */
import type { Json } from '../contracts/index.ts'
import { besideWords } from './find-more.ts'
import { labelOf, wordsOfField } from './meaning/labels.ts'

/** A longer value speaks for itself. */
const LONGEST = 300
/** They hold others and say nothing: `{ "data": { "name": … } }`. */
const HOLDERS = /^(?:data|items?|results?|rows?|records?|values?|input|output|body|payload|fields?|list|entries|entry|answers?|content|json|response|request|object|details|properties|attributes|elements?|nodes?)$/i

/** Forms, custom fields and lists of contacts say it beside the value: `{ "label": "Telefon", "value": "0431 1234567" }`, `{ "system": "phone", "value": … }`. */
const SAYS_WHAT = ['label', 'name', 'field', 'key', 'title', 'question', 'type', 'system', 'kind', 'id'] as const
const HOLDS_VALUE = /^(?:values?|val|answers?|content|text|number|response)$/i

/** The words to read before a value, such as `customer name: `, or `''` when its field says nothing that matters here. */
export class FieldWords {
  private readonly known = new Map<string, string>()

  before(fields: readonly string[], value: string): string {
    const field = fields.at(-1)
    if (field === undefined || value.length > LONGEST) return ''
    const holder = fields.at(-2)
    const id = holder === undefined ? field : `${holder}\n${field}`
    let words = this.known.get(id)
    if (words === undefined) this.known.set(id, (words = wordsBefore(field, holder)))
    return words
  }
}

/** The kind of a value, as databases and forms write it between a field and its value: `{ "Geburtsdatum": { "date": { "start": … } } }`. */
const KINDS_OF_VALUES = /^(?:date|start|text|string|plain_?text|rich_?text|formatted|display|raw|native|current|[SNLM]|(?:string|integer|double|timestamp|array|map|date|text|number)_?value)$/i

/** The names of the fields around `key` of `node`, or what stands beside it when `key` says nothing. */
export function fieldsAt(words: FieldWords, fields: readonly string[], node: Readonly<Record<string, Json>>, key: string): readonly string[] {
  if (HOLDS_VALUE.test(key))
    for (const beside of SAYS_WHAT) {
      const said = Object.hasOwn(node, beside) ? node[beside] : undefined
      if (beside !== key && typeof said === 'string' && words.before([said], '') !== '') return [said]
    }
  // it says nothing itself, so the field around it still holds
  return fields.length > 0 && (HOLDERS.test(key) || KINDS_OF_VALUES.test(key)) ? fields : [...fields.slice(-1), key]
}

const NAMES_OF_COLUMNS = /^(?:col(?:umn)?s?|column_?names?|fields|headers?|heads?|names|schema|keys)$/i
const ROWS = /^(?:rows|values|data|records|tuples|items|results?|body)$/i
/** So many rows say whether the first cell of each names the second. */
const ROWS_READ = 20

/** What stands over the columns of `{ "columns": ["phone"], "rows": [["0431 1234567"]] }`, for its field with the rows. */
export function headsBeside(node: Readonly<Record<string, Json>>, key: string): readonly string[] | null {
  if (!ROWS.test(key) || !isRows(node[key])) return null
  for (const [name, item] of Object.entries(node)) {
    if (name === key || !NAMES_OF_COLUMNS.test(name)) continue
    const columns: Json | undefined = Array.isArray(item) ? item : item !== null && typeof item === 'object' && !Array.isArray(item) ? (item as { fields?: Json }).fields : undefined
    if (!Array.isArray(columns)) continue
    return columns.map((column) => {
      const said = column !== null && typeof column === 'object' && !Array.isArray(column) ? (['name', 'label', 'title', 'key', 'columnName', 'column_name'] as const).map((one) => (column as Record<string, Json>)[one]).find((one) => typeof one === 'string') : column
      return typeof said === 'string' ? said : ''
    })
  }
  return null
}

const isRows = (node: Json | undefined): node is Json[][] => Array.isArray(node) && node.length > 0 && node.every(Array.isArray)

/**
 * What says which field a cell of rows is: the first row, as a sheet has it (`[["Telefon"], ["0431 1234567"]]`), or the first cell of each
 * row (`[["Telefon", "0431 1234567"], …]`). Null when nothing does.
 */
export function fieldOfCells(words: FieldWords, node: readonly Json[], heads: readonly string[] | null): ((row: number, column: number) => string | null) | null {
  if (!isRows(node as Json[])) return null
  const says = (cell: Json | undefined) => typeof cell === 'string' && cell.length <= 80 && words.before([cell], '') !== ''
  if (heads) return heads.some(says) ? (_, column) => heads[column] || null : null
  const rows = node as readonly Json[][]
  const first = rows[0]!
  const named = first.filter(says).length
  if (first.length === 2 && named < 2 && rows.slice(0, ROWS_READ).filter((row) => row.length === 2 && says(row[0]) && !says(row[1])).length > (named > 0 ? 1 : 0)) return (row, column) => (column === 1 && typeof rows[row]![0] === 'string' ? (rows[row]![0] as string) : null)
  return named > 0 && rows.length > 1 ? (row, column) => (row > 0 && typeof first[column] === 'string' ? (first[column] as string) : null) : null
}

function wordsBefore(field: string, holder: string | undefined): string {
  if (field.length > 80) return ''
  const own = wordsOfField(field)
  const whole = holder === undefined || holder.length > 80 || HOLDERS.test(holder) ? own : `${wordsOfField(holder)} ${own}`
  const says = (words: string) => labelOf(words) !== null || besideWords(words)
  return says(whole) ? `${whole}: ` : says(own) && labelOf(own) !== 'maybe_name' ? `${own}: ` : ''
}
