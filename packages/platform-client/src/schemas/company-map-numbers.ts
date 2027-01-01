/**
 * The value of a number of the company map for a program, and the tokens that may ask for it (USE-9 #2473, docs/cloud/company-map-as-code.md).
 *
 * A token with the scope `company_map:ask` asks the numbers that a person chose for it, and nothing else. It asks in the name of that person, with the rights that they have at this moment, and
 * only what does not depend on a person: a source in which each person sees their own rows gives it nothing.
 *
 * Under /api/v1/orgs/:orgId:
 *
 * GET  /company-map/numbers                       companyMapNumbers.list     data.ask    what can be asked: of a token, its numbers
 * GET  /company-map/numbers/:numberId/value       companyMapNumbers.value    data.ask    the value, for these days, split by these fields
 * GET  /api-tokens/:tokenId/numbers              companyMapNumbers.ofToken               a person: the numbers of a token of theirs, or of one of the organisation
 * PUT  /api-tokens/:tokenId/numbers              companyMapNumbers.choose                a person chooses them anew, and agrees with what they are worked out of now
 *
 * While `cloud.company_map` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { ApiTokenNumberChoices, ApiTokenNumbers, API_TOKEN_NUMBER_LIMITS as L, NumberId, SplitName } from './api-token-numbers.ts'
import { Id, Timestamp } from './common.ts'
import { CompanyMapVersionMark } from './company-map.ts'
import { AnswerFrom, AnswerMissing, AnswerNotCounted } from './data-answer-rests.ts'

export const COMPANY_MAP_NUMBER_UNITS = ['day', 'week', 'month', 'quarter', 'year'] as const
export type CompanyMapNumberUnit = (typeof COMPANY_MAP_NUMBER_UNITS)[number]

/** A field by which a number can be split: `customer.region`. */
export const CompanyMapNumberSplit = z.strictObject({
  by: SplitName,
  title: z.string().max(L.titleChars * 2),
  /** What the tables between the number and the field are called, the nearest first. Of several ways the map takes the shortest one. Empty: there is none between, or the number is worked out over several tables. */
  way: z.array(z.string().max(L.titleChars)).max(10),
  /** Each line would stand for one thing or one person: the field is a key, leads to single things, or says something about a person. No token gets a number split by it. */
  isPrivate: z.boolean(),
})
export const CompanyMapNumberOffer = z.strictObject({
  id: NumberId,
  title: z.string().max(L.titleChars),
  description: z.string().nullable(),
  /** What people also say for it: a program finds it by these words too (USE-2). Left out by a platform of before. */
  also: z.array(z.string().max(300)).max(100).optional(),
  /** `EUR`, `days`, `%` */
  unit: z.string().max(200).nullable(),
  /** Why it cannot be asked for some days, or by day, week, month, quarter and year. Null: it can. */
  noDays: z.string().max(1_000).nullable(),
  splits: z.array(CompanyMapNumberSplit).max(L.splits),
  /** Why no token gets a value of it at the moment, such as a source in which each person sees their own rows. Null: nothing that is known before its source is asked. */
  noToken: z.string().max(1_000).nullable(),
})
export type CompanyMapNumberOffer = z.infer<typeof CompanyMapNumberOffer>
export const CompanyMapNumbersQuery = z.strictObject({
  /** Words of the name, the id, or of what people also say for it. */
  search: z.string().trim().max(200).default(''),
  /** `next` of the page before. */
  after: NumberId.optional(),
  limit: z.coerce.number().int().min(1).max(L.page).default(50),
})
export const CompanyMapNumbers = z.strictObject({ numbers: z.array(CompanyMapNumberOffer).max(L.page), next: NumberId.nullable(), total: z.number().int().min(0) })
export type CompanyMapNumbers = z.infer<typeof CompanyMapNumbers>

/** `month`, `customer.region`, or several of them with a comma between: `month,customer.region`. */
const By = z.string().max(140).regex(/^(?:day|week|month|quarter|year|[a-z0-9_]+\.[A-Za-z_][A-Za-z0-9_]*)$/, { message: 'is none of day, week, month, quarter and year, and no field with its table in front, such as customer.region' })
const day = z.iso.date()
export const CompanyMapValueQuery = z
  .strictObject({
    /** The first and the last day, by the clock of the source. Without both: everything that the source has. */
    from: day.optional(),
    to: day.optional(),
    by: z.string().max(L.by * 140).optional().transform((text) => (text === undefined ? [] : text.split(',').map((one) => one.trim()))).pipe(z.array(By).max(L.by).refine((all) => new Set(all).size === all.length, { message: 'names one of them twice' }).refine((all) => all.filter((one) => !one.includes('.')).length <= 1, { message: 'names two units of time, and a line stands for one: month for each month of each year' })),
  })
  .superRefine(({ from, to }, ctx) => {
    if ((from === undefined) !== (to === undefined)) ctx.addIssue({ code: 'custom', path: [from === undefined ? 'from' : 'to'], message: 'is missing: the first and the last day belong together' })
    else if (from !== undefined && to !== undefined && to < from) ctx.addIssue({ code: 'custom', path: ['to'], message: `is before the first day, ${from}` })
  })

const Value = z.string().max(400).nullable()
export const CompanyMapNumberValue = z.strictObject({
  number: z.strictObject({ id: NumberId, title: z.string().max(L.titleChars), unit: z.string().max(200).nullable() }),
  from: day.nullable(),
  to: day.nullable(),
  by: z.array(By).max(L.by),
  /** As a text, a sum with all its digits: `683736.19`. What was divided is rounded, money to two digits and anything else to four. Null: no row counts, or it is split. */
  value: Value,
  /** One for each group. `of`: what stands for each of `by`, such as `2026-12` and `North`. Null: it belongs to no other group, such as an order without a customer. */
  lines: z.array(z.strictObject({ of: z.array(z.string().nullable()).max(L.by), value: Value })).max(L.lines).nullable(),
  /** What the sources that were asked are called. */
  sources: z.array(z.string().max(200)).max(40),
  /** What whoever uses the value has to know: what did not match, and, for a person, that a source shows them only their own rows. A token never gets a value that depends on a person. */
  notes: z.array(z.string().max(2_000)).max(100),
  /** ACR-6: each source with its time and its rows, which rows found no partner in another one, and where nobody could count that. `notes` says the last two in sentences. */
  cameFrom: z.array(AnswerFrom).max(20),
  missing: z.array(AnswerMissing).max(20),
  notCounted: z.array(AnswerNotCounted).max(20),
  /** With which version of the map it was worked out. */
  version: CompanyMapVersionMark.nullable(),
  askedAt: Timestamp,
})
export type CompanyMapNumberValue = z.infer<typeof CompanyMapNumberValue>

/**
 * `details.reason` of an answer without a value, beside the sentence. With 403, `not_chosen`: this token was not made for the number, or for this split; `nobody`: whoever chose its numbers may
 * not ask any more; `private_split`: each line would stand for one thing or one person. With 404, `not_there`: it does not count in the map, or not for whoever asks. With 409, `grew`: it is
 * worked out of something else than when it was chosen, and somebody has to choose it anew; `changed`: the map changed meanwhile; `closed`: a source does not give this; `no_partner`: so many
 * rows of one source find nothing in the other that the value would be wrong (ACR-6); `other`. With 422, `too_many_lines` and `limit`. With 503, `away`. Days or a field that the number does not
 * have are 400, as any other field of a question that is not right.
 */
export const COMPANY_MAP_VALUE_REASONS = ['not_chosen', 'nobody', 'private_split', 'not_there', 'grew', 'changed', 'closed', 'no_partner', 'other', 'too_many_lines', 'limit', 'away'] as const
export type CompanyMapValueReason = (typeof COMPANY_MAP_VALUE_REASONS)[number]

const ofOrg = z.strictObject({ orgId: Id })
const ofNumber = z.strictObject({ orgId: Id, numberId: NumberId })
const ofToken = z.strictObject({ orgId: Id, tokenId: Id })
const MAP = '/api/v1/orgs/:orgId/company-map' as const
const asks = { auth: 'session_or_token', scopes: ['company_map:ask'], scope: 'org' } as const
const people = { auth: 'session', scope: 'org' } as const

export const COMPANY_MAP_NUMBER_ROUTES = {
  'companyMapNumbers.list': defineRoute({ ...asks, id: 'companyMapNumbers.list', method: 'GET', path: `${MAP}/numbers`, params: ofOrg, query: CompanyMapNumbersQuery, response: CompanyMapNumbers }),
  'companyMapNumbers.value': defineRoute({ ...asks, id: 'companyMapNumbers.value', answerSeconds: 110, method: 'GET', path: `${MAP}/numbers/:numberId/value`, params: ofNumber, query: CompanyMapValueQuery, response: CompanyMapNumberValue }),
  'companyMapNumbers.ofToken': defineRoute({ ...people, id: 'companyMapNumbers.ofToken', method: 'GET', path: '/api/v1/orgs/:orgId/api-tokens/:tokenId/numbers', params: ofToken, response: ApiTokenNumbers }),
  'companyMapNumbers.choose': defineRoute({ ...people, id: 'companyMapNumbers.choose', method: 'PUT', path: '/api/v1/orgs/:orgId/api-tokens/:tokenId/numbers', params: ofToken, body: z.strictObject({ numbers: ApiTokenNumberChoices }), response: ApiTokenNumbers }),
} as const
