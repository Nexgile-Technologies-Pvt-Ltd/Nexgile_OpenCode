/**
 * The ready sets of rules for laws (SAF-8, docs/agents/rules-for-laws.md). Which sets are on, what each adds and who answered its questions stands in
 * the versions of the content rules (studio-content-rules.ts), under `sets`. Here is what others know of them: the connected Runtimes, which tell what
 * their records hold, and the tests of the projects. Out of both and a signed version the report for an auditor is made.
 *
 * Under /api/v1/orgs/:orgId/studio, all of it behind the switch `studio.gaps.saf`:
 *
 * GET    /content-rules/sets                         studio.contentRules.setsSeen    studio.project.view
 * GET    /content-rules/sets/:set/report             studio.contentRules.setReport   studio.project.view
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { STUDIO_CONTENT_RULES_LIMITS } from './studio-content-rules.ts'
import { StudioPerson } from './studio-projects.ts'
import { studioRead } from './studio-rights.ts'
import { STUDIO_RUNTIME_LIMITS } from './studio-runtimes.ts'
import { TimeZone } from './workspaces.ts'

export const STUDIO_RULE_SETS_LIMITS = {
  /** Areas of all Runtimes together. */
  areas: STUDIO_RUNTIME_LIMITS.runtimes * 200,
  projects: 10_000,
  /** People whose names stand beside an answer, a lawyer or a set. */
  people: 1_000,
  /** A Runtime that was not heard for so long tells nothing about now. */
  silentHours: 24,
  /** So many versions back a report looks for the day on which a rule began to hold. */
  versionsBack: 200,
  /** Versions that a report names, the newest first. */
  versionsNamed: 50,
  reportSeconds: 100,
} as const
const L = STUDIO_RULE_SETS_LIMITS

const Count = z.number().int().min(0)
const RulesNumber = z.number().int().min(1).max(STUDIO_CONTENT_RULES_LIMITS.number)
const Digest = z.string().regex(/^[0-9a-f]{64}$/)

/** `StudioLinkProofs` of `@nexgile/agent-spec/studio-link`: what the record of an area holds, as its Runtime counted it. */
export const StudioRuleProofs = z.strictObject({
  at: Timestamp,
  events: z.array(z.strictObject({ type: z.string(), count: Count, first: Timestamp, last: Timestamp })).max(100),
  /** Runs whose record was deleted because its time was over. */
  deletedRuns: Count,
  /** Null: the record stays for ever. */
  keepsDays: z.number().int().min(1).nullable(),
  /** The newest signed list over the record. */
  list: z.strictObject({ number: Count, digest: Digest, at: Timestamp }).nullable(),
})
export type StudioRuleProofs = z.infer<typeof StudioRuleProofs>

/** Where a setting was changed: on a page of the Console, in the settings file, by a role that somebody got or lost, or by a key that was made or ended. */
export const STUDIO_FACT_CHANGES = ['page', 'file', 'roles', 'keys', 'other'] as const
export type StudioFactChange = (typeof STUDIO_FACT_CHANGES)[number]
/** `StudioLinkFact`: one number of an area that a rule of a standard asks for, such as after how many hours everybody signs in again (GRD-1). */
export const StudioRuleFact = z.strictObject({
  fact: z.string(),
  /** Null: without end. */
  value: z.number().nullable(),
  /** The last change of it. `event`: its number in the record of the area, where the Console shows it with the reason. */
  changed: z.strictObject({
    at: Timestamp, how: z.enum(STUDIO_FACT_CHANGES), event: z.number().int().min(1),
    by: z.string().nullable().describe('Who changed it. Only for Owners, Admins and auditors, and only when the area lets Studio know it.'),
  }).nullable(),
})
export type StudioRuleFact = z.infer<typeof StudioRuleFact>

/** Why nobody can say what the record of an area holds. `not_told`: its Runtime has no version with a set yet, was not heard since, or is too old. */
export const STUDIO_RULE_PROOFS_AWAY = ['kept_back', 'not_told'] as const
export type StudioRuleProofsAway = (typeof STUDIO_RULE_PROOFS_AWAY)[number]
export const StudioRuleSetArea = z.strictObject({
  /** `console`: the address of its Console, where the cases behind a proof are. Null: its settings do not let Studio know it. */
  runtime: z.strictObject({ id: Id, name: z.string(), console: z.string().nullable() }),
  area: z.string(),
  /** The version of the content rules that holds there. Null: none. */
  number: RulesNumber.nullable(),
  proofs: StudioRuleProofs.nullable(),
  why: z.enum(STUDIO_RULE_PROOFS_AWAY).nullable(),
  /** How its settings, its people and its keys stand now. Null: the Runtime has not said it, or was not heard for a day. */
  facts: z.array(StudioRuleFact).nullable(),
  /** False: it does not take the rules of the organisation. Null: the Runtime is older than them. */
  takesRules: z.boolean().nullable(),
  /** The Runtime was heard last at this time, and that is more than a day ago. */
  silentSince: Timestamp.nullable(),
})
export type StudioRuleSetArea = z.infer<typeof StudioRuleSetArea>

/** What the tests of the newest release for real work of a project say about groups of people. */
export const StudioRuleSetProject = z.strictObject({
  id: Id,
  title: z.string(),
  version: z.string(),
  /** So many of its tests that compare groups found none that is treated differently, and so many found one. */
  alike: Count,
  different: Count,
  /** There were too few cases to say anything, or some could not run. */
  notKnown: Count,
})
export type StudioRuleSetProject = z.infer<typeof StudioRuleSetProject>

export const StudioRuleSetsSeen = z.strictObject({
  /** Everybody whom the newest version or the draft names in a set. */
  people: z.array(StudioPerson).max(L.people),
  /** Areas for real work, of the Runtimes that whoever asks may see. */
  areas: z.array(StudioRuleSetArea).max(L.areas),
  projects: z.array(StudioRuleSetProject).max(L.projects),
})
export type StudioRuleSetsSeen = z.infer<typeof StudioRuleSetsSeen>

// ── the report for an auditor ────────────────────────────────────────────────

export const STUDIO_RULES_REPORT = 'nexgile.rules-report/v1'
export const STUDIO_RULES_REPORT_FORMATS = ['json', 'pdf'] as const
export type StudioRulesReportFormat = (typeof STUDIO_RULES_REPORT_FORMATS)[number]
/** `old`: somebody said yes, and the time for which that counts is over. */
export const STUDIO_RULE_STATES = ['kept', 'not_kept', 'needs_answer', 'old', 'not_ours', 'not_known'] as const
/**
 * How it stands with one kind of proof in one area. `there`: the record holds it. `none`: nothing of this kind has happened there yet. `deleted`: nothing is
 * left, and runs were deleted after their time. `kept_back`: the settings of that Runtime do not let it tell. `not_told`: it has not said.
 */
export const STUDIO_PROOF_STATES = ['there', 'none', 'deleted', 'kept_back', 'not_told'] as const
export type StudioProofState = (typeof STUDIO_PROOF_STATES)[number]

const Name = z.string().nullable()
const Since = z.strictObject({ number: RulesNumber, at: Timestamp, by: Name.describe('Who approved it. Null: their account was deleted.'), or_earlier: z.boolean().describe('Nobody looked further back than this version.') })
const InAll = z.strictObject({ kept: Count, not_kept: Count, needs_answer: Count, old: Count, not_ours: Count, not_known: Count })

export const StudioRulesReportRule = z.strictObject({
  id: z.string(),
  place: z.string().describe('Where the rule stands in the law.'),
  url: z.string(),
  title: z.string(),
  law: z.string().describe('What the law asks for, in short words.'),
  here: z.string().describe('What it switches on, or what is there for it.'),
  state: z.enum(STUDIO_RULE_STATES),
  why: z.string().nullable().describe('Why it is not kept, or why nobody can say.'),
  since: Since.nullable().describe('The version with which it began to hold and has held ever since. Null: it does not hold.'),
  adds: z.array(z.strictObject({ part: z.string(), what: z.string().optional(), place: z.string().optional(), level: z.string().optional(), then: z.string() })).describe('Each line that the rule adds to the content rules.'),
  stricter: z.array(z.strictObject({ part: z.string(), what: z.string().optional(), place: z.string().optional(), level: z.string().optional(), asks: z.string(), holds: z.string(), because: z.array(z.string()) })).describe('Where another set or a rule of the organisation is stricter. That holds.'),
  question: z.string().nullable(),
  answer: z.strictObject({ says: z.enum(['yes', 'no', 'not_ours']), words: z.string(), by: Name, at: Timestamp.nullable(), on: z.iso.date().nullable().describe('The day on which it was done.'), value: z.number().int().nullable().describe('The number of the organization in place of ours.') }).nullable(),
  test: z.strictObject({ file: z.string(), name: z.string() }).describe('The automatic test of Nexgile OpenCode that shows it.'),
  proof: z.array(z.strictObject({ kind: z.string(), title: z.string(), runtime: z.string(), area: z.string(), state: z.enum(STUDIO_PROOF_STATES), count: Count, first: Timestamp.nullable(), last: Timestamp.nullable() })),
})
export type StudioRulesReportRule = z.infer<typeof StudioRulesReportRule>

export const StudioRulesReport = z.strictObject({
  format: z.literal(STUDIO_RULES_REPORT),
  made_at: Timestamp,
  made_by: Name,
  organization: z.strictObject({ id: Id, name: z.string() }),
  notes: z.array(z.string()).describe('What this report is and what it is not, for whoever reads it.'),
  set: z.strictObject({
    id: z.string(), title: z.string(), law: z.string(), edition: z.number().int().min(1), as_of: z.iso.date().describe('The law as the set was written after it.'), since: Since.nullable(),
    lawyer: z.strictObject({ name: z.string(), on: z.iso.date(), written_by: Name, written_at: Timestamp.nullable() }).nullable().describe('Who looked through the set. Null: nobody yet.'),
  }),
  version: z.strictObject({ number: RulesNumber, digest: Digest, key: z.string(), signed_at: Timestamp }),
  counts: InAll,
  rules: z.array(StudioRulesReportRule),
  areas: z.array(z.strictObject({
    runtime: z.string(), area: z.string(), version: RulesNumber.nullable().describe('The version of the content rules that holds there.'), counted_at: Timestamp.nullable(), keeps_days: z.number().int().min(1).nullable(), deleted_runs: Count.nullable(),
    list: z.strictObject({ number: Count, digest: Digest, at: Timestamp }).nullable().describe('The newest signed list over the record of the area.'), away: z.enum(STUDIO_RULE_PROOFS_AWAY).nullable(),
    check: z.string().describe('The command that looks through the whole record there, for whoever runs the Runtime.'),
    runs: z.string().nullable().describe('The page with the runs of the area in the Console of its Runtime, for whoever has a role there. With "?proof=texts" at its end, or another kind of proof of a run, only those that the proof is about. Null: the Runtime does not let Studio know the address.'),
  })),
  projects: z.array(StudioRuleSetProject.omit({ id: true })),
  versions: z.array(z.strictObject({ number: RulesNumber, signed_at: Timestamp, digest: Digest, written_by: z.array(Name), reason: z.string(), approved_by: Name, approved_at: Timestamp, approved_words: z.string() })).describe('Each version since the set came into use, the newest first.'),
})
export type StudioRulesReport = z.infer<typeof StudioRulesReport>

const SETS = '/api/v1/orgs/:orgId/studio/content-rules/sets'
const ofSet = z.strictObject({ orgId: Id, set: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/) })
/** `number`: a signed version. Left out: the newest one. `timeZone`: that of the days in a PDF. */
const ReportQuery = z.strictObject({
  format: z.enum(STUDIO_RULES_REPORT_FORMATS), number: z.coerce.number().int().min(1).max(STUDIO_CONTENT_RULES_LIMITS.number).optional(), timeZone: TimeZone.optional(),
})
export type StudioRulesReportQuery = z.infer<typeof ReportQuery>

/** The address of a report, for a link that a browser loads by itself. */
export const studioRulesReportPath = ({ orgId, set, ...query }: z.infer<typeof ofSet> & StudioRulesReportQuery): string =>
  `${SETS}/${encodeURIComponent(set)}/report?${new URLSearchParams(Object.entries(query).flatMap(([name, value]): Array<[string, string]> => (value === undefined ? [] : [[name, String(value)]])))}`.replace(':orgId', encodeURIComponent(orgId))

export const STUDIO_RULE_SETS_ROUTES = {
  'studio.contentRules.setsSeen': defineRoute({ id: 'studio.contentRules.setsSeen', method: 'GET', path: SETS, params: z.strictObject({ orgId: Id }), response: StudioRuleSetsSeen, ...studioRead }),
  'studio.contentRules.setReport': defineRoute({
    id: 'studio.contentRules.setReport', method: 'GET', path: `${SETS}/:set/report`, params: ofSet, query: ReportQuery, response: { kind: 'stream', contentTypes: ['application/json', 'application/pdf'] },
    answerSeconds: L.reportSeconds, ...studioRead,
  }),
} as const
