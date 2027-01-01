/**
 * `ontology/things/<id>.yaml`: one thing that lies in several sources (#2434). A customer is an account of the CRM, a row of the ERP and a
 * client of the support. Each of them is a part, with a rule that makes one common key of the key that its source has.
 *
 * It holds no data, and it says nothing about a single customer: only how to find out that two rows are the same one.
 */
import { z } from 'zod'
import { entryFields, entryHead, fromCompanyMap } from './entry.ts'
import { KEY_RULE_FIELDS, keyReadingFields, keyReadingProblems } from './key-rules.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { MissingSchema } from './missing.ts'
import { FieldNameSchema, IdSchema } from './text.ts'

export const ThingPartSchema = z
  .strictObject({
    source: IdSchema.describe('The connection in which it lies. Only needed when the name of the part is another one, such as for two parts that lie in one source.').optional(),
    object: IdSchema.describe('What it is there: a file in ontology/objects/.'),
    key: z
      .union([FieldNameSchema, z.array(FieldNameSchema).min(2, 'One field stands here without a list, such as account_no. A list has two fields or more: [order_no, position].').max(PACKAGE_LIMITS.keyParts)], { error: 'Write the field that holds the key, such as account_no, or a list of fields when it takes several: [order_no, position].' })
      .describe('Its field that holds the number or the code by which the other sources know it too. A list, when it takes several fields.'),
    ...keyReadingFields,
    moved_to: FieldNameSchema.describe('Where a row can get another number, such as a customer who was typed in twice: the field that holds the new one, such as merged_into. A row in which it is filled belongs to the thing with that number, and is none of its own.').optional(),
    first_by: FieldNameSchema.describe('Where several rows are one thing, such as the letters of a claim: the field with the day or the time by which one of them is the first. Only that one counts, with everything that it says.').optional(),
    match: IdSchema.describe('In place of a rule, where this source has no number of the others: the match in ontology/matches/ that finds the same ones by name, address and phone. It goes from this object to the object of another part.').optional(),
    fields: z
      .record(FieldNameSchema, FieldNameSchema)
      .describe('Fields that have another name here than in the thing: { name: account_name }. A field that is not in this list has the name of its object.')
      .optional(),
    missing: MissingSchema.optional(),
  })
  .superRefine((part, ctx) => {
    const names = keyFields(part)
    names.forEach((name, index) => {
      if (names.indexOf(name) !== index) ctx.addIssue({ code: 'custom', message: `"${name}" stands here twice.`, path: ['key', index] })
    })
    if (part.match === undefined) keyReadingProblems(names, part, ctx)
    else {
      for (const name of [...KEY_RULE_FIELDS, 'join', 'by_field'] as const) {
        if (part[name] !== undefined) ctx.addIssue({ code: 'custom', message: `The match finds the partner of each row, so there is no rule for the key. Take "${name}" out, or take "match" out.`, path: [name] })
      }
      for (const name of ['moved_to', 'first_by'] as const) {
        if (part[name] !== undefined) ctx.addIssue({ code: 'custom', message: `The match finds the partner of each row, also of one with another number and of several that are one. Take "${name}" out, or take "match" out.`, path: [name] })
      }
    }
    if (part.moved_to !== undefined && names.includes(part.moved_to)) ctx.addIssue({ code: 'custom', message: `"${part.moved_to}" is the key itself. Write the field in which the new number of a row stands that has got one.`, path: ['moved_to'] })
    else if (part.moved_to !== undefined && names.length > 1) ctx.addIssue({ code: 'custom', message: `The key has ${names.length} fields, and a new number in one field cannot take their place. Take "moved_to" out, or name one field as the key.`, path: ['moved_to'] })
    const seen = new Map<string, string>()
    for (const [name, own] of Object.entries(part.fields ?? {})) {
      const other = seen.get(own)
      if (other !== undefined) ctx.addIssue({ code: 'custom', message: `"${own}" is already the field "${other}" of the thing. One field of a source is one field of the thing.`, path: ['fields', name] })
      seen.set(own, name)
    }
  })
  .meta({ id: 'ThingPart' })
export type ThingPart = z.infer<typeof ThingPartSchema>

export const MapThingSchema = z
  .strictObject({
    ...entryHead,
    in: z
      .record(IdSchema, ThingPartSchema)
      .describe('Where it lies, by the name of the connection: { crm: { object: account, key: account_no }, erp: { object: kna1, key: kunnr, zeros: none } }.'),
    leading: IdSchema.describe('The part that leads. It says which ones there are. Without this field it is the only part.').optional(),
    leads: z
      .record(FieldNameSchema, IdSchema)
      .describe('Which part counts for a field that several have: { name: crm, country: erp }. As long as nobody decided, an answer shows both values and says so.')
      .optional(),
    ...fromCompanyMap,
    ...entryFields,
  })
  .superRefine((thing, ctx) => {
    const say = (message: string, ...path: string[]) => ctx.addIssue({ code: 'custom', message, path })
    const parts = Object.keys(thing.in)
    const named = parts.map((name) => `"${name}"`).join(', ')
    if (parts.length === 0) say('A thing lies in at least one source. Write one: { crm: { object: account, key: account_no } }.', 'in')
    if (parts.length > PACKAGE_LIMITS.partsOfThing) say(`At most ${PACKAGE_LIMITS.partsOfThing} parts are possible. There are ${parts.length}.`, 'in')
    if (parts.length > 1 && thing.leading === undefined) say(`Nobody says which part leads, so nobody knows which ones there are when the sources differ. Write "leading" with one of ${named}.`, 'leading')
    if (parts.length > 0 && thing.leading !== undefined && !parts.includes(thing.leading)) say(`"${thing.leading}" is no part of this thing. Write one of ${named}.`, 'leading')
    const lead = thing.leading ?? parts[0]
    if (lead !== undefined && Object.hasOwn(thing.in, lead) && thing.in[lead]!.match !== undefined) say(`The part "${lead}" leads, and the others find it. Write "match" into the other part.`, 'in', lead, 'match')
    const taken = new Map<string, string>()
    for (const [name, { source = name, object }] of Object.entries(thing.in)) {
      const place = `${source}\n${object}`
      const other = taken.get(place)
      if (other !== undefined) say(`The part "${other}" is the same object "${object}" of "${source}". Take one of the two out.`, 'in', name)
      taken.set(place, name)
    }
    for (const [field, part] of Object.entries(thing.leads ?? {})) if (parts.length > 0 && !parts.includes(part)) say(`"${part}" is no part of this thing. Write one of ${named}.`, 'leads', field)
  })
  .meta({ id: 'MapThing', title: 'Thing that lies in several sources' })
export type MapThing = z.infer<typeof MapThingSchema>

/** The fields of a part that hold its key, as a list. */
export const keyFields = (part: { key: string | string[] }): string[] => (typeof part.key === 'string' ? [part.key] : part.key)

/** The map itself says that several rows of this part can be one thing, and which of them counts. */
export const isSeveralRows = ({ moved_to, first_by }: Pick<ThingPart, 'moved_to' | 'first_by'>): boolean => moved_to !== undefined || first_by !== undefined

/** The part that leads. A thing with one part has no other. */
export const leadingPart = (thing: Pick<MapThing, 'in' | 'leading'>): string => thing.leading ?? Object.keys(thing.in)[0]!

/** The connection in which a part lies. */
export const sourceOfPart = (name: string, part: Pick<ThingPart, 'source'>): string => part.source ?? name

/** How a part calls a field of the thing. */
export const ownField = (part: Pick<ThingPart, 'fields'>, field: string): string => (part.fields !== undefined && Object.hasOwn(part.fields, field) ? part.fields[field]! : field)

/**
 * How the thing calls the fields of a part. A field whose name the thing uses for another one of this part has none. To be made once for a part, and
 * called for each of its fields: a part can have hundreds, and a thing twenty parts.
 */
export function commonNames(part: Pick<ThingPart, 'fields'>): (own: string) => string | undefined {
  const { fields } = part
  if (fields === undefined) return (own) => own
  const given = new Map<string, string>()
  for (const [name, own] of Object.entries(fields)) if (!given.has(own)) given.set(own, name)
  return (own) => given.get(own) ?? (Object.hasOwn(fields, own) ? undefined : own)
}
