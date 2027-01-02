/**
 * An agent that looks into alarms (AUT-6, docs/cloud/alerts-and-incidents.md): how it is set up, the incidents that it looked into, and what it found out.
 *
 * GET    /api/v1/orgs/:orgId/incident-agents                       incidents.agents.list      incidents.read
 * GET    /api/v1/orgs/:orgId/incident-agents/choices               incidents.agents.choices   incidents.manage
 * POST   /api/v1/orgs/:orgId/incident-agents                       incidents.agents.add       incidents.manage, with `cloud.start_outside` on
 * PUT    /api/v1/orgs/:orgId/incident-agents/:agentId              incidents.agents.change    incidents.manage
 * DELETE /api/v1/orgs/:orgId/incident-agents/:agentId              incidents.agents.remove    incidents.manage
 * POST   /api/v1/orgs/:orgId/incident-agents/:agentId/test-message incidents.agents.test      incidents.manage
 * GET    /api/v1/orgs/:orgId/incidents                             incidents.list             incidents.read
 * GET    /api/v1/orgs/:orgId/incidents/:incidentId                 incidents.get              incidents.read
 * POST   /api/v1/orgs/:orgId/incidents/:incidentId/look            incidents.look             incidents.write
 * POST   /api/v1/orgs/:orgId/incidents/:incidentId/messages        incidents.say              incidents.write
 * POST   /api/v1/orgs/:orgId/incidents/:incidentId/repair          incidents.repair           incidents.write
 * POST   /api/v1/orgs/:orgId/incidents/:incidentId/draft           incidents.draft.make       incidents.write
 * PUT    /api/v1/orgs/:orgId/incidents/:incidentId/draft           incidents.draft.save       incidents.write
 *
 * Whoever may not read the project in Specs that an alarm belongs to, or may not open a repository that the agent read for it, hears 404 for its incident.
 * No answer holds the address of a webhook, not even a part of its path.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { COWORK_THREAD_STATES } from './cowork-threads.ts'
import { ALARM_TOOLS } from './specs-feedback-alarms.ts'

export const INCIDENT_LIMITS = {
  /** Agents of one organisation. */
  agents: 20,
  name: 80,
  projects: 20,
  repositories: 5,
  /** Severities and environments of its alarms, and services. */
  words: 20,
  services: 50,
  word: 100,
  sources: 20,
  readCommands: 5,
  readCommand: 200,
  secrets: 20,
  secret: 100,
  note: 2_000,
  address: 2_048,
  budgetUsd: { min: 0.1, max: 100, usual: 3 },
  perDay: { min: 1, max: 200, usual: 20 },
  /** Alarms of an incident that its page names; the others are counted. */
  alarms: 100,
  /** Entries of its time line. */
  times: 200,
  message: 8_000,
  draft: 60_000,
  page: 50,
} as const
const L = INCIDENT_LIMITS

// ─── What the thread found out ──────────────────────────────────────────────

export const INCIDENT_CAUSES = ['code', 'setting', 'outside', 'false_alarm'] as const
export type IncidentCauseKind = (typeof INCIDENT_CAUSES)[number]
const FoundSource = z.strictObject({ name: z.string().max(200), url: z.string().max(1_000).optional() })
const FoundFact = z.strictObject({ text: z.string().max(400), source: FoundSource })
/** As its runner says it (`readIncidentReport` in packages/shared/src/threads/incident-report.ts, which keeps it shorter than this). */
export const IncidentReport = z.strictObject({
  title: z.string().min(1).max(200),
  since: Timestamp.optional(),
  /** False: "I do not know". The causes are only guesses then. */
  found: z.boolean(),
  summary: z.string().max(1_000),
  effect: z.string().max(500).optional(),
  /** The most likely one first. */
  causes: z.array(z.strictObject({
    what: z.string().max(300),
    kind: z.enum(INCIDENT_CAUSES),
    /** The pull request, the deployment or the flag that brought it. */
    change: FoundSource.extend({ at: Timestamp.optional() }).optional(),
    speaksFor: z.array(FoundFact).max(10),
    speaksAgainst: z.array(FoundFact).max(10),
  })).max(5),
  doNow: z.string().max(1_000),
  /** What change of the code repairs it, for the thread that prepares it. */
  repair: z.string().max(1_000).optional(),
  notLooked: z.array(z.strictObject({ what: z.string().max(400), why: z.string().max(400) })).max(10),
  times: z.array(z.strictObject({ at: Timestamp, text: z.string().max(300), source: FoundSource })).max(30),
  later: z.array(z.string().max(300)).max(10),
})
export type IncidentReport = z.infer<typeof IncidentReport>

// ─── An agent ───────────────────────────────────────────────────────────────

export const INCIDENT_TELLS = ['nobody', 'webhook', 'channel'] as const
export type IncidentTell = (typeof INCIDENT_TELLS)[number]
/** Why it could not begin, or could not report, the last time. */
export const INCIDENT_PROBLEMS = [
  'no_person', 'no_right', 'no_workspace', 'no_repository', 'switched_off', 'budget', 'too_many', 'suspended', 'not_started',
  'address_refused', 'address_gone', 'address_away', 'channel_gone',
] as const
export type IncidentProblem = (typeof INCIDENT_PROBLEMS)[number]

const oneLine = /^[^\p{Cc}]*$/u
const Word = z.string().trim().min(1).max(L.word).regex(oneLine, 'must be one line')
const words = (max: number) => z.array(Word).max(max)
const Person = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })
const Named = z.strictObject({ id: Id, name: z.string() })
const ProjectRef = z.strictObject({ id: Id, key: z.string().max(20), name: z.string().max(300) })

/** The beginning of a command that only reads: words of names, paths and options, and nothing that a shell reads as more. */
export const READ_COMMAND = /^[A-Za-z0-9_./][A-Za-z0-9_./:=@%+,-]*(?: [A-Za-z0-9_./:=@%+,-]+)*$/
const SOURCE_SLUG = /^[a-z0-9][a-z0-9._-]{0,99}$/i
const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/

export const IncidentAgent = z.strictObject({
  id: Id,
  version: z.int().min(1),
  name: z.string().max(L.name),
  isOn: z.boolean(),
  /** Those of its projects that the reader may see; `otherProjects`: how many there are besides. */
  projects: z.array(ProjectRef).max(L.projects),
  otherProjects: z.int().min(0),
  /** Only these alarms; empty: all. */
  tools: z.array(z.enum(ALARM_TOOLS)),
  severities: z.array(z.string()),
  services: z.array(z.string()),
  environments: z.array(z.string()),
  /** Where its threads work. Null: it was deleted. */
  workspace: Named.nullable(),
  repositories: z.array(Named).max(L.repositories),
  sources: z.array(z.string()),
  readCommands: z.array(z.string()),
  /** The names of the secrets that its commands get, never what is in them. */
  secrets: z.array(z.string()),
  note: z.string().nullable(),
  tell: z.enum(INCIDENT_TELLS),
  /** The channel, or the host of the webhook. Null: nobody is told, or the channel is gone. */
  tells: z.string().nullable(),
  roomId: Id.nullable(),
  mayRepair: z.boolean(),
  budgetUsd: z.number(),
  perDay: z.int(),
  timeZone: z.string(),
  /** Whose rights its threads have. Null: their account is gone, and it begins nothing. */
  actsFor: Person.nullable(),
  problem: z.enum(INCIDENT_PROBLEMS).nullable(),
  problemAt: Timestamp.nullable(),
  /** Incidents that it looked into in the last 24 hours. */
  today: z.int().min(0),
  mayManage: z.boolean(),
})
export const IncidentAgents = z.strictObject({ items: z.array(IncidentAgent).max(L.agents), mayManage: z.boolean() })

const settings = {
  name: z.string().trim().min(1).max(L.name).regex(oneLine, 'must be one line').refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  projectIds: z.array(Id).min(1).max(L.projects),
  tools: z.array(z.enum(ALARM_TOOLS)).max(ALARM_TOOLS.length),
  severities: words(L.words),
  services: words(L.services),
  environments: words(L.words),
  repositoryIds: z.array(Id).min(1).max(L.repositories),
  sources: z.array(z.string().regex(SOURCE_SLUG, 'must be the short name of a source')).max(L.sources),
  readCommands: z.array(z.string().trim().min(1).max(L.readCommand).regex(READ_COMMAND, 'may hold letters, digits and . _ / : = @ % + , - only, without a sign that a shell reads')).max(L.readCommands),
  secrets: z.array(z.string().regex(SECRET_NAME, 'must be the name of a secret')).max(L.secrets),
  note: z.string().trim().max(L.note).nullable(),
  mayRepair: z.boolean(),
  budgetUsd: z.number().min(L.budgetUsd.min).max(L.budgetUsd.max),
  perDay: z.int().min(L.perDay.min).max(L.perDay.max),
  timeZone: z.string().min(1).max(64),
}
/** Where it reports. The address of a webhook is a secret: it is taken here, and never given. */
const Tell = z.discriminatedUnion('to', [
  z.strictObject({ to: z.literal('nobody') }),
  z.strictObject({ to: z.literal('webhook'), address: z.string().trim().min(1).max(L.address) }),
  z.strictObject({ to: z.literal('channel'), roomId: Id }),
])
export const AddIncidentAgentBody = z.strictObject({
  ...settings,
  /** Null: a new one with these repositories is made for it. */
  workspaceId: Id.nullable(),
  tell: Tell,
  tools: settings.tools.default([]),
  severities: settings.severities.default([]),
  services: settings.services.default([]),
  environments: settings.environments.default([]),
  sources: settings.sources.default([]),
  readCommands: settings.readCommands.default([]),
  secrets: settings.secrets.default([]),
  note: settings.note.default(null),
  mayRepair: settings.mayRepair.default(false),
  budgetUsd: settings.budgetUsd.default(L.budgetUsd.usual),
  perDay: settings.perDay.default(L.perDay.usual),
})
/** What is left out stays. */
export const ChangeIncidentAgentBody = z.strictObject({
  version: z.int().min(1), isOn: z.boolean().optional(), workspaceId: Id.nullable().optional(), tell: Tell.optional(),
  name: settings.name.optional(), projectIds: settings.projectIds.optional(), tools: settings.tools.optional(), severities: settings.severities.optional(), services: settings.services.optional(),
  environments: settings.environments.optional(), repositoryIds: settings.repositoryIds.optional(), sources: settings.sources.optional(), readCommands: settings.readCommands.optional(),
  secrets: settings.secrets.optional(), note: settings.note.optional(), mayRepair: settings.mayRepair.optional(), budgetUsd: settings.budgetUsd.optional(), perDay: settings.perDay.optional(),
  timeZone: settings.timeZone.optional(),
})
export const IncidentAgentChoices = z.strictObject({
  /** `hasAddress`: alarms can come in there. */
  projects: z.array(ProjectRef.extend({ hasAddress: z.boolean() })),
  repositories: z.array(Named),
  /** Workspaces in which the person who asks may work, with the repositories that they hold. */
  workspaces: z.array(Named.extend({ repositoryIds: z.array(Id) })),
  channels: z.array(z.strictObject({ id: Id, name: z.string(), program: z.string() })),
  /** The names of the secrets of the organisation that a workspace gets. */
  secrets: z.array(z.string()),
  /** What the alarms of the last weeks said. */
  severities: z.array(z.string()),
  services: z.array(z.string()),
  environments: z.array(z.string()),
  /** The most that one thread may cost in this organisation, in US dollars. An agent that was given more works with this. */
  mostUsd: z.number(),
})
export const IncidentTestMessage = z.strictObject({ ok: z.boolean(), problem: z.enum(INCIDENT_PROBLEMS).nullable() })

// ─── An incident ────────────────────────────────────────────────────────────

/**
 * `waiting`: more alarms may come, or its thread waits for its turn. `not_looked`: nobody looked (`why`). `reported`: the thread said what it found,
 * and goes on when something new comes.
 */
export const INCIDENT_STATES = ['waiting', 'looking', 'needs_you', 'reported', 'not_looked', 'failed'] as const
export type IncidentState = (typeof INCIDENT_STATES)[number]
export const INCIDENT_WHYS = [
  ...INCIDENT_PROBLEMS, 'over_before', 'day_full', 'paused', 'agent_off', 'agent_gone', 'stopped', 'no_report', 'thread_failed', 'thread_budget',
] as const
export type IncidentWhy = (typeof INCIDENT_WHYS)[number]
export const INCIDENT_REPAIR_STATES = ['asked', 'working', 'needs_you', 'ready', 'merged', 'closed', 'no_change', 'failed'] as const
export type IncidentRepairState = (typeof INCIDENT_REPAIR_STATES)[number]
/**
 * What happened, for the time line. `alarm`, `again`, `back`, `over`: one of its alarms. `found`: an entry of the report, in the agent's words. The others
 * are what the platform did.
 */
export const INCIDENT_EVENTS = [
  'alarm', 'back', 'over', 'storm', 'found', 'begun', 'report', 'report_changed', 'not_looked', 'failed', 'needs_you', 'repair_begun', 'repair_ready', 'repair_ended', 'look_again', 'said', 'draft',
] as const
export type IncidentEventKind = (typeof INCIDENT_EVENTS)[number]
export const INCIDENT_MESSAGES = ['report', 'changed', 'needs_you', 'not_looked', 'failed', 'over', 'back', 'repair'] as const
export type IncidentMessageKind = (typeof INCIDENT_MESSAGES)[number]

const ThreadRef = z.strictObject({ id: Id, state: z.enum(COWORK_THREAD_STATES), /** Null: the reader may not open its workspace, or it is not there yet. */ link: z.string().nullable() })
export const IncidentRow = z.strictObject({
  id: Id,
  number: z.int().min(1),
  title: z.string(),
  project: ProjectRef,
  service: z.string().nullable(),
  environment: z.string().nullable(),
  severity: z.string().nullable(),
  tool: z.enum(ALARM_TOOLS),
  isStorm: z.boolean(),
  state: z.enum(INCIDENT_STATES),
  why: z.enum(INCIDENT_WHYS).nullable(),
  beganAt: Timestamp,
  lastAlarmAt: Timestamp,
  /** Null: at least one of its alarms goes on. */
  overAt: Timestamp.nullable(),
  /** How often its alarms came, and how many different ones there are. */
  times: z.int().min(1),
  alarms: z.int().min(0),
  /** Null: there is no report yet. */
  found: z.boolean().nullable(),
  cause: z.string().nullable(),
  repair: z.enum(INCIDENT_REPAIR_STATES).nullable(),
})
export const IncidentAlarm = z.strictObject({
  itemId: Id, key: z.string(), title: z.string(), tool: z.enum(ALARM_TOOLS), state: z.enum(['firing', 'resolved']), times: z.int(), beganAt: Timestamp, overAt: Timestamp.nullable(), link: z.string().nullable(),
})
export const IncidentTime = z.strictObject({
  at: Timestamp,
  kind: z.enum(INCIDENT_EVENTS),
  /** The agent's words, or the title of the alarm. */
  text: z.string().nullable(),
  source: FoundSource.nullable(),
  by: Person.nullable(),
  /** Why nobody looked, or how the repair ended. */
  why: z.enum([...INCIDENT_WHYS, ...INCIDENT_REPAIR_STATES]).nullable(),
})
export const IncidentMessage = z.strictObject({
  id: Id, kind: z.enum(INCIDENT_MESSAGES), place: z.string(), text: z.string(), links: z.array(z.strictObject({ label: z.string(), url: z.string() })), at: Timestamp,
  state: z.enum(['waiting', 'sent', 'failed']), problem: z.enum(INCIDENT_PROBLEMS).nullable(),
})
export const Incident = IncidentRow.extend({
  version: z.int().min(1),
  agent: Named.nullable(),
  begunAt: Timestamp.nullable(),
  report: IncidentReport.nullable(),
  reportAt: Timestamp.nullable(),
  /** How often the thread said what it found: more than 1 when it changed its mind or something new came. */
  reports: z.int().min(0),
  /** The last words of the thread, when it ended without a report. */
  said: z.string().nullable(),
  thread: ThreadRef.nullable(),
  question: z.string().nullable(),
  repairThread: ThreadRef.nullable(),
  repairWhy: z.enum(INCIDENT_WHYS).nullable(),
  pullRequest: z.strictObject({ number: z.int(), url: z.string(), checks: z.enum(['none', 'pending', 'passing', 'failing']).nullable() }).nullable(),
  alarmList: z.array(IncidentAlarm).max(L.alarms),
  timeLine: z.array(IncidentTime).max(L.times + 100),
  messages: z.array(IncidentMessage).max(20),
  draft: z.strictObject({ text: z.string(), version: z.int(), at: Timestamp, by: Person.nullable() }).nullable(),
  spentUsd: z.number().nullable(),
  mayWrite: z.boolean(),
  /** The reader may work in the workspace of its thread. */
  mayTell: z.boolean(),
  mayRepair: z.boolean(),
})
export const IncidentsQuery = z.strictObject({
  state: z.enum(['all', 'open', 'over']).default('all'),
  project: Id.optional(),
  /** The incidents that this alarm (an item of the feedback) belongs to, or belonged to. */
  item: Id.optional(),
  q: z.string().trim().max(200).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(L.page),
})
export const Incidents = z.strictObject({ items: z.array(IncidentRow).max(100), nextCursor: z.string().nullable(), total: z.int().min(0) })
export const IncidentMessageBody = z.strictObject({ text: z.string().trim().min(1).max(L.message) })
export const IncidentDraftBody = z.strictObject({ text: z.string().max(L.draft), /** That of the draft that was changed. */ version: z.int().min(1) })

// ─── Routes ─────────────────────────────────────────────────────────────────

const OrgParams = z.strictObject({ orgId: Id })
const AgentParams = z.strictObject({ orgId: Id, agentId: Id })
const IncidentParams = z.strictObject({ orgId: Id, incidentId: Id })
const AGENTS = '/api/v1/orgs/:orgId/incident-agents'
const PATH = '/api/v1/orgs/:orgId/incidents'
const read = { auth: 'session_or_token', scopes: ['incidents:read'], scope: 'org' } as const
const write = { auth: 'session_or_token', scopes: ['incidents:write'], scope: 'org' } as const
/** Threads get the rights of whoever sets it up, and the address of a webhook is a secret: that is a person who is signed in. */
const person = { auth: 'session', scope: 'org' } as const

export const INCIDENT_ROUTES = {
  'incidents.agents.list': defineRoute({ id: 'incidents.agents.list', method: 'GET', path: AGENTS, params: OrgParams, response: IncidentAgents, ...read }),
  'incidents.agents.choices': defineRoute({ id: 'incidents.agents.choices', method: 'GET', path: `${AGENTS}/choices`, params: OrgParams, response: IncidentAgentChoices, ...person }),
  'incidents.agents.add': defineRoute({ id: 'incidents.agents.add', method: 'POST', path: AGENTS, params: OrgParams, body: AddIncidentAgentBody, response: IncidentAgent, status: 201, ...person, idempotency: { refuse: 'the body can hold the address of a webhook, which is a secret, and the same name twice is refused as already there' } }),
  'incidents.agents.change': defineRoute({ id: 'incidents.agents.change', method: 'PUT', path: `${AGENTS}/:agentId`, params: AgentParams, body: ChangeIncidentAgentBody, response: IncidentAgent, ...person }),
  'incidents.agents.remove': defineRoute({ id: 'incidents.agents.remove', method: 'DELETE', path: `${AGENTS}/:agentId`, params: AgentParams, response: z.undefined(), status: 204, ...person }),
  'incidents.agents.test': defineRoute({ id: 'incidents.agents.test', method: 'POST', path: `${AGENTS}/:agentId/test-message`, params: AgentParams, response: IncidentTestMessage, ...person, idempotency: 'supported' }),
  'incidents.list': defineRoute({ id: 'incidents.list', method: 'GET', path: PATH, params: OrgParams, query: IncidentsQuery, response: Incidents, ...read }),
  'incidents.get': defineRoute({ id: 'incidents.get', method: 'GET', path: `${PATH}/:incidentId`, params: IncidentParams, response: Incident, ...read }),
  'incidents.look': defineRoute({ id: 'incidents.look', method: 'POST', path: `${PATH}/:incidentId/look`, params: IncidentParams, response: Incident, status: 202, ...write, idempotency: { refuse: 'an incident is looked into once, however often somebody asks at the same moment' } }),
  'incidents.say': defineRoute({ id: 'incidents.say', method: 'POST', path: `${PATH}/:incidentId/messages`, params: IncidentParams, body: IncidentMessageBody, response: Incident, status: 202, ...person, idempotency: 'supported' }),
  'incidents.repair': defineRoute({ id: 'incidents.repair', method: 'POST', path: `${PATH}/:incidentId/repair`, params: IncidentParams, response: Incident, status: 202, ...person, idempotency: { refuse: 'one repair of an incident works at a time, however often somebody asks' } }),
  'incidents.draft.make': defineRoute({ id: 'incidents.draft.make', method: 'POST', path: `${PATH}/:incidentId/draft`, params: IncidentParams, response: Incident, ...write }),
  'incidents.draft.save': defineRoute({ id: 'incidents.draft.save', method: 'PUT', path: `${PATH}/:incidentId/draft`, params: IncidentParams, body: IncidentDraftBody, response: Incident, ...write, idempotency: 'supported' }),
} as const

export type IncidentAgent = z.infer<typeof IncidentAgent>
export type IncidentAgents = z.infer<typeof IncidentAgents>
export type IncidentAgentChoices = z.infer<typeof IncidentAgentChoices>
export type AddIncidentAgentBody = z.input<typeof AddIncidentAgentBody>
export type ChangeIncidentAgentBody = z.input<typeof ChangeIncidentAgentBody>
export type IncidentTestMessage = z.infer<typeof IncidentTestMessage>
export type IncidentRow = z.infer<typeof IncidentRow>
export type Incidents = z.infer<typeof Incidents>
export type Incident = z.infer<typeof Incident>
export type IncidentAlarm = z.infer<typeof IncidentAlarm>
export type IncidentTime = z.infer<typeof IncidentTime>
export type IncidentMessage = z.infer<typeof IncidentMessage>
