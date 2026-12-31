/** The list of security findings (SCN-1, docs/cloud/security-findings.md): what other parts of the platform use of it. */
import { createJobQueue } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { noteSaid } from '../sources/said.ts'
import { FINDINGS_FLAG, type FindingsEnv } from './take.ts'
import { tellBy } from './tell.ts'

export { mayOpenRepository, openRepositories, type OpenRepositories } from './access.ts'
export { watchRepairs } from './repair.ts'
export { addFindings, FINDINGS_FLAG, type FindingsEnv } from './take.ts'
export type { Dependency, FindingActor, IncomingFinding, Source, TakeIn, TakenFinding, TakenIn } from './types.ts'

export const findingsEnv = (deps: Pick<AppDeps, 'auditSink' | 'db' | 'flags' | 'now'>): FindingsEnv => ({
  audit: deps.auditSink,
  now: deps.now,
  isOn: (orgId) => deps.flags.isEnabled(FINDINGS_FLAG, { orgId }),
  tell: tellBy(deps.db),
  said: (tx, ids) => noteSaid(tx, { queue: createJobQueue(deps.db), now: new Date(deps.now()) }, ids),
})
