/**
 * The versions of the company map (CMP-7, docs/cloud/company-map-versions.md): what counted when, what is different between two moments, what a change does to a number, who uses an entry,
 * and the way back.
 *
 * Under /api/v1/orgs/:orgId/company-map:
 *
 * GET  /versions          companyMapVersions.list     company_map.read      the versions, the last one first
 * GET  /versions/changes  companyMapVersions.changes  company_map.read      what is different between two of them, in the words of the entries
 * GET  /versions/entry    companyMapVersions.entry    company_map.read      an entry as it counted at a moment
 * GET  /versions/entries  companyMapVersions.entries  company_map.read      the same of several
 * POST /versions/back     companyMapVersions.back     company_map.approve   what counted then counts again: a new version, and nothing is overwritten
 * GET  /uses              companyMapVersions.uses     company_map.read      who uses these entries
 * POST /values            companyMapVersions.values   company_map.read      what a number is before and after a change, asked now with the rights of the caller, and kept nowhere
 *
 * **A version is named by its moment** (`CompanyMapVersionMark`). Everywhere here a moment in between is the version that counted then, so that whoever kept "asked on 3 March, 9:12" can ask
 * for it. Nothing tells somebody that there was a version in which only entries changed that they may not see.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, NAME_CURSOR_CHARS, noBidiControls, Timestamp } from './common.ts'
import { COMPANY_MAP_KINDS, COMPANY_MAP_LIMITS, COMPANY_MAP_REFUSALS, CompanyMapEnds, CompanyMapEntry, CompanyMapKey, CompanyMapVersionMark } from './company-map.ts'
import { StudioMapChange } from './studio-map.ts'
import { StudioPerson } from './studio-projects.ts'

export const COMPANY_MAP_VERSION_LIMITS = {
  /** Versions, or changed entries, on one page. */
  page: 50,
  /** Entries of a version that its line in the list names. */
  named: 3,
  /** Entries whose uses are asked together. */
  asked: 50,
  /** Uses in one answer. How many there are more is said. */
  uses: 500,
  /** Entries that go back with one click when they are chosen one by one. */
  back: 200,
  whatChars: 300,
} as const
const L = COMPANY_MAP_VERSION_LIMITS

const Count = z.number().int().min(0)
const at = Timestamp
/** `number/turnover` */
const Name = z.string().max(85).regex(new RegExp(`^(?:${COMPANY_MAP_KINDS.join('|')})/[^/,\\s]{1,64}$`), { message: 'must be a kind and an id, such as number/turnover' })

/** What became of an entry. `new`: it did not count before. `outdated`: no answer comes out of it until somebody approves it again. `gone`: it does not count any more. */
export const COMPANY_MAP_BECAME = ['new', 'changed', 'outdated', 'gone'] as const
export type CompanyMapBecame = (typeof COMPANY_MAP_BECAME)[number]
/** What made a version. `back`: somebody went back to an earlier one. `outdated`: no person, but the daily look at the sources. */
export const COMPANY_MAP_VERSION_MADE = ['approve', 'change', 'stop', 'outdated', 'take_out', 'reject', 'back'] as const

export const CompanyMapVersion = z.strictObject({
  version: CompanyMapVersionMark,
  /** It is the newest one that the caller knows of. Somebody goes back from it. */
  isNow: z.boolean(),
  /** Answers come out of it now: of the newest one, or of the one before while that `waits` to be measured, or came out worse (PRV-2). */
  counts: z.boolean(),
  waits: z.boolean(),
  made: z.enum(COMPANY_MAP_VERSION_MADE),
  /** Null: no person did it, or their account was deleted. */
  by: StudioPerson.nullable(),
  /** What the person wrote. Null: nothing, or it is about more than the caller may see. */
  note: z.string().nullable(),
  /** The first entries that changed in it, of those that the caller may see. */
  entries: z.array(CompanyMapKey.extend({ title: z.string(), ends: CompanyMapEnds.optional(), became: z.enum(COMPANY_MAP_BECAME) })).max(L.named),
  /** How many of those there are. */
  total: Count,
})
export type CompanyMapVersion = z.infer<typeof CompanyMapVersion>
export const CompanyMapVersions = z.strictObject({
  versions: z.array(CompanyMapVersion).max(L.page),
  /** `before` of the next page, or null after the first version. */
  next: at.nullable(),
})
export type CompanyMapVersions = z.infer<typeof CompanyMapVersions>

export const CompanyMapVersionChange = CompanyMapKey.extend({
  /** As it is called in the later one, or was called in the last one that had it. */
  title: z.string(),
  /** Of a link: what its ends are called now. */
  ends: CompanyMapEnds.optional(),
  became: z.enum(COMPANY_MAP_BECAME),
  /** Field by field. A missing side was not there. */
  changes: z.array(StudioMapChange).max(COMPANY_MAP_LIMITS.changes),
  /** A number or an answer can be another one because of it. Without it, only words changed that people read. */
  altersNumbers: z.boolean(),
})
export type CompanyMapVersionChange = z.infer<typeof CompanyMapVersionChange>
export const CompanyMapVersionChanges = z.strictObject({
  /** Null: before the first version, when nothing counted. */
  from: CompanyMapVersionMark.nullable(),
  to: CompanyMapVersionMark.nullable(),
  /** Those that alter numbers first, then by their name. */
  entries: z.array(CompanyMapVersionChange).max(L.page),
  next: z.string().nullable(),
  /** How many there are of each. */
  total: z.record(z.enum(COMPANY_MAP_BECAME), Count),
})
export type CompanyMapVersionChanges = z.infer<typeof CompanyMapVersionChanges>

/**
 * Where an entry is used. `map`: another entry names it. `studio`: a copy in a project. `answer`: a kept answer of Cowork. `schedule`: an answer that somebody gets each Monday at 8. `goal`, `watch`,
 * `automation`: it waits for a number, or is measured by one. `term`, `requirement`: of Specs. `document`: a document names it. `program`: a token that may ask it, or another tool that read it.
 */
export const COMPANY_MAP_USE_PARTS = ['map', 'studio', 'answer', 'schedule', 'goal', 'watch', 'automation', 'term', 'requirement', 'document', 'program'] as const
export type CompanyMapUsePart = (typeof COMPANY_MAP_USE_PARTS)[number]
export const CompanyMapUse = z.strictObject({
  part: z.enum(COMPANY_MAP_USE_PARTS),
  /** Its id in that part. */
  id: z.string().min(1).max(200),
  /** What it is called, such as the name of a project. */
  title: z.string().max(L.whatChars),
  /** What more there is to say of it, such as the workstream of a goal. */
  about: z.string().max(L.whatChars).nullable(),
  /** The address in this app, from `/o/<slug>/` on. Null: there is no page. */
  path: z.string().max(1_000).nullable(),
  /** The entries of those that were asked for which it uses. */
  entries: z.array(CompanyMapKey).min(1).max(L.asked),
  /** With which version it works. Null: always with the one that counts. */
  version: CompanyMapVersionMark.nullable(),
  /** An entry that it uses says something else by now. */
  isBehind: z.boolean(),
  lastUsedAt: at.nullable(),
})
export type CompanyMapUse = z.infer<typeof CompanyMapUse>
export const CompanyMapUses = z.strictObject({
  uses: z.array(CompanyMapUse).max(L.uses),
  /** There are more than stand here. */
  more: Count,
  /** It is used in places that the caller may not see. How many there are stands in `others`, for whoever may write in the map: to anybody else a number beside a place that they know would say all. */
  hasOthers: z.boolean(),
  others: Count.nullable(),
})
export type CompanyMapUses = z.infer<typeof CompanyMapUses>

/** One of the two texts of a number. `at`: what counted then. `revision`: what is written now, for whoever may see drafts. */
export const CompanyMapValueOf = z.union([z.strictObject({ at }), z.strictObject({ revision: z.number().int().min(1).max(2_147_483_647) })])
export type CompanyMapValueOf = z.infer<typeof CompanyMapValueOf>
export const CompanyMapValuesAsk = z.strictObject({ id: z.string().min(1).max(64), before: CompanyMapValueOf, after: CompanyMapValueOf })
export type CompanyMapValuesAsk = z.input<typeof CompanyMapValuesAsk>
/**
 * Why there is no value. `not_there`: this text did not count then. `not_complete`: something is missing in it, or in what it is counted over. `closed`: the caller may not ask the source.
 * `away`: the source did not answer. `too_long`: it took too long, or its answer is too large. `limit`: a limit of
 * the source, of this person or of one question leaves no room for it, and `message` says which one. `no_day`: the number has no day, so that
 * there is no month and no year of it. `other`: something else.
 */
export const COMPANY_MAP_NO_VALUE = ['not_there', 'not_complete', 'closed', 'away', 'too_long', 'limit', 'no_day', 'other'] as const
export type CompanyMapNoValue = (typeof COMPANY_MAP_NO_VALUE)[number]
export const CompanyMapValue = z.strictObject({
  /** As the source writes it, such as `683736.19`. Null: there is none, and `why` says why, or no row fits. */
  value: z.string().nullable(),
  unit: z.string().nullable(),
  why: z.enum(COMPANY_MAP_NO_VALUE).nullable(),
  /** A sentence for people beside `why`. */
  message: z.string().max(1_000).nullable(),
})
export type CompanyMapValue = z.infer<typeof CompanyMapValue>
export const CompanyMapValues = z.strictObject({
  /** The last whole month and the last whole year. `all`: the number has no day, and these are the values over everything. */
  periods: z.array(z.strictObject({ period: z.enum(['month', 'year', 'all']), from: z.iso.date().nullable(), until: z.iso.date().nullable(), before: CompanyMapValue, after: CompanyMapValue })).max(2),
  /**
   * The known answer of the text that waits, and what this text comes to for its days. `isRight`: null where there is no value to hold it against. Null: it has none or one for some of its rows
   * only, nothing waits, or the source shows the caller only some of the rows.
   */
  known: z.strictObject({ from: z.iso.date().nullable(), until: z.iso.date().nullable(), is: z.string(), comesTo: CompanyMapValue, isRight: z.boolean().nullable() }).nullable(),
  /** The source shows the caller only some of its rows, so these values are theirs and not those of the company. */
  isOwnRows: z.boolean(),
  askedAt: at,
})
export type CompanyMapValues = z.infer<typeof CompanyMapValues>

const note = z.string().trim().max(COMPANY_MAP_LIMITS.note).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
/**
 * What counted at `to` counts again. It is an approval: with the right to approve, and nobody brings back what they wrote alone. An entry that was made since then is a draft again. A draft
 * that waits goes on waiting. An entry that says the same as then, but is outdated by now, stays outdated, because its source is another one.
 */
export const CompanyMapBack = z.strictObject({
  to: at,
  /** The version that counted when the person looked. Is it another one by now, the answer is 409 `changed`. */
  seen: at,
  /** Only these go back. Without it: all. */
  entries: z.array(CompanyMapKey).min(1).max(L.back).optional(),
  note: note.default(''),
})
export type CompanyMapBack = z.input<typeof CompanyMapBack>
export const CompanyMapWentBack = z.strictObject({
  /** Null: everything was as it was then. */
  version: CompanyMapVersionMark.nullable(),
  /** It is measured before it counts (PRV-2). */
  waits: z.boolean(),
  total: z.record(z.enum(COMPANY_MAP_BECAME), Count),
})
export type CompanyMapWentBack = z.infer<typeof CompanyMapWentBack>
/** `details` of 409 `conflict`. `some`: `entries` says which cannot go back, and why. Nothing went back then. */
export const CompanyMapBackConflict = z.strictObject({
  reason: z.enum(COMPANY_MAP_REFUSALS),
  entries: z.array(CompanyMapKey.extend({ title: z.string(), reason: z.enum(COMPANY_MAP_REFUSALS) })).max(L.page).optional(),
  /** How many there are. */
  total: Count.optional(),
})
export type CompanyMapBackConflict = z.infer<typeof CompanyMapBackConflict>

const MAP = '/api/v1/orgs/:orgId/company-map' as const
const ofOrg = z.strictObject({ orgId: Id })
const reads = { auth: 'session_or_token', scopes: ['company_map:read'], scope: 'org' } as const
/** What somebody decides, and what is asked of a source with their rights: a person in front of the page, never a token. */
const people = { auth: 'session', scope: 'org' } as const
const limit = z.coerce.number().int().min(1).max(L.page)
/** `number/turnover,object/order` */
const Names = z.string().min(1).max(L.asked * 86).transform((text) => text.split(',')).pipe(z.array(Name).min(1).max(L.asked)).transform((names) => names.map((name) => ({ kind: name.slice(0, name.indexOf('/')), id: name.slice(name.indexOf('/') + 1) }) as CompanyMapKey))

export const COMPANY_MAP_VERSION_ROUTES = {
  'companyMapVersions.list': defineRoute({
    ...reads, id: 'companyMapVersions.list', method: 'GET', path: `${MAP}/versions`, params: ofOrg,
    /** `entry`: only versions in which this one changed. */
    query: z.strictObject({ before: at.optional(), entry: Name.optional(), limit: limit.default(30) }), response: CompanyMapVersions,
  }),
  /** Without `to`: what counts now. Without `from`: the version before `to`. */
  'companyMapVersions.changes': defineRoute({
    ...reads, id: 'companyMapVersions.changes', method: 'GET', path: `${MAP}/versions/changes`, params: ofOrg,
    query: z.strictObject({ from: at.optional(), to: at.optional(), entry: Name.optional(), after: z.string().min(1).max(NAME_CURSOR_CHARS).optional(), limit: limit.default(20) }), response: CompanyMapVersionChanges,
  }),
  /** The text of an entry that counted at a moment. */
  'companyMapVersions.entry': defineRoute({
    ...reads, id: 'companyMapVersions.entry', method: 'GET', path: `${MAP}/versions/entry`, params: ofOrg, query: z.strictObject({ entry: Name, at }), response: CompanyMapEntry,
  }),
  /** The same of several (USE-1): the ones that counted then, and that this person may see. */
  'companyMapVersions.entries': defineRoute({
    ...reads, id: 'companyMapVersions.entries', method: 'GET', path: `${MAP}/versions/entries`, params: ofOrg, query: z.strictObject({ entries: Names, at }), response: z.strictObject({ entries: z.array(CompanyMapEntry).max(L.asked) }),
  }),
  'companyMapVersions.back': defineRoute({ ...people, id: 'companyMapVersions.back', answerSeconds: 50, method: 'POST', path: `${MAP}/versions/back`, params: ofOrg, body: CompanyMapBack, response: CompanyMapWentBack, idempotency: 'supported' }),
  'companyMapVersions.uses': defineRoute({ ...reads, id: 'companyMapVersions.uses', method: 'GET', path: `${MAP}/uses`, params: ofOrg, query: z.strictObject({ entries: Names }), response: CompanyMapUses }),
} as const

/** The value of a number before and after, asked now (`versions/values.ts` of the platform). */
export const COMPANY_MAP_VALUE_ROUTES = {
  'companyMapVersions.values': defineRoute({ ...people, id: 'companyMapVersions.values', answerSeconds: 50, method: 'POST', path: `${MAP}/values`, params: ofOrg, body: CompanyMapValuesAsk, response: CompanyMapValues }),
} as const
