/** The parts of a thing: one more, one less, and what a number over the thing gets from which of them (GRF-2). The form of a thing (CMP-4) uses the same functions. */
import { canonicalText } from '../entry/canonical.ts'
import { type Content, groupOf, hasField, leaderOf, type MapText, type MapTexts, partsOf, textOf, textsOf, withField } from './types.ts'

/** The name of a source as a part can have it. An object whose source nobody knows is its own part. */
export function sourceNameOf({ sources, id }: Pick<MapText, 'sources' | 'id'>): string {
  const [source = id] = [...sources.filter((one) => one.startsWith('database ')), ...sources]
  const name = source.replace(/^\S+ /, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return /^[a-z]/.test(name) ? name : id
}

/** The next free name for a part, and its source when the two are not the same. */
export function nameForPart(parts: Content, source: string): { name: string; source?: string } {
  let name = source
  for (let next = 2; Object.hasOwn(parts, name); next++) name = `${source}-${next}`
  return { name, ...(name !== source && { source }) }
}

/** With this object as one more part. Two objects of one source are two parts, and the second one says where it lies. `key`: the fields that hold its key, when somebody knows them. */
export function withPart(thing: Content, item: Pick<MapText, 'sources' | 'id'>, key: readonly string[] = []): Record<string, unknown> {
  const parts = groupOf(thing.in)
  const { name, source } = nameForPart(parts, sourceNameOf(item))
  const held = key.length > 1 ? { key: [...key], join: '-' } : { key: key[0] ?? '' }
  return { ...thing, in: { ...parts, [name]: { ...(source !== undefined && { source }), object: item.id, ...held } } }
}

/** Without these parts, and without what was said about them. */
export function withoutParts(thing: Content, names: readonly string[]): Record<string, unknown> {
  const parts = Object.fromEntries(Object.entries(groupOf(thing.in)).filter(([name]) => !names.includes(name)))
  const leads = Object.fromEntries(Object.entries(groupOf(thing.leads)).filter(([, part]) => !names.includes(textOf(part))))
  const rest = withField(withField(thing, 'leads', Object.keys(leads).length > 0 ? leads : undefined), 'in', parts)
  return names.includes(textOf(thing.leading)) ? withField(rest, 'leading', undefined) : { ...rest }
}

export const keyNamesOf = (part: Content): string[] => textsOf(part.key)
/** What a part says beside the rule for its key: where it lies, which of its rows count, and what it calls its fields. */
export const ABOUT_PART = ['source', 'object', 'key', 'moved_to', 'first_by', 'match', 'missing', 'fields'] as const
const isAbout: ReadonlySet<string> = new Set(ABOUT_PART)
/** How a part makes the common key of its own. Nothing else of it is in here, so a link and a question to a source can take it as it is. */
export const ruleOf = (part: Content): Record<string, unknown> => Object.fromEntries(Object.entries(part).filter(([name]) => !isAbout.has(name)))

/** What a part is, whatever it is called in the thing. */
const partText = (name: string, { fields: _fields, ...part }: Content): string => { try { return canonicalText({ ...part, source: textOf(part.source) || name }) } catch { return `${name}?` } }

/** The parts that a field of the thing comes from: the one that counts, or all that have it as long as nobody decided. Null: nobody has read one of the objects. */
function partsWith(map: MapTexts, thing: Content, field: string): string[] | null {
  const has = partsOf(thing).map(([name, part]) => ({ name, has: hasField(map, part, field) }))
  const decided = textOf(groupOf(thing.leads)[field])
  if (decided !== '' && has.some((one) => one.name === decided && one.has === true)) return [decided]
  return has.some((one) => one.has === 'unknown') ? null : has.flatMap((one) => (one.has ? [one.name] : []))
}

/** Whether some part has each of these fields, as far as anybody has read the objects. A link or a number by another field would lead nowhere. */
export const hasFields = (map: MapTexts, thing: Content, fields: readonly string[]): boolean => fields.every((field) => partsOf(thing).some(([, part]) => hasField(map, part, field) !== false))

/** Without a word about a field that the part which should count for it does not have, such as after the field got another name. */
export function withoutEmptyLeads(map: MapTexts, thing: Content): Content {
  const leads = Object.entries(groupOf(thing.leads))
  const parts = groupOf(thing.in)
  const left = leads.filter(([field, part]) => hasField(map, groupOf(parts[textOf(part)]), field) !== false)
  return left.length === leads.length ? thing : withField(thing, 'leads', left.length > 0 ? Object.fromEntries(left) : undefined)
}

export type NumberIs = 'same' | 'other_leader' | 'two_values' | 'other_part' | 'no_field' | 'not_known'
/**
 * Whether a number over these fields of a thing comes out as before. Which ones there are is said by the part that leads; a value comes from the part that counts for its field.
 * `nameOf`: what the thing calls a field afterwards.
 */
export function compareNumber(before: { map: MapTexts; thing: Content }, after: { map: MapTexts; thing: Content }, fields: readonly string[] | null, nameOf: (field: string) => string = (field) => field): NumberIs {
  const parts = [new Map(partsOf(before.thing)), new Map(partsOf(after.thing))] as const
  const [was, is] = [leaderOf(before.thing), leaderOf(after.thing)]
  const same = (one: string | undefined, other: string | undefined): boolean => one !== undefined && other !== undefined && parts[0].has(one) && parts[1].has(other) && partText(one, parts[0].get(one)!) === partText(other, parts[1].get(other)!)
  if (!same(was, is)) return 'other_leader'
  if (fields === null) return 'not_known'
  for (const field of fields) {
    const [from, to] = [partsWith(before.map, before.thing, field), partsWith(after.map, after.thing, nameOf(field))]
    if (from === null || to === null) return 'not_known'
    if (to.length === 0) return 'no_field'
    const own = (side: 0 | 1, name: string, common: string) => { const names = groupOf(parts[side].get(name)!.fields); return Object.hasOwn(names, common) ? textOf(names[common]) : common }
    const isSame = from.length === to.length && from.every((name) => to.some((other) => same(name, other) && own(0, name, field) === own(1, other, nameOf(field))))
    if (!isSame) return to.length > 1 ? 'two_values' : 'other_part'
  }
  return 'same'
}
