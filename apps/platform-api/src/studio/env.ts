/** What every part of Studio that changes a project works with, made from what the service has. */
import { createJobQueue } from '@nexgile/db'
import type { AppDeps } from '../http/deps.ts'
import type { StudioEnv } from './projects/service.ts'

/** `StudioEnv.orgRulesHold` */
export const orgRulesHold = (flags: AppDeps['flags']) => (orgId: string): boolean => flags.isEnabled('studio.gaps.org', { orgId })

export const studioEnv = (deps: Pick<AppDeps, 'auditSink' | 'db' | 'flags' | 'now'>): StudioEnv => ({
  audit: deps.auditSink,
  now: deps.now,
  queue: createJobQueue(deps.db),
  orgRulesHold: orgRulesHold(deps.flags),
})
