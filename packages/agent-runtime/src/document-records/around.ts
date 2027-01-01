/**
 * What the business map knows around one record of a thing (USE-7, #2471): the same one in each of its sources, and the lists whose rows name it, such as the invoices of a customer. Pure.
 */
import { keyOfPart } from '@nexgile/agent-spec/asked'
import { rightsOf } from '@nexgile/agent-spec/meanings'
import { type BusinessObject, type KeyReading, keyFields, type LinkEnd } from '@nexgile/agent-spec/schema'
import { type Maps, own, partOf, type RecordSource, sourceIn, sourceOf } from './source.ts'

/** Where somebody looks for a record: in one part of its thing, or in the list on the other side of a link. */
export type AroundRecord = { part: string } | { link: string }

/** Without `at` it is the part that leads. */
export const sourceAt = (thing: string, maps: Maps, at?: AroundRecord): RecordSource | null => (at === undefined ? sourceOf(thing, maps) : 'part' in at ? partOf(thing, at.part, maps) : listOfLink(thing, at.link, maps))

export const partsAround = (thing: string, maps: Maps): string[] => Object.keys(own(maps.things, thing)?.in ?? {}).filter((name) => partOf(thing, name, maps) !== null)
export const linksAround = (thing: string, maps: Maps): string[] => Object.keys(maps.links ?? {}).filter((id) => listOfLink(thing, id, maps) !== null)

/** The rows that name a record of this thing. Null: the link is about something else, its key takes several fields, or agents may not use it. */
function listOfLink(thing: string, id: string, maps: Maps): RecordSource | null {
  const [link, parts] = [own(maps.links ?? {}, id), Object.values(own(maps.things, thing)?.in ?? {})]
  if (!link) return null
  const side = [link.from, link.to].find(({ object }) => object !== undefined && !parts.some((part) => part.object === object))
  const other = side === link.from ? link.to : link.from
  // the link holds for some rows of "from" alone, and those of the other side do not say for which
  if (side?.object === undefined || side.fields === undefined || (link.when !== undefined && side !== link.from)) return null
  const connection = own(maps.objects, side.object)?.questions?.connection
  const rule = connection === undefined ? null : ruleOf(thing, side, other, maps)
  const source = rule && sourceIn(thing, { object: side.object, connection: connection!, fields: side.fields, rule }, maps)
  return source && { ...source, ...(link.when && { only: `${link.when.field} = ${typeof link.when.equals === 'string' ? `'${link.when.equals.replaceAll("'", "''")}'` : String(link.when.equals)}` }) }
}

/** How the field of a row becomes the key of the thing. Of a link between two objects it is written as in the part of the thing. Null: the other side is something else, or is meant by another field. */
function ruleOf(thing: string, side: LinkEnd, other: LinkEnd, maps: Maps): KeyReading | null {
  if (other.thing !== undefined) return other.thing === thing && other.fields === undefined ? (side.key_rule ?? {}) : null
  const part = Object.values(own(maps.things, thing)!.in).find((one) => one.object === other.object && one.match === undefined)
  return part && keyFields(part).length === 1 && other.fields?.length === 1 && other.fields[0] === keyFields(part)[0] ? keyOfPart(part).rule : null
}

/** The fields that agents may show, in the order of the object. An amount without its currency says the wrong thing, so it is left out with it. */
export function shownOf({ fields }: Pick<BusinessObject, 'fields'>): string[] {
  const isShown = (name: string): boolean => rightsOf(own(fields, name) ?? undefined).includes('show')
  return Object.entries(fields).flatMap(([name, field]) => (isShown(name) && (field.type !== 'string' || field.currency_field === undefined || isShown(field.currency_field)) ? [name] : []))
}
