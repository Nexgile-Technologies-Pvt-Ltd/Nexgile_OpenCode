/** What the incidents need of the process around them (AUT-6): the platform's parts, or a test's. */
import type { Db, OrgTx } from '@nexgile/db'
import type { AuditSink } from '../audit/sink.ts'
import type { AppDeps } from '../http/deps.ts'
import type { SafeFetchOptions } from '../http/safe-fetch.ts'
import type { Logger } from '../observability/logger.ts'
import type { DecryptForOrg, EncryptForOrg } from '../notifications/email-data.ts'

export const INCIDENT_AGENT_FLAG = 'cloud.incident_agent' as const
/** The door of its threads (`COWORK_THREAD_DOORS`). */
export const ALERT_DOOR = 'alert' as const

export interface IncidentTimes {
  /** Alarms are gathered until none came for so long, but at most for `gatherMostMs` since the first one: a storm is one incident, and somebody waits for a word. */
  quietMs: number
  gatherMostMs: number
  /** What was merged before the alarm is looked up by a job of its own (feedback/alarms/look.ts): so long its thread waits for that. */
  mergesMs: number
  /** Between two messages to a thread about something new. */
  sayMs: number
  /** An alarm of the same service so soon after the end belongs to the same incident. */
  sameAfterMs: number
  /** An alarm that comes back so soon after the end wakes its incident; later than that it is a new one, which hears of the one before. */
  sameAlarmAfterMs: number
  /** What begins within this time counts together: more than `stormFrom` incidents are one storm. */
  stormMs: number
  stormFrom: number
  /** A thread says that it is done before the platform hears of its pull request. */
  pullRequestLateMs: number
}
export const INCIDENT_TIMES: IncidentTimes = {
  quietMs: 12_000, gatherMostMs: 40_000, mergesMs: 10_000, sayMs: 5 * 60_000, sameAfterMs: 3_600_000, sameAlarmAfterMs: 6 * 3_600_000, stormMs: 10 * 60_000, stormFrom: 2, pullRequestLateMs: 60_000,
}
/** Messages to one thread about something new: an alarm that comes and goes all night does not cost all night. */
export const SAYS_MOST = 10
/** So long an incident is kept after its last change. */
export const KEEP_DAYS = 400

export interface IncidentsEnv {
  db: Db
  audit: AuditSink
  now: () => number
  logger: Logger
  publicUrl: string
  /** Its own switch, and that of all threads from outside. */
  enabled: (orgId: string) => boolean
  /** Whether the chat programs of the organisation say something. */
  chatOn: (orgId: string) => boolean
  encrypt: EncryptForOrg
  decrypt: DecryptForOrg
  times: IncidentTimes
  /** The most that one thread may cost in this organisation: its own limit, or the platform's. */
  mostUsd: (tx: OrgTx) => Promise<number>
  /** Rules for the network of a webhook. */
  fetch: Omit<SafeFetchOptions, 'headers' | 'method' | 'body' | 'out'>
}

export const incidentsOn = ({ flags }: Pick<AppDeps, 'flags'>, orgId: string): boolean => flags.isEnabled(INCIDENT_AGENT_FLAG, { orgId }) && flags.isEnabled('cloud.start_outside', { orgId })
