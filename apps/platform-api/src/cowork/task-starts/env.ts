/** What the starts of tasks (AUT-1) need of platform-api. */
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import type { AuditEventInput, AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { FlagService } from '../../flags/flags.ts'
import { checkersOf, type Checkers } from '../task-checks/ask.ts'
import { chatEnvOf } from '../chat/jobs.ts'
import type { ChatEnv } from '../chat/env.ts'
import type { RepositoryRights } from '../../modules/repository-rights/service.ts'
import type { Line } from '../../modules/runners/line/line.ts'
import type { RunnerCallDeps } from '../../modules/runners/call-runner.ts'
import type { DecryptForOrg, EncryptForOrg } from '../../notifications/email-data.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'

/** The switch of everything here. */
export const TASK_STARTS_FLAG = 'cloud.task_starts' as const
/** Operators stop the start of agent work with it, everywhere. */
export const TASKS_START_FLAG = 'cloud.tasks.start' as const

export interface TaskStartsEnv {
  db: Db
  queue: Pick<JobQueue, 'enqueue'>
  now(): number
  logger: Logger
  audit: AuditSink
  notifier: Notifier
  metrics: Pick<HttpMetrics, 'taskMessages' | 'taskMessageSeconds' | 'taskStartSeconds'>
  flags: Pick<FlagService, 'isEnabled'>
  /** CTL-5: what the person of a task may read at the Git host. */
  rights: Pick<RepositoryRights, 'beforeWork' | 'byPerson' | 'isUnread' | 'limitIn'>
  runnerCalls: Pick<RunnerCallDeps, 'callRunner'>
  line: Line | undefined
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  publicUrl: string
  /** The chat programs, whose channels a trigger can listen to (AUT-2). */
  chat: ChatEnv
  /** The small models that answer the sentence of a check (AUT-4). */
  checkers: Checkers
}

export function taskStartsEnvOf(deps: AppDeps): TaskStartsEnv {
  return {
    db: deps.db,
    queue: createJobQueue(deps.db),
    now: deps.now,
    logger: deps.logger,
    audit: deps.auditSink,
    notifier: deps.notifier,
    metrics: deps.metrics,
    flags: deps.flags,
    rights: deps.rights,
    // read when they are used: main.ts has them ready after the routes
    get runnerCalls() {
      return deps.runnerCalls
    },
    get line() {
      return deps.runners.line
    },
    encryptForOrg: (tx, context, plaintext) => deps.keys.encryptForOrg(tx, context, plaintext),
    decryptForOrg: (tx, context, value) => deps.keys.decryptForOrg(tx, context, value),
    publicUrl: deps.config.publicUrl,
    chat: chatEnvOf(deps),
    checkers: checkersOf(deps),
  }
}

export const isOn = (env: Pick<TaskStartsEnv, 'flags'>, orgId: string, userId?: string): boolean => env.flags.isEnabled(TASK_STARTS_FLAG, { orgId, ...(userId ? { userId } : {}) })

/** Who did something, for the audit log. */
export interface Actor {
  userId: string
  /** Through a token of theirs. */
  tokenId: string | null
  requestId: string | null
  ip: string | null
  userAgent: string | null
}
/** As the workspace routes write it (modules/runners/handlers.ts). */
export const auditedBy = (a: Actor): Pick<AuditEventInput, 'actor' | 'ip' | 'userAgent' | 'requestId'> => ({
  actor: a.tokenId ? { type: 'api_token', id: a.tokenId } : { type: 'user', id: a.userId },
  ip: a.ip,
  userAgent: a.userAgent,
  requestId: a.requestId,
})

