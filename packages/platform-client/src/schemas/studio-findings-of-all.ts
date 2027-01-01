/**
 * The findings of all agents of an organisation on one page, and who hears of them (EVA-8, docs/agents/improve.md#all-agents). The findings themselves are
 * those of `studio-agent-findings.ts`.
 *
 * Under /api/v1/orgs/:orgId/studio/findings, all of it behind the switch `studio.gaps.qua`:
 *
 * GET    /agents                   studio.findings.agents       studio.project.view    each agent that the reader sees, the one with the worst findings first
 * PUT    /looks/:limitId           studio.findings.lookAtMany   studio.package.edit    the look at many agents, with one limit of money for all of them
 * GET    /report                   studio.findings.report       studio.project.view    month by month: found, repaired, how long it took, what it cost
 * GET    /report/csv               studio.findings.reportFile   studio.project.view    the same as a file (text/csv)
 * GET    /audit                    studio.findings.audit        audit.read             the findings of all projects, without a word of any of them
 * GET    /audit/csv                studio.findings.auditFile    audit.read             the same as a file (text/csv)
 * GET    /told                     studio.findings.told         studio.project.view    how the reader hears of findings, what is fixed, and the chats
 * PUT    /told                     studio.findings.setTold      studio.project.view    how the reader wants to hear of them
 * PUT    /told/fixed               studio.findings.fixTold      studio.runtime.manage  what everybody hears whom it is for
 * POST   /chats                    studio.findings.addChat      studio.runtime.manage  a chat, or an address of the organisation's own
 * PATCH  /chats/:chatId            studio.findings.changeChat   studio.runtime.manage
 * DELETE /chats/:chatId            studio.findings.deleteChat   studio.runtime.manage
 * POST   /chats/:chatId/test       studio.findings.tryChat      studio.runtime.manage  sends a message there now
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, SpreadsheetQuery, Timestamp } from './common.ts'
import {
  STUDIO_FINDING_KINDS, STUDIO_FINDING_LIMITS, STUDIO_FINDING_STATES, STUDIO_WATCH_PROBLEMS, STUDIO_WATCH_RHYTHMS, StudioFindingQuery, StudioSharedLimit, StudioWatchRhythm,
} from './studio-agent-findings.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioPerson, StudioUnitRef } from './studio-projects.ts'
import { StudioOwner, StudioOwnerKey } from './studio-registry.ts'
import { StudioSeverity } from './studio-releases.ts'
import { studioAudit, studioPeople, studioRead, studioWrite } from './studio-rights.ts'
import { TimeZone as KnownTimeZone } from './workspaces.ts'

export const STUDIO_ALL_FINDINGS_LIMITS = {
  /** Agents on one page. */
  page: 60,
  /** Of the numbers and the marks. */
  days: 30,
  /** Areas of one agent that its line names. */
  places: 10,
  /** Agents whose look is turned on at once. */
  many: 200,
  /** US dollars in a month, for all agents that share a limit. */
  sharedUsd: 100_000,
  /** Shared limits that the page tells. */
  limits: 200,
  /** Months of a report. */
  months: 24,
  /** Chats and addresses of an organisation. */
  chats: 20,
  chatName: 80,
  address: 2_000,
  /** Values of a filter that are offered: the one that is chosen, and then by their names. */
  choices: 200,
} as const
const L = STUDIO_ALL_FINDINGS_LIMITS

const Count = z.number().int().min(0)
const Usd = z.string().regex(/^\d{1,12}(?:\.\d{1,20})?$/)
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const Month = z.string().regex(/^\d{4}-\d{2}$/)
const Area = z.string().min(1).max(100).regex(/^[a-z0-9][a-z0-9-]*$/, 'is a name: small letters, digits and "-"')
const Project = z.strictObject({ id: Id, title: z.string() })
const Runtime = z.strictObject({ id: Id, name: z.string() })
const BySeverity = z.strictObject({ critical: Count, high: Count, medium: Count, low: Count })
export type StudioBySeverity = z.infer<typeof BySeverity>

/** One word, or several with a comma between them. */
const several = <const T extends readonly [string, ...string[]]>(words: T) =>
  z.string().max(200).transform((text) => text.split(',').filter((word) => word !== '')).pipe(z.array(z.enum(words)).min(1))
const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const

// ── the page ─────────────────────────────────────────────────────────────────

/** An area with real work in which the agent works, or where it has been looked at. */
export const StudioFindingsPlace = z.strictObject({
  runtime: Runtime,
  area: z.string(),
  /** Of the release that is active there. Null: none that has the agent is. */
  version: z.string().nullable(),
  /** The Runtime has said nothing since: what stands here is as old as that. Null: it is heard. */
  silentSince: Timestamp.nullable(),
  /** Whether the area lets its work be used. Only there the look can be turned on. */
  canLook: z.boolean(),
  /** Its work was looked at last, by itself or because somebody pressed the button. */
  lookedAt: Timestamp.nullable(),
  /** Null: nobody has set anything for it here. */
  look: z.strictObject({
    isOn: z.boolean(), every: z.enum(STUDIO_WATCH_RHYTHMS).nullable(), afterLow: StudioWatchRhythm.shape.afterLow, proposeFrom: StudioWatchRhythm.shape.proposeFrom, nextAt: Timestamp.nullable(), isLooking: z.boolean(), problem: z.enum(STUDIO_WATCH_PROBLEMS).nullable(),
    /** The one that it shares with others. */
    limitId: Id.nullable(),
  }).nullable(),
})
export type StudioFindingsPlace = z.infer<typeof StudioFindingsPlace>

export const StudioAgentOfFindings = z.strictObject({
  project: Project,
  unit: StudioUnitRef.nullable(),
  /** Its name in the package. Null: findings of runs in which no one agent was at it. */
  agent: z.string().nullable(),
  title: z.string().nullable(),
  owner: StudioOwner.nullable(),
  /** False: it is not in the newest version of the project any more. */
  isThere: z.boolean(),
  /** Findings that wait for somebody. */
  open: BySeverity,
  /** Of the open ones: how many came back after a repair, have a proposal that waits, miss something that only a person can add, are late, and are for the reader. */
  back: Count,
  proposals: Count,
  needs: Count,
  late: Count,
  mine: Count,
  /** The mean of what judges said of its runs, from 1 to 5, on each of the last days that has one. Null: no Runtime tells it. */
  marks: z.array(z.strictObject({ day: Day, mean: z.number(), judged: Count })).max(L.days + 1).nullable(),
  /** In the last days. Null: no Runtime tells it. */
  runs: Count.nullable(),
  places: z.array(StudioFindingsPlace).max(L.places),
  morePlaces: Count,
})
export type StudioAgentOfFindings = z.infer<typeof StudioAgentOfFindings>

/** What of the open findings is asked for. */
export const STUDIO_FINDINGS_ONLY = ['open', 'critical', 'proposals', 'back', 'mine', 'late'] as const
export type StudioFindingsOnly = (typeof STUDIO_FINDINGS_ONLY)[number]
const filters = {
  /** Words of the name of an agent or a project. */
  q: z.string().trim().max(200).optional(),
  /** With those below it. */
  unitId: Id.optional(),
  projectId: Id.optional(),
  /** Who answers for the agent. */
  owner: StudioOwnerKey.optional(),
  severity: several(SEVERITIES).optional(),
  kind: several([...STUDIO_FINDING_KINDS]).optional(),
}
export const StudioFindingsAgentsQuery = z.strictObject({ ...filters, only: z.enum(STUDIO_FINDINGS_ONLY).optional(), timeZone: StudioFindingQuery.shape.timeZone, /** `next` of the page before. */ after: z.coerce.number().int().min(0).max(20_000).default(0) })
export type StudioFindingsAgentsQuery = z.infer<typeof StudioFindingsAgentsQuery>

export const StudioFindingsAgents = z.strictObject({
  /** The one with the worst findings first. */
  agents: z.array(StudioAgentOfFindings).max(L.page),
  next: Count.nullable(),
  /** That the filters leave. */
  total: Count,
  /** Findings, whatever `only` says. */
  counts: z.strictObject({ open: Count, critical: Count, proposals: Count, back: Count, mine: Count, late: Count }),
  /** Agents without any filter. 0: there is nothing yet. */
  all: Count,
  /** What the filters can be set to. */
  units: z.array(StudioUnitRef).max(L.choices),
  projects: z.array(Project).max(L.choices),
  owners: z.array(StudioOwner).max(L.choices),
  hasNobody: z.boolean(),
  /** The limits of money that some of these agents share, the biggest first. */
  limits: z.array(StudioSharedLimit).max(L.limits),
  /** Agents whose files are being read. They stand in the next answer. */
  reading: Count,
})
export type StudioFindingsAgents = z.infer<typeof StudioFindingsAgents>

// ── the look at many agents ──────────────────────────────────────────────────

const AgentInPlace = z.strictObject({ projectId: Id, runtimeId: Id, area: Area, agent: Area })
export type StudioAgentInPlace = z.infer<typeof AgentInPlace>
export const StudioLookAtMany = z
  .strictObject({
    agents: z.array(AgentInPlace).min(1).max(L.many),
    isOn: StudioWatchRhythm.shape.isOn,
    every: StudioWatchRhythm.shape.every,
    afterLow: StudioWatchRhythm.shape.afterLow,
    proposeFrom: StudioWatchRhythm.shape.proposeFrom,
    timeZone: StudioWatchRhythm.shape.timeZone.default('UTC'),
    /** For the looks and proposals of all of them together, and of those that share it already. */
    monthUsd: z.string().regex(/^\d{1,6}(?:\.\d{1,2})?$/, 'is an amount in US dollars, such as "200"').refine((usd) => Number(usd) > 0 && Number(usd) <= L.sharedUsd, `is more than 0 and at most ${L.sharedUsd}`),
    /** Of the limit. 0: it is new. */
    version: Count,
  })
  .refine(({ every, afterLow }) => every !== null || afterLow !== null, { path: ['every'], message: 'Say how often, or after how many low marks' })
export type StudioLookAtMany = z.infer<typeof StudioLookAtMany>
/** Why nothing was set for an agent: the area does not let its work be used, the person may not change the project, or there is no such agent. */
export const STUDIO_NOT_LOOKED_AT = ['not_allowed', 'no_right', 'no_package', 'no_agent'] as const
export const StudioLooksSet = z.strictObject({ limit: StudioSharedLimit, set: Count, left: z.array(AgentInPlace.extend({ why: z.enum(STUDIO_NOT_LOOKED_AT) })).max(L.many) })
export type StudioLooksSet = z.infer<typeof StudioLooksSet>

// ── the report ───────────────────────────────────────────────────────────────

export const StudioFindingsReportQuery = z.strictObject({ months: z.coerce.number().int().min(1).max(L.months).default(6), unitId: Id.optional(), projectId: Id.optional(), timeZone: StudioFindingQuery.shape.timeZone })
export type StudioFindingsReportQuery = z.infer<typeof StudioFindingsReportQuery>
const reported = {
  found: Count,
  critical: Count,
  repaired: Count,
  back: Count,
  /** From when a finding was opened, or came back, until it was repaired: the mean of those that were repaired then. Null: none was. */
  days: z.number().min(0).nullable(),
  /** What the looks and the proposals have cost. */
  lookUsd: Usd,
  /** About how many runs would have gone wrong without the repairs: the share of before, of the runs since then, without those that did all the same. */
  avoided: Count,
  /** About what these runs would have cost. Null: no Runtime says what a run costs. */
  avoidedUsd: Usd.nullable(),
}
export const StudioFindingsReport = z.strictObject({
  from: Month,
  /** This month, which is not over. */
  to: Month,
  /** The oldest first. */
  months: z.array(z.strictObject({ month: Month, ...reported })).max(L.months),
  sums: z.strictObject(reported),
  /** Now. */
  open: BySeverity,
  late: Count,
})
export type StudioFindingsReport = z.infer<typeof StudioFindingsReport>

// ── for an auditor ───────────────────────────────────────────────────────────

/** A finding without its sentence, without what is missing and without what somebody wrote. */
export const StudioAuditedFinding = z.strictObject({
  id: Id, project: Project, runtime: Runtime, area: z.string(), agent: z.string().nullable(), kind: z.enum(STUDIO_FINDING_KINDS), severity: StudioSeverity, state: z.enum(STUDIO_FINDING_STATES), cases: Count, runs: Count,
  openedAt: Timestamp, firstAt: Timestamp, lastAt: Timestamp, givenTo: StudioPerson.nullable(), until: Day.nullable(), repairedAt: Timestamp.nullable(), repairedIn: z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber).nullable(),
  /** Whoever repaired it, or said that it does not matter. */
  by: StudioPerson.nullable(),
})
export type StudioAuditedFinding = z.infer<typeof StudioAuditedFinding>
const audited = { projectId: Id.optional(), state: several([...STUDIO_FINDING_STATES]).optional(), severity: several(SEVERITIES).optional() }
export const StudioFindingsAuditQuery = z.strictObject({ ...audited, /** The last one of the page before. */ after: Id.optional(), limit: z.coerce.number().int().min(1).max(STUDIO_FINDING_LIMITS.page).default(50) })
export type StudioFindingsAuditQuery = z.infer<typeof StudioFindingsAuditQuery>
export const StudioFindingsAudit = z.strictObject({ findings: z.array(StudioAuditedFinding).max(STUDIO_FINDING_LIMITS.page), total: Count, isMore: z.boolean(), projects: z.array(Project).max(L.choices) })
export type StudioFindingsAudit = z.infer<typeof StudioFindingsAudit>

// ── who hears of them ────────────────────────────────────────────────────────

/** `critical`: one that is critical is new, came back, or became it. `back`: any other one came back. `given`: somebody gave one to the reader. `digest`: all that is new, in one message. */
export const STUDIO_FINDING_NEWS = ['critical', 'digest', 'back', 'given'] as const
export type StudioFindingNews = (typeof STUDIO_FINDING_NEWS)[number]
const Ways = z.strictObject({ inApp: z.boolean(), email: z.boolean() })
export type StudioToldWays = z.infer<typeof Ways>
const AtHour = z.number().int().min(0).max(23)
const TimeZone = z.string().min(1).max(100)
const own = {
  critical: Ways,
  back: Ways,
  given: Ways,
  digest: Ways.extend({ every: z.enum(['day', 'week']), /** A weekly one comes on a Monday. */ atHour: AtHour, timeZone: TimeZone }),
  /** False: of the agents for which the reader answers, and of findings that were given to them. True: of all that they see. */
  ofAll: z.boolean(),
  /** 0: nobody has set it yet, and what stands here is what holds without. */
  version: Count,
}
export const StudioToldSet = z.strictObject(own)
export type StudioToldSet = z.infer<typeof StudioToldSet>
export const StudioToldFixed = z.strictObject({ critical: Ways, back: Ways, given: Ways, digest: Ways })
export type StudioToldFixed = z.infer<typeof StudioToldFixed>
/** `was`: what the person saw. Only what they changed of it is set, so that what somebody else has set meanwhile stays. */
export const StudioToldFix = StudioToldFixed.extend({ was: StudioToldFixed.optional() })
export type StudioToldFix = z.infer<typeof StudioToldFix>

export const STUDIO_FINDING_CHATS = ['teams', 'slack', 'webhook'] as const
export type StudioFindingChatKind = (typeof STUDIO_FINDING_CHATS)[number]
export const STUDIO_CHAT_NEWS = ['critical', 'back', 'digest'] as const satisfies readonly StudioFindingNews[]
export type StudioChatNews = (typeof STUDIO_CHAT_NEWS)[number]
/** Why a message did not arrive: the address leads into a private network or is none, nobody answers, or the other side says no, wants another address, is gone or has a mistake. */
export const STUDIO_CHAT_PROBLEMS = ['not_allowed', 'not_reached', 'refused', 'moved', 'gone', 'failed'] as const
export type StudioChatProblem = (typeof STUDIO_CHAT_PROBLEMS)[number]
export const StudioFindingChat = z.strictObject({
  id: Id,
  kind: z.enum(STUDIO_FINDING_CHATS),
  name: z.string(),
  /** It hears of projects of this unit and of those below it. Null: of those that belong to no unit. It never hears of a project that only some people see. */
  unit: StudioUnitRef.nullable(),
  /** The host of its address. The address itself is never shown again. */
  host: z.string(),
  tells: z.array(z.enum(STUDIO_CHAT_NEWS)).min(1),
  atHour: AtHour,
  timeZone: TimeZone,
  isOn: z.boolean(),
  version: z.number().int().min(1),
  workedAt: Timestamp.nullable(),
  problem: z.strictObject({ why: z.enum(STUDIO_CHAT_PROBLEMS), at: Timestamp }).nullable(),
})
export type StudioFindingChat = z.infer<typeof StudioFindingChat>
export const StudioFindingsTold = z.strictObject({ mine: StudioToldSet, fixed: StudioToldFixed, chats: z.array(StudioFindingChat).max(L.chats), /** The reader may fix what everybody hears, and look after the chats. */ maySet: z.boolean() })
export type StudioFindingsTold = z.infer<typeof StudioFindingsTold>

const Address = z.string().trim().min(1).max(L.address).refine((text) => URL.canParse(text) && new URL(text).protocol === 'https:' && new URL(text).username === '' && new URL(text).password === '', 'is an address that begins with https://')
const chat = {
  name: z.string().trim().min(1).max(L.chatName).refine(noBidiControls, BIDI_CONTROLS_MESSAGE),
  unitId: Id.nullable(),
  tells: z.array(z.enum(STUDIO_CHAT_NEWS)).min(1).max(STUDIO_CHAT_NEWS.length).refine((all) => new Set(all).size === all.length, 'names one thing twice'),
  atHour: AtHour,
  timeZone: TimeZone,
  isOn: z.boolean(),
}
export const StudioChatAdd = z.strictObject({ kind: z.enum(STUDIO_FINDING_CHATS), address: Address, ...chat, unitId: chat.unitId.default(null), atHour: AtHour.default(8), timeZone: TimeZone.default('UTC'), isOn: chat.isOn.default(true) })
export type StudioChatAdd = z.infer<typeof StudioChatAdd>
export const StudioChatChange = z.strictObject({ ...chat, address: Address, version: z.number().int().min(1) }).partial().required({ version: true })
export type StudioChatChange = z.infer<typeof StudioChatChange>
/** `secret`: of an address of one's own, with which its calls are signed (https://www.standardwebhooks.com). It is shown this once. */
export const StudioChatAdded = z.strictObject({ chat: StudioFindingChat, secret: z.string().nullable() })
export type StudioChatAdded = z.infer<typeof StudioChatAdded>
export const StudioChatTried = z.strictObject({ problem: z.enum(STUDIO_CHAT_PROBLEMS).nullable() })
export type StudioChatTried = z.infer<typeof StudioChatTried>

const PATH = '/api/v1/orgs/:orgId/studio/findings'
const ofOrg = z.strictObject({ orgId: Id })
const ofChat = ofOrg.extend({ chatId: Id })
const csv = { kind: 'stream', contentTypes: ['text/csv'] } as const
export const STUDIO_ALL_FINDINGS_ROUTES = {
  'studio.findings.agents': defineRoute({ ...studioRead, id: 'studio.findings.agents', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PATH}/agents`, params: ofOrg, query: StudioFindingsAgentsQuery, response: StudioFindingsAgents }),
  'studio.findings.lookAtMany': defineRoute({ ...studioWrite, id: 'studio.findings.lookAtMany', method: 'PUT', path: `${PATH}/looks/:limitId`, params: ofOrg.extend({ limitId: Id }), body: StudioLookAtMany, response: StudioLooksSet, idempotency: 'supported' }),
  'studio.findings.report': defineRoute({ ...studioRead, id: 'studio.findings.report', method: 'GET', path: `${PATH}/report`, params: ofOrg, query: StudioFindingsReportQuery, response: StudioFindingsReport }),
  'studio.findings.reportFile': defineRoute({ ...studioRead, id: 'studio.findings.reportFile', method: 'GET', path: `${PATH}/report/csv`, params: ofOrg, query: StudioFindingsReportQuery.extend(SpreadsheetQuery.shape), response: csv }),
  'studio.findings.audit': defineRoute({ ...studioAudit, id: 'studio.findings.audit', method: 'GET', path: `${PATH}/audit`, params: ofOrg, query: StudioFindingsAuditQuery, response: StudioFindingsAudit }),
  'studio.findings.auditFile': defineRoute({ ...studioAudit, id: 'studio.findings.auditFile', method: 'GET', path: `${PATH}/audit/csv`, params: ofOrg, query: z.strictObject({ ...audited, ...SpreadsheetQuery.shape, timeZone: KnownTimeZone.optional() }), response: csv }),
  'studio.findings.told': defineRoute({ ...studioPeople('settings'), id: 'studio.findings.told', method: 'GET', path: `${PATH}/told`, params: ofOrg, response: StudioFindingsTold }),
  'studio.findings.setTold': defineRoute({ ...studioPeople('settings'), id: 'studio.findings.setTold', method: 'PUT', path: `${PATH}/told`, params: ofOrg, body: StudioToldSet, response: StudioFindingsTold, idempotency: 'supported' }),
  'studio.findings.fixTold': defineRoute({ ...studioPeople('settings'), id: 'studio.findings.fixTold', method: 'PUT', path: `${PATH}/told/fixed`, params: ofOrg, body: StudioToldFix, response: StudioFindingsTold, idempotency: 'supported' }),
  'studio.findings.addChat': defineRoute({ ...studioPeople('settings'), id: 'studio.findings.addChat', method: 'POST', repeatable: true, path: `${PATH}/chats`, params: ofOrg, body: StudioChatAdd, response: StudioChatAdded, status: 201, idempotency: { refuse: 'the answer holds the secret of an address, which is shown once; the same chat again is the one that is there' } }),
  'studio.findings.changeChat': defineRoute({ ...studioPeople('settings'), id: 'studio.findings.changeChat', method: 'PATCH', path: `${PATH}/chats/:chatId`, idempotency: 'supported', params: ofChat, body: StudioChatChange, response: StudioFindingChat }),
  'studio.findings.deleteChat': defineRoute({ ...studioPeople('settings'), id: 'studio.findings.deleteChat', method: 'DELETE', repeatable: true, path: `${PATH}/chats/:chatId`, params: ofChat, response: z.undefined(), status: 204 }),
  'studio.findings.tryChat': defineRoute({ ...studioPeople('settings'), id: 'studio.findings.tryChat', method: 'POST', path: `${PATH}/chats/:chatId/test`, params: ofChat, response: StudioChatTried }),
} as const
