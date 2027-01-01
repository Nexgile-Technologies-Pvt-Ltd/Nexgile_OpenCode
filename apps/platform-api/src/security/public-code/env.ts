/** What the check of public code needs from the process (SCN-7). */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import { rulesOf } from '../../modules/git/connections.ts'
import type { DecryptForOrg, EncryptForOrg } from '../../notifications/email-data.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import type { askService } from './outside.ts'
import { PublicCodeSets } from './set.ts'

export const PUBLIC_CODE_FLAG = 'cloud.public_code_check' as const

export interface PublicCodeEnv {
  db: Db
  logger: Logger
  audit: AuditSink
  now(): number
  enabled(orgId: string): boolean
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  sets: Pick<PublicCodeSets, 'now'>
  /** How a server that an admin named is called: the same rules as for a Git server of one's own. */
  fetchRules: Parameters<typeof askService>[0]
  /** `public_code_checks_total{state,outcome}`. */
  metrics: { checks: Pick<Counter, 'inc'> }
}

/** One set for each process: it is large. */
const setsOf = new WeakMap<AppDeps['objectStore'], PublicCodeSets>()

export function publicCodeEnv(deps: AppDeps): PublicCodeEnv {
  let sets = setsOf.get(deps.objectStore)
  if (!sets) setsOf.set(deps.objectStore, (sets = new PublicCodeSets({ store: deps.objectStore, logger: deps.logger, now: deps.now })))
  return {
    db: deps.db,
    logger: deps.logger,
    audit: deps.auditSink,
    now: deps.now,
    enabled: (orgId) => deps.flags.isEnabled(PUBLIC_CODE_FLAG, { orgId }),
    encryptForOrg: (tx, context, value) => deps.keys.encryptForOrg(tx, context, value),
    decryptForOrg: (tx, context, value) => deps.keys.decryptForOrg(tx, context, value),
    sets,
    fetchRules: rulesOf(deps.gitTokens),
    metrics: { checks: deps.metrics.publicCodeChecks },
  }
}
