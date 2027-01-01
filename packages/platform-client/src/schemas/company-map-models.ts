/**
 * A model that the company has in another program becomes drafts of its map (DRF-4, #2449; docs/cloud/company-map-models.md): dbt, Power BI, a semantic view of Snowflake, a metric
 * view of Databricks, or an open semantic file. The page reads the files by itself, so a file never comes here: these routes say which tables of it the connected sources have, what
 * the map has already, take the drafts in, and try each number against its source.
 *
 * Under /api/v1/orgs/:orgId/company-map/models, and each of them needs `company_map.write`:
 *
 * GET  /         companyMapModels.list      the models that came in, to bring in a newer file of one
 * POST /tables   companyMapModels.tables    where these tables are, in the sources that the person may ask
 * POST /compare  companyMapModels.compare   what the drafts would change, and which numbers the map has already
 * POST /take     companyMapModels.take      all of it at once, with what the person said about those numbers
 * POST /try      companyMapModels.try       a few numbers, worked out in their source with the rights and limits of the person
 * GET  /folder   companyMapModels.folder    the files of a model in a folder of a connected repository that the person may read
 *
 * A source that the person may not ask is not connected, in every answer and for every reason. What a number comes to is in the answer of `try` and is kept nowhere. While
 * `cloud.company_map` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'
import { COMPANY_MAP_LIMITS, COMPANY_MAP_STATES, CompanyMapCompared, CompanyMapDrafted, CompanyMapDraftEntries, CompanyMapOwner, CompanyMapValid } from './company-map.ts'
import { CompanySourceKey, CompanySourceTable } from './company-map-sources.ts'

export const COMPANY_MODEL_LIMITS = {
  nameChars: 120,
  /** Of one organisation. */
  models: 500,
  /** Tables of a model that are looked for together. */
  tables: 5_000,
  /** Tables that an answer holds, and their columns together. */
  found: 5_000,
  columns: 250_000,
  /** Numbers that are tried in one request. The page asks again for the next ones. */
  tries: 5,
  /** Files of a folder, and what they hold together. */
  files: 3_000,
  folderBytes: 25 * 1024 * 1024,
  pathChars: 1_000,
} as const
const L = COMPANY_MODEL_LIMITS

export const COMPANY_MODEL_FORMATS = ['dbt', 'power_bi', 'snowflake', 'databricks', 'ossie'] as const
export type CompanyModelFormat = (typeof COMPANY_MODEL_FORMATS)[number]

const Count = z.number().int().min(0)
/** What the map calls the model. Each entry names it as its source, so a newer file under the same name finds them again. */
export const CompanyModelName = z.string().trim().refine(isOneLine, { message: ONE_LINE_MESSAGE }).refine((text) => noBidiControls(text) && !/\p{Cf}/u.test(text), { message: 'has signs in it that nobody can see' }).pipe(z.string().min(1).max(L.nameChars))
/** A path in a repository, without a step back and without a `/` at its ends. Empty: the whole repository. */
const Path = z.string().max(L.pathChars).refine((path) => path === '' || path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !/[\0\n\r\\]/.test(part)), { message: 'is no path of a folder, such as "analytics/models"' })
const Commit = z.string().regex(/^[0-9a-f]{40,64}$/)
const Branch = z.string().min(1).max(300)

export const CompanyModelFrom = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('files') }),
  z.strictObject({ kind: z.literal('repository'), repositoryId: Id, branch: Branch, path: Path, commit: Commit }),
])
export type CompanyModelFrom = z.infer<typeof CompanyModelFrom>

export const CompanyModel = z.strictObject({
  name: z.string().max(L.nameChars),
  format: z.enum(COMPANY_MODEL_FORMATS),
  /** Where it came from last. Null beside `repository`: the person may not read that repository. */
  from: z.discriminatedUnion('kind', [CompanyModelFrom.options[0], z.strictObject({ kind: z.literal('repository'), repository: z.strictObject({ id: Id, name: z.string(), branch: z.string(), path: z.string(), commit: z.string() }).nullable() })]),
  takenAt: Timestamp,
  takenBy: z.strictObject({ id: Id, name: z.string().nullable() }).nullable(),
  /** What the last file had: how many of them came in, and how many stayed out. */
  numbers: z.strictObject({ taken: Count, left: Count }),
}).meta({ id: 'CompanyModel' })
export type CompanyModel = z.infer<typeof CompanyModel>

const Part = z.string().min(1).max(300)
/** Where a table lies, as far as the model says it. */
export const CompanyModelTable = z.strictObject({ database: Part.optional(), schema: Part.optional(), name: Part })
export type CompanyModelTable = z.infer<typeof CompanyModelTable>

const Content = z.looseObject({ id: z.string(), title: z.string() })
export const CompanyModelTables = z.strictObject({
  /** Every table of a source with one of these names, whatever the case of its letters. */
  found: z.array(z.strictObject({
    source: z.strictObject({ key: CompanySourceKey, name: z.string(), system: z.string() }),
    table: CompanySourceTable,
    /** What the map has for it, as it is written now. `isUntouched`: a machine wrote it, and nobody changed or approved it. `found`: what a machine found there last. */
    object: z.strictObject({ content: Content, isUntouched: z.boolean(), found: z.looseObject({}).nullable() }).nullable(),
  })).max(L.found),
  /** There are more than an answer holds. */
  isCut: z.boolean(),
  /** How many sources the person can ask. */
  sources: Count,
})
export type CompanyModelTables = z.infer<typeof CompanyModelTables>

/** About a number that the map has already: ours stays, theirs takes its place as a draft, or both stand in the map under two names. */
export const COMPANY_MODEL_CHOICES = ['ours', 'theirs', 'both'] as const
export type CompanyModelChoice = (typeof COMPANY_MODEL_CHOICES)[number]

const Digest = z.string().regex(/^sha256:[0-9a-f]{64}$/)
export const CompanyModelCompared = z.strictObject({
  entries: z.array(CompanyMapCompared.shape.entries.element.extend({
    /**
     * For a number: the one that the map has, when it says something else. `isSame`: it came from this model before, and one of the two was changed since. Otherwise it only has the
     * same name, and a person says whether they are one. `says`: whether both say the same.
     */
    ours: z.strictObject({ id: z.string(), title: z.string(), state: z.enum(COMPANY_MAP_STATES), digest: Digest, content: Content, isSame: z.boolean(), says: z.enum(['same', 'other']) }).nullable(),
    /** What somebody said about exactly this number before. */
    choice: z.enum(COMPANY_MODEL_CHOICES).nullable(),
  })).max(COMPANY_MAP_LIMITS.entries),
})
export type CompanyModelCompared = z.infer<typeof CompanyModelCompared>

const Model = z.strictObject({ name: CompanyModelName, format: z.enum(COMPANY_MODEL_FORMATS), entries: CompanyMapDraftEntries })
export const CompanyModelCompare = Model
export type CompanyModelCompare = z.input<typeof CompanyModelCompare>

export const CompanyModelTake = Model.extend({
  from: CompanyModelFrom,
  /** What a person says once for all drafts, as in `companyMap.drafts`. */
  owner: CompanyMapOwner.optional(),
  valid: CompanyMapValid.optional(),
  /** Numbers of the model that stayed out. Only counted. */
  left: Count.max(1_000_000).default(0),
  /**
   * `at`: the place of the number in `entries`. `seen`: the digest of ours that the person compared it with. A number that the map has under its name and that nobody chose about stays
   * out, and is asked about again.
   */
  choices: z.array(z.strictObject({ at: Count, choice: z.enum(COMPANY_MODEL_CHOICES), seen: Digest })).max(COMPANY_MAP_LIMITS.entries).default([]),
}).refine(({ entries, choices }) => choices.every(({ at }) => entries[at]?.kind === 'number'), { message: 'A choice is about a number of `entries`.', path: ['choices'] })
  .refine(({ choices }) => new Set(choices.map(({ at }) => at)).size === choices.length, { message: 'has two choices about one number', path: ['choices'] })
export type CompanyModelTake = z.input<typeof CompanyModelTake>
export const CompanyModelTaken = z.strictObject({
  drafted: CompanyMapDrafted,
  /** The numbers of the model that are in the map now, as the map calls them. */
  numbers: z.array(z.strictObject({ id: z.string(), title: z.string() })).max(COMPANY_MAP_LIMITS.entries),
  /** So many stayed out because nobody has chosen yet. */
  undecided: Count,
})
export type CompanyModelTaken = z.infer<typeof CompanyModelTaken>

/**
 * Why a number was not tried. `not_connected`: its table is in no source that the person can ask. `runtime`: only a Runtime reaches the source. `not_ready`: the source cannot be asked
 * now. `no_table`: the source does not show the table any more. `closed`: it counts a column that is closed there. `limit`: it would read more than the limits allow. `cannot`: the
 * formula or the object has a mistake. `refused`: the source, or the check in front of it, did not take the question. `failed`: the source gave no answer.
 */
export const COMPANY_MODEL_NOT_TRIED = ['not_connected', 'runtime', 'not_ready', 'no_table', 'closed', 'limit', 'cannot', 'refused', 'failed'] as const
export type CompanyModelNotTried = (typeof COMPANY_MODEL_NOT_TRIED)[number]
export const CompanyModelTry = z.strictObject({ numbers: z.array(z.string().min(1).max(64)).min(1).max(L.tries) })
export type CompanyModelTry = z.input<typeof CompanyModelTry>
export const CompanyModelTried = z.strictObject({
  /** In the order of the request. One that is not there for the person is left out. */
  numbers: z.array(z.strictObject({
    id: z.string(),
    title: z.string(),
    why: z.enum(COMPANY_MODEL_NOT_TRIED).nullable(),
    /** What the source or the check says, in its words. */
    note: z.string().max(2_000).nullable(),
    /** What it comes to over all rows, for this answer alone. Null: there is no number, or it is one of a few people. */
    value: z.string().max(200).nullable(),
    /** Each person gets only their own rows of its table, so the value is over the rows of whoever tried it. */
    ownRows: z.literal(true).optional(),
    unit: z.string().nullable(),
    ms: Count,
  })).max(L.tries),
})
export type CompanyModelTried = z.infer<typeof CompanyModelTried>

export const CompanyModelFolder = z.strictObject({
  branch: z.string(),
  commit: Commit,
  /** Files that can hold a model. The others are only counted. */
  files: z.array(z.strictObject({ path: z.string(), text: z.string() })).max(L.files),
  others: Count,
  /** Files that could not be given: too large, or no text. */
  left: z.array(z.string()).max(L.files),
})
export type CompanyModelFolder = z.infer<typeof CompanyModelFolder>

const at = '/api/v1/orgs/:orgId/company-map/models' as const
const ofOrg = z.strictObject({ orgId: Id })
/** A person in front of the page: a token brings in drafts with `companyMap.drafts`. */
const people = { auth: 'session', scope: 'org', params: ofOrg } as const
const draftBytes = COMPANY_MAP_LIMITS.draftBytes

export const COMPANY_MODEL_ROUTES = {
  'companyMapModels.list': defineRoute({ ...people, id: 'companyMapModels.list', method: 'GET', path: at, response: z.strictObject({ models: z.array(CompanyModel).max(L.models) }) }),
  'companyMapModels.tables': defineRoute({ ...people, id: 'companyMapModels.tables', method: 'POST', path: `${at}/tables`, answerSeconds: 30, body: z.strictObject({ tables: z.array(CompanyModelTable).min(1).max(L.tables) }), response: CompanyModelTables, maxBodyBytes: 5 * 1024 * 1024 }),
  'companyMapModels.compare': defineRoute({ ...people, id: 'companyMapModels.compare', method: 'POST', path: `${at}/compare`, answerSeconds: 50, body: CompanyModelCompare, response: CompanyModelCompared, maxBodyBytes: draftBytes }),
  /** 409 `conflict` with `changed`: these of the chosen numbers were changed here since the person compared them. Nothing came in. */
  'companyMapModels.take': defineRoute({ ...people, id: 'companyMapModels.take', method: 'POST', path: `${at}/take`, answerSeconds: 50, body: CompanyModelTake, response: CompanyModelTaken, idempotency: 'supported', maxBodyBytes: draftBytes }),
  'companyMapModels.try': defineRoute({ ...people, id: 'companyMapModels.try', method: 'POST', path: `${at}/try`, answerSeconds: 110, body: CompanyModelTry, response: CompanyModelTried }),
  'companyMapModels.folder': defineRoute({ ...people, id: 'companyMapModels.folder', method: 'GET', path: `${at}/folder`, answerSeconds: 90, query: z.strictObject({ repositoryId: Id, branch: Branch.optional(), path: Path.default('') }), response: CompanyModelFolder }),
} as const
