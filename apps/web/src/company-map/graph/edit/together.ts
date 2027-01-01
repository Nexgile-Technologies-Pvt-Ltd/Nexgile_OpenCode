/** Two boxes that somebody puts together (GRF-2): the thing that comes out of it, and whether the keys of the two meet in the data. Pure. */
import type { CompanyMapLinkTry, CompanyMapTriedLink } from '@nexgile/platform-client'
import { ABOUT_PART, type Content, endToTry, groupOf, idIn, type Joined, kindOf, keyNamesOf, keyOf, leaderOf, type MapText, type MapTexts, newId, partsOf, ruleOf, textOf, titleOf } from '@nexgile/agent-ontology/edit'
import { bodyOf, startOf } from '../../write/new'
import { type Me, sourcesIn } from './link'

/** The thing as it stands in the map afterwards: the one that was there, or a new one that says what the form of a new thing says. */
export function thingOf(map: MapTexts, { into }: Pick<Joined, 'into'>, content: Content, { owner, me, area }: { owner: string | null; me: Me; area: string | null }): MapText {
  const before = into === null ? undefined : map.get(into)
  if (before) return { ...before, content }
  const body = bodyOf('thing', { ...startOf('thing'), ...content }, { owner, area: '', source: '' }, me)
  return { kind: 'thing', id: newId(map, 'thing', textOf(content.title)), content: body.content, area, sources: sourcesIn(body.content) }
}

/** The box that gives its objects to the other one. */
export const addedOf = ({ into, from }: { into: string; from: string }, joined: Joined): string => (joined.into === from ? into : from)
/** The names of the parts that were not there before. */
function newParts(map: MapTexts, added: string, content: Content): string[] {
  const objects = new Set(kindOf(added) === 'object' ? [idIn(added)] : partsOf(map.get(added)?.content ?? {}).map(([, part]) => textOf(part.object)))
  const leader = leaderOf(content)
  return partsOf(content).flatMap(([name, { object }]) => (name !== leader && objects.has(textOf(object)) ? [name] : []))
}

/**
 * Asks whether the key of the first new part meets the one of the part that leads. `isOpen`: nobody has said yet by which field, so each of its fields can be it. Null: one of the two lies in no
 * table that somebody could ask.
 */
export function keyAsk(map: MapTexts, added: string, thing: MapText, isOpen: boolean): CompanyMapLinkTry | null {
  const [name] = newParts(map, added, thing.content)
  const leader = leaderOf(thing.content)
  const part = name === undefined ? undefined : groupOf(groupOf(thing.content.in)[name])
  const now: MapTexts = new Map([...map, [keyOf(thing), { ...thing, content: { ...thing.content, in: { [leader ?? '']: groupOf(thing.content.in)[leader ?? ''] }, leading: leader } }]])
  const to = endToTry(now, keyOf(thing))
  const from = part === undefined ? 'no_table' : endToTry(map, `object/${textOf(part.object)}`)
  if (typeof to === 'string' || typeof from === 'string' || part === undefined) return null
  if (isOpen) return { from: from.end, to: to.end } as CompanyMapLinkTry
  const columns = keyNamesOf(part).map((field) => [...from.fields[0]!].find(([, one]) => one === field)?.[0])
  if (columns.length === 0 || columns.length !== to.end.places[0]!.key.length || !columns.every((one) => one !== undefined)) return null
  // a list of pairs or a match says in its own way which ones are the same
  return part.match === undefined ? ({ from: from.end, to: to.end, chosen: { holds: 'from', place: 0, columns: columns as string[], rule: ruleOf(part) } } as CompanyMapLinkTry) : null
}
/** The thing with the key and the rule that were found for the new part. Null: what was found says nothing about that part. */
export function withFoundKey(map: MapTexts, added: string, thing: Content, { holds, columns, rule }: CompanyMapTriedLink): Record<string, unknown> | null {
  const [name] = newParts(map, added, thing)
  const part = name === undefined ? null : groupOf(groupOf(thing.in)[name])
  const from = part === null ? 'no_table' : endToTry(map, `object/${textOf(part.object)}`)
  if (holds !== 'from' || part === null || name === undefined || typeof from === 'string') return null
  const fields = columns.map((column) => from.fields[0]!.get(column) ?? column)
  const held = fields.length > 1 ? { key: fields, join: '-' } : { key: fields[0]! }
  // what else it says stays as it is. A match is another way to find the same ones, in the place of a key
  const { source, object, ...about } = Object.fromEntries(Object.entries(part).filter(([field]) => field !== 'key' && field !== 'match' && (ABOUT_PART as readonly string[]).includes(field)))
  return { ...thing, in: { ...groupOf(thing.in), [name]: { ...(source !== undefined && { source }), object, ...held, ...rule, ...about } } }
}
export const nameOfNew = (map: MapTexts, key: string): string => { const text = map.get(key); return text ? titleOf(text) : idIn(key) }
