/**
 * The functions that give a list another shape: `merge` puts two lists together, `group` and `group_sum` take the items with the same key
 * together, `chunk` and `flatten` cut and join lists, `keys` and `values` make lists of an object. An item keeps its values as they are: an
 * amount is the same text before and after.
 */
import { whyNotComparable } from './comparable.ts'
import type { CheckedArg, Complain, ExprFunction, Tools } from './functions.ts'
import { ANY_LIST, MOST_ITEMS, cellOf, fieldAt, isPlain, itemsOf, keyOf, leastOf, listOf, mostOf, namedField, noValue, quoted, textIn, valueAt } from './list-functions.ts'
import type { ListType } from './list-functions.ts'
import { TooLarge, add, compare, wholeNumber } from './number.ts'
import type { Exact } from './number.ts'
import { TEXT, isNumber, sayType } from './types.ts'
import type { ExprField, ExprType } from './types.ts'
import { fieldOf, isMissing, writeValue } from './values.ts'
import type { Json, Value } from './values.ts'

type ObjectType = Extract<ExprType, { kind: 'object' }>
type ListValue = Extract<Value, { kind: 'list' }>

const WAYS = ['all', 'both', 'left'] as const
type Way = (typeof WAYS)[number]

/** One part of a key: `part`, or `part = number` where the second list has another name for it. */
interface Key {
  left: string
  right: string
}

/** `part, plant = site` */
function readKeys(source: string): Key[] | null {
  const keys = source.split(',').map((one) => one.split('=').map((name) => name.trim()))
  return keys.every((names) => names.length <= 2 && !names.includes('')) ? keys.map(([left = '', right = left]) => ({ left, right })) : null
}

const lastOf = (path: string): string => path.slice(path.lastIndexOf('.') + 1)

/** Names of fields with a comma between them: `plant, month`. */
function namesIn(name: string, arg: CheckedArg | undefined, list: ListType, complain: Complain): string[] | null {
  const source = quoted(arg)
  if (source === null) return namedField(name, list, arg, complain, null) && null
  const names = source.split(',').map((one) => one.trim())
  if (names.some((path) => namedField(name, list, arg, complain, path) === null)) return null
  const twice = names.find((path, index) => names.findIndex((other) => lastOf(other) === lastOf(path)) !== index)
  if (twice === undefined) return names
  complain('wrong_arguments', `The name "${lastOf(twice)}" is there twice.`, arg)
  return null
}

/** Whether two items can have the same key by this field. */
function wantKey({ type }: ExprField, path: string, arg: CheckedArg | undefined, complain: Complain): boolean {
  if (!isPlain(type)) complain('wrong_type', `A key is a simple value, and "${path}" is ${sayType(type)}.`, arg)
  else if (type.kind === 'money' && type.currency === null) complain('wrong_currency', `The currency of "${path}" stands in another field, so it is no key alone.`, arg)
  else return true
  return false
}

/** The fields of an item of the one list and of the other. A name that both have gets a number behind it in the second one: nothing is lost. */
interface Joined {
  type: ObjectType
  /** From the second list: the name there, and the name in the result. */
  more: Array<readonly [from: string, to: string]>
  /** Keys that stand once in the result, although both lists have them. */
  once: Key[]
}

function joinedFields(left: ObjectType, right: ObjectType, keys: readonly Key[], way: Way): Joined {
  const once = keys.filter((key) => !key.left.includes('.') && !key.right.includes('.'))
  const taken = new Set(Object.keys(left.fields))
  const isMaybe = { left: way === 'all', right: way !== 'both' }
  const fields: Record<string, ExprField> = {}
  for (const [name, field] of Object.entries(left.fields)) fields[name] = isMaybe.left ? { ...field, optional: true } : field
  for (const key of once) {
    const [a, b] = [left.fields[key.left]!, right.fields[key.right]!]
    // items without their key stay alone, and lose nothing. With "both" each one has it
    const mayLack = way === 'both' ? false : a.optional === true || (way === 'all' && b.optional === true)
    fields[key.left] = { type: way === 'all' && a.type.kind === 'text' ? TEXT : a.type, ...(mayLack && { optional: true }) }
  }
  const names = new Map<string, string>()
  for (const name of Object.keys(right.fields)) {
    if (once.some((key) => key.right === name)) continue
    let to = name
    for (let number = 2; taken.has(to) || (to !== name && Object.hasOwn(right.fields, to)); number++) to = `${name}_${number}`
    taken.add(to)
    names.set(name, to)
  }
  for (const [name, to] of names) {
    const { type, optional } = right.fields[name]!
    // the currency of an amount has another name now, or is the key
    const beside = type.kind === 'money' && type.currencyField !== undefined ? (names.get(type.currencyField) ?? once.find((key) => key.right === type.currencyField)?.left) : undefined
    fields[to] = { type: beside === undefined ? type : { ...type, currencyField: beside } as ExprType, ...((optional || isMaybe.right) && { optional: true }) }
  }
  return { type: { kind: 'object', fields }, more: [...names], once }
}

function objectsOf(name: string, arg: CheckedArg | undefined, complain: Complain): (ListType & { of: ObjectType }) | null {
  const list = listOf(name, arg, complain)
  if (!list) return null
  if (list.of.kind === 'object') return list as ListType & { of: ObjectType }
  complain('wrong_type', `The items of this list have no fields: each is ${sayType(list.of)}.${list.of.kind === 'unknown' ? ' Describe them in the schema.' : ''}`, arg)
  return null
}

/** The key of an item, or null when a part of it is missing. */
function keyIn(item: unknown, of: ExprType, paths: readonly string[], tools: Tools): string | null {
  const parts: string[] = []
  for (const path of paths) {
    const cell = cellOf(item, of, path, tools)
    if (cell === null) return null
    parts.push(keyOf(cell))
  }
  return parts.length === 1 ? parts[0]! : JSON.stringify(parts)
}

const tooMany = (tools: Tools): never => tools.fail('too_large', `This list becomes longer than ${MOST_ITEMS} items.`)

function merge(left: ListValue, right: ListValue, keys: readonly Key[], way: Way, tools: Tools): ListValue {
  const { type, more, once } = joinedFields(left.of as ObjectType, right.of as ObjectType, keys, way)
  const others = new Map<string, unknown[]>()
  const alone: unknown[] = []
  const found = new Set<unknown>()
  const [ofLeft, ofRight] = [keys.map((key) => key.left), keys.map((key) => key.right)]
  for (const item of right.items) {
    const key = keyIn(item, right.of, ofRight, tools)
    const same = key === null ? alone : others.get(key)
    if (same) same.push(item)
    else others.set(key!, [item])
  }
  const mine = Object.keys((left.of as ObjectType).fields)
  const items: Json[] = []
  const put = (a: unknown, b: unknown) => {
    tools.spend(mine.length + more.length)
    if (items.length >= MOST_ITEMS) tooMany(tools)
    const fields: [string, unknown][] = mine.map((name) => [name, fieldOf(a, name)])
    if (a === undefined) for (const { left: name, right: from } of once) fields[mine.indexOf(name)]![1] = fieldOf(b, from)
    for (const [from, to] of more) fields.push([to, fieldOf(b, from)])
    items.push(Object.fromEntries(fields.filter(([, json]) => !isMissing(json))) as Json)
  }
  for (const item of left.items) {
    const key = keyIn(item, left.of, ofLeft, tools)
    const same = key === null ? undefined : others.get(key)
    if (same) {
      found.add(same)
      for (const other of same) put(item, other)
    } else if (way !== 'both') put(item, undefined)
  }
  if (way === 'all') {
    for (const item of right.items) {
      const key = keyIn(item, right.of, ofRight, tools)
      if (key === null || !found.has(others.get(key))) put(undefined, item)
    }
  }
  return { kind: 'list', items, of: type }
}

/** The items with the same key, in the order in which each key comes first. */
function groupsOf(list: ListValue, paths: readonly string[], tools: Tools): unknown[][] {
  const groups = new Map<string, unknown[]>()
  for (const item of list.items) {
    const key = keyIn(item, list.of, paths, tools) ?? tools.fail('missing', `An item of the list has no "${paths.find((path) => isMissing(valueAt(item, list.of, path).json))}". Take only those that have one: where(…).`)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return [...groups.values()]
}

const keyFields = (item: ExprType, paths: readonly string[]): [string, ExprField][] => paths.map((path) => [lastOf(path), { type: fieldAt(item, path)!.type }])
const splitNames = (value: Value | undefined): string[] => (textIn(value) ?? '').split(',').map((name) => name.trim())

const sumType = (type: ExprType, item: ExprType, paths: readonly string[], path: string): ExprType => {
  if (type.kind !== 'money' || type.currency !== null) return type
  const beside = `${path.slice(0, path.lastIndexOf('.') + 1)}${type.currencyField ?? 'currency'}`
  return paths.includes(beside) ? { kind: 'money', currency: null, currencyField: lastOf(beside) } : { kind: 'money', currency: null }
}

export const SHAPE_FUNCTIONS: Readonly<Record<string, ExprFunction>> = {
  merge: {
    usage: 'merge(list, other, "key") or merge(list, other, "key", "left")',
    help: 'Two lists as one: items with the same key become one item with the fields of both. "all" keeps every item, also without a partner, and holds when nothing is written; "both" keeps only pairs; "left" keeps every item of the first list. The key is a field, "part = number" where the second list names it otherwise, or several with a comma between them.',
    min: 3,
    max: 4,
    check: ([from, other, by, how], complain) => {
      const [left, right] = [objectsOf('merge', from, complain), objectsOf('merge', other, complain)]
      const way = how === undefined ? 'all' : quoted(how)
      if (way === null || !(WAYS as readonly string[]).includes(way)) complain('wrong_arguments', 'What is kept stands in quotes: "all", "both" or "left".', how)
      if (!left || !right) return ANY_LIST
      const keys = readKeys(quoted(by) ?? '')
      if (!keys) {
        complain('wrong_arguments', `merge needs the name of a field in quotes, such as "${Object.keys(left.of.fields)[0] ?? 'part'}", or "part = number" where the second list has another name for it.`, by)
        return ANY_LIST
      }
      for (const key of keys) {
        const [a, b] = [namedField('merge', left, by, complain, key.left), namedField('merge', right, by, complain, key.right)]
        if (!a || !b || !wantKey(a, key.left, by, complain) || !wantKey(b, key.right, by, complain)) return ANY_LIST
        const problem = whyNotComparable(a.type, b.type)
        if (problem || a.type.kind !== b.type.kind) {
          complain(problem?.code ?? 'wrong_type', `"${key.left}" of the first list is ${sayType(a.type)}, and "${key.right}" of the second one is ${sayType(b.type)}. A key has to be of the same kind in both, so describe it in the same way in both schemas.`, by)
          return ANY_LIST
        }
      }
      if (new Set(keys.map((key) => key.left)).size < keys.length || new Set(keys.map((key) => key.right)).size < keys.length) complain('wrong_arguments', 'The same field is there twice in this key.', by)
      return { kind: 'list', of: joinedFields(left.of, right.of, keys, (way ?? 'all') as Way).type, ...(way !== 'both' && leastOf(left)) }
    },
    run: ([from, other, by, how], tools) => merge(itemsOf(from, tools), itemsOf(other, tools), readKeys(textIn(by) ?? '') ?? [], (textIn(how) ?? 'all') as Way, tools),
  },
  group: {
    usage: 'group(list, "field") or group(list, "field, field")',
    help: 'The items with the same value in a field together: one item for each value, with this field and with the list "items". They stand in the order in which each value comes first.',
    min: 2,
    max: 2,
    check: ([from, by], complain) => {
      const list = objectsOf('group', from, complain)
      const names = list && namesIn('group', by, list, complain)
      if (!names || !names.every((path) => wantKey(fieldAt(list.of, path)!, path, by, complain))) return ANY_LIST
      if (names.some((path) => lastOf(path) === 'items')) complain('wrong_arguments', 'The list of each group has the name "items", so no key can have it too.', by)
      return { kind: 'list', of: { kind: 'object', fields: { ...Object.fromEntries(keyFields(list.of, names)), items: { type: { kind: 'list', of: list.of, ...mostOf(list), least: 1 } } } }, ...mostOf(list), ...leastOf(list, 1) }
    },
    mayStop: (args) => mayLackKey('group', args),
    run: ([from, by], tools) => {
      const list = itemsOf(from, tools)
      const paths = splitNames(by)
      const items = groupsOf(list, paths, tools).map((group) => Object.fromEntries([...paths.map((path): [string, unknown] => [lastOf(path), valueAt(group[0], list.of, path).json]), ['items', group]]) as Json)
      return { kind: 'list', items, of: { kind: 'object', fields: { ...Object.fromEntries(keyFields(list.of, paths)), items: { type: { kind: 'list', of: list.of, least: 1 } } } } }
    },
  },
  group_sum: {
    usage: 'group_sum(list, "field", "amount") or group_sum(list, "field, field", "amount, tax")',
    help: 'The sum of a field for each value of another one, exactly: one item for each value, with this field and the sums under their names. Amounts with a currency beside them need this field among the keys.',
    min: 3,
    max: 3,
    check: ([from, by, what], complain) => {
      const list = objectsOf('group_sum', from, complain)
      const names = list && namesIn('group_sum', by, list, complain)
      const sums = list && namesIn('group_sum', what, list, complain)
      if (!names || !sums || !names.every((path) => wantKey(fieldAt(list.of, path)!, path, by, complain))) return ANY_LIST
      const both = sums.find((path) => names.some((name) => lastOf(name) === lastOf(path)))
      if (both !== undefined) complain('wrong_arguments', `"${lastOf(both)}" is a key and a sum at the same time.`, what)
      const fields = keyFields(list.of, names)
      for (const path of sums) {
        const { type } = fieldAt(list.of, path)!
        const sum = sumType(type, list.of, names, path)
        if (type.kind !== 'money' && !isNumber(type)) complain('wrong_type', `Only numbers and amounts can be added, and "${path}" is ${sayType(type)}.`, what)
        else if (sum.kind === 'money' && sum.currency === null && sum.currencyField === undefined) complain('wrong_currency', `The currency of "${path}" stands in the field "${type.kind === 'money' ? (type.currencyField ?? 'currency') : ''}". Take this field among the keys, so that only amounts in one currency are added.`, by)
        fields.push([lastOf(path), { type: sum }])
      }
      return { kind: 'list', of: { kind: 'object', fields: Object.fromEntries(fields) }, ...mostOf(list), ...leastOf(list, 1) }
    },
    mayStop: (args) => mayLackKey('group_sum', args),
    run: ([from, by, what], tools) => {
      const list = itemsOf(from, tools)
      const [paths, sums] = [splitNames(by), splitNames(what)]
      const fields = [...keyFields(list.of, paths), ...sums.map((path): [string, ExprField] => [lastOf(path), { type: sumType(fieldAt(list.of, path)!.type, list.of, paths, path) }])]
      const items = groupsOf(list, paths, tools).map((group) => {
        const keys = paths.map((path): [string, unknown] => [lastOf(path), valueAt(group[0], list.of, path).json])
        return Object.fromEntries([...keys, ...sums.map((path): [string, unknown] => [lastOf(path), sumOf(group, list.of, path, tools)])]) as Json
      })
      return { kind: 'list', items, of: { kind: 'object', fields: Object.fromEntries(fields) } }
    },
  },
  chunk: {
    usage: 'chunk(list, count)',
    help: 'The list cut into lists with at most so many items, for a system that takes 100 at a time: chunk(${input.lines}, 100). The last one can be shorter.',
    min: 2,
    max: 2,
    check: ([from, count], complain) => {
      const list = listOf('chunk', from, complain)
      if (count?.type && count.type.kind !== 'whole') complain('wrong_type', `The count is a whole number, and this is ${sayType(count.type)}.`, count)
      const fixed = count?.expr.kind === 'literal' && count.expr.type === 'whole' ? Number(count.expr.value) : null
      if (fixed !== null && fixed < 1) complain('wrong_arguments', 'The count is at least 1.', count)
      if (!list) return ANY_LIST
      return { kind: 'list', of: { kind: 'list', of: list.of, least: 1, ...(fixed !== null && { most: fixed }), ...(list.gaps && { gaps: true }) }, ...(list.most !== undefined && { most: Math.ceil(list.most / Math.max(1, fixed ?? 1)) }), ...leastOf(list, 1) }
    },
    run: ([from, count], tools) => {
      const list = itemsOf(from, tools)
      if (count?.kind !== 'number' || compare(count.number, wholeNumber(1)) < 0) return tools.fail('wrong_value', 'The count is a whole number, and at least 1.')
      const size = compare(count.number, wholeNumber(MOST_ITEMS)) > 0 ? Math.max(1, list.items.length) : Number(count.number.num / count.number.den)
      tools.spend(list.items.length)
      const items: unknown[][] = []
      for (let at = 0; at < list.items.length; at += size) items.push(list.items.slice(at, at + size))
      return { kind: 'list', items, of: { kind: 'list', of: list.of } }
    },
  },
  flatten: {
    usage: 'flatten(list) or flatten(list, "field")',
    help: 'A list of lists as one list. With a field: all items of the lists that stand in this field, flatten(${input.orders}, "lines").',
    min: 1,
    max: 2,
    check: (args, complain) => {
      const inner = innerList(args, complain)
      if (!inner) return ANY_LIST
      const { list, type } = inner
      return { kind: 'list', of: type.of, ...(list.most !== undefined && type.most !== undefined && { most: list.most * type.most }), ...(list.least && type.least && { least: list.least * type.least }), ...(type.gaps && { gaps: true }) }
    },
    mayStop: (args) => {
      const inner = innerList(args, () => {})
      return inner && noValue('flatten', { type: inner.type, optional: inner.mayLack }, quoted(args[1]))
    },
    run: ([from, field], tools) => {
      const list = itemsOf(from, tools)
      const path = textIn(field)
      const items: unknown[] = []
      for (const item of list.items) {
        tools.spend(4)
        const inner = path === null ? item : valueAt(item, list.of, path).json
        if (isMissing(inner)) return tools.fail('missing', path === null ? 'An item of the list is missing.' : `An item of the list has no "${path}". Take only those that have one: where(…, "${path}").`)
        if (!Array.isArray(inner)) return tools.fail('wrong_value', 'An item of the list should be a list.')
        if (items.length + inner.length > MOST_ITEMS) return tooMany(tools)
        tools.spend(inner.length)
        for (const one of inner) items.push(one)
      }
      const type = path === null ? list.of : fieldAt(list.of, path)!.type
      return { kind: 'list', items, of: type.kind === 'list' ? type.of : { kind: 'unknown' } }
    },
  },
  keys: {
    usage: 'keys(object)',
    help: 'The names of the fields of an object that have a value, in the order of the alphabet.',
    min: 1,
    max: 1,
    check: ([arg], complain) => (wantObject('keys', arg, complain), { kind: 'list', of: TEXT }),
    run: ([value], tools) => ({ kind: 'list', items: fieldsIn(value, tools).map(([name]) => name), of: TEXT }),
  },
  values: {
    usage: 'values(object)',
    help: 'What stands in the fields of an object, in the same order as keys(object) has their names. Fields without a value are left out.',
    min: 1,
    max: 1,
    check: ([arg], complain) => (wantObject('values', arg, complain), { kind: 'list', of: valueType(arg?.type) }),
    run: ([value], tools) => {
      const fields = fieldsIn(value, tools)
      return { kind: 'list', items: fields.map(([, json]) => json), of: valueType(value?.kind === 'other' ? value.type : null) }
    },
  },
}

/** The sum of a field, as it is written in JSON. */
function sumOf(group: readonly unknown[], of: ExprType, path: string, tools: Tools): Json {
  const { type } = fieldAt(of, path)!
  let total: Exact = wholeNumber(0)
  for (const item of group) {
    const cell = cellOf(item, of, path, tools) ?? tools.fail('missing', `An item of the list has no "${path}". Take only those that have one: where(…, "${path}").`)
    if (cell.kind !== 'number' && cell.kind !== 'money') return tools.fail('wrong_type', 'Only numbers and amounts can be added.')
    try {
      total = add(total, cell.number)
    } catch (error) {
      if (error instanceof TooLarge) return tools.fail('too_large', 'The sum becomes a number with too many digits.')
      throw error
    }
  }
  const written = writeValue({ kind: 'number', number: total }, type)
  return written.ok ? written.json : tools.fail(written.code, written.message)
}

function mayLackKey(name: 'group' | 'group_sum', args: readonly CheckedArg[]): string | null {
  const list = args[0]!.type as ListType
  for (const arg of args.slice(1)) {
    for (const path of (quoted(arg) ?? '').split(',').map((one) => one.trim())) {
      if (fieldAt(list.of, path)?.optional) return `"${path}" may be missing in an item, and then this stops the run. Take only the items that have it: ${name}(where(…, "${path}"), …).`
    }
  }
  return null
}

/** The lists that `flatten` joins: the items themselves, or what stands in a field of each. */
function innerList([from, field]: readonly CheckedArg[], complain: Complain): { list: ListType; type: ListType; mayLack: boolean } | null {
  const list = listOf('flatten', from, complain)
  if (!list) return null
  const cell = field === undefined ? { type: list.of, optional: list.gaps === true } : namedField('flatten', list, field, complain)
  if (!cell) return null
  if (cell.type.kind === 'list') return { list, type: cell.type, mayLack: cell.optional === true }
  complain('wrong_type', `flatten joins lists, and ${field === undefined ? `an item of this list is ${sayType(cell.type)}. Name the field in which a list stands: flatten(…, "lines")` : `"${quoted(field)}" is ${sayType(cell.type)}`}.`, field ?? from)
  return null
}

function wantObject(name: string, arg: CheckedArg | undefined, complain: Complain): void {
  if (arg?.type && arg.type.kind !== 'object' && arg.type.kind !== 'unknown') complain('wrong_type', `${name} needs an object, and this is ${sayType(arg.type)}.`, arg)
}

function fieldsIn(value: Value | undefined, tools: Tools): [string, unknown][] {
  if (value?.kind !== 'other' || typeof value.json !== 'object' || value.json === null || Array.isArray(value.json)) return tools.fail('wrong_type', 'An object is expected here.')
  const fields = Object.entries(value.json).filter(([, json]) => !isMissing(json))
  tools.spend(fields.length * 4)
  return fields.sort(([a], [b]) => (a < b ? -1 : 1))
}

/** What every value of the object is, when all of them are the same. */
function valueType(type: ExprType | null | undefined): ExprType {
  if (type?.kind !== 'object') return { kind: 'unknown' }
  const types = Object.values(type.fields).map((field) => (field.type.kind === 'text' ? TEXT : field.type))
  const [first] = types
  const isOne = first !== undefined && types.every((one) => JSON.stringify(one) === JSON.stringify(first)) && !(first.kind === 'money' && first.currency === null)
  return isOne ? first : { kind: 'unknown' }
}
