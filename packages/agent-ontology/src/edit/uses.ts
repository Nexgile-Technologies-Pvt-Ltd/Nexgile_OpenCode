/** Who names whom in the map, and how an entry goes on when the one that it names is another one, or none (GRF-2). */
import { nameOfId } from '@nexgile/agent-spec/meanings'
import { LINK_MANY } from '@nexgile/agent-spec/schema'
import { namedInNumber } from '../entry/in-number.ts'
import { fieldOf } from '../entry/open.ts'
import { referencesIn } from '../entry/references.ts'
import type { EntryContent } from '../entry/entry.ts'
import { fieldsOfFormula, withOtherNames } from './formula.ts'
import type { Draft, Effect } from './plan.ts'
import { type Content, groupOf, isGroup, keyOf, leaderOf, type MapText, type MapTexts, partsOf, textOf, withField } from './types.ts'

export interface Use { text: MapText; /** The way to the name, such as `in.erp.object`. */ field: string; to: string }

/** The names in a list of a lookup's call. */
export const namesInCall = (content: Content, field: 'question' | 'things'): string[] => { const names = groupOf(content.call)[field]; return Array.isArray(names) ? names.map(textOf).filter((id) => id !== '') : [] }
/** The objects and the things that a question of a lookup goes over. */
const askedIn = ({ kind, content }: MapText): { field: string; to: string }[] => (kind !== 'read' ? [] : [
  ...namesInCall(content, 'question').map((id) => ({ field: 'call.question', to: `object/${id}` })), ...namesInCall(content, 'things').map((id) => ({ field: 'call.things', to: `thing/${id}` })),
])

const dayNames = (content: Content): string[] => [content.day, groupOf(content.rates).day].map(textOf).filter((name) => name !== '')

/** The other entries in the formula of a number over a thing: other numbers, and the tables whose name stands in front of a field. That name is the one of a thing before it is that of an object. */
export function inFormula({ kind, content }: MapText, map: MapTexts): string[] {
  const named = kind === 'number' ? namedInNumber(content) : null
  if (named === null) return []
  return [...new Set([...named.tables.map(({ id }) => (map.has(`thing/${id}`) ? `thing/${id}` : `object/${id}`)), ...named.numbers.map((id) => `number/${id}`)])]
}

export function usesIn(text: MapText, map: MapTexts): Use[] {
  const named = referencesIn(text.kind, text.content).flatMap(([field, to]): Use[] => { const id = fieldOf(text.content as EntryContent, field); return typeof id === 'string' && id !== '' ? [{ text, field, to: `${to}/${id}` }] : [] })
  return [...named, ...askedIn(text).map((one): Use => ({ text, ...one })), ...inFormula(text, map).map((to): Use => ({ text, field: 'formula', to }))]
}

/** Everything that names one of these entries, in the order of the map. `known`: the map in which the names of a formula are still somebody's, when entries have gone out of this one. */
export function usesOf(map: MapTexts, keys: ReadonlySet<string>, known: MapTexts = map): Use[] {
  return [...map.values()].flatMap((text) => usesIn(text, known).filter(({ to }) => keys.has(to)))
}

const WORD = /[A-Za-z_][\w-]*/g
/** Examples whose query has the name of this entry: they are not used until their query fits the map again. A query writes `open_orders` for `open-orders`. */
export const examplesWith = (map: MapTexts, ids: ReadonlySet<string>): MapText[] => [...map.values()].filter(({ kind, content }) => kind === 'example' && (textOf(content.query).match(WORD) ?? []).some((word) => ids.has(word) || ids.has(word.toLowerCase().replaceAll('_', '-'))))

/** The fields of an entry, such as `thing/customer`, that a number is made of, or null when nobody can read its formula. Without the entry: of what the number is over. */
export function fieldsOfNumber({ content }: Pick<MapText, 'content'>, of?: string): string[] | null {
  const thing = textOf(content.thing)
  const over = thing !== '' ? 'thing' : 'object'
  const read = ([[content.formula, true], [content.where, false], [groupOf(content.known).where, false]] as const).flatMap(([text, isFormula]) => (textOf(text) === '' ? [] : [fieldsOfFormula(textOf(text), { over, isFormula })]))
  if (read.some((one) => one === null)) return null
  const base = `${over}/${textOf(content[over])}`
  const isBase = of === undefined || of === base
  const table = nameOfId((of ?? base).slice((of ?? base).indexOf('/') + 1))
  return [...new Set([...read.flatMap((one) => one!), ...dayNames(content)].flatMap((name) => {
    const [first = '', field] = name.split('.')
    return field === undefined ? (isBase ? [first] : []) : first === table ? [field] : []
  }))]
}

/** Whether a number could be one over a single table: nothing of another one is in its formula, and no amount is changed with a rate. */
export const isOfOneTable = (text: MapText, map: MapTexts): boolean => inFormula(text, map).length === 0 && text.content.rates === undefined

/** The number with another entry in place of the one that it was made of, with the names that its fields have there. What nobody can read stays as it is. */
export function numberOver(content: Content, from: string, over: { object: string } | { thing: string }, nameOf: (field: string) => string): Content {
  const thing = textOf(content.thing)
  const isBase = from === (thing !== '' ? `thing/${thing}` : `object/${textOf(content.object)}`)
  const [was, is] = [nameOfId(from.slice(from.indexOf('/') + 1)), nameOfId('thing' in over ? over.thing : over.object)]
  // over one object, a formula names only the fields of its own table
  const inFront = thing !== '' && (!isBase || 'thing' in over) ? `${is}.` : ''
  const next = (name: string): string => { const [first = '', field] = name.split('.'); return field === undefined ? (isBase ? nameOf(first) : first) : first === was ? `${inFront}${nameOf(field)}` : name }
  const renamed = (text: unknown, isFormula = false): unknown => (typeof text === 'string' ? (withOtherNames(text, next, { over: thing !== '' ? 'thing' : 'object', isFormula }) ?? text) : text)
  const result = Object.fromEntries(Object.entries(content).flatMap(([name, value]): [string, unknown][] => {
    if (name === 'object' || name === 'thing') return isBase ? Object.entries(over) : [[name, value]]
    if (name === 'formula' || name === 'where') return [[name, renamed(value, name === 'formula')]]
    if (name === 'day') return [[name, next(textOf(value))]]
    if (!isGroup(value)) return [[name, value]]
    if (name === 'known') return [[name, { ...value, ...(value.where !== undefined && { where: renamed(value.where) }) }]]
    if (name !== 'rates') return [[name, value]]
    // only the number over a thing changes amounts with rates
    return isBase && 'object' in over ? [] : [[name, { ...value, ...(textOf(value.day) !== '' && { day: next(textOf(value.day)) }) }]]
  }))
  return isBase ? { ...result, ...over } : result
}

/** What a number that goes, or that gives something else, does to those that are made of it. The last step of each plan. */
export function followNumbers(map: MapTexts, draft: Draft): void {
  for (let news = draft.effects.filter(({ kind, becomes }) => kind === 'number' && (becomes === 'out' || becomes === 'changes')); news.length > 0;) {
    const next: Effect[] = []
    for (const { text, to } of usesOf(map, new Set(news.map(({ key }) => key)))) {
      const key = keyOf(text)
      const was = draft.effectOf(key)
      if (text.kind !== 'number' || draft.isOut(key)) continue
      if (draft.isOut(to)) { draft.out(key); draft.say(text, { becomes: 'out', choice: 'out', why: 'needs_it' }) }
      else if (was?.becomes !== 'changes') draft.say(text, { becomes: 'changes', choice: was?.choice ?? 'stays', why: 'other_number' })
      else continue
      next.push(draft.effectOf(key)!)
    }
    news = next
  }
}

/** In which source the part lies that says which ones of a thing there are: the source that it names, or its own name. */
function leadingSource(thing: Content): string | null {
  const name = leaderOf(thing)
  const part = name === undefined ? undefined : partsOf(thing).find(([one]) => one === name)?.[1]
  return part === undefined ? null : textOf(part.source) || name!
}
/** A lookup asks the sources that somebody has written into it, and a step never adds one. When the part that leads lies somewhere else now, nobody gets an answer about this thing. */
export function followReads(map: MapTexts, draft: Draft): void {
  const isLost = ({ content }: MapText, thingAt: (key: string) => MapText | undefined): boolean => {
    const { across } = groupOf(content.call)
    const asked = new Set([textOf(content.connection), ...(Array.isArray(across) ? across.map(textOf) : [])])
    return namesInCall(content, 'things').some((id) => { const thing = thingAt(`thing/${id}`); const source = thing ? leadingSource(thing.content) : null; return source !== null && !asked.has(source) })
  }
  for (const before of map.values()) {
    const text = before.kind === 'read' ? draft.now(keyOf(before)) : undefined
    if (text === undefined || !isLost(text, (key) => draft.now(key)) || isLost(before, (key) => map.get(key))) continue
    draft.say(text, { becomes: 'unused', choice: draft.effectOf(keyOf(text))?.choice ?? 'stays', why: 'not_asked' })
  }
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
