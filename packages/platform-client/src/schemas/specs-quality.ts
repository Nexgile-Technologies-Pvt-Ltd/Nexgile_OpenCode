/**
 * What an organisation changed in the catalogue of quality targets (SCP-5, docs/specs/quality-targets.md). The
 * catalogue is part of the product (`QUALITY_CATALOGUE` of `@nexgile/spec-model/quality-catalogue`); the server keeps
 * the differences, and `organisationCatalogue` of `@nexgile/spec-model/quality-entries` joins the two.
 *
 * GET    /api/v1/orgs/:orgId/quality-entries             specs.quality.list     org.read
 * POST   /api/v1/orgs/:orgId/quality-entries             specs.quality.create   org.update (201): an entry of its own
 * PUT    /api/v1/orgs/:orgId/quality-entries/:entryId    specs.quality.put      org.update: other words, hidden, shown
 * DELETE /api/v1/orgs/:orgId/quality-entries/:entryId    specs.quality.reset    org.update (204): as the product has it;
 *                                                                               an entry of its own is deleted
 *
 * A save names the `revision` it was made from (0: the organisation has not changed the entry yet): 409
 * `stale_revision` when somebody changed it meanwhile. Past 100 entries of its own, 422 `limit_reached`
 * (`quality_entries_per_org`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'

/** The kinds of system and the topics of the catalogue, and the languages of its sentences (a test keeps them equal to `@nexgile/spec-model`'s). */
export const QUALITY_ENTRY_SYSTEMS = ['web_shop', 'internal_tool', 'api', 'batch', 'mobile_app', 'data_platform', 'machine_control'] as const
export const QUALITY_ENTRY_TOPICS = [
  'answer_time',
  'load',
  'growth',
  'availability',
  'recovery',
  'correctness',
  'ai_answers',
  'security',
  'privacy',
  'keeping',
  'usability',
  'accessibility',
  'languages',
  'devices',
  'exchange',
  'safety',
  'support',
  'operation',
  'maintenance',
  'cost',
] as const
const QUALITY_ENTRY_LANGUAGES = ['en', 'de', 'fr'] as const

/** The lengths of an entry (`QUALITY_ENTRY_LIMITS` of `@nexgile/spec-model/quality-entries`; the same test), and the entries of one organisation's own. */
export const SPEC_QUALITY_LIMITS = {
  name: 80,
  question: 300,
  sentence: 500,
  proof: 500,
  usual: 5,
  usualText: 300,
  sourceTitle: 200,
  sourceUrl: 500,
  blanks: 8,
  blankLabel: 80,
  blankExample: 120,
  /** Entries of its own that one organisation can add. */
  ownPerOrg: 100,
} as const

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
const line = (max: number) =>
  z.string().trim().min(1).max(max).regex(NO_CONTROLS, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
/** One text for each language the entry is written in. */
const perLanguage = (max: number) => z.strictObject({ en: line(max).optional(), de: line(max).optional(), fr: line(max).optional() })
const Systems = z
  .array(z.enum(QUALITY_ENTRY_SYSTEMS))
  .min(1)
  .max(QUALITY_ENTRY_SYSTEMS.length)
  .refine((v) => new Set(v).size === v.length, { message: 'must not repeat' })

const QualityEntryBlank = z.strictObject({
  /** The name between the braces of the sentence. */
  id: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/),
  label: line(SPEC_QUALITY_LIMITS.blankLabel),
  kind: z.enum(['number', 'time', 'text']),
  min: z.number().min(0).max(1e12).optional(),
  max: z.number().min(0).max(1e12).optional(),
  example: z.union([line(SPEC_QUALITY_LIMITS.blankExample), perLanguage(SPEC_QUALITY_LIMITS.blankExample)]),
})

const QualityEntryUsual = z.strictObject({
  text: line(SPEC_QUALITY_LIMITS.usualText),
  source: z.strictObject({
    title: line(SPEC_QUALITY_LIMITS.sourceTitle),
    url: line(SPEC_QUALITY_LIMITS.sourceUrl).regex(/^https:\/\//i, { message: 'must start with https://' }),
    /** The day somebody read the value there. */
    read: z.iso.date(),
  }),
  systems: Systems.optional(),
})

/** An entry's words (`QualityEntry` of `@nexgile/spec-model/quality-catalogue` without its id). */
export const SpecQualityEntryContent = z.strictObject({
  topic: z.enum(QUALITY_ENTRY_TOPICS),
  name: perLanguage(SPEC_QUALITY_LIMITS.name),
  systems: Systems,
  question: line(SPEC_QUALITY_LIMITS.question),
  /** The requirement, with its blanks in braces; `{system}` is what the system is called. */
  sentence: perLanguage(SPEC_QUALITY_LIMITS.sentence),
  blanks: z.array(QualityEntryBlank).max(SPEC_QUALITY_LIMITS.blanks),
  /** Empty: no usual value. */
  usual: z.array(QualityEntryUsual).max(SPEC_QUALITY_LIMITS.usual),
  proof: line(SPEC_QUALITY_LIMITS.proof),
})
export type SpecQualityEntryContent = z.infer<typeof SpecQualityEntryContent>

/** The product's name of an entry (`answer-time`), or the UUID of one of the organisation's own. */
export const SpecQualityEntryId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,59}$/)

export const CreateSpecQualityEntryBody = z.strictObject({ entry: SpecQualityEntryContent, hidden: z.boolean().default(false) })
export type CreateSpecQualityEntryBody = z.infer<typeof CreateSpecQualityEntryBody>

export const PutSpecQualityEntryBody = z.strictObject({
  /** The revision the change was made from; 0 for a product entry nobody has changed yet. */
  revision: z.number().int().min(0).max(2_147_483_647),
  hidden: z.boolean(),
  /** Null: the product's words. */
  entry: SpecQualityEntryContent.nullable(),
})
export type PutSpecQualityEntryBody = z.infer<typeof PutSpecQualityEntryBody>

/** What the organisation changed about one entry. */
export const SpecQualityEntry = z.strictObject({
  entryId: SpecQualityEntryId,
  hidden: z.boolean(),
  entry: SpecQualityEntryContent.nullable(),
  revision: z.number().int().min(1),
  updatedBy: Id.nullable(),
  updatedByName: z.string().max(200).nullable(),
  updatedAt: Timestamp,
})
export type SpecQualityEntry = z.infer<typeof SpecQualityEntry>

export const SpecQualityEntryList = z.strictObject({
  /** False while the switch `specs.quality_targets` is off: nobody chooses targets, and no entry can be changed. */
  enabled: z.boolean(),
  /** The entries the organisation changed or added; every other entry is as the product has it. */
  items: z.array(SpecQualityEntry).max(500),
})
export type SpecQualityEntryList = z.infer<typeof SpecQualityEntryList>

const OrgParams = z.strictObject({ orgId: Id })
const EntryParams = z.strictObject({ orgId: Id, entryId: SpecQualityEntryId })

/** Room for the longest entry in JSON, every character escaped. */
const QUALITY_BODY_BYTES = 96 * 1024

export const SPECS_QUALITY_ROUTES = {
  'specs.quality.list': defineRoute({
    id: 'specs.quality.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/quality-entries',
    params: OrgParams,
    response: SpecQualityEntryList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.quality.create': defineRoute({
    id: 'specs.quality.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/quality-entries',
    params: OrgParams,
    body: CreateSpecQualityEntryBody,
    response: SpecQualityEntry,
    status: 201,
    idempotency: 'supported',
    maxBodyBytes: QUALITY_BODY_BYTES,
    auth: 'session',
    scope: 'org',
  }),
  'specs.quality.put': defineRoute({
    id: 'specs.quality.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/quality-entries/:entryId',
    params: EntryParams,
    body: PutSpecQualityEntryBody,
    response: SpecQualityEntry,
    maxBodyBytes: QUALITY_BODY_BYTES,
    auth: 'session',
    scope: 'org',
  }),
  'specs.quality.reset': defineRoute({
    id: 'specs.quality.reset',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/quality-entries/:entryId',
    params: EntryParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
