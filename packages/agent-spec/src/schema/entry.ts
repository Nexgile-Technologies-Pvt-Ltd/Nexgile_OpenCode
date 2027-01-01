/**
 * What every entry of the business map says about itself: its state, where it comes from, who is responsible and from when it holds
 * (objects, links, reads, rules and actions; ONT-1).
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { DescriptionSchema, IdSchema, OwnerSchema, PersonSchema, TitleSchema, text } from './text.ts'
import { DateSchema, MomentSchema, Sha256Schema, isRealDate } from './values.ts'

/** Only an entry in the state `approved` may lead to an action. */
export const ENTRY_STATES = ['draft', 'tested', 'approved', 'outdated'] as const
export type EntryState = (typeof ENTRY_STATES)[number]

export const SOURCE_KINDS = ['document', 'database', 'service', 'tool', 'code', 'person'] as const

export const SourceSchema = z
  .strictObject({
    kind: z.enum(SOURCE_KINDS).describe('Where it was found: a document, a database, a described service, a tool server, code, or a person who said it.'),
    ref: text({ max: PACKAGE_LIMITS.value, lines: 'one' }).describe('Which one: the name of the file, the table, the service or the person.'),
    place: text({ max: PACKAGE_LIMITS.value, lines: 'one' }).describe('Where in it: "page 4", "invoices.status", "POST /refunds".').optional(),
    quote: text({ max: PACKAGE_LIMITS.quote }).describe('The words of the source, copied exactly.').optional(),
    digest: Sha256Schema.describe('The digest of the text of the source. When it changes, the entry is looked at again.').optional(),
    read_at: MomentSchema.describe('When the source was read.').optional(),
    found_by: z
      .strictObject({
        method: z.enum(['key', 'match', 'description', 'model', 'person']).describe('How it was found: a key of the database, matching values, a description of a service, a model, or a person.'),
        share: z.int().min(0).max(100).describe('For "match": the values that match, in percent.').optional(),
        model: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('For "model": its exact name.').optional(),
        prompt: text({ max: PACKAGE_LIMITS.title, lines: 'one' }).describe('For "model": the version of the instructions it got.').optional(),
      })
      .describe('How a machine found it.')
      .optional(),
  })
  .meta({ id: 'Source' })
export type Source = z.infer<typeof SourceSchema>

export const ValiditySchema = z
  .strictObject({
    from: DateSchema.describe('The first day on which it holds, in the time zone of the area.'),
    until: DateSchema.describe('The last day on which it holds, or null.').nullable(),
  })
  .superRefine((value, ctx) => {
    if (value.until !== null && isRealDate(value.until) && isRealDate(value.from) && value.until < value.from) ctx.addIssue({ code: 'custom', message: `The last day (${value.until}) is before the first day (${value.from}).`, path: ['until'] })
  })
  .meta({ id: 'Validity' })
export type Validity = z.infer<typeof ValiditySchema>

export const ApprovedSchema = z
  .strictObject({
    by: PersonSchema.describe('The person who approved exactly this content.'),
    at: MomentSchema.describe('When that person approved.'),
    digest: Sha256Schema.describe('The digest of the content that was approved. Another content is not approved.'),
    tested: z.boolean().describe('Whether the automatic checks had passed at that moment.'),
    note: text({ max: PACKAGE_LIMITS.reason }).describe('What that person wrote about it.').optional(),
  })
  .meta({ id: 'Approved' })

/** The fields that each entry has. Put them last in a file: first what it says, then who stands for it. */
export const entryFields = {
  state: z.enum(ENTRY_STATES).describe('Only an approved entry may lead to an action.'),
  source: z.union([SourceSchema, z.array(SourceSchema).min(1).max(PACKAGE_LIMITS.sources)], { error: 'Say where this comes from: "kind" and "ref", or a list of them.' }).describe('Where this comes from.'),
  owner: OwnerSchema,
  valid: ValiditySchema.describe('From which day it holds, and until when.'),
  approved: ApprovedSchema.describe('Who approved it. Written by the program, not by hand.').optional(),
}

/** Of the kinds that a project can take from the company map of its organisation (docs/agents/from-company-map.md). */
export const fromCompanyMap = {
  company_map: MomentSchema.describe('This is a copy from the company map: the moment from which on this text counted there. Studio writes it, and nobody has to. Without it, the entry is one of this package alone. An older Runtime does not know this field, and refuses a package that has it.').optional(),
}

export const entryHead = {
  id: IdSchema.describe('The same as the name of the file.'),
  title: TitleSchema,
  description: DescriptionSchema.optional(),
}

/** The sources of an entry as a list, however they are written. */
export function sourcesOf(entry: { source: Source | Source[] }): Source[] {
  return Array.isArray(entry.source) ? entry.source : [entry.source]
}

/** True when the entry holds on this day (year-month-day, in the time zone of the area). */
export function holdsOn(entry: { valid: Validity }, day: string): boolean {
  return entry.valid.from <= day && (entry.valid.until === null || day <= entry.valid.until)
}

/** Why something in this state cannot be used, or null. */
export function whyNotApproved(state: EntryState): string | null {
  return state === 'approved' ? null : state === 'outdated' ? 'Its source has changed since it was approved.' : 'Nobody has approved it yet.'
}

/** Why an entry cannot be used on this day, as a sentence for people and for models, or null. A run uses only what is approved and holds. */
export function whyNotInUse(entry: { state: EntryState; valid: Validity }, day: string): string | null {
  const why = whyNotApproved(entry.state)
  if (why !== null) return why
  if (day < entry.valid.from) return `It holds from ${entry.valid.from} on, and it is ${day}.`
  if (!holdsOn(entry, day)) return `It held until ${entry.valid.until}, and it is ${day}.`
  return null
}
