/**
 * The ways to reshape data that people use most (FLW-3), as a form fills them in: put two lists together, sums for groups, days written in
 * another way, an amount that is shared out, and the rows of a file (FIL-3). Each of them is one expression of the package, the list and one field of it, or the file and
 * the columns that are taken, and nothing else is written down: a result that somebody wrote by hand in this shape opens in the same form. Every other result is no recipe, and keeps its own form.
 *
 * What nobody has chosen yet is empty, and an empty choice makes no result.
 */
import { columnAsWritten, type ProposedTable } from '@nexgile/agent-spec/example-table'
import { LANGUAGE_NAMES, parseExpression, type Expr, type ExprType } from '@nexgile/agent-spec/expr'
import { COLUMN_TYPES, type ColumnType, type RowsResult, type TableColumn } from '@nexgile/agent-spec/schema'

/** What stays when an item of one list has no partner in the other one. */
export const KEEPS = ['all', 'left', 'both'] as const
export type Keep = (typeof KEEPS)[number]

export interface KeyPair {
  field: string
  /** Its name in the second list. */
  other: string
}
export interface Merge {
  kind: 'merge'
  /** An expression that gives a list. */
  list: string
  other: string
  keys: readonly KeyPair[]
  keep: Keep | ''
}
export interface Sums {
  kind: 'sums'
  list: string
  by: readonly string[]
  sums: readonly string[]
}
export interface Days {
  kind: 'days'
  list: string
  /** The text takes the place of the day in this field. */
  field: string
  pattern: string
  /** Empty: the one of the workflow. */
  zone: string
  /** Of the names of months and days. Empty: English. */
  language: string
}
export interface Share {
  kind: 'share'
  list: string
  /** An expression that gives a number or an amount. */
  amount: string
  /** The field that says how large each part is beside the others. Empty: all are the same. */
  share: string
  /** What the part is called. */
  field: string
  /** How many digits a part has after the point. Empty: those of the currency, or 2. */
  digits: string
}
export interface Column {
  field: string
  by: 'heading' | 'column'
  /** The heading, or the letter of the column. */
  from: string
  type: ColumnType
  optional: boolean
}
export interface Rows {
  kind: 'rows'
  /** An expression that gives a file. */
  file: string
  /** Empty: the first sheet. */
  sheetBy: '' | 'name' | 'number'
  sheet: string
  /** The number of the row with the headings. Empty: a run looks for it. */
  header: string
  /** Empty: a number that stands there as a text is written as 1234.50. */
  language: string
  columns: readonly Column[]
  /** Only the rows in which these columns have these values. `is`: an expression. */
  where: readonly Where[]
}
export interface Where { field: string; is: string }
export type Recipe = Merge | Sums | Days | Share | Rows
export type RecipeKind = Recipe['kind']
/** In the order in which they are offered. */
export const RECIPE_KINDS: readonly RecipeKind[] = ['rows', 'merge', 'sums', 'share', 'days']

export const NEW: Readonly<{ [K in RecipeKind]: Extract<Recipe, { kind: K }> }> = {
  merge: { kind: 'merge', list: '', other: '', keys: [{ field: '', other: '' }], keep: '' },
  sums: { kind: 'sums', list: '', by: [], sums: [] },
  days: { kind: 'days', list: '', field: '', pattern: '', zone: '', language: '' },
  share: { kind: 'share', list: '', amount: '', share: '', field: '', digits: '' },
  rows: { kind: 'rows', file: '', sheetBy: '', sheet: '', header: '', language: '', columns: [], where: [] },
}
export const NEW_COLUMN: Column = { field: '', by: 'heading', from: '', type: 'text', optional: false }

// --- To the package ---------------------------------------------------------------------------------------------------------------------

const quote = (text: string): string => `"${text.replaceAll(/[\\"]/g, '\\$&')}"`
const FIELD = /^[A-Za-z_]\w*$/
/** What the new field of a share can be called. */
export const isPartName = (text: string): boolean => /^[A-Za-z_][\w-]{0,63}$/.test(text.trim())

/** What still has to be chosen, by the names of its fields. */
export function openIn(recipe: Recipe): ReadonlySet<string> {
  const open = Object.entries(recipe).filter(([name, value]) => (value === '' || (Array.isArray(value) && value.length === 0)) && !MAY_BE_EMPTY.has(name)).map(([name]) => name)
  if (recipe.kind === 'rows') {
    if (recipe.sheetBy === 'name' ? recipe.sheet.trim() === '' : recipe.sheetBy === 'number' && !isBetween(recipe.sheet, MOST_SHEETS)) open.push('sheet')
    if (recipe.header.trim() !== '' && !isBetween(recipe.header, MOST_ROWS)) open.push('header')
    if (recipe.columns.some((_, index) => whatIsOpen(recipe.columns, index) !== null)) open.push('columns')
    if (recipe.where.some(({ field, is }, index) => is === '' || !recipe.columns.some((one) => one.field.trim() === field) || recipe.where.some((one, at) => at < index && one.field === field))) open.push('where')
  }
  if (recipe.kind === 'share' && !isPartName(recipe.field)) open.push('field')
  if (recipe.kind === 'merge' && recipe.keys.some(({ field, other }) => field === '' || other === '')) open.push('keys')
  return new Set(open)
}
const MAY_BE_EMPTY = new Set(['zone', 'language', 'share', 'digits', 'sheetBy', 'sheet', 'header', 'where'])
/** What the format allows. */
const [MOST_SHEETS, MOST_ROWS] = [1_000, 1_048_576]
const isBetween = (text: string, most: number): boolean => /^\s*\d{1,7}\s*$/.test(text) && Number(text) >= 1 && Number(text) <= most

/** The recipe with these columns. A condition goes along with its column: under its new name, and away with it. */
export function withColumns(recipe: Rows, columns: readonly Column[]): Rows {
  const isSame = columns.length === recipe.columns.length
  const where = recipe.where.flatMap((one) => {
    const at = recipe.columns.findIndex(({ field }) => field.trim() === one.field)
    const field = isSame && at >= 0 ? columns[at]!.field.trim() : one.field
    return field !== '' && at >= 0 && !columns.some((column) => column.field.trim() === field) ? [] : [{ ...one, field }]
  })
  return { ...recipe, columns, where }
}

/** What is not right yet about one of the columns. */
export function whatIsOpen(columns: readonly Column[], index: number): 'field' | 'name' | 'twice' | 'from' | 'letter' | null {
  const { field, by, from } = columns[index]!
  if (field.trim() === '') return 'field'
  if (!FIELD.test(field.trim())) return 'name'
  if (columns.some((one, at) => at < index && one.field.trim() === field.trim())) return 'twice'
  if (from.trim() === '') return 'from'
  return by === 'column' && !/^[A-Za-z]{1,3}$/.test(from.trim()) ? 'letter' : null
}

const columnFrom = (field: string, { heading, column, type = 'text', optional }: TableColumn): Column => ({ field, ...(column === undefined ? { by: 'heading', from: heading ?? field } : { by: 'column', from: column }), type, optional: optional === true })
/** The table of an example, as a person takes it who changes nothing. */
export const tableOf = ({ head, saysHead, language, columns }: ProposedTable): Pick<Rows, 'header' | 'language' | 'columns'> => ({
  header: saysHead ? String(head) : '', language: language ?? '', columns: columns.map((one) => columnFrom(...columnAsWritten(one))),
})

/** What the file says for a recipe. */
export type Written = string | { each: string; fields: Record<string, string> } | RowsResult

/** Null while something is not chosen. */
export function resultOf(recipe: Recipe): Written | null {
  if (openIn(recipe).size > 0) return null
  switch (recipe.kind) {
    case 'merge': return `merge(${recipe.list}, ${recipe.other}, ${quote(recipe.keys.map(({ field, other }) => (field === other ? field : `${field} = ${other}`)).join(', '))}, ${quote(recipe.keep)})`
    case 'sums': return `group_sum(${recipe.list}, ${quote(recipe.by.join(', '))}, ${quote(recipe.sums.join(', '))})`
    case 'share': return `share_out(${[recipe.list, recipe.amount, quote(recipe.field.trim()), ...(recipe.share === '' ? [] : [quote(recipe.share)]), ...(recipe.digits === '' ? [] : [recipe.digits])].join(', ')})`
    case 'days': return { each: recipe.list, fields: { [recipe.field]: `format_date(\${item.${recipe.field}}, ${[recipe.pattern, recipe.zone, recipe.language].filter(Boolean).map(quote).join(', ')})` } }
    case 'rows': return {
      rows_of: recipe.file, ...sheetOf(recipe), ...(recipe.header.trim() !== '' && { header: Number(recipe.header) }), ...(recipe.language !== '' && { language: recipe.language }),
      columns: Object.fromEntries(recipe.columns.map(({ field, by, from, type, optional }) => [field.trim(), {
        ...(by === 'column' ? { column: from.trim().toUpperCase() } : from.trim() !== field.trim() && { heading: from.trim() }), ...(type !== 'text' && { type }), ...(optional && { optional }),
      }])),
      ...(recipe.where.length > 0 && { where: Object.fromEntries(recipe.where.map(({ field, is }) => [field, is])) }),
    }
  }
}

/** Which sheet the file of the package names. Nothing: the first one. */
export const sheetOf = ({ sheetBy, sheet }: Pick<Rows, 'sheetBy' | 'sheet'>): { sheet?: string | number } => (sheetBy === '' ? {} : { sheet: sheetBy === 'number' ? Number(sheet) : sheet.trim() })

// --- And back ---------------------------------------------------------------------------------------------------------------------------

const textIn = (expr: Expr | undefined): string | null => (expr?.kind === 'literal' && expr.type === 'text' ? expr.value : null)
const PATH = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*$/
/** The names in `plant, currency`, or null when one of them is no name of a field. */
function namesIn(text: string | null): string[] | null {
  const names = text?.split(',').map((one) => one.trim()) ?? []
  return names.length > 0 && names.every((one) => PATH.test(one)) ? names : null
}
function pairsIn(text: string | null): KeyPair[] | null {
  const pairs = text?.split(',').map((one) => one.split('=').map((side) => side.trim())) ?? []
  return pairs.length > 0 && pairs.every((sides) => sides.length <= 2 && sides.every((side) => PATH.test(side))) ? pairs.map(([field, other]) => ({ field: field!, other: other ?? field! })) : null
}
const isKeep = (text: string | null): text is Keep => (KEEPS as readonly (string | null)[]).includes(text)

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const hasOnly = (value: object, names: readonly string[]): boolean => Object.keys(value).every((name) => names.includes(name))
const isText = (value: unknown): value is string | undefined => value === undefined || typeof value === 'string'
function columnIn([field, column]: [string, unknown]): Column | null {
  if (!isObject(column) || !hasOnly(column, ['heading', 'column', 'type', 'optional'])) return null
  const { heading, column: letter, type = 'text', optional = false } = column
  if (!isText(heading) || !isText(letter) || (heading !== undefined && letter !== undefined) || !(COLUMN_TYPES as readonly unknown[]).includes(type) || typeof optional !== 'boolean') return null
  return columnFrom(field, { heading, column: letter, type: type as ColumnType, ...(optional && { optional: true as const }) })
}
function rowsIn(result: object): Rows | null {
  const { rows_of: file, sheet, header, language, columns, where = {} } = result as Record<string, unknown>
  if (!hasOnly(result, ['rows_of', 'sheet', 'header', 'language', 'columns', 'where']) || typeof file !== 'string' || !isObject(columns) || !isObject(where)) return null
  const all = Object.entries(columns).map(columnIn)
  const wanted = Object.entries(where).map(([field, is]) => ({ field, is }))
  if (all.includes(null) || wanted.some(({ is }) => typeof is !== 'string') || !(isText(sheet) || typeof sheet === 'number') || !(header === undefined || typeof header === 'number') || !(language === undefined || LANGUAGE_NAMES.includes(language as string))) return null
  return { kind: 'rows', file, sheetBy: sheet === undefined ? '' : typeof sheet === 'number' ? 'number' : 'name', sheet: String(sheet ?? ''), header: String(header ?? ''), language: (language as string | undefined) ?? '', columns: all as Column[], where: wanted as Where[] }
}

/** The recipe that a result is, or null: then the form cannot say all of it. */
export function recipeOf(result: unknown): Recipe | null {
  if (typeof result === 'string') {
    const parsed = parseExpression(result)
    if (!parsed.ok || parsed.expr.kind !== 'call') return null
    const { name, args } = parsed.expr
    const [first, second, third, fourth] = args
    const written = ({ from, to }: Expr) => result.slice(from, to)
    if (name === 'merge' && (args.length === 3 || args.length === 4)) {
      const [keys, keep] = [pairsIn(textIn(third)), args.length === 3 ? 'all' : textIn(fourth)]
      return keys && isKeep(keep) ? { kind: 'merge', list: written(first!), other: written(second!), keys, keep } : null
    }
    if (name === 'group_sum' && args.length === 3) {
      const [by, sums] = [namesIn(textIn(second)), namesIn(textIn(third))]
      return by && sums ? { kind: 'sums', list: written(first!), by, sums } : null
    }
    if (name === 'share_out' && args.length >= 3 && args.length <= 5) {
      const [field, last] = [textIn(third), args.at(-1)!]
      const digits = args.length > 3 && last.kind === 'literal' && last.type === 'whole' && /^[0-6]$/.test(last.value) ? last.value : ''
      const between = args.slice(3, digits === '' ? undefined : -1)
      const share = between.length === 0 ? '' : between.length === 1 ? textIn(between[0]) : null
      return field !== null && isPartName(field) && share !== null && (share === '' ? between.length === 0 : PATH.test(share)) ? { kind: 'share', list: written(first!), amount: written(second!), share, field, digits } : null
    }
    return null
  }
  if (typeof result === 'object' && result !== null && 'rows_of' in result) return rowsIn(result)
  if (typeof result !== 'object' || result === null || Object.keys(result).length !== 2) return null
  const { each, fields } = result as Record<string, unknown>
  const [entry, ...more] = typeof fields === 'object' && fields !== null ? Object.entries(fields) : []
  if (typeof each !== 'string' || !entry || more.length > 0 || typeof entry[1] !== 'string') return null
  const parsed = parseExpression(entry[1])
  if (!parsed.ok || parsed.expr.kind !== 'call' || parsed.expr.name !== 'format_date') return null
  const [value, pattern, ...places] = parsed.expr.args
  const from = value?.kind === 'reference' && value.reference.root === 'item' ? value.reference.path : []
  const [text, said] = [textIn(pattern), places.map(textIn)]
  if (from.length !== 1 || from[0] !== entry[0] || !FIELD.test(entry[0]) || text === null || said.includes(null)) return null
  const [languages, zones] = [said.filter((one) => LANGUAGE_NAMES.includes(one!)), said.filter((one) => !LANGUAGE_NAMES.includes(one!))]
  return languages.length <= 1 && zones.length <= 1 ? { kind: 'days', list: each, field: entry[0], pattern: text, zone: zones[0] ?? '', language: languages[0] ?? '' } : null
}

/** The field that a recipe makes, when it makes one: what comes out is looked at for it. */
export const madeBy = (recipe: Recipe | null): string | undefined => (recipe?.kind === 'share' ? recipe.field.trim() : undefined)

// --- What can be chosen -----------------------------------------------------------------------------------------------------------------

export interface Choice {
  /** `address.city` for a field of a field. */
  name: string
  type: ExprType
}
const DEEPEST = 4
/** The single values in the items of a list, in the order of their schema. */
export function fieldsOf(list: ExprType | null): Choice[] {
  const below = (type: ExprType, before: string, depth: number): Choice[] => {
    if (type.kind !== 'object') return type.kind === 'list' || type.kind === 'unknown' ? [] : [{ name: before, type }]
    return depth > DEEPEST ? [] : Object.entries(type.fields).flatMap(([name, field]) => below(field.type, before === '' ? name : `${before}.${name}`, depth + 1))
  }
  return list?.kind === 'list' && list.of.kind === 'object' ? below(list.of, '', 0) : []
}
export const isNumber = ({ type }: Choice): boolean => type.kind === 'whole' || type.kind === 'decimal' || type.kind === 'money'
/** Only a field of the item itself: the text is written into it. */
export const isDay = ({ type, name }: Choice): boolean => (type.kind === 'date' || type.kind === 'time') && FIELD.test(name)

/** How a day is written most, with what it looks like. The first ones have no time of the day. */
export const DAY_PATTERNS = ['dd.MM.yyyy', 'yyyy-MM-dd', 'MM/dd/yyyy', 'dd/MM/yyyy', 'yyyyMMdd', 'd MMMM yyyy'] as const
export const TIME_PATTERNS = ['dd.MM.yyyy HH:mm', 'yyyy-MM-dd HH:mm', 'MM/dd/yyyy HH:mm', 'dd/MM/yyyy HH:mm', 'HH:mm'] as const
/** Letters that stand for a name, which another language writes in another way. Words in quotes are no letters of the pattern. */
export const hasNames = (pattern: string): boolean => /MMM|EEE/.test(pattern.replaceAll(/'[^']*'/g, ''))
