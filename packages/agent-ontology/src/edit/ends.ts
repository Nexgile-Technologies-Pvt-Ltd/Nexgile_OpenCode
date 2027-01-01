/**
 * A link that somebody draws from one box to another one (GRF-2): in which tables its two sides lie, for a try against the data, and the entry that comes out of it. The try itself is
 * `linkBetween` of `../across`, which knows columns and no fields.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { KeyReading } from '@nexgile/agent-spec/key-rules'
import { type Content, groupOf, type MapText, type MapTexts, nameInThing, partsOf, leaderOf, textOf, textsOf, titleOf } from './types.ts'
import { keyNamesOf, ruleOf } from './parts.ts'

/** A table of one side. Everything in it is named as the source names it. `isFirst`: of several rows with one key only the first counts. */
export interface TryPlace { source: string; table: string; columns: string[]; key: string[]; rule?: KeyReading; isFirst?: true }
/** A title is only a hint for which field is meant, and signs that turn the writing around are none. */
const shortTitle = (text: MapText): string => startOf(titleOf(text).replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ''), 300)
export interface TryEnd { title: string; isThing: boolean; places: TryPlace[] }
/** `fields`: for each place, what the map calls its columns. */
export interface EndOfLink { end: TryEnd; fields: ReadonlyMap<string, string>[] }
/** `no_table`: nobody has said in which table it lies, or where its source is. */
export type NoEnd = 'no_table' | 'no_key'

const columnOf = (fields: Content, name: string): string => textOf(groupOf(fields[name]).column) || name
const sourceOf = ({ content, sources }: MapText): string => textOf(groupOf(content.questions).connection) || (sources.find((one) => one.startsWith('database '))?.slice('database '.length) ?? '')

/** A rule names a field of its key where it is another one for it. In a source that is a column. */
function ruleBy(rule: Record<string, unknown>, nameOf: (field: string) => string): KeyReading | undefined {
  if (Object.keys(rule).length === 0) return undefined
  return (rule.by_field === undefined ? rule : { ...rule, by_field: Object.fromEntries(Object.entries(groupOf(rule.by_field)).map(([name, one]) => [nameOf(name), one])) }) as KeyReading
}

/** Where the boxes lie that a link can join: an object in its table, and a thing in those of its parts, the one that leads first. */
export function endToTry(map: MapTexts, key: string): EndOfLink | NoEnd {
  const text = map.get(key)
  if (!text) return 'no_table'
  const placeOf = (object: MapText | undefined, keys: readonly string[], part: Content, nameOf: (field: string) => string | null) => {
    const source = object ? sourceOf(object) : ''
    const table = object ? textOf(object.content.table) : ''
    if (!object || source === '' || table === '') return []
    const fields = groupOf(object.content.fields)
    const columns = new Map(Object.keys(fields).flatMap((name): [string, string][] => { const common = nameOf(name); return common === null ? [] : [[columnOf(fields, name), common]] }))
    const reading = ruleBy(ruleOf(part), (name) => columnOf(fields, name))
    return [{ place: { source, table, columns: [...columns.keys()], key: keys.map((name) => columnOf(fields, name)), ...(reading && { rule: reading }), ...(textOf(part.first_by) !== '' && { isFirst: true as const }) }, columns }]
  }
  const found = text.kind === 'thing'
    ? partsOf(text.content).toSorted(([one], [two]) => Number(two === leaderOf(text.content)) - Number(one === leaderOf(text.content)))
        .flatMap(([, part]) => placeOf(map.get(`object/${textOf(part.object)}`), keyNamesOf(part), part, (name) => nameInThing(groupOf(part.fields), name)))
    : placeOf(text, textsOf(text.content.key), {}, (name) => name)
  if (found.length === 0) return 'no_table'
  return { end: { title: shortTitle(text), isThing: text.kind === 'thing', places: found.map(({ place }) => place) }, fields: found.map(({ columns }) => columns) }
}

export interface LinkSides { from: string; to: string }
/** What holds of a link that was drawn: on which side the key of the other one stands, in which fields, and by which rule. */
export interface Joining { holds: 'from' | 'to'; /** As the map calls them. */ fields: readonly string[]; rule?: KeyReading; many: string }

/** What a link says, as the form of a link says it too: the side that holds the key has its fields. A thing on the other side is meant with its common key, and an object with its own one. */
export function linkContent(map: MapTexts, { from, to }: LinkSides, { holds, fields, rule, many }: Joining): Record<string, unknown> {
  const side = (which: 'from' | 'to'): Record<string, unknown> => {
    const [key, other] = which === 'from' ? [from, to] : [to, from]
    const [kind, id] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)]
    if (which === holds) return { [kind]: id, fields: [...fields], ...(other.startsWith('thing/') && rule && Object.keys(rule).length > 0 && { key_rule: rule }) }
    return kind === 'thing' ? { thing: id } : { object: id, fields: textsOf(map.get(key)?.content.key) }
  }
  return { from: side('from'), to: side('to'), many }
}
