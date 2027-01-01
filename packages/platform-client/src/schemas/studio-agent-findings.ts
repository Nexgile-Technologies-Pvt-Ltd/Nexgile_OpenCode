/**
 * What becomes of a mistake that an agent makes again and again (EVA-7, docs/agents/improve.md): a finding with a severity, a state and a history. Somebody
 * says for an agent how often its real work is looked at and how much that may cost in a month. A look then opens findings, adds to those that are there,
 * and opens one again that was repaired. For those that are severe enough a change is made and tried by itself, and a person takes it over or says no.
 *
 * Under /api/v1/orgs/:orgId/studio, all of it behind the switch `studio.gaps.qua`:
 *
 * GET  /findings                                       studio.findings.list   studio.project.view  of all projects that the person sees, the worst first
 * GET  /projects/:projectId/improve/findings/:findingId        studio.findings.get    studio.project.view  one of them, with its history
 * POST /projects/:projectId/improve/findings/:findingId/state  studio.findings.state  studio.package.edit  somebody has seen it, is at it, has repaired it, or it does not matter
 * GET  /projects/:projectId/improve/watches            studio.watches.list    studio.project.view  the agents of the project, and how often each is looked at
 * PUT  /projects/:projectId/improve/watches            studio.watches.set     studio.package.edit  how often one of them is, and how much that may cost
 * POST /projects/:projectId/improve/findings/:findingId/give   studio.findings.give   studio.package.edit  who looks after it, until when, and a note (EVA-8)
 * GET  /projects/:projectId/improve/people             studio.findings.people studio.package.edit  to whom it can be given
 *
 * The page of all agents, the messages and the report are in `studio-findings-of-all.ts`.
 *
 * The change for a finding is one of `STUDIO_IMPROVE_ROUTES`. The first words here are those of `@nexgile/agent-spec/improve`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_IMPROVE_STATES, STUDIO_IMPROVE_VERDICTS, STUDIO_MISSING_KINDS, STUDIO_WRONG_CAUSES, STUDIO_WRONG_SIGNS } from './studio-improve.ts'
import { STUDIO_PROJECT_LIMITS, StudioPerson } from './studio-projects.ts'
import { StudioOwnerKey } from './studio-registry.ts'
import { StudioSeverity } from './studio-releases.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_FINDING_LIMITS = {
  /** On one page of the list. */
  page: 100,
  /** That a project keeps. When there are more, those that nobody waits for go first, the oldest of them first. */
  kept: 2_000,
  /** Characters with which a person says why. */
  why: 500,
  /** Lines of the history that are shown, the newest first. */
  events: 200,
  afterLow: 10_000,
  /** US dollars in a month, for one agent. */
  monthUsd: 10_000,
} as const
const L = STUDIO_FINDING_LIMITS

export const STUDIO_FINDING_KINDS = ['goal', 'tool', 'value', 'sources', 'outdated', 'tone', 'slow', 'dear', 'other'] as const
export type StudioFindingKind = (typeof STUDIO_FINDING_KINDS)[number]
/** Those before `repaired` wait for somebody. */
export const STUDIO_FINDING_STATES = ['new', 'back', 'seen', 'working', 'repaired', 'dismissed'] as const
export type StudioFindingState = (typeof STUDIO_FINDING_STATES)[number]
export const STUDIO_OPEN_FINDINGS = ['new', 'back', 'seen', 'working'] as const satisfies readonly StudioFindingState[]
/** What speaks for the severity. */
export const STUDIO_SEVERITY_REASONS = ['kind', 'money', 'growing', 'share', 'few', 'judge'] as const
export type StudioSeverityReason = (typeof STUDIO_SEVERITY_REASONS)[number]

const Count = z.number().int().min(0)
const Usd = z.string().regex(/^\d{1,12}(?:\.\d{1,20})?$/)
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const Area = z.string().min(1).max(100).regex(/^[a-z0-9][a-z0-9-]*$/, 'is a name: small letters, digits and "-"')
const ProjectVersion = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)

/** Whoever answers for what is missing. `role`: as the package names it. Null: nobody is named. */
const Whose = z.strictObject({ role: z.string().nullable(), person: StudioPerson.nullable() })

export const StudioAgentFinding = z.strictObject({
  id: Id,
  project: z.strictObject({ id: Id, title: z.string() }),
  runtime: z.strictObject({ id: Id, name: z.string() }),
  /** The one with the real work. */
  area: z.string(),
  /** Null: nobody knows in whose work it is. */
  agent: z.string().nullable(),
  /** As its file in the newest version calls it. */
  agentTitle: z.string().nullable(),
  name: z.string(),
  kind: z.enum(STUDIO_FINDING_KINDS),
  cause: z.enum(STUDIO_WRONG_CAUSES),
  severity: StudioSeverity,
  because: z.array(z.enum(STUDIO_SEVERITY_REASONS)),
  state: z.enum(STUDIO_FINDING_STATES),
  cases: Count,
  /** All runs of the agent since the finding was there first. 0: nobody knows. */
  runs: Count,
  firstAt: Timestamp,
  lastAt: Timestamp,
  /** Only a person can add it. */
  needs: z.strictObject({ kind: z.enum(STUDIO_MISSING_KINDS), what: z.string(), at: z.string().nullable(), goesTo: Whose }).nullable(),
  /** The version of the project that has the repair. Null while it is not repaired, or when it was repaired elsewhere. */
  repairedIn: ProjectVersion.nullable(),
  /** Who looks after it. Null: nobody has it yet, so it is for whoever answers for the agent. */
  givenTo: StudioPerson.nullable(),
  /** The day by which it should be done. */
  until: Day.nullable(),
  /** The newest change that was tried for it (`studio.improve.get`). */
  change: z.strictObject({ id: Id, state: z.enum(STUDIO_IMPROVE_STATES), verdict: z.enum(STUDIO_IMPROVE_VERDICTS).nullable(), decision: z.enum(['taken', 'refused']).nullable(),
    /** The other branch into which it was taken over, while that one is there and was not brought in. */
    branch: z.strictObject({ id: Id, name: z.string(), version: ProjectVersion }).nullable(),
  }).nullable(),
  /** Whoever says something about it names the one they saw. */
  version: z.number().int().min(1),
})
export type StudioAgentFinding = z.infer<typeof StudioAgentFinding>

/**
 * One line of the history. `opened`, `severity`, `back` and `joined` come from a look; `state` from a person; `proposal`, `nothing_helped` and `needs` from
 * a change that was tried; `taken` and `refused` from the person who decided about it; `given` and `note` from a person (EVA-8). `arrived`: it was taken over into another branch,
 * and that one was brought in.
 */
export const STUDIO_FINDING_EVENTS = ['opened', 'severity', 'back', 'joined', 'state', 'proposal', 'nothing_helped', 'needs', 'taken', 'refused', 'given', 'note', 'arrived'] as const
export const StudioFindingEvent = z.strictObject({
  id: Id,
  at: Timestamp,
  what: z.enum(STUDIO_FINDING_EVENTS),
  by: StudioPerson.nullable(),
  cases: Count.optional(),
  severity: StudioSeverity.optional(),
  because: z.array(z.enum(STUDIO_SEVERITY_REASONS)).optional(),
  /**
   * Why it is back: a release that has the repair does it again, it happened after somebody said it is repaired, every release with the repair was taken back and `release` does it still, or it did not
   * matter and is much more now.
   */
  back: z.enum(['release', 'time', 'taken_back', 'grew']).optional(),
  /** The release that did it. */
  release: z.string().optional(),
  /** The name of the finding that turned out to be this one. */
  name: z.string().optional(),
  state: z.enum(STUDIO_FINDING_STATES).optional(),
  /** What the person wrote. */
  why: z.string().optional(),
  changeId: Id.optional(),
  /** Of the project, or of the branch. */
  version: ProjectVersion.optional(),
  /** `taken` and `arrived`: the name of the other branch into which it was taken over. */
  branch: z.string().optional(),
  /** `given`: to whom, null for nobody any more, and left out when the person is gone. */
  to: StudioPerson.nullable().optional(),
  /** `given`: the day by which it should be done. */
  until: Day.nullable().optional(),
})
export type StudioFindingEvent = z.infer<typeof StudioFindingEvent>

export const STUDIO_WATCH_RHYTHMS = ['hour', 'day', 'week'] as const
/** Why no look runs, or why the last one came to no end. */
export const STUDIO_WATCH_PROBLEMS = ['money', 'not_allowed', 'no_package', 'not_connected', 'silent', 'too_old', 'too_many', 'not_taken', 'no_model', 'failed'] as const
export type StudioWatchProblem = (typeof STUDIO_WATCH_PROBLEMS)[number]

const rhythm = {
  isOn: z.boolean(),
  /** Null: only after so many low marks. */
  every: z.enum(STUDIO_WATCH_RHYTHMS).nullable(),
  /** Also as soon as there are so many low marks that no look has read, at most once an hour. */
  afterLow: z.number().int().min(1).max(L.afterLow).nullable(),
  /** The most that its looks and proposals may cost in a month, in US dollars. */
  monthUsd: z.string().regex(/^\d{1,5}(?:\.\d{1,2})?$/, 'is an amount in US dollars, such as "20"').refine((usd) => Number(usd) > 0 && Number(usd) <= L.monthUsd, `is more than 0 and at most ${L.monthUsd}`),
  /** A change is made and tried by itself for a finding that is at least so severe. Null: never. */
  proposeFrom: StudioSeverity.nullable(),
  /** The one by whose clock a day begins. A daily look is at six in the morning. */
  timeZone: z.string().min(1).max(100),
}
export const StudioWatchRhythm = z.strictObject(rhythm)
/** One limit of money for the looks of several agents together (EVA-8). */
export const StudioSharedLimit = z.strictObject({
  id: Id,
  monthUsd: Usd,
  /** What all of its agents have used of it in this month, also those that the reader does not see. */
  spentUsd: Usd,
  /** That the reader sees. */
  agents: Count,
  version: Count,
})
export type StudioSharedLimit = z.infer<typeof StudioSharedLimit>
export const StudioWatch = z.strictObject({
  runtime: z.strictObject({ id: Id, name: z.string() }),
  area: z.string(),
  agent: z.string(),
  /** As its file in the newest version calls it. */
  agentTitle: z.string().nullable(),
  ...rhythm,
  /** 0: nobody has set it yet, and what stands here is what the page offers. */
  version: Count,
  /** In this month, with what is still being worked on. */
  spentUsd: Usd,
  nextAt: Timestamp.nullable(),
  lookedAt: Timestamp.nullable(),
  /** A look of it is under way. */
  isLooking: z.boolean(),
  problem: z.enum(STUDIO_WATCH_PROBLEMS).nullable(),
  setBy: StudioPerson.nullable(),
  /** Its looks and proposals are paid out of this one, and `monthUsd` counts for nothing as long as they are. Null: it has only its own. */
  shared: StudioSharedLimit.nullable(),
})
export type StudioWatch = z.infer<typeof StudioWatch>
export const StudioWatchList = z.strictObject({ watches: z.array(StudioWatch) })
export type StudioWatchList = z.infer<typeof StudioWatchList>
export const StudioWatchSet = z
  .strictObject({
    runtimeId: Id, area: Area, agent: Area, ...rhythm, timeZone: rhythm.timeZone.default('UTC'), version: Count,
    /** `true`: it stays with the limit that it shares with others, and `monthUsd` is not looked at. Left out: `monthUsd` holds for it alone from now on. */
    staysShared: z.literal(true).optional(),
  })
  .refine(({ every, afterLow }) => every !== null || afterLow !== null, { path: ['every'], message: 'Say how often, or after how many low marks' })
export type StudioWatchSet = z.infer<typeof StudioWatchSet>

export const StudioFindingLook = z.strictObject({
  finding: StudioAgentFinding,
  /** The oldest first. */
  days: z.array(z.strictObject({ day: Day, cases: Count })),
  /** By the release that did the work, the one with the newest case first. */
  releases: z.array(z.strictObject({ release: z.string(), cases: Count, lastAt: Timestamp })),
  /** The newest ones. `run`: its number in the Console of the Runtime, where its words are. */
  examples: z.array(z.strictObject({ run: z.string(), at: Timestamp, from: z.enum(STUDIO_WRONG_SIGNS), release: z.string().nullable() })),
  /** The address of the runs of the area in the Console. Null: the Runtime does not say where it is. */
  runsAt: z.string().nullable(),
  /** The newest first. */
  events: z.array(StudioFindingEvent),
  /** Of its agent. */
  watch: StudioWatch.nullable(),
})
export type StudioFindingLook = z.infer<typeof StudioFindingLook>

/** One word, or several with a comma between them. */
const several = <const T extends readonly [string, ...string[]]>(words: T) =>
  z.string().max(200).transform((text) => text.split(',').filter((word) => word !== '')).pipe(z.array(z.enum(words)).min(1))
export const StudioFindingQuery = z.strictObject({
  projectId: Id.optional(),
  runtimeId: Id.optional(),
  agent: z.string().max(100).optional(),
  /** Left out: those that wait for somebody. */
  state: several([...STUDIO_FINDING_STATES]).optional(),
  severity: several(['critical', 'high', 'medium', 'low']).optional(),
  kind: several([...STUDIO_FINDING_KINDS]).optional(),
  /** Of the projects of this unit, and of those below it. */
  unitId: Id.optional(),
  /** Of agents for which this one answers. `nobody`: for which nobody does. */
  owner: StudioOwnerKey.optional(),
  /** `yes`: only those that a text cannot repair, because something is missing. */
  needs: z.literal('yes').optional(),
  /** `yes`: only those that the reader looks after: given to them, or of an agent for which they answer and given to nobody. */
  mine: z.literal('yes').optional(),
  /** `yes`: only those with a proposal that waits for a yes or a no. */
  proposal: z.literal('yes').optional(),
  /** `yes`: only those whose day is over. */
  late: z.literal('yes').optional(),
  /** Where the reader is, so that a day is over when it is over there. */
  timeZone: z.string().min(1).max(100).default('UTC'),
  /** A part of the sentence. */
  q: z.string().trim().max(200).optional(),
  /** The last one of the page before. */
  after: Id.optional(),
  limit: z.coerce.number().int().min(1).max(L.page).default(50),
})
export type StudioFindingQuery = z.infer<typeof StudioFindingQuery>
export const StudioFindingList = z.strictObject({
  findings: z.array(StudioAgentFinding).max(L.page),
  /** With this question, on all pages. */
  total: Count,
  /** Of the same question whatever the state is. */
  states: z.strictObject(Object.fromEntries(STUDIO_FINDING_STATES.map((state) => [state, Count])) as Record<StudioFindingState, typeof Count>),
  isMore: z.boolean(),
})
export type StudioFindingList = z.infer<typeof StudioFindingList>

export const StudioFindingSay = z
  .strictObject({
    state: z.enum(['seen', 'working', 'repaired', 'dismissed']),
    /** Has to be there for `dismissed`. */
    why: z.string().trim().min(1).max(L.why).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).optional(),
    /** For `repaired`: the version of the project that has the repair. Left out: it was repaired elsewhere, such as in a document. */
    repairedIn: ProjectVersion.optional(),
    version: z.number().int().min(1),
  })
  .refine(({ state, why }) => state !== 'dismissed' || why !== undefined, { path: ['why'], message: 'Say why it does not matter' })
  .refine(({ state, repairedIn }) => state === 'repaired' || repairedIn === undefined, { path: ['repairedIn'], message: 'Only something that is repaired has a version with the repair' })
export type StudioFindingSay = z.infer<typeof StudioFindingSay>

/** What is left out stays as it is. */
export const StudioFindingGive = z
  .strictObject({
    /** Whoever sees the project. Null: nobody any more. */
    to: Id.nullable().optional(),
    /** Today or later. Null: no day. */
    until: Day.nullable().optional(),
    note: z.string().trim().min(1).max(L.why).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).optional(),
    /** In which `until` is today or later. */
    timeZone: z.string().min(1).max(100).default('UTC'),
    version: z.number().int().min(1),
  })
  .refine(({ to, until, note }) => to !== undefined || until !== undefined || note !== undefined, { path: ['to'], message: 'Say who, until when, or a note' })
export type StudioFindingGive = z.infer<typeof StudioFindingGive>
export const StudioFindingPeople = z.strictObject({ people: z.array(z.strictObject({ id: Id, name: z.string() })).max(50) })
export type StudioFindingPeople = z.infer<typeof StudioFindingPeople>

const STUDIO = '/api/v1/orgs/:orgId/studio'
const ofOrg = z.strictObject({ orgId: Id })
const ofProject = ofOrg.extend({ projectId: Id })
const ofFinding = ofProject.extend({ findingId: Id })
const IMPROVE = `${STUDIO}/projects/:projectId/improve`
export const STUDIO_FINDING_ROUTES = {
  'studio.findings.list': defineRoute({ ...studioRead, id: 'studio.findings.list', method: 'GET', path: `${STUDIO}/findings`, params: ofOrg, query: StudioFindingQuery, response: StudioFindingList }),
  'studio.findings.get': defineRoute({ ...studioRead, id: 'studio.findings.get', method: 'GET', path: `${IMPROVE}/findings/:findingId`, params: ofFinding, response: StudioFindingLook }),
  'studio.findings.state': defineRoute({ ...studioWrite, id: 'studio.findings.state', method: 'POST', path: `${IMPROVE}/findings/:findingId/state`, idempotency: 'supported', params: ofFinding, body: StudioFindingSay, response: StudioAgentFinding }),
  'studio.findings.give': defineRoute({ ...studioWrite, id: 'studio.findings.give', method: 'POST', path: `${IMPROVE}/findings/:findingId/give`, idempotency: 'supported', params: ofFinding, body: StudioFindingGive, response: StudioAgentFinding }),
  'studio.findings.people': defineRoute({
    ...studioPeople('members'), id: 'studio.findings.people', method: 'GET', path: `${IMPROVE}/people`, params: ofProject, query: z.strictObject({ q: z.string().trim().max(200).default('') }), response: StudioFindingPeople,
  }),
  'studio.watches.list': defineRoute({ ...studioRead, id: 'studio.watches.list', method: 'GET', path: `${IMPROVE}/watches`, params: ofProject, response: StudioWatchList }),
  'studio.watches.set': defineRoute({ ...studioWrite, id: 'studio.watches.set', method: 'PUT', path: `${IMPROVE}/watches`, params: ofProject, body: StudioWatchSet, response: StudioWatch, idempotency: 'supported' }),
} as const
