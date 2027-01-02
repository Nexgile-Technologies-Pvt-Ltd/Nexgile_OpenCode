/** Who names whom in the map, and how an entry goes on when the one that it names is another one, or none (GRF-2). */
import { nameOfId } from '@nexgile/agent-spec/meanings'
import { LINK_MANY } from '@nexgile/agent-spec/schema'
import { currenciesElsewhere, namedInNumber } from '../entry/in-number.ts'
import { fieldOf } from '../entry/open.ts'
import { referencesIn } from '../entry/references.ts'
import type { EntryContent } from '../entry/entry.ts'
import { fieldsOfFormula, withOtherNames } from './formula.ts'
import { hasFields } from './parts.ts'
import type { Draft, Effect } from './plan.ts'
import { type Content, groupOf, idIn, isGroup, keyOf, leaderOf, type MapText, type MapTexts, nameInThing, partsOf, textOf, withField } from './types.ts'

export interface Use { text: MapText; /** The way to the name, such as `in.erp.object`. */ field: string; to: string }

/** The names in a list of a lookup's call. */
export const namesInCall = (content: Content, field: 'question' | 'things'): string[] => { const names = groupOf(content.call)[field]; return Array.isArray(names) ? names.map(textOf).filter((id) => id !== '') : [] }
/** The objects and the things that a question of a lookup goes over. */
const askedIn = ({ kind, content }: MapText): { field: string; to: string }[] => (kind !== 'read' ? [] : [
  ...namesInCall(content, 'question').map((id) => ({ field: 'call.question', to: `object/${id}` })), ...namesInCall(content, 'things').map((id) => ({ field: 'call.things', to: `thing/${id}` })),
])

const dayNames = (content: Content): string[] => [content.day, groupOf(content.rates).day].map(textOf).filter((name) => name !== '')

/** What has this name in front of a field. It is the one of a thing before it is that of an object. */
const tableIn = (map: MapTexts, id: string): string => (map.has(`thing/${id}`) ? `thing/${id}` : `object/${id}`)

/** The other entries in the formula of a number over a thing: other numbers, and the tables whose name stands in front of a field. */
export function inFormula({ kind, content }: MapText, map: MapTexts): string[] {
  const named = kind === 'number' ? namedInNumber(content) : null
  if (named === null) return []
  return [...new Set([...named.tables.map(({ id }) => tableIn(map, id)), ...named.numbers.map((id) => `number/${id}`)])]
}

export function usesIn(text: MapText, map: MapTexts): Use[] {
  const named = referencesIn(text.kind, text.content).flatMap(([field, to]): Use[] => { const id = fieldOf(text.content as EntryContent, field); return typeof id === 'string' && id !== '' ? [{ text, field, to: `${to}/${id}` }] : [] })
  const currencies = text.kind === 'object' ? currenciesElsewhere(text.content).map(({ amount, by, id }): Use => ({ text, field: `fields.${amount}.${by}`, to: tableIn(map, id) })) : []
  return [...named, ...askedIn(text).map((one): Use => ({ text, ...one })), ...inFormula(text, map).map((to): Use => ({ text, field: 'formula', to })), ...currencies]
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

/** `order.currency` for a field of this entry, when it is there. An object whose name a thing has too is named by that thing, as far as it is a part of it. */
function holderAt(map: MapTexts, key: string, field: string): string | null {
  const id = idIn(key)
  const entry = map.get(tableIn(map, id))
  if (!map.has(key) || !entry) return null
  const names = entry.kind === 'object' ? (Object.hasOwn(groupOf(entry.content.fields), field) ? [field] : [])
    : (keyOf(entry) === key ? [field] : partsOf(entry.content).flatMap(([, part]) => (textOf(part.object) === id ? [nameInThing(groupOf(part.fields), field)] : []))).filter((name) => name !== null && hasFields(map, entry.content, [name]))
  return names.length === 0 ? null : `${nameOfId(id)}.${names[0]!}`
}
/** An object whose amount gets its currency, or whose quantity gets its unit, from there now. Null: from nowhere, and then nobody adds it up, because its rows can be in several of them. */
function withHolder(content: Content, { amount, by }: Pick<ReturnType<typeof currenciesElsewhere>[number], 'amount' | 'by'>, holder: string | null): Content {
  const fields = groupOf(content.fields)
  const { [by]: _was, agents_may: may, ...rest } = groupOf(fields[amount])
  const left = Array.isArray(may) ? may.filter((right) => right !== 'add_up') : may
  // without a word about it nobody may do anything with it, and an empty list is no word
  const field = holder !== null ? { ...groupOf(fields[amount]), [by]: holder } : { ...rest, ...(left !== undefined && !(Array.isArray(left) && left.length === 0) && { agents_may: left }) }
  return { ...content, fields: { ...fields, [amount]: field } }
}
/** The numbers that are made of this field of an object, also where a thing has the object as a part and calls the field something else. */
function numbersWith(map: MapTexts, object: string, field: string): MapText[] {
  const places = [[`object/${object}`, field] as const, ...[...map.values()].filter(({ kind }) => kind === 'thing').flatMap((thing) => partsOf(thing.content).flatMap(([name, part]) => {
    const called = textOf(part.object) === object ? nameInThing(groupOf(part.fields), field) : null
    const counts = called === null ? '' : textOf(groupOf(thing.content.leads)[called])
    return called === null || (counts !== '' && counts !== name) ? [] : [[keyOf(thing), called] as const]
  }))]
  return [...new Set(places.flatMap(([key, name]) => usesOf(map, new Set([key])).filter(({ text }) => text.kind === 'number' && fieldsOfNumber(text, key)?.includes(name)).map(({ text }) => text)))]
}
/**
 * The currency of an amount can stand in another table, and so can the unit of a quantity. It follows when that one is a part of another thing now, and when nobody says it any more, the numbers
 * that are made of it go: they would add euros to pounds, and kilograms to boxes. `moved`: where a field of an entry that goes, or that lost it, can be now. Gives the keys of those that went.
 */
export function followCurrencies(map: MapTexts, draft: Draft, moved: (key: string, field: string) => (readonly [key: string, field: string])[] = () => []): string[] {
  const now = draft.all()
  const gone: string[] = []
  for (const before of map.values()) {
    for (const { amount, by, id, field } of before.kind === 'object' && !draft.isOut(keyOf(before)) ? currenciesElsewhere(before.content) : []) {
      const text = draft.now(keyOf(before))!
      const was = tableIn(map, id)
      const held = holderAt(map, was, field)
      // what led nowhere before is no matter of this step
      if (held === null || textOf(groupOf(groupOf(text.content.fields)[amount])[by]) === '') continue
      const holder = [[was, field] as const, ...moved(was, field)].map(([key, name]) => holderAt(now, key, name)).find((name) => name !== null) ?? null
      if (holder === held) continue
      draft.put({ ...text, content: withHolder(text.content, { amount, by }, holder) })
      if (holder !== null) { draft.say(text, { becomes: 'follows', choice: 'follows' }); continue }
      draft.say(text, { becomes: 'changes', choice: 'stays', why: 'without_it' })
      for (const number of numbersWith(now, text.id, amount)) {
        if (draft.isOut(keyOf(number))) continue
        draft.out(keyOf(number))
        draft.say(map.get(keyOf(number)) ?? number, { becomes: 'out', choice: 'out', why: 'needs_it' })
        gone.push(keyOf(number))
      }
    }
  }
  return gone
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
