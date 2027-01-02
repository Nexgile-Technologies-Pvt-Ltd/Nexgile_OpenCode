/**
 * The functions that make another list out of a list, or one value: `where`, `sort`, `first`, `unique`, `pick`, `sum` and `join`. The field of
 * an item is named in quotes, as a path from the item on: "amount", "customer.country". It is written in the package and never comes from a
 * value, so the check knows its type.
 */
import { startOf } from '../cut/index.ts'
import { whyNotAsked } from './comparable.ts'
import type { CheckedArg, Complain, ExprFunction, Tools } from './functions.ts'
import { TooLarge, add, compare, wholeNumber } from './number.ts'
import type { Exact } from './number.ts'
import type { CompareOp } from './tree.ts'
import { DECIMAL, TEXT, isNumber, sayType } from './types.ts'
import type { ExprField, ExprType } from './types.ts'
import { fieldOf, isMissing, isSame, normal, order, readValue } from './values.ts'
import type { Value } from './values.ts'

export type ListType = Extract<ExprType, { kind: 'list' }>
export const ANY_LIST: ListType = { kind: 'list', of: { kind: 'unknown' } }

/** The most items of a list that a function makes, as many as a file can bring, and the most characters of a text that it reads or writes. */
export const MOST_ITEMS = 200_000
export const MOST_TEXT = 5_000_000

const OPS: readonly string[] = ['==', '!=', '<', '<=', '>', '>='] satisfies readonly CompareOp[]

/** The text of an argument that has to stand there in quotes, or null. */
export const quoted = (arg: CheckedArg | undefined): string | null => (arg?.expr.kind === 'literal' && arg.expr.type === 'text' ? arg.expr.value : null)

export function listOf(name: string, arg: CheckedArg | undefined, complain: Complain): ListType | null {
  if (!arg?.type) return null
  if (arg.type.kind === 'list') return arg.type
  complain('wrong_type', `${name} needs a list, and this is ${sayType(arg.type)}.`, arg)
  return null
}

/** What stands in the field of an item. `optional`: it, or a group around it, may be missing. */
export function fieldAt(item: ExprType, path: string): ExprField | null {
  let type = item
  let optional = false
  for (const name of path.split('.')) {
    const field: ExprField | undefined = type.kind === 'object' && Object.hasOwn(type.fields, name) ? type.fields[name] : undefined
    if (!field) return null
    type = field.type
    optional ||= field.optional === true
  }
  return { type, optional }
}

/** Reads the name of a field, and says what is wrong with it. `path`: the name, when the argument holds several. */
export function namedField(name: string, list: ListType, arg: CheckedArg | undefined, complain: Complain, path = quoted(arg)): ExprField | null {
  if (list.of.kind !== 'object') {
    complain('wrong_arguments', `The items of this list have no fields: each is ${sayType(list.of)}.`, arg)
    return null
  }
  if (path === null) {
    complain('wrong_arguments', `${name} needs the name of a field in quotes, such as "${Object.keys(list.of.fields)[0] ?? 'amount'}".`, arg)
    return null
  }
  const field = fieldAt(list.of, path)
  if (!field) complain('unknown_field', `The items of this list have no field "${startOf(path, 60)}". They have ${Object.keys(list.of.fields).slice(0, 12).join(', ')}.`, arg)
  return field
}

/** What the items are, or what stands in one of their fields when a field is named. */
function cellsOf(name: string, args: readonly CheckedArg[], at: number, complain: Complain): { list: ListType; cell: ExprField } | null {
  const list = listOf(name, args[0], complain)
  if (!list) return null
  if (args[at]) {
    const cell = namedField(name, list, args[at], complain)
    return cell && { list, cell }
  }
  if (list.of.kind === 'object') {
    complain('wrong_arguments', `The items of this list are objects. Name the field: ${name}(…, "${Object.keys(list.of.fields)[0] ?? 'amount'}").`, args[0])
    return null
  }
  return { list, cell: { type: list.of, optional: list.gaps === true } }
}

/**
 * The type of an item whose field is surely there: the groups around it are too. `is`: the text that stands in it. When this is the currency of
 * an amount beside it, the currency of that amount is known from now on.
 */
function withField(item: ExprType, [name, ...rest]: readonly string[], is: string | null): ExprType {
  if (item.kind !== 'object' || name === undefined) return item
  const fields = { ...item.fields, [name]: { type: withField(item.fields[name]!.type, rest, is) } }
  const { type } = fields[name]!
  // an amount is only there with its currency: without it the field cannot be read
  if (rest.length === 0 && type.kind === 'money' && type.currencyField !== undefined && Object.hasOwn(fields, type.currencyField)) fields[type.currencyField] = { type: fields[type.currencyField]!.type }
  if (rest.length === 0 && is !== null) {
    for (const [other, field] of Object.entries(fields)) if (field.type.kind === 'money' && field.type.currencyField === name) fields[other] = { ...field, type: { kind: 'money', currency: is } }
  }
  return { kind: 'object', fields }
}

const without = ({ of }: ListType, more: Partial<ListType> = {}): ListType => ({ kind: 'list', of, ...more })
export const mostOf = ({ most }: ListType) => (most === undefined ? {} : { most })
export const leastOf = ({ least }: ListType, most = Infinity) => (least ? { least: Math.min(least, most) } : {})

// ── in the run ───────────────────────────────────────────────────────────────

export function itemOf(item: unknown, type: ExprType, tools: Tools): Value {
  const read = readValue(item, type)
  return read.ok ? read.value : tools.fail(item === null || item === undefined ? 'missing' : 'wrong_value', `An item of the list ${read.message}.`)
}

export const itemsOf = (value: Value | undefined, tools: Tools): Extract<Value, { kind: 'list' }> => (value?.kind === 'list' ? value : tools.fail('wrong_type', 'A list is expected here.'))
export const textIn = (value: Value | undefined): string | null => (value?.kind === 'text' ? value.text : null)

/** What stands in a field of an item, still as JSON, and the group in which it stands. */
export function valueAt(item: unknown, of: ExprType, path: string): { json: unknown; type: ExprType; holder: unknown } {
  const names = path.split('.')
  const last = names.pop()!
  const holder = names.reduce(fieldOf, item)
  return { json: fieldOf(holder, last), type: fieldAt(of, path)!.type, holder }
}

/** One item with what stands in its field, or null when nothing does. */
export function cellOf(item: unknown, of: ExprType, path: string | null, tools: Tools): Value | null {
  tools.spend(8)
  if (path === null) return isMissing(item) ? null : itemOf(item, of, tools)
  const { json, type, holder } = valueAt(item, of, path)
  if (isMissing(json)) return null
  const read = readValue(json, type, (field) => fieldOf(holder, field))
  return read.ok ? read.value : tools.fail('wrong_value', `The field "${path}" of an item ${read.message}.`)
}

function everyCell(list: Extract<Value, { kind: 'list' }>, path: string | null, tools: Tools): Value[] {
  return list.items.map((item) => cellOf(item, list.of, path, tools) ?? tools.fail('missing', path === null ? 'An item of the list is missing.' : `An item of the list has no "${path}". Take only those that have one: where(…, "${path}").`))
}

/** Texts in the order of their letters, small and capital ones alike. The same on every machine, so it knows no language: "ä" comes after "z". */
export function orderOfTexts(a: string, b: string): number {
  const [left, right] = [a.toLowerCase(), b.toLowerCase()]
  return left < right ? -1 : left > right ? 1 : a < b ? -1 : a > b ? 1 : 0
}

function orderOf(a: Value, b: Value, tools: Tools): number {
  if (a.kind === 'text' && b.kind === 'text') return orderOfTexts(normal(a.text), normal(b.text))
  return order(a, b) ?? tools.fail('wrong_currency', 'Amounts in two currencies cannot be compared.')
}

function holds(op: string, cell: Value, value: Value, tools: Tools): boolean {
  if (op === '==' || op === '!=') return (isSame(cell, value) ?? tools.fail('wrong_currency', 'Amounts in two currencies cannot be compared.')) === (op === '==')
  const ordered = orderOf(cell, value, tools)
  return op === '<' ? ordered < 0 : op === '<=' ? ordered <= 0 : op === '>' ? ordered > 0 : ordered >= 0
}

/** 5, 5.0 and 5.00 are one number. */
function shortest({ num, den }: Exact): string {
  while (den % 10n === 0n && num % 10n === 0n) [num, den] = [num / 10n, den / 10n]
  return `${num}/${den}`
}

/** What makes two cells the same for `unique`. A number is the same as 5 and as 5.00, and an amount only in its currency. */
export function keyOf(value: Value): string {
  switch (value.kind) {
    case 'text': return `t${normal(value.text)}`
    case 'number': return `n${shortest(value.number)}`
    case 'money': return `m${value.currency} ${shortest(value.number)}`
    case 'boolean': return `b${value.is}`
    case 'date': return `d${value.day}`
    case 'time': return `i${value.at}`
    default: return `o${JSON.stringify(value.kind === 'list' ? value.items : value.json)}`
  }
}

export const noValue = (what: string, { type, optional }: ExprField, field: string | null): string | null =>
  type.kind === 'money' && type.lost !== undefined ? `${field === null ? 'An item of this list' : `"${field}"`} is an amount without its currency, and then this stops the run. The step that gives this list has to hand on ${type.lost} in a field beside it.`
  : !optional ? null
  : field === null ? `An item of this list may be null, and then this stops the run. Take "nullable" out of its items where the list comes from.`
  : `"${field}" may be missing in an item, and then this stops the run. Take only the items that have it: ${what}(where(…, "${field}"), "${field}").`

export const isPlain = (type: ExprType): type is Exclude<ExprType, { kind: 'object' | 'list' | 'unknown' }> => type.kind !== 'object' && type.kind !== 'list' && type.kind !== 'unknown'

export const LIST_FUNCTIONS: Readonly<Record<string, ExprFunction>> = {
  where: {
    usage: 'where(list, "field", "==", value) or where(list, "==", value) or where(list, "field")',
    help: 'The items whose field fits, in their order: where(${input.lines}, "amount", ">", 100). The sign is one of ==, !=, <, <=, > and >=. With the field alone: the items that have it. An item without the field never fits.',
    min: 2,
    max: 4,
    check: (args, complain) => {
      const list = listOf('where', args[0], complain)
      if (!list) return ANY_LIST
      const ofFields = list.of.kind === 'object'
      if (args.length === (ofFields ? 3 : 4) || (!ofFields && args.length === 2)) {
        complain('wrong_arguments', ofFields ? 'Write where(list, "field", "==", value), or where(list, "field") for the items that have it.' : 'The items of this list have no fields. Write where(list, "==", value).')
        return list
      }
      const field = ofFields ? namedField('where', list, args[1], complain) : { type: list.of }
      if (!field) return list
      const [sign, value] = args.slice(ofFields ? 2 : 1)
      const { type } = field
      if (sign && type.kind === 'money' && type.currency === null && value?.type && isNumber(value.type)) {
        complain('wrong_currency', `The currency of this amount stands in the field "${type.currencyField ?? 'currency'}". Take the items of one currency first: where(where(…, "${type.currencyField ?? 'currency'}", "==", "EUR"), …).`, value)
      } else if (sign) {
        const op = quoted(sign)
        if (op === null || !OPS.includes(op)) complain('wrong_arguments', 'The sign stands in quotes: one of "==", "!=", "<", "<=", ">" and ">=".', sign)
        else if (value?.type) {
          const problem = whyNotAsked(op as CompareOp, field.type, value.type, null, value.expr)
          if (problem) complain(problem.code, problem.message, value)
        }
      }
      const is = quoted(sign) === '==' ? quoted(value) : null
      return { kind: 'list', of: ofFields ? withField(list.of, quoted(args[1])!.split('.'), is) : list.of, ...mostOf(list) }
    },
    run: ([from, ...more], tools) => {
      const list = itemsOf(from, tools)
      const path = list.of.kind === 'object' ? textIn(more.shift()) : null
      const [sign, value] = more
      const op = textIn(sign)
      const items = list.items.filter((item) => {
        const cell = cellOf(item, list.of, path, tools)
        return cell !== null && (op === null || holds(op, cell, value!, tools))
      })
      return { ...list, items, of: path === null ? list.of : withField(list.of, path.split('.'), op === '==' ? textIn(value) : null) }
    },
  },
  sort: {
    usage: 'sort(list), sort(list, "field") or sort(list, "field", "down")',
    help: 'The items in the order of their value or of a field, the smallest first. With "down" the largest comes first: sort(${input.lines}, "amount", "down"). Those that are equal keep their order. Texts go by their letters, small and capital ones alike.',
    min: 1,
    max: 3,
    check: (args, complain) => {
      const list = listOf('sort', args[0], complain)
      if (!list) return ANY_LIST
      const ofFields = list.of.kind === 'object'
      const way = args[ofFields ? 2 : 1]
      if (way && !['up', 'down'].includes(quoted(way) ?? '')) complain('wrong_arguments', 'The direction is "up" or "down", in quotes.', way)
      if (!ofFields && args.length === 3) complain('wrong_arguments', 'The items of this list have no fields. Write sort(list) or sort(list, "down").', args[1])
      const cells = cellsOf('sort', ofFields ? args : args.slice(0, 1), 1, complain)
      if (cells && (!isPlain(cells.cell.type) || cells.cell.type.kind === 'boolean')) complain('wrong_type', `Only numbers, amounts, dates, times and texts have an order, and this is ${sayType(cells.cell.type)}.`, args[ofFields ? 1 : 0])
      return list
    },
    mayStop: (args) => {
      const cells = cellsOf('sort', args[0]!.type?.kind === 'list' && args[0]!.type.of.kind === 'object' ? args : args.slice(0, 1), 1, () => {})
      return cells && noValue('sort', cells.cell, cells.list.of.kind === 'object' ? quoted(args[1]) : null)
    },
    run: ([from, ...more], tools) => {
      const list = itemsOf(from, tools)
      const path = list.of.kind === 'object' ? textIn(more.shift()) : null
      const isDown = textIn(more[0]) === 'down'
      const cells = everyCell(list, path, tools)
      const places = cells.map((_, place) => place)
      places.sort((a, b) => {
        tools.spend(4)
        return (isDown ? orderOf(cells[b]!, cells[a]!, tools) : orderOf(cells[a]!, cells[b]!, tools)) || a - b
      })
      return { ...list, items: places.map((place) => list.items[place]) }
    },
  },
  first: {
    usage: 'first(list, count)',
    help: 'The first items of the list, at most so many: first(sort(${input.lines}, "amount", "down"), 10). A shorter list stays as it is.',
    min: 2,
    max: 2,
    check: ([from, count], complain) => {
      const list = listOf('first', from, complain)
      if (count?.type && count.type.kind !== 'whole') complain('wrong_type', `The count is a whole number, and this is ${sayType(count.type)}.`, count)
      const fixed = count?.expr.kind === 'literal' && count.expr.type === 'whole' ? Number(count.expr.value) : null
      if (fixed !== null && fixed < 1) complain('wrong_arguments', 'The count is at least 1.', count)
      if (!list) return ANY_LIST
      if (fixed === null) return without(list, { ...mostOf(list), ...(list.gaps && { gaps: true }) })
      return without(list, { most: Math.min(list.most ?? Infinity, fixed), ...leastOf(list, fixed), ...(list.gaps && { gaps: true }) })
    },
    run: ([from, count], tools) => {
      const list = itemsOf(from, tools)
      if (count?.kind !== 'number' || compare(count.number, wholeNumber(0)) < 0) return tools.fail('wrong_value', 'The count is a whole number, and not below zero.')
      const isAll = compare(count.number, wholeNumber(list.items.length)) >= 0
      return isAll ? list : { ...list, items: list.items.slice(0, Number(count.number.num / count.number.den)) }
    },
  },
  unique: {
    usage: 'unique(list) or unique(list, "field")',
    help: 'Each value only once, or of the items with the same value in a field only the first one: unique(${input.lines}, "customerId").',
    min: 1,
    max: 2,
    check: (args, complain) => {
      const list = listOf('unique', args[0], complain)
      if (!list) return ANY_LIST
      const cells = cellsOf('unique', args, 1, complain)
      if (cells && !isPlain(cells.cell.type)) complain('wrong_type', `Only simple values can be compared, and this is ${sayType(cells.cell.type)}.`, args[1] ?? args[0])
      return without(list, { ...mostOf(list), ...leastOf(list, 1) })
    },
    mayStop: (args) => {
      const cells = cellsOf('unique', args, 1, () => {})
      return cells && noValue('unique', cells.cell, quoted(args[1]))
    },
    run: ([from, field], tools) => {
      const list = itemsOf(from, tools)
      const seen = new Set<string>()
      const cells = everyCell(list, textIn(field), tools)
      return { ...list, items: list.items.filter((_, place) => seen.size < seen.add(keyOf(cells[place]!)).size) }
    },
  },
  pick: {
    usage: 'pick(list, "field")',
    help: 'What stands in this field of each item, as a list: max(pick(${input.lines}, "amount")).',
    min: 2,
    max: 2,
    check: (args, complain) => {
      const list = listOf('pick', args[0], complain)
      const cell = list && namedField('pick', list, args[1], complain)
      if (!cell) return ANY_LIST
      if (cell.type.kind === 'money' && cell.type.currency === null) complain('wrong_currency', `The currency of these amounts stands in another field${cell.type.currencyField ? ` ("${cell.type.currencyField}")` : ''}, and pick would lose it. sum, sort and where read it.`, args[1])
      return { kind: 'list', of: cell.type, ...mostOf(list), ...leastOf(list) }
    },
    mayStop: ([list, field]) => {
      const cell = list!.type?.kind === 'list' ? fieldAt(list!.type.of, quoted(field) ?? '') : null
      return cell && noValue('pick', cell, quoted(field))
    },
    run: ([from, field], tools) => {
      const list = itemsOf(from, tools)
      const path = textIn(field)!
      everyCell(list, path, tools)
      return { kind: 'list', items: list.items.map((item) => path.split('.').reduce(fieldOf, item)), of: fieldAt(list.of, path)!.type }
    },
  },
  sum: {
    usage: 'sum(list) or sum(list, "field")',
    help: 'All numbers or amounts of a list together, exactly: sum(${input.lines}, "amount"). Amounts have to be in one currency. The sum of an empty list is 0.',
    min: 1,
    max: 2,
    check: (args, complain) => {
      const cells = cellsOf('sum', args, 1, complain)
      if (!cells) return DECIMAL
      const { type } = cells.cell
      if (type.kind === 'money') return { kind: 'money', currency: type.currency }
      if (!isNumber(type)) complain('wrong_type', `Only numbers and amounts can be added, and this is ${sayType(type)}.${type.kind === 'text' ? ' Write "format: decimal" in the schema where it comes from.' : ''}`, args[1] ?? args[0])
      return type.kind === 'whole' ? type : DECIMAL
    },
    mayStop: (args, mayBeEmpty) => {
      const cells = cellsOf('sum', args, 1, () => {})
      if (!cells) return null
      const { cell } = cells
      if (mayBeEmpty && cell.type.kind === 'money' && cell.type.lost === undefined && cell.type.currency === null) return 'This list may be empty, and then nobody knows the currency of its sum and this stops the run. Ask with len(…) > 0 first.'
      return noValue('sum', cell, quoted(args[1]))
    },
    run: ([from, field], tools) => {
      const list = itemsOf(from, tools)
      const cells = everyCell(list, textIn(field), tools)
      const type = field === undefined ? list.of : fieldAt(list.of, textIn(field)!)!.type
      let total: Exact = wholeNumber(0)
      let currency = type.kind === 'money' ? type.currency : null
      for (const cell of cells) {
        if (cell.kind !== 'number' && cell.kind !== 'money') return tools.fail('wrong_type', 'Only numbers and amounts can be added.')
        if (cell.kind === 'money' && cell.currency !== (currency ??= cell.currency)) return tools.fail('wrong_currency', 'Amounts in two currencies cannot be added. Take those of one currency with where(…).')
        try {
          total = add(total, cell.number)
        } catch (error) {
          if (error instanceof TooLarge) return tools.fail('too_large', 'The sum becomes a number with too many digits.')
          throw error
        }
      }
      if (type.kind !== 'money') return { kind: 'number', number: total }
      return currency === null ? tools.fail('missing', 'The list is empty, so nobody knows the currency of its sum. Ask with len(…) > 0 first.') : { kind: 'money', number: total, currency }
    },
  },
  join: {
    usage: 'join(list, ", ")',
    help: 'The texts of a list as one text, with this between them: join(pick(${input.lines}, "invoiceId"), ", "). An empty list gives an empty text.',
    min: 2,
    max: 2,
    check: (args, complain) => {
      const list = listOf('join', args[0], complain)
      if (list && list.of.kind !== 'text') complain('wrong_type', `join puts texts together, and an item here is ${sayType(list.of)}.${list.of.kind === 'object' ? ' Take one field of each first: pick(…, "id").' : ''}`, args[0])
      if (quoted(args[1]) === null) complain('wrong_arguments', 'What stands between the texts is written in quotes, such as ", ".', args[1])
      return TEXT
    },
    mayStop: ([list]) => (list!.type?.kind === 'list' && list!.type.gaps ? noValue('join', { type: TEXT, optional: true }, null) : null),
    run: ([from, between], tools) => {
      const list = itemsOf(from, tools)
      const texts = everyCell(list, null, tools).map((cell) => textIn(cell) ?? '')
      tools.spend(texts.reduce((all, text) => all + (text.length >> 4), 0))
      return { kind: 'text', text: texts.join(textIn(between) ?? '') }
    },
  },
}
