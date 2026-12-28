/**
 * The ways to reshape data that people use most (FLW-3), as a form fills them in: put two lists together, sums for groups, and days written
 * in another way. Each of them is one expression of the package, or the list and one field of it, and nothing else is written down: a result
 * that somebody wrote by hand in this shape opens in the same form. Every other result is no recipe, and keeps its own form.
 *
 * What nobody has chosen yet is empty, and an empty choice makes no result.
 */
import { LANGUAGE_NAMES, parseExpression, type Expr, type ExprType } from '@nexgile/agent-spec/expr'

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
export type Recipe = Merge | Sums | Days
export type RecipeKind = Recipe['kind']
export const RECIPE_KINDS: readonly RecipeKind[] = ['merge', 'sums', 'days']

export const NEW: Readonly<{ [K in RecipeKind]: Extract<Recipe, { kind: K }> }> = {
  merge: { kind: 'merge', list: '', other: '', keys: [{ field: '', other: '' }], keep: '' },
  sums: { kind: 'sums', list: '', by: [], sums: [] },
  days: { kind: 'days', list: '', field: '', pattern: '', zone: '', language: '' },
}

// --- To the package ---------------------------------------------------------------------------------------------------------------------

const quote = (text: string): string => `"${text.replaceAll(/[\\"]/g, '\\$&')}"`
const FIELD = /^[A-Za-z_]\w*$/

/** What still has to be chosen, by the names of its fields. */
export function openIn(recipe: Recipe): ReadonlySet<string> {
  const open = Object.entries(recipe).filter(([name, value]) => (value === '' || (Array.isArray(value) && value.length === 0)) && !MAY_BE_EMPTY.has(name)).map(([name]) => name)
  if (recipe.kind === 'merge' && recipe.keys.some(({ field, other }) => field === '' || other === '')) open.push('keys')
  return new Set(open)
}
const MAY_BE_EMPTY = new Set(['zone', 'language'])

/** What the file says for a recipe. */
export type Written = string | { each: string; fields: Record<string, string> }

/** Null while something is not chosen. */
export function resultOf(recipe: Recipe): Written | null {
  if (openIn(recipe).size > 0) return null
  switch (recipe.kind) {
    case 'merge': return `merge(${recipe.list}, ${recipe.other}, ${quote(recipe.keys.map(({ field, other }) => (field === other ? field : `${field} = ${other}`)).join(', '))}, ${quote(recipe.keep)})`
    case 'sums': return `group_sum(${recipe.list}, ${quote(recipe.by.join(', '))}, ${quote(recipe.sums.join(', '))})`
    case 'days': return { each: recipe.list, fields: { [recipe.field]: `format_date(\${item.${recipe.field}}, ${[recipe.pattern, recipe.zone, recipe.language].filter(Boolean).map(quote).join(', ')})` } }
  }
}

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
    return null
  }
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
