/** Who names whom in the map, and how an entry goes on when the one that it names is another one, or none (GRF-2). */
import { LINK_MANY } from '@nexgile/agent-spec/schema'
import { fieldOf } from '../entry/open.ts'
import { referencesIn } from '../entry/references.ts'
import type { EntryContent } from '../entry/entry.ts'
import { fieldsOfFormula, withOtherNames } from './formula.ts'
import { type Content, groupOf, isGroup, type MapText, type MapTexts, textOf, withField } from './types.ts'

export interface Use { text: MapText; /** The way to the name, such as `in.erp.object`. */ field: string; to: string }

/** The names in a list of a lookup's call. */
export const namesInCall = (content: Content, field: 'question' | 'things'): string[] => { const names = groupOf(content.call)[field]; return Array.isArray(names) ? names.map(textOf).filter((id) => id !== '') : [] }
/** The objects and the things that a question of a lookup goes over. */
const askedIn = ({ kind, content }: MapText): { field: string; to: string }[] => (kind !== 'read' ? [] : [
  ...namesInCall(content, 'question').map((id) => ({ field: 'call.question', to: `object/${id}` })), ...namesInCall(content, 'things').map((id) => ({ field: 'call.things', to: `thing/${id}` })),
])

export function usesIn(text: MapText): Use[] {
  const named = referencesIn(text.kind, text.content).flatMap(([field, to]): Use[] => { const id = fieldOf(text.content as EntryContent, field); return typeof id === 'string' && id !== '' ? [{ text, field, to: `${to}/${id}` }] : [] })
  return [...named, ...askedIn(text).map((one): Use => ({ text, ...one }))]
}

/** Everything that names one of these entries, in the order of the map. */
export function usesOf(map: MapTexts, keys: ReadonlySet<string>): Use[] {
  return [...map.values()].flatMap((text) => usesIn(text).filter(({ to }) => keys.has(to)))
}

const WORD = /[A-Za-z_][\w-]*/g
/** Examples whose query has the name of this entry: they are not used until their query fits the map again. A query writes `open_orders` for `open-orders`. */
export const examplesWith = (map: MapTexts, ids: ReadonlySet<string>): MapText[] => [...map.values()].filter(({ kind, content }) => kind === 'example' && (textOf(content.query).match(WORD) ?? []).some((word) => ids.has(word) || ids.has(word.toLowerCase().replaceAll('_', '-'))))

/** The fields that a number is made of, or null when nobody can read its formula. */
export function fieldsOfNumber({ content }: Pick<MapText, 'content'>): string[] | null {
  const texts = [content.formula, content.where, groupOf(content.known).where].filter((one): one is string => typeof one === 'string' && one !== '')
  const read = texts.map(fieldsOfFormula)
  return read.some((one) => one === null) ? null : [...new Set([...read.flatMap((one) => one!), ...(textOf(content.day) ? [textOf(content.day)] : [])])]
}

/** The number over something else, with the names that its fields have there. What nobody can read stays as it is. */
export function numberOver(content: Content, over: { object: string } | { thing: string }, nameOf: (field: string) => string): Content {
  const renamed = (text: unknown): unknown => (typeof text === 'string' ? (withOtherNames(text, nameOf) ?? text) : text)
  const next = Object.fromEntries(Object.entries(content).flatMap(([name, value]): [string, unknown][] => {
    if (name === 'object' || name === 'thing') return Object.entries(over)
    if (name === 'formula' || name === 'where') return [[name, renamed(value)]]
    if (name === 'day') return [[name, nameOf(textOf(value))]]
    return [[name, name === 'known' && isGroup(value) ? { ...value, ...(value.where !== undefined && { where: renamed(value.where) }) } : value]]
  }))
  return { ...next, ...over }
}

/** One side of a link leads to another thing now. */
export const linkTo = (content: Content, side: 'from' | 'to', thing: string, nameOf: (field: string) => string): Content => {
  const end = groupOf(content[side])
  return { ...content, [side]: { ...withField(end, 'object', undefined), thing, ...(Array.isArray(end.fields) && { fields: end.fields.map((field) => nameOf(textOf(field))) }) } }
}
export const sidesOf = ({ content }: Pick<MapText, 'content'>, key: string): ('from' | 'to')[] => (['from', 'to'] as const).filter((side) => endOf(content, side) === key)
/** The fields of a thing that a link names on these sides. Without any it means the common key. */
export const fieldsOfSides = ({ content }: Pick<MapText, 'content'>, sides: readonly ('from' | 'to')[]): string[] => sides.flatMap((side) => { const { fields } = groupOf(content[side]); return Array.isArray(fields) ? fields.map(textOf) : [] })
/** What stands on a side, as a key. */
export function endOf(content: Content, side: 'from' | 'to'): string | null {
  const { object, thing } = groupOf(content[side])
  return textOf(thing) !== '' ? `thing/${textOf(thing)}` : textOf(object) !== '' ? `object/${textOf(object)}` : null
}

const TURNED: Readonly<Record<string, (typeof LINK_MANY)[number]>> = { from: 'to', to: 'from', both: 'both', none: 'none' }
const sideText = (content: Content, side: 'from' | 'to'): string => JSON.stringify([endOf(content, side), groupOf(content[side]).fields ?? null, groupOf(content[side]).key_rule ?? null])
/** Whether two links say the same: the same two ends with the same fields, in this direction or the other. */
export function isSameLink(one: Content, other: Content): boolean {
  if (JSON.stringify(one.when ?? null) !== JSON.stringify(other.when ?? null)) return false
  const [from, to] = [sideText(one, 'from'), sideText(one, 'to')]
  if (from === sideText(other, 'from') && to === sideText(other, 'to')) return one.many === other.many
  return from === sideText(other, 'to') && to === sideText(other, 'from') && TURNED[textOf(one.many)] === other.many
}
export const linksOf = (map: MapTexts): MapText[] => [...map.values()].filter(({ kind }) => kind === 'link')
export const isBetween = ({ content }: MapText, one: ReadonlySet<string>, other: ReadonlySet<string>): boolean => {
  const [from, to] = [endOf(content, 'from') ?? '', endOf(content, 'to') ?? '']
  return (one.has(from) && other.has(to)) || (other.has(from) && one.has(to))
}
