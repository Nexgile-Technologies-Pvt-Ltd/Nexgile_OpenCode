/**
 * Projects that an organisation gives to the others (LIB-4, docs/agents/given-projects.md), behind `studio.gaps.lib` and `studio.given_projects`. An owner allows it once. Whoever approves in the
 * organisation's own app store sends a version from there, a program looks for what must not go out, and somebody at Nexgile reads it. Nobody else sees it before that person has said yes, and
 * never more than the version that was sent.
 *
 * Under /api/v1/orgs/:orgId/studio:
 *
 * GET    /given                                      studio.given.list        studio.project.view    what other organisations gave, and the own ones that everybody sees
 * GET    /given/:givenId                             studio.given.get         studio.project.view
 * GET    /given/:givenId/compare                     studio.given.compare     studio.project.view
 * GET    /given/:givenId/versions/:number/package    studio.given.package     studio.project.view
 * POST   /given/:givenId/reports                     studio.given.report      studio.project.view
 * GET    /giving                                     studio.giving.get        studio.project.view    what the own organisation gives
 * PUT    /giving                                     studio.giving.allow      studio.store.give
 * POST   /giving                                     studio.giving.send       studio.store.approve
 * POST   /giving/:givenId/take-back                  studio.giving.takeBack   studio.store.approve
 *
 * `studio.store.use` begins with one of them, `studio.store.origin` says what became of it, and `studio.store.take` takes a newer version.
 *
 * For the people at Nexgile who read what was sent. The settings of the installation name them (`STUDIO_GIVEN_CHECKERS`). For everybody else these are 404:
 *
 * GET    /api/v1/me/given                                       me.given.list
 * GET    /api/v1/me/given/:givenId/versions/:number             me.given.get
 * GET    /api/v1/me/given/:givenId/compare                      me.given.compare
 * POST   /api/v1/me/given/:givenId/versions/:number/decide      me.given.decide
 * POST   /api/v1/me/given/:givenId/take-down                    me.given.takeDown
 * POST   /api/v1/me/given/reports/:reportId/answer              me.given.answer
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioComparison, StudioFile, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'
import { StudioStoreArea, StudioStoreSummary } from './studio-store.ts'

export const STUDIO_GIVEN_LIMITS = {
  /** Projects that an organisation gives at the same time. */
  projects: 50,
  /** Approved versions of a project that are kept, so that whoever has an older one can take what is new. */
  versions: 10,
  /** Bytes of the files of all versions of an organisation. */
  storedBytes: 200 * 1024 * 1024,
  /** Projects in one part of the list. */
  page: 30,
  /** Lines in one part of the list for those who check. */
  checks: 50,
  /** Characters. */
  note: 2_000,
  reason: 1_000,
  words: 2_000,
  /** What a person has reported, in one list. */
  reported: 50,
  /** Reports of one organisation about one project that nobody has answered. */
  reports: 5,
  /** Places in the files that one refusal names, and that the person who checks is told of. */
  places: 100,
} as const
const L = STUDIO_GIVEN_LIMITS

/** `INDUSTRIES` of `@nexgile/agent-spec/app-store`. */
export const STUDIO_INDUSTRIES = ['bank', 'insurance', 'health', 'factory', 'shop', 'public-office'] as const
export const StudioIndustry = z.enum(STUDIO_INDUSTRIES)
export type StudioIndustry = z.infer<typeof StudioIndustry>

/** `LICENCES_FOR_OTHERS` of `@nexgile/agent-spec/for-others`: by their names in the list of SPDX. */
export const STUDIO_GIVEN_LICENCES = ['CC0-1.0', 'MIT', 'Apache-2.0', 'CC-BY-4.0'] as const
export const StudioGivenLicence = z.enum(STUDIO_GIVEN_LICENCES)
export type StudioGivenLicence = z.infer<typeof StudioGivenLicence>

/** Why a project does not go out: `mistake` is an error of the check of the package, the others are `STOPS_FOR_OTHERS` of `@nexgile/agent-spec/for-others`. */
export const STUDIO_GIVEN_STOPS = ['mistake', 'secret', 'address', 'person', 'program', 'unseen', 'order', 'licence', 'other_project', 'closed_file', 'few_tests', 'no_test', 'failing_test'] as const
/** What the person who checks is told: `warning` is one of the check of the package, `tests_not_run` says that Studio has no report of the tests of this version, the others are `NOTES_FOR_OTHERS`. */
export const STUDIO_GIVEN_NOTES = ['warning', 'tests_not_run', 'past_people', 'account', 'phone', 'order_in_test', 'changes', 'web', 'system', 'row_without_test', 'maybe_no_test', 'office_file'] as const

const Count = z.number().int().min(0)
const Number_ = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
const words = (max: number) => z.string().trim().max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
/** `file`: a path of the package, or `title`, `description` or `note` for what stands beside it. */
const placed = <const Codes extends readonly [string, ...string[]]>(codes: Codes) => z.strictObject({ code: z.enum(codes), file: z.string(), line: Count.nullable(), text: z.string().nullable() })

export const StudioGivenStop = placed(STUDIO_GIVEN_STOPS)
export type StudioGivenStop = z.infer<typeof StudioGivenStop>
export const StudioGivenNote = placed(STUDIO_GIVEN_NOTES)
export type StudioGivenNote = z.infer<typeof StudioGivenNote>

/** `details` of 400 `validation_failed` when the program found something for which a project does not go out. */
export const StudioGivenRefusal = z.strictObject({ reason: z.literal('not_for_others'), places: z.array(StudioGivenStop).max(L.places), total: Count })
export type StudioGivenRefusal = z.infer<typeof StudioGivenRefusal>

/** What everybody may know of a version. */
const About = z.strictObject({
  number: Number_,
  title: z.string(),
  description: z.string(),
  area: StudioStoreArea,
  /** Null: for every company. */
  industry: StudioIndustry.nullable(),
  licence: StudioGivenLicence,
  /** What is new in it, in the words of who sent it. */
  note: z.string(),
  summary: StudioStoreSummary,
  files: Count,
  sizeBytes: Count,
})

// ── what others gave ─────────────────────────────────────────────────────────

export const StudioGivenProject = About.extend({
  id: Id,
  /** The organisation that gives it. */
  maker: z.string(),
  /** The own organisation gives it. */
  isOurs: z.boolean(),
  /** When somebody at Nexgile said yes to this version. */
  checkedAt: Timestamp,
})
export type StudioGivenProject = z.infer<typeof StudioGivenProject>

export const StudioGivenQuery = z.strictObject({
  find: z.string().trim().max(200).default(''),
  area: StudioStoreArea.optional(),
  industry: StudioIndustry.optional(),
  /** Only what works without a business system. */
  alone: z.stringbool().default(false),
  /** So many of the list were read already. */
  after: z.coerce.number().int().min(0).max(1_000_000).default(0),
})
export type StudioGivenQuery = z.input<typeof StudioGivenQuery>

export const StudioGivenList = z.strictObject({
  /** The best first when somebody searches, otherwise the newest. */
  projects: z.array(StudioGivenProject).max(L.page),
  /** Those that fit, and all. */
  found: Count,
  all: Count,
  /** `near`: nothing has all of the words, and these have some of them. */
  isNear: z.boolean(),
  /** The next `after`, or null at the end. */
  next: Count.nullable(),
})
export type StudioGivenList = z.infer<typeof StudioGivenList>

export const STUDIO_GIVEN_REPORTS = ['secret', 'person', 'harmful', 'licence', 'wrong', 'other'] as const
export const StudioGivenReportKind = z.enum(STUDIO_GIVEN_REPORTS)
export type StudioGivenReportKind = z.infer<typeof StudioGivenReportKind>

/** What the person themselves has reported. `title`: as they saw it, also when the project is gone. */
export const StudioGivenReported = z.strictObject({ id: Id, givenId: Id, title: z.string(), number: Number_, kind: StudioGivenReportKind, words: z.string(), at: Timestamp, answer: z.strictObject({ at: Timestamp, words: z.string() }).nullable() })
export type StudioGivenReported = z.infer<typeof StudioGivenReported>

export const StudioGivenOne = z.strictObject({
  project: StudioGivenProject,
  /** The approved versions that are kept, the newest first. */
  versions: z.array(z.strictObject({ number: Number_, note: z.string(), checkedAt: Timestamp })).max(L.versions),
  /** The newest first. */
  reported: z.array(StudioGivenReported).max(L.reports),
})
export type StudioGivenOne = z.infer<typeof StudioGivenOne>

export const StudioGivenReport = z.strictObject({ number: Number_, kind: StudioGivenReportKind, words: words(L.words).min(1) })
export type StudioGivenReport = z.input<typeof StudioGivenReport>

// ── what the own organisation gives ──────────────────────────────────────────

export const STUDIO_GIVEN_STATES = ['waiting', 'approved', 'refused'] as const
export const StudioGivingVersion = About.extend({
  state: z.enum(STUDIO_GIVEN_STATES),
  /** The version of the organisation's own store that was sent. */
  storeNumber: Number_,
  sentBy: StudioPerson.nullable(),
  sentAt: Timestamp,
  /** What somebody at Nexgile decided, with the reason when it was refused. */
  decided: z.strictObject({ at: Timestamp, reason: z.string() }).nullable(),
  /** What the program told the person who checks. */
  notes: z.array(StudioGivenNote).max(L.places),
})
export type StudioGivingVersion = z.infer<typeof StudioGivingVersion>

export const STUDIO_GIVEN_ENDS = ['maker', 'nexgile'] as const
export const StudioGivingProject = z.strictObject({
  id: Id,
  /** The entry of the organisation's own store, while it is there. */
  entryId: Id.nullable(),
  /** What everybody sees now. */
  newest: StudioGivingVersion.nullable(),
  /** A version that waits, or was refused. Only who sent it, and who may send, get it. */
  open: StudioGivingVersion.nullable(),
  /** Nobody else sees it any more. */
  ended: z.strictObject({ by: z.enum(STUDIO_GIVEN_ENDS), person: StudioPerson.nullable(), at: Timestamp, reason: z.string(), title: z.string() }).nullable(),
  /** Projects of other organisations that began with it and are there. */
  uses: Count,
})
export type StudioGivingProject = z.infer<typeof StudioGivingProject>

export const StudioGiving = z.strictObject({
  /** An owner allows that projects go out. */
  allowed: z.strictObject({ by: StudioPerson.nullable(), at: Timestamp }).nullable(),
  /** The name under which everybody sees them. */
  maker: z.string(),
  projects: z.array(StudioGivingProject),
  /** What the person themselves has reported about projects of others, the newest first. */
  reported: z.array(StudioGivenReported).max(L.reported),
  limit: Count,
  /** Somebody at Nexgile who checks what was sent. Theirs is the page for that. */
  checks: z.boolean(),
})
export type StudioGiving = z.infer<typeof StudioGiving>

export const StudioGivingSend = z.strictObject({
  entryId: Id,
  /** The approved version of the entry. Its title, description and area go with it. */
  number: Number_,
  industry: StudioIndustry.nullable(),
  licence: StudioGivenLicence,
  note: words(L.note).default(''),
  /** The person says that the organisation may give it away, and that no customer and no real case is in it. A program cannot know that. */
  confirmed: z.literal(true),
})
export type StudioGivingSend = z.input<typeof StudioGivingSend>

/** Without a number the whole project: nobody sees it any more. With one: the version that waits, or was refused. */
export const StudioGivingTakeBack = z.strictObject({ number: Number_.optional(), reason: words(L.reason).default('') })
export type StudioGivingTakeBack = z.input<typeof StudioGivingTakeBack>

// ── the check by a person ────────────────────────────────────────────────────

export const GIVEN_CHECK_LISTS = ['waiting', 'reported', 'there', 'ended'] as const
export const GivenCheckList = z.enum(GIVEN_CHECK_LISTS)
export type GivenCheckList = z.infer<typeof GivenCheckList>

export const GivenReportForChecker = z.strictObject({
  id: Id, number: Number_, kind: StudioGivenReportKind, words: z.string(), at: Timestamp,
  /** The organisation from which it came. Its maker never hears that. */
  organization: z.string(),
  answer: z.strictObject({ at: Timestamp, words: z.string() }).nullable(),
})
export type GivenReportForChecker = z.infer<typeof GivenReportForChecker>

export const GivenForChecker = About.extend({
  id: Id,
  maker: z.string(),
  state: z.enum([...STUDIO_GIVEN_STATES, 'ended']),
  sentAt: Timestamp,
  notes: z.array(StudioGivenNote).max(L.places),
  decided: z.strictObject({ at: Timestamp, reason: z.string() }).nullable(),
  ended: z.strictObject({ by: z.enum(STUDIO_GIVEN_ENDS), at: Timestamp, reason: z.string() }).nullable(),
  /** The version that everybody sees now, when it is another one. */
  before: Number_.nullable(),
  /** Reports that nobody has answered. */
  reports: Count,
  /** They have sent it, or wrote something in it, so somebody else decides. */
  isOwnWork: z.boolean(),
})
export type GivenForChecker = z.infer<typeof GivenForChecker>

export const GivenForCheckers = z.strictObject({
  projects: z.array(GivenForChecker).max(L.checks),
  next: z.string().nullable(),
  /** How many each of the lists has. */
  counts: z.strictObject({ waiting: Count, reported: Count, there: Count, ended: Count }),
})
export type GivenForCheckers = z.infer<typeof GivenForCheckers>

const Files = z.array(StudioFile.omit({ since: true })).max(STUDIO_PROJECT_LIMITS.files)
export const GivenToRead = z.strictObject({ project: GivenForChecker, files: Files, reports: z.array(GivenReportForChecker).max(200) })
export type GivenToRead = z.infer<typeof GivenToRead>

export const GivenDecision = z
  .strictObject({ decision: z.enum(['approve', 'refuse']), reason: words(L.reason).default('') })
  .refine(({ decision, reason }) => decision === 'approve' || reason !== '', 'say why it is refused')
export type GivenDecision = z.input<typeof GivenDecision>
export const GivenTakeDown = z.strictObject({ reason: words(L.reason).min(1) })
export type GivenTakeDown = z.input<typeof GivenTakeDown>
export const GivenReportAnswer = z.strictObject({ words: words(L.reason).min(1) })
export type GivenReportAnswer = z.input<typeof GivenReportAnswer>

// ── the routes ───────────────────────────────────────────────────────────────

const STUDIO = '/api/v1/orgs/:orgId/studio'
const GIVEN = `${STUDIO}/given` as const
const GIVING = `${STUDIO}/giving` as const
const ofOrg = z.strictObject({ orgId: Id })
const ofGiven = z.strictObject({ orgId: Id, givenId: Id })
const AskedNumber = z.coerce.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
const Between = z.strictObject({ from: AskedNumber, to: AskedNumber })

export const STUDIO_GIVEN_ROUTES = {
  'studio.given.list': defineRoute({ ...studioRead, id: 'studio.given.list', method: 'GET', path: GIVEN, params: ofOrg, query: StudioGivenQuery, response: StudioGivenList }),
  'studio.given.get': defineRoute({ ...studioRead, id: 'studio.given.get', method: 'GET', path: `${GIVEN}/:givenId`, params: ofGiven, response: StudioGivenOne }),
  'studio.given.compare': defineRoute({ ...studioRead, id: 'studio.given.compare', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${GIVEN}/:givenId/compare`, params: ofGiven, query: Between, response: StudioComparison }),
  'studio.given.package': defineRoute({ ...studioRead, id: 'studio.given.package', method: 'GET', path: `${GIVEN}/:givenId/versions/:number/package`, params: ofGiven.extend({ number: AskedNumber }), response: z.strictObject({ number: Number_, files: Files }) }),
  'studio.given.report': defineRoute({ ...studioPeople('store'), id: 'studio.given.report', method: 'POST', path: `${GIVEN}/:givenId/reports`, params: ofGiven, body: StudioGivenReport, response: StudioGivenReported, status: 201, idempotency: 'supported' }),
  'studio.giving.get': defineRoute({ ...studioRead, id: 'studio.giving.get', method: 'GET', path: GIVING, params: ofOrg, response: StudioGiving }),
  'studio.giving.allow': defineRoute({ ...studioPeople('store'), id: 'studio.giving.allow', method: 'PUT', repeatable: true, path: GIVING, params: ofOrg, body: z.strictObject({ allowed: z.boolean() }), response: StudioGiving }),
  'studio.giving.send': defineRoute({ ...studioPeople('store'), id: 'studio.giving.send', ...STUDIO_PACKAGE_WORK, method: 'POST', path: GIVING, params: ofOrg, body: StudioGivingSend, response: StudioGivingProject, status: 201, idempotency: 'supported' }),
  'studio.giving.takeBack': defineRoute({ ...studioPeople('store'), id: 'studio.giving.takeBack', method: 'POST', path: `${GIVING}/:givenId/take-back`, params: ofGiven, body: StudioGivingTakeBack, response: StudioGiving, idempotency: 'supported' }),
} as const

const forCheckers = { auth: 'session', scope: 'user' } as const
const ME = '/api/v1/me/given'
const ONE = z.strictObject({ givenId: Id })
const VERSION = ONE.extend({ number: AskedNumber })
export const GIVEN_CHECKER_ROUTES = {
  'me.given.list': defineRoute({ ...forCheckers, id: 'me.given.list', method: 'GET', path: ME, query: z.strictObject({ list: GivenCheckList.default('waiting'), after: z.string().max(200).optional() }), response: GivenForCheckers }),
  'me.given.get': defineRoute({ ...forCheckers, id: 'me.given.get', method: 'GET', path: `${ME}/:givenId/versions/:number`, params: VERSION, response: GivenToRead }),
  'me.given.compare': defineRoute({ ...forCheckers, id: 'me.given.compare', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${ME}/:givenId/compare`, params: ONE, query: Between, response: StudioComparison }),
  'me.given.decide': defineRoute({ ...forCheckers, id: 'me.given.decide', method: 'POST', path: `${ME}/:givenId/versions/:number/decide`, params: VERSION, body: GivenDecision, response: GivenForChecker }),
  'me.given.takeDown': defineRoute({ ...forCheckers, id: 'me.given.takeDown', method: 'POST', path: `${ME}/:givenId/take-down`, params: ONE, body: GivenTakeDown, response: GivenForChecker }),
  'me.given.answer': defineRoute({ ...forCheckers, id: 'me.given.answer', method: 'POST', path: `${ME}/reports/:reportId/answer`, params: z.strictObject({ reportId: Id }), body: GivenReportAnswer, response: GivenReportForChecker }),
} as const
