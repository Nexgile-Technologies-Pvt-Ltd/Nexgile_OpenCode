/** A link that somebody draws (GRF-2): what the dialog has to choose from, what is asked of the sources, and the entries that come out of it. Pure. */
import type { CompanyMapLinkTried, CompanyMapLinkTry, CompanyMapTriedLink } from '@nexgile/platform-client'
import type { KeyReading } from '@nexgile/agent-spec/key-rules'
import {
  type Content, type EndOfLink, endToTry, groupOf, idIn, isBetween, isSameLink, kindOf, linkContent, linksOf, type MapText, type MapTexts, nameInThing, newId, type NoEnd, partsOf, type Step, textOf, titleOf, withPart, keyNamesOf,
} from '@nexgile/agent-ontology/edit'
import { bodyOf, startOf } from '../../write/new'

export type Side = 'from' | 'to'
export const SIDES = ['from', 'to'] as const
export const otherSide = (side: Side): Side => (side === 'from' ? 'to' : 'from')
export type Me = Parameters<typeof bodyOf>[3]

/**
 * What somebody has chosen, or what was found for them. `place`: of a thing, which of its tables. `fields`: as the map calls them, one for each field of the other key. `rule`: null as long as one is looked for. `keyRule`: of an
 * object that becomes a thing with the link, how its own key becomes the one of the thing.
 */
export interface Joined { holds: Side; place: number; fields: readonly string[]; rule: Record<string, unknown> | null; keyRule: Record<string, unknown> | null; many: string }
export interface Ends { from: EndOfLink; to: EndOfLink }

export function endsOf(map: MapTexts, { from, to }: Record<Side, string>): Ends | { side: Side; why: NoEnd } {
  const [one, other] = [endToTry(map, from), endToTry(map, to)]
  if (typeof one === 'string') return { side: 'from', why: one }
  if (typeof other === 'string') return { side: 'to', why: other }
  return { from: one, to: other }
}

/** A rule names the fields of its key where it is another one for each: as the map calls them, or as the source does. */
const ruleBy = (rule: Record<string, unknown>, nameOf: (name: string) => string): Record<string, unknown> => (rule.by_field === undefined ? rule : { ...rule, by_field: Object.fromEntries(Object.entries(groupOf(rule.by_field)).map(([name, one]) => [nameOf(name), one])) })
const columnIn = ({ fields }: EndOfLink, place: number, name: string): string | undefined => [...(fields[place] ?? [])].find(([, field]) => field === name)?.[0]

/** `asThings`: two objects in two sources can only belong together by a key that both share, so the one that is named becomes a thing. Which one that is, the data says. */
export function askOf({ from, to }: Ends, asThings: boolean, chosen: Joined | null): CompanyMapLinkTry | null {
  const end = (side: Side) => {
    const own = { from, to }[side]
    if (!asThings || own.end.isThing) return own.end
    const rule = chosen !== null && chosen.holds !== side ? chosen.keyRule : null
    return { ...own.end, isThing: true, isNew: true as const, places: own.end.places.map((place, at) => (at === 0 && rule !== null ? { ...place, rule: ruleBy(rule, (name) => columnIn(own, 0, name) ?? name) } : place)) }
  }
  const ask = { from: end('from'), to: end('to') }
  if (chosen === null) return ask as CompanyMapLinkTry
  const own = { from, to }[chosen.holds]
  const columns = chosen.fields.map((name) => columnIn(own, chosen.place, name))
  if (columns.length === 0 || !columns.every((name) => name !== undefined)) return null
  return { ...ask, chosen: { holds: chosen.holds, place: chosen.place, columns: columns as string[], ...(chosen.rule !== null && { rule: ruleBy(chosen.rule, (name) => columnIn(own, chosen.place, name) ?? name) as KeyReading }) } } as CompanyMapLinkTry
}
/** What was found, in the words of the map. */
export function foundOf(ends: Ends, { holds, place, columns, rule, keyRule, many }: CompanyMapTriedLink): Joined {
  const nameIn = (side: Side, at: number) => (column: string): string => ends[side].fields[at]?.get(column) ?? column
  return { holds, place, fields: columns.map(nameIn(holds, place)), rule: ruleBy(rule, nameIn(holds, place)), keyRule: ruleBy(keyRule, nameIn(otherSide(holds), 0)), many }
}
export const shareOf = ({ count: { looked, one, several } }: CompanyMapTriedLink): number => (looked === 0 ? 0 : (one + several) / looked)
export type Tried = CompanyMapLinkTried

/** What the fields of a box are called, by their names in the map. */
export function fieldTitles(map: MapTexts, key: string): ReadonlyMap<string, string> {
  const text = map.get(key)
  const titles = new Map<string, string>()
  const add = (object: MapText | undefined, nameOf: (own: string) => string | null): void => {
    for (const [own, field] of Object.entries(groupOf(object?.content.fields))) {
      const name = nameOf(own)
      if (name !== null && !titles.has(name)) titles.set(name, textOf(groupOf(field).title) || name)
    }
  }
  if (text?.kind === 'thing') for (const [, part] of partsOf(text.content)) add(map.get(`object/${textOf(part.object)}`), (own) => nameInThing(groupOf(part.fields), own))
  else add(text, (own) => own)
  return titles
}
/** What the fields are called that the key of a box is made of. A thing has one key that all its sources share. */
export function keyTitles(map: MapTexts, key: string): string[] | null {
  const text = map.get(key)
  if (!text || text.kind === 'thing') return null
  const titles = fieldTitles(map, key)
  return keyNamesOf(text.content).map((name) => titles.get(name) ?? name)
}

/** Links that are there between the two already. `same`: it says what this one says. */
export function linksBetween(map: MapTexts, { from, to }: Record<Side, string>, content: Content | null): { same: MapText | null; others: MapText[] } {
  // a link to an object of a thing is one to the thing, as everybody sees it in the picture
  const box = (key: string): ReadonlySet<string> => new Set([key, ...partsOf(map.get(key)?.content ?? {}).map(([, part]) => `object/${textOf(part.object)}`)])
  const all = linksOf(map).filter((one) => isBetween(one, box(from), box(to)))
  const same = content === null ? null : (all.find((one) => isSameLink(one.content, content)) ?? null)
  return { same, others: all.filter((one) => one !== same) }
}

/** The step: the link, and before it the thing that one of its objects becomes, when they lie in two sources. */
export function linkStep(map: MapTexts, { from, to, word, joined, asThings, owner, me }: Record<Side, string> & { word: string; joined: Joined; asThings: boolean; owner: string | null; me: Me }, id: string): Step {
  const said = { owner, area: '', source: '' }
  const ends = { from, to }
  const put: MapText[] = []
  const named = otherSide(joined.holds)
  const other = map.get(ends[named])
  if (asThings && other?.kind === 'object') {
    const title = titleOf(other)
    const made = withPart({ title }, other, keyNamesOf(other.content))
    const parts = Object.fromEntries(partsOf(made).map(([name, part]) => [name, { ...part, ...joined.keyRule }]))
    const { content } = bodyOf('thing', { ...startOf('thing'), ...made, in: parts }, said, me)
    const thing: MapText = { kind: 'thing', id: newId(map, 'thing', title), content, area: other.area, sources: sourcesIn(content) }
    put.push(thing)
    ends[named] = `thing/${thing.id}`
  }
  const now: MapTexts = new Map([...map, ...put.map((text) => [`${text.kind}/${text.id}`, text] as const)])
  const { content } = bodyOf('link', { ...startOf('link'), title: word, ...linkContent(now, ends, { ...joined, rule: joined.rule !== null && Object.keys(joined.rule).length > 0 ? (joined.rule as KeyReading) : undefined }) }, said, me)
  put.push({ kind: 'link', id: newId(map, 'link', word), content, area: null, sources: sourcesIn(content) })
  const titleAt = (key: string): string => { const text = map.get(key); return text ? titleOf(text) : idIn(key) }
  return { id, what: { do: 'link', title: word, from: titleAt(from), to: titleAt(to) }, put, out: [] }
}
/** Where a text comes from, as the list of entries says it. */
export const sourcesIn = ({ source }: Content): string[] => (Array.isArray(source) ? source : [source]).map(groupOf).flatMap(({ kind, ref }) => (textOf(kind) !== '' && textOf(ref) !== '' ? [`${textOf(kind)} ${textOf(ref)}`] : []))
/** The two ends of a form that somebody fills in by hand. */
export const sidesByHand = (ends: Record<Side, string>): Record<Side, Record<string, unknown>> => {
  const side = (key: string): Record<string, unknown> => (kindOf(key) === 'thing' ? { thing: idIn(key) } : { object: idIn(key), fields: [''] })
  return { from: side(ends.from), to: side(ends.to) }
}
