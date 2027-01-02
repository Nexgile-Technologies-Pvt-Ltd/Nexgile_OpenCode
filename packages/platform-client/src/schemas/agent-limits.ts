/**
 * What the agents of an organisation may spend and do at once (docs/cloud/organisation-ai.md, "What agents may spend"): its owners
 * and admins set each number, up to a bound of the service, or keep the service's own.
 *
 * GET /api/v1/orgs/:orgId/agent-limits  ai.agentLimits.get  org.update
 * PUT /api/v1/orgs/:orgId/agent-limits  ai.agentLimits.put  org.update
 *
 * `PUT` takes `expectedVersion` (the `version` the page read; 0 when nothing was set): a different one answers 409 `conflict`
 * with `details: { reason: 'version_conflict', currentVersion }`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/**
 * - `specsDayUsd`: the agents of Specs and Studio in a day (UTC); `recoveryDayUsd`: the long recovery runs, apart from it;
 * - `requestUsd`: one request to write in a chat with an agent of Specs, all parts of its answer together (TIM-1);
 * - `runsDayUsd`: the runs in the cloud in a day; `runUsd`: one of them; `runsAtOnce`: how many work at once;
 * - `jobsAtOnce`: jobs of the agents of Specs at once; `answersPerPerson`: what one person asks these agents in a day.
 */
export const AGENT_LIMIT_NAMES = ['specsDayUsd', 'recoveryDayUsd', 'requestUsd', 'runsDayUsd', 'runUsd', 'runsAtOnce', 'jobsAtOnce', 'answersPerPerson'] as const
export type AgentLimitName = (typeof AGENT_LIMIT_NAMES)[number]
export const isAgentLimitInUsd = (name: AgentLimitName): boolean => name.endsWith('Usd')

const eachLimit = <T extends z.ZodType>(usd: T, count: T) =>
  z.strictObject({ specsDayUsd: usd, recoveryDayUsd: usd, requestUsd: usd, runsDayUsd: usd, runUsd: usd, runsAtOnce: count, jobsAtOnce: count, answersPerPerson: count })

const Usd = z.number().min(0.01).max(1_000_000)
const Count = z.number().int().min(1).max(100_000)
/** Null: the service's own number. */
const OwnLimits = eachLimit(Usd.nullable(), Count.nullable())
const Numbers = eachLimit(z.number().min(0), z.number().min(0))

export const AgentLimits = z.strictObject({
  own: OwnLimits,
  /** What holds where the organisation set nothing. */
  defaults: Numbers,
  /** The least and the most that can be set: with less than `min`, no work would ever start. */
  min: Numbers,
  max: Numbers,
  /** How the day (UTC) stands: what was spent, with what the work going on holds for itself, and how much of it there is. */
  today: z.strictObject({
    specsDayUsd: z.number().min(0),
    recoveryDayUsd: z.number().min(0),
    runsDayUsd: z.number().min(0),
    runsAtOnce: z.number().int().min(0),
    jobsAtOnce: z.number().int().min(0),
    /** Runs in the cloud that wait until a limit leaves room for them. */
    runsHeld: z.number().int().min(0),
    resetsAt: Timestamp,
  }),
  /** Shared models that nobody entered a price for: what they do counts as 0 dollars, and no amount here stops them. The first 20 by name. */
  withoutPrice: z.array(z.string().max(400)).max(20),
  version: z.number().int().min(0),
  updatedAt: Timestamp.nullable(),
})
export type AgentLimits = z.infer<typeof AgentLimits>

const Answer = z.strictObject({ agentLimits: AgentLimits })
/** `requestUsd` left out (a page that was open before there was such a number): it stays as it is. */
export const PutAgentLimitsBody = z.strictObject({ expectedVersion: z.number().int().min(0).max(2_147_483_647), own: OwnLimits.extend({ requestUsd: Usd.nullable().optional() }) })
export type PutAgentLimitsBody = z.input<typeof PutAgentLimitsBody>

const Org = z.strictObject({ orgId: Id })
export const AGENT_LIMITS_ROUTES = {
  'ai.agentLimits.get': defineRoute({ id: 'ai.agentLimits.get', method: 'GET', path: '/api/v1/orgs/:orgId/agent-limits', params: Org, response: Answer, auth: 'session', scope: 'org' }),
  'ai.agentLimits.put': defineRoute({ id: 'ai.agentLimits.put', method: 'PUT', path: '/api/v1/orgs/:orgId/agent-limits', params: Org, body: PutAgentLimitsBody, response: Answer, auth: 'session', scope: 'org', idempotency: 'supported' }),
} as const
