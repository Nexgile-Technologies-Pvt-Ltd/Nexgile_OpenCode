/**
 * What changed in the sources of the company map, and what it hits (CMP-8, docs/cloud/company-map-changes.md). Shapes only.
 *
 * GET  /api/v1/orgs/:orgId/company-map/source-changes                 companyMap.sourceChanges   company_map.read
 * POST /api/v1/orgs/:orgId/company-map/source-changes/:source         companyMap.answerChanges   company_map.approve   "it is the same", "it is right as it is", "use it again"
 * POST /api/v1/orgs/:orgId/company-map/source-changes/:source/look    companyMap.lookAgain       company_map.write     has the source read again
 * POST /api/v1/orgs/:orgId/company-map/source-changes/:source/repair  companyMap.askRepair       company_map.write     asks the agent for the new name of what is gone
 *
 * Everybody sees the changes of the sources that they may ask, with the entries that they may see. Names of tables and columns with their types, never a row.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { COMPANY_MAP_KINDS, CompanyMapKey, CompanyMapVersionMark } from './company-map.ts'
import { COMPANY_SOURCE_LIMITS } from './company-map-sources.ts'
import { COMPANY_MAP_USE_PARTS } from './company-map-versions.ts'

export const COMPANY_MAP_CHANGE_LIMITS = {
  /** Changes of one source in one answer. `total` counts all. */
  changes: 200,
  /** Entries that are named at one change. */
  hits: 20,
  /** New tables that are named. */
  tables: 20,
  /** So long a table is called new, while nothing in the map rests on it. */
  newDays: 30,
  sources: COMPANY_SOURCE_LIMITS.sources,
} as const
const L = COMPANY_MAP_CHANGE_LIMITS

const MOST_FITS = 5
const Count = z.number().int().min(0)
const Name = z.string().max(300)
const Type = z.string().max(300)
const SourceKey = z.string().min(1).max(300)
export const CompanyMapTableName = z.strictObject({ schema: Name, name: Name })
export type CompanyMapTableName = z.infer<typeof CompanyMapTableName>

/**
 * `gone`: it is not there any more. `other_sort`: it holds something else now, such as a text where a number was. `type`: a type that means something else, or that nobody knows. `partners`: fewer of
 * its keys than before find their partner in another source. `word`: no row has the word `was` any more, by which numbers choose their rows.
 */
export const COMPANY_MAP_CHANGE_CODES = ['gone', 'other_sort', 'type', 'partners', 'word'] as const
/**
 * `waiting`: a whole table is missing, or a column of which no list knew when somebody wrote it into an entry, and a second look decides. `asked`: nobody knows whether the entries are still
 * right; they stay in use until `until`. `stopped`: nobody gets an answer out of them. `back`: nothing speaks against them any more, and one press makes them count again. Mostly the source is as
 * it was (`isLeft`).
 */
export const COMPANY_MAP_CHANGE_STATES = ['stopped', 'asked', 'waiting', 'back'] as const
export type CompanyMapChangeState = (typeof COMPANY_MAP_CHANGE_STATES)[number]
/** `same`: it is the same under another name. `right`: the entries are right as they are. `again`: they have all that they need again. */
export const COMPANY_MAP_CHANGE_ANSWERS = ['same', 'right', 'again'] as const
export type CompanyMapChangeAnswer = (typeof COMPANY_MAP_CHANGE_ANSWERS)[number]

/** Why the agent holds something for the new name: it says the same in another `language`, one of the two is `short` for the other, it says the same in other `words`, or a table has the same `columns`. */
export const COMPANY_MAP_FIT_SIGNS = ['language', 'short', 'words', 'columns'] as const
export type CompanyMapFitSign = (typeof COMPANY_MAP_FIT_SIGNS)[number]
/** What could have taken the place of something that is gone. `because`: the agent found it, and why. Null: a program did, by the place and the type. */
export const CompanyMapFit = z.strictObject({ table: CompanyMapTableName, column: Name.nullable(), isAtSamePlace: z.boolean(), isSameType: z.boolean(), because: z.enum(COMPANY_MAP_FIT_SIGNS).nullable() })
export type CompanyMapFit = z.infer<typeof CompanyMapFit>

const ChangeId = z.string().min(1).max(64)
export const CompanyMapSourceChange = z.strictObject({
  id: ChangeId,
  code: z.enum(COMPANY_MAP_CHANGE_CODES),
  table: CompanyMapTableName,
  /** Null: the whole table. */
  column: Name.nullable(),
  /** The type that it had and has, as the database writes it. Null: nobody knows it, or it is not there. For `word` the word, as the map has it. */
  was: Type.nullable(),
  is: Type.nullable(),
  /** The best first, and what the agent found before all others. Exactly one fits when `isLikely`; it is still a person who says that it is the same. */
  fits: z.array(CompanyMapFit).max(MOST_FITS),
  isLikely: z.boolean(),
  /** It is there, and the account of the connection may not read it. */
  isForbidden: z.boolean(),
  /** With `back`: it is not as it was. Somebody has written another table or column into the map, and nothing needs this one any more. */
  isLeft: z.boolean(),
  /**
   * For `partners`: the other source, which share of the keys finds a partner there now and did when the entry was right, from 0 to 1, and how many keys were looked at. Null for every other change,
   * and for somebody who may not ask both sources or gets only some of their rows.
   */
  partners: z.strictObject({ source: SourceKey, name: z.string().max(200), is: z.number().min(0).max(1), was: z.number().min(0).max(1), keys: Count }).nullable(),
  state: z.enum(COMPANY_MAP_CHANGE_STATES),
  until: Timestamp.nullable(),
  /**
   * The entries that need it, the tables first. `others`: how many more name one of these, and give no answer while it is stopped. `kinds`: how many there are of each kind, both together.
   * `uses`: the places that the caller sees and that work with one of them, such as two agents and a kept answer. `byHand`: how many rest on a query that a person wrote, in which nobody but a
   * person changes a name.
   */
  hits: z.strictObject({
    total: Count, entries: z.array(CompanyMapKey.extend({ title: z.string().max(400) })).max(L.hits), others: Count, byHand: Count,
    kinds: z.array(z.strictObject({ kind: z.enum(COMPANY_MAP_KINDS), count: Count })).max(COMPANY_MAP_KINDS.length),
    uses: z.array(z.strictObject({ part: z.enum(COMPANY_MAP_USE_PARTS), count: Count })).max(COMPANY_MAP_USE_PARTS.length),
  }),
  /** What the caller can answer now. */
  answers: z.array(z.enum(COMPANY_MAP_CHANGE_ANSWERS)).max(COMPANY_MAP_CHANGE_ANSWERS.length),
  /** The caller can ask the agent for its new name. */
  isForAgent: z.boolean(),
})
export type CompanyMapSourceChange = z.infer<typeof CompanyMapSourceChange>

export const CompanyMapSourceChanges = z.strictObject({
  source: SourceKey,
  name: z.string().max(200),
  /** When the first of these changes was seen. Null: there is none. */
  foundAt: Timestamp.nullable(),
  /** When the source was read for the last look. */
  readAt: Timestamp,
  /** Somebody, or the clock, has ordered that it is read again. */
  isBeingRead: z.boolean(),
  changes: z.array(CompanyMapSourceChange).max(L.changes),
  total: Count,
  /** Tables that were not there before, and that no entry names yet. */
  newTables: z.strictObject({ total: Count, tables: z.array(CompanyMapTableName).max(L.tables) }),
  /** Names all of this together. An answer says to which one it belongs. */
  mark: z.string().min(1).max(64),
})
export type CompanyMapSourceChanges = z.infer<typeof CompanyMapSourceChanges>

export const CompanyMapSourceChangesList = z.strictObject({
  items: z.array(CompanyMapSourceChanges).max(L.sources),
  may: z.strictObject({ answer: z.boolean(), look: z.boolean() }),
})
export type CompanyMapSourceChangesList = z.infer<typeof CompanyMapSourceChangesList>

export const CompanyMapAnswerChanges = z.strictObject({
  mark: z.string().min(1).max(64),
  answers: z.array(z.discriminatedUnion('is', [
    /** `fit`: which one of `fits`, counted from 0. */
    z.strictObject({ id: ChangeId, is: z.literal('same'), fit: z.number().int().min(0).max(MOST_FITS - 1) }),
    z.strictObject({ id: ChangeId, is: z.literal('right') }),
    z.strictObject({ id: ChangeId, is: z.literal('again') }),
  ])).min(1).max(L.changes).refine((all) => new Set(all.map(({ id }) => id)).size === all.length, 'A change is answered twice.'),
})
export type CompanyMapAnswerChanges = z.input<typeof CompanyMapAnswerChanges>

export const CompanyMapChangesAnswered = z.strictObject({
  /** The source as it is now. Null: nothing is left to say about it. */
  source: CompanyMapSourceChanges.nullable(),
  /** So many entries give an answer again, or go on with the answer that they gave. */
  right: Count,
  /** So many have the new name and wait until other people have approved them too. */
  waiting: Count,
  /** So many that the caller sees are still stopped or asked about: because of another change, or because a part of them is not for the caller. */
  open: Count,
  version: CompanyMapVersionMark.nullable(),
})
export type CompanyMapChangesAnswered = z.infer<typeof CompanyMapChangesAnswered>

export const CompanyMapRepairAsked = z.strictObject({
  /** The source as it is now. What the agent found stands among the `fits`. Null: nothing is left to say about it. */
  source: CompanyMapSourceChanges.nullable(),
  /** About so many changes it was asked. None: nothing is there that could be the new name. */
  asked: Count,
  found: Count,
})
export type CompanyMapRepairAsked = z.infer<typeof CompanyMapRepairAsked>

const at = '/api/v1/orgs/:orgId/company-map/source-changes'
const ofOrg = z.strictObject({ orgId: Id })
const ofSource = z.strictObject({ orgId: Id, source: SourceKey })
const people = { auth: 'session', scope: 'org' } as const

export const COMPANY_MAP_CHANGE_ROUTES = {
  /** `source`: only this one, also when nothing changed there. */
  'companyMap.sourceChanges': defineRoute({
    auth: 'session_or_token', scopes: ['company_map:read'], scope: 'org', id: 'companyMap.sourceChanges', method: 'GET', path: at, params: ofOrg, query: z.strictObject({ source: SourceKey.optional() }), response: CompanyMapSourceChangesList,
  }),
  'companyMap.answerChanges': defineRoute({ ...people, id: 'companyMap.answerChanges', method: 'POST', path: `${at}/:source`, params: ofSource, body: CompanyMapAnswerChanges, response: CompanyMapChangesAnswered, idempotency: 'supported' }),
  /** `isOrdered` false: it is being read already, or nobody can read it now. */
  'companyMap.lookAgain': defineRoute({ ...people, id: 'companyMap.lookAgain', method: 'POST', path: `${at}/:source/look`, params: ofSource, body: z.strictObject({}), response: z.strictObject({ isOrdered: z.boolean() }) }),
  /** Nothing in the map changes by it: what the agent finds is a guess, until somebody who may approve answers `same`. */
  'companyMap.askRepair': defineRoute({ ...people, id: 'companyMap.askRepair', method: 'POST', path: `${at}/:source/repair`, params: ofSource, body: z.strictObject({}), response: CompanyMapRepairAsked, answerSeconds: 110 }),
} as const
