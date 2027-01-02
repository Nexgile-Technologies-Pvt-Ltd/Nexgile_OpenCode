/**
 * What stands in a settings file, without what the customer wrote there: for the report that they give to whoever helps them (docs/agents/report.md).
 *
 * The names of our settings stay, and true, false, small numbers, and the words of which a setting takes one, such as `kind: smtp`. Everything else is somebody's
 * own: an address, the name of an area or a model, a person, a secret in the wrong field. Of it there is only what kind of thing it is. What the customer has
 * named themselves, such as an area, gets a number in its place.
 */
import { ROLES } from '@nexgile/agent-runtime/store'
import type { z } from 'zod'
import { isFeature } from './features.ts'
import { schemas, type SettingsProblem, type SettingsSource } from './settings.ts'

/** What this file needs of Zod's own description of a schema. */
interface Def {
  type: string
  innerType?: z.ZodType
  in?: z.ZodType
  out?: z.ZodType
  element?: z.ZodType
  items?: z.ZodType[]
  keyType?: z.ZodType
  valueType?: z.ZodType
  options?: z.ZodType[]
  left?: z.ZodType
  right?: z.ZodType
  shape?: Record<string, z.ZodType>
  values?: unknown[]
  entries?: Record<string, unknown>
  getter?: () => z.ZodType
}
const defOf = (schema: z.ZodType): Def => schema._zod.def as unknown as Def

/** All that can stand at the place of a schema: objects, lists, and the words of which it takes one. */
function formsOf(schema: z.ZodType): Def[] {
  const def = defOf(schema)
  switch (def.type) {
    case 'union':
      return def.options!.flatMap(formsOf)
    case 'intersection':
      return [...formsOf(def.left!), ...formsOf(def.right!)]
    case 'pipe':
      // a schema behind a function that prepares the value, or in front of one that changes it
      return formsOf(defOf(def.in!).type === 'transform' ? def.out! : def.in!)
    case 'lazy':
      return formsOf(def.getter!())
    default:
      return def.innerType ? formsOf(def.innerType) : [def]
  }
}

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const MOST_DIGITS = 7
/** Of a long list, and of many areas, the first ones say how the others are. */
const MOST_ITEMS = 25
const MOST_DEPTH = 30
const TEXT = '(a text)'
/** More texts than that stand in one line with their number. */
const FEW = 3
/** Of these, a port and every address of a machine, or the one that only itself knows, say nothing of whose it is. */
const LISTENS = /^(?:0\.0\.0\.0|127\.0\.0\.1|localhost|\[::1?\]):\d{1,5}$/
const SIZE_OR_TIME = /^(?:\d{1,6} ?(?:ms|s|m|h|d|w|KB|MB|GB)|P(?:\d{1,4}[YMWD])*(?:T(?:\d{1,5}[HMS])+)?|(?:[01]\d|2[0-3]):[0-5]\d)$/
let zones: ReadonlySet<string> | undefined
const isTimeZone = (text: string): boolean => (zones ??= new Set(['UTC', ...Intl.supportedValuesOf('timeZone')])).has(text)

function wordFor(text: string, forms: readonly Def[]): string {
  const words = forms.flatMap(({ type, entries, values }) => (type === 'enum' ? Object.values(entries!) : type === 'literal' ? values! : []))
  if (words.includes(text) || SIZE_OR_TIME.test(text) || LISTENS.test(text) || isTimeZone(text)) return text
  if (text.trim() === '') return '(empty)'
  const scheme = /^(https?|wss?|postgres(?:ql)?|smtps?|grpcs?):\/\//i.exec(text)?.[1]
  return scheme ? `(an address with ${scheme.toLowerCase()})` : TEXT
}

export interface SettingsShape {
  /** The file in this form. */
  written: unknown
  /** A problem of the file in the same form: no name of the customer is in its field or its message. */
  say(problem: SettingsProblem): SettingsProblem
  /** The areas of the file, by the numbers that stand in their places. For whoever sends the report, and never in it. */
  areas: string[]
}

export function shapeOf(given: Record<string, unknown>, source: SettingsSource): SettingsShape {
  /** A place as the file names it, and as the report does. */
  const places = new Map<string, string>()
  /** What somebody has written themselves, and the words of ours that could stand where something stands. */
  const [hidden, own] = [new Set<string>(), new Set<string>(ROLES)]
  const areas = isGroup(given.areas) ? Object.keys(given.areas) : []
  /** A name in a place where people write names of their own, and this one is ours. An area has one number everywhere. */
  const nameAt = ([group, area, what, ...more]: readonly string[], key: string): string | null => {
    if (group === 'areas' && what === 'roles' && more.length === 0) return (ROLES as readonly string[]).includes(key) ? key : null
    const number = group === 'models' && (area === 'areas' || area === 'areaConnections') && what === undefined ? areas.indexOf(key) + 1 : 0
    return number > 0 ? String(number) : null
  }

  const walk = (value: unknown, forms: readonly Def[], path: string[], shown: string[]): unknown => {
    places.set(path.join('.'), shown.join('.'))
    for (const { shape, entries, values } of forms) for (const word of [...Object.keys(shape ?? {}), ...Object.values(entries ?? {}), ...(values ?? [])]) own.add(String(word))
    if (value === null || value === undefined) return null
    if (typeof value === 'boolean') return value
    if (typeof value === 'number') return Number.isFinite(value) && String(value).replace(/\D/g, '').length <= MOST_DIGITS ? value : '(a number)'
    if (typeof value === 'string') {
      const word = path[0] === 'areas' && path[2] === 'features' && isFeature(value) ? value : wordFor(value, forms)
      if (word !== value) hidden.add(value)
      return word
    }
    if (path.length > MOST_DEPTH) return '(more)'
    if (Array.isArray(value)) {
      const items = forms.flatMap(({ element, items: each }) => [...(element ? formsOf(element) : []), ...(each ?? []).flatMap(formsOf)])
      const all = value.map((item, at) => walk(item, items, [...path, String(at)], [...shown, String(at)]))
      if (all.length > FEW && all.every((one) => one === TEXT)) return `(${all.length} texts)`
      return all.length <= MOST_ITEMS ? all : [...all.slice(0, MOST_ITEMS), `(and ${all.length - MOST_ITEMS} more)`]
    }
    if (!isGroup(value)) return '(something else)'
    // `{ env: NAME }` or `{ file: path }`, in the place of a secret
    const [[kind, name] = [], second] = Object.entries(value)
    if (second === undefined && typeof name === 'string' && (kind === 'env' || kind === 'file') && !forms.some(({ shape }) => shape && !(kind in shape) && Object.keys(shape).length > 1)) {
      hidden.add(name)
      return kind === 'env' ? '(from a variable)' : '(from a file)'
    }
    const result: Record<string, unknown> = {}
    let number = 0
    for (const [key, below] of Object.entries(value)) {
      const named = forms.flatMap(({ shape }) => (shape && Object.hasOwn(shape, key) ? formsOf(shape[key]!) : []))
      const isOurs = forms.some(({ shape }) => shape && Object.hasOwn(shape, key)) || forms.some(({ keyType }) => keyType && formsOf(keyType).some(({ type, entries, values }) => (type === 'enum' ? Object.values(entries!) : type === 'literal' ? values! : []).includes(key)))
      const records = forms.flatMap(({ type, valueType }) => (type === 'record' && valueType ? formsOf(valueType) : []))
      number++
      const as = isOurs ? key : (nameAt(path, key) ?? (records.length > 0 ? String(number) : `(${forms.some(({ shape }) => shape) ? 'no setting' : 'a name'} ${number})`))
      ;(isOurs ? own : hidden).add(key)
      const inside = walk(below, named.length > 0 ? named : records, [...path, key], [...shown, as])
      if (isOurs || number <= MOST_ITEMS) result[as] = inside
    }
    const left = Object.keys(value).length - Object.keys(result).length
    if (left > 0) result.more = `(and ${left} more)`
    return result
  }

  const known = schemas(source)
  const written: Record<string, unknown> = {}
  Object.entries(given).forEach(([name, value], at) => {
    const isOurs = Object.hasOwn(known, name)
    const as = isOurs ? name : `(no setting ${at + 1})`
    ;(isOurs ? own : hidden).add(name)
    written[as] = walk(value, isOurs ? formsOf(known[name as keyof typeof known] as z.ZodType) : [], [name], [as])
  })

  /** The longest part of the field that the file has, in the words of the report. What is missing in the file has a name of ours behind it. */
  const placeOf = (field: string): string => {
    const parts = field.split('.')
    for (let count = parts.length; count > 0; count--) {
      const shown = places.get(parts.slice(0, count).join('.'))
      if (shown !== undefined) return [shown, ...parts.slice(count).map((part) => (own.has(part) || /^\d{1,4}$/.test(part) ? part : '…'))].join('.')
    }
    return parts.every((part) => Object.hasOwn(known, part)) || field === 'the file' ? field : '…'
  }
  const longest = [...hidden].filter((word) => word.trim().length > 2 && !own.has(word)).sort((a, b) => b.length - a.length)
  const without = (text: string, word: string): string => text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${RegExp.escape(word)}(?![\\p{L}\\p{N}])`, 'gu'), '…')
  return {
    written,
    say: ({ field, line, message }) => {
      const quoted = message.replace(/"([^"]*)"/g, (all, word: string) => (word.split('.').every((part) => own.has(part) || Object.hasOwn(known, part)) ? all : '"…"'))
      return { field: placeOf(field), ...(line !== undefined && { line }), message: longest.reduce(without, quoted) }
    },
    areas,
  }
}
