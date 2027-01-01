/**
 * DRF-5 (#2450): "This is wrong" becomes a better map (docs/cloud/company-map-wrong-answers.md). Whoever gets an answer about data says that it is wrong, and the right number when they know it. The
 * agent looks why, tries a change of the map against the questions with known answers, and somebody who looks after the map decides.
 *
 * POST   /api/v1/orgs/:orgId/company-map/wrong-answers                     companyMap.wrong.say       data.ask: of an answer that is theirs, or open for them
 * GET    /api/v1/orgs/:orgId/company-map/wrong-answers                     companyMap.wrong.list      company_map.read: what people said, for whoever writes or approves in the map
 * GET    /api/v1/orgs/:orgId/company-map/wrong-answers/said                companyMap.wrong.said      company_map.read: what you said yourself, and what became of it
 * DELETE /api/v1/orgs/:orgId/company-map/wrong-answers/said/:saidId        companyMap.wrong.takeBack  company_map.read: your own
 * GET    /api/v1/orgs/:orgId/company-map/wrong-answers/:wrongId            companyMap.wrong.get       company_map.read
 * POST   /api/v1/orgs/:orgId/company-map/wrong-answers/:wrongId/propose    companyMap.wrong.propose   company_map.write: the change becomes a proposal at its entry, where somebody approves it
 * POST   /api/v1/orgs/:orgId/company-map/wrong-answers/:wrongId/refuse     companyMap.wrong.refuse    company_map.approve: the map stays as it is
 * POST   /api/v1/orgs/:orgId/company-map/wrong-answers/:wrongId/again      companyMap.wrong.again     company_map.write: the agent looks once more
 *
 * What somebody writes is for them and for the people who look after the map and may ask the same sources. It is in no entry, no audit row, no log and no mail. What the answer was is never kept.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'
import { COMPANY_MAP_KINDS } from './company-map.ts'
import { KnownNumber, MAP_QUALITY_LIMITS } from './company-map-quality.ts'
import { StudioMapChange } from './studio-map.ts'
import { TimeZone } from './workspaces.ts'

export const MAP_WRONG_LIMITS = {
  saidChars: 600,
  rowChars: MAP_QUALITY_LIMITS.labelChars,
  /** That one person has open at once, and an organisation. */
  ofPerson: 100,
  open: 2_000,
  /** People whose words stand on the page of one of them. */
  voices: 30,
  /** What ended stays so long. */
  keptDays: 90,
} as const
const L = MAP_WRONG_LIMITS

/** Which answer: a question to the company map, a kept answer, a question over several sources, or a question to one source. */
export const MAP_WRONG_ABOUT = ['asked', 'page', 'across', 'question'] as const
const About = z.strictObject({ kind: z.enum(MAP_WRONG_ABOUT), id: Id })
export type MapWrongAbout = z.output<typeof About>

/** `row`: of an answer with several rows, the name of the one that is meant. */
const RightNumber = z.strictObject({ is: KnownNumber, row: z.string().trim().min(1).max(L.rowChars).refine(noBidiControls, 'must not turn the direction of the text').nullable() })
export type MapRightNumber = z.output<typeof RightNumber>

/**
 * `looking`: the agent looks why. `found`: it proposes a change, and nobody has decided yet. `in_map`: the change stands at its entry as a proposal. `better`: it was approved and counts.
 * `right`: the answer was right, and it says why. `unsure`: it found nothing, and people look. `refused`: somebody who looks after the map said no.
 */
export const MAP_WRONG_STATES = ['looking', 'found', 'in_map', 'better', 'right', 'unsure', 'refused'] as const
export type MapWrongState = (typeof MAP_WRONG_STATES)[number]
/** What was wrong: what a number or a word means, which records belong together, a rule that was missing, or which of two systems counts. */
export const MAP_WRONG_CAUSES = ['meaning', 'link', 'rule', 'sources'] as const
export type MapWrongCause = (typeof MAP_WRONG_CAUSES)[number]
/**
 * Why the answer was right, or why nothing was found. `same_now`: counted once more it is the number that the person wrote. `own_rows`: they see only some rows, and it counts these. `known`: with their number
 * other answers would be wrong that somebody knows to be right. `meant`: it counts something else than they mean; the sentence says what. `nothing`: no change of the map gives their number.
 * `no_model`: a model would have to look, and there is none. `away`: a source or the model did not answer. `limit`: a limit of money or time. `gone`: the answer cannot be counted any more.
 */
export const MAP_WRONG_REASONS = ['same_now', 'own_rows', 'known', 'meant', 'nothing', 'no_model', 'away', 'limit', 'gone'] as const
export type MapWrongReason = (typeof MAP_WRONG_REASONS)[number]

const Count = z.number().int().min(0)
const Person = z.strictObject({ id: Id, name: z.string().nullable() })
const EntryNamed = z.strictObject({ kind: z.enum(COMPANY_MAP_KINDS), id: z.string().max(200), title: z.string().max(400) })

/** What the agent says of it. */
const Found = {
  cause: z.enum(MAP_WRONG_CAUSES).nullable(),
  reason: z.enum(MAP_WRONG_REASONS).nullable(),
  /** In the words of the agent, for whoever said it. Null: the reason says all, or it is not for you. */
  sentence: z.string().max(1_000).nullable(),
  /** What the answer rests on, or what the change is about. Null: nothing of the map, or it is not for you. */
  entry: EntryNamed.nullable(),
}

/** What you said yourself. */
export const MapWrongSaid = z.strictObject({
  id: Id,
  /** The one in which it is looked at, with what others said of the same. */
  wrongId: Id,
  about: About,
  question: z.string(),
  said: z.string().nullable(),
  right: RightNumber.nullable(),
  at: Timestamp,
  state: z.enum(MAP_WRONG_STATES),
  ...Found,
  endedAt: Timestamp.nullable(),
})
export type MapWrongSaid = z.output<typeof MapWrongSaid>

export const MapWrongChange = z.strictObject({
  entries: z.array(EntryNamed.extend({ changes: z.array(StudioMapChange).max(40) })).min(1).max(3),
  /** With it the answer is the number that was said. Null: nobody said one. */
  fits: z.boolean().nullable(),
  /** Of the questions with known answers that you see: so many are right now, and would be with it. Null: none was measured. */
  known: z.strictObject({ of: Count, before: Count, after: Count, worse: Count }).nullable(),
  /** It changes what words mean and not how something is counted. That was tried with the model, and a model does not say the same each time. */
  isOfWords: z.boolean(),
})
export type MapWrongChange = z.output<typeof MapWrongChange>

export const MapWrong = z.strictObject({
  id: Id,
  question: z.string(),
  state: z.enum(MAP_WRONG_STATES),
  sources: z.array(z.strictObject({ key: z.string(), name: z.string().nullable() })),
  /** The newest first. */
  voices: z.array(z.strictObject({ id: Id, person: Person.nullable(), said: z.string().nullable(), right: RightNumber.nullable(), at: Timestamp, isYours: z.boolean() })).max(L.voices),
  people: Count,
  /** Two people wrote different numbers. */
  differs: z.boolean(),
  ...Found,
  change: MapWrongChange.nullable(),
  /** The question stands among those with known answers. */
  isKnown: z.boolean(),
  at: Timestamp,
  endedAt: Timestamp.nullable(),
  /** A source or the model did not answer: it goes on at this time. */
  triesAgainAt: Timestamp.nullable(),
  /** What the model cost. Null: nobody knows its price. */
  usd: z.number().min(0).nullable(),
  may: z.strictObject({ propose: z.boolean(), refuse: z.boolean(), again: z.boolean() }),
})
export type MapWrong = z.output<typeof MapWrong>

/** `id`: made by whoever sends, so that the same one sent twice is there once. What somebody says once more of the same answer takes the place of what they said before. */
export const MapWrongSay = z
  .strictObject({
    id: Id,
    about: About,
    said: z.string().trim().max(L.saidChars).refine(noBidiControls, 'must not turn the direction of the text').transform((text) => (text === '' ? null : text)).nullable().default(null),
    right: RightNumber.nullable().default(null),
    /** For "today" in the question. */
    timeZone: TimeZone.optional(),
  })
  .refine(({ said, right }) => said !== null || right !== null, { message: 'Say what is wrong, or what the right number is.', path: ['said'] })
export type MapWrongSay = z.input<typeof MapWrongSay>

const WRONG = '/api/v1/orgs/:orgId/company-map/wrong-answers' as const
const Org = z.strictObject({ orgId: Id })
const ofOne = Org.extend({ wrongId: Id })
const people = { auth: 'session', scope: 'org' } as const

export const MAP_WRONG_ROUTES = {
  'companyMap.wrong.say': defineRoute({ ...people, id: 'companyMap.wrong.say', method: 'POST', path: WRONG, params: Org, body: MapWrongSay, response: MapWrongSaid }),
  'companyMap.wrong.list': defineRoute({ ...people, id: 'companyMap.wrong.list', method: 'GET', path: WRONG, params: Org, query: PageQuery.extend({ only: z.enum(['open', 'ended']).optional() }), response: Page(MapWrong) }),
  /** `about`: only what you said of this answer. */
  'companyMap.wrong.said': defineRoute({ ...people, id: 'companyMap.wrong.said', method: 'GET', path: `${WRONG}/said`, params: Org, query: PageQuery.extend({ about: Id.optional() }), response: Page(MapWrongSaid) }),
  'companyMap.wrong.takeBack': defineRoute({ ...people, id: 'companyMap.wrong.takeBack', method: 'DELETE', path: `${WRONG}/said/:saidId`, params: Org.extend({ saidId: Id }), response: z.strictObject({ removed: z.literal(true) }) }),
  'companyMap.wrong.get': defineRoute({ ...people, id: 'companyMap.wrong.get', method: 'GET', path: `${WRONG}/:wrongId`, params: ofOne, response: MapWrong }),
  'companyMap.wrong.propose': defineRoute({ ...people, id: 'companyMap.wrong.propose', method: 'POST', path: `${WRONG}/:wrongId/propose`, params: ofOne, body: z.strictObject({}), response: MapWrong }),
  'companyMap.wrong.refuse': defineRoute({ ...people, id: 'companyMap.wrong.refuse', method: 'POST', path: `${WRONG}/:wrongId/refuse`, params: ofOne, body: z.strictObject({}), response: MapWrong }),
  'companyMap.wrong.again': defineRoute({ ...people, id: 'companyMap.wrong.again', method: 'POST', path: `${WRONG}/:wrongId/again`, params: ofOne, body: z.strictObject({}), response: MapWrong }),
} as const
