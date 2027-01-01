/** What every part of Studio that changes a project works with, made from what the service has. */
import { createJobQueue } from '@nexgile/db'
import type { GroupsOn } from '@nexgile/agent-spec/new-parts'
import { STUDIO_GAPS_GROUPS } from '@nexgile/platform-client'
import type { AppDeps } from '../http/deps.ts'
import type { StudioEnv } from './projects/service.ts'

/** `StudioEnv.orgRulesHold`. Also while the organisation has the part off itself (RDY-1): nobody gets around a lock by turning the part off. */
export const orgRulesHold = (flags: AppDeps['flags']) => (orgId: string): boolean => flags.holds('studio.gaps.org', { orgId })

/** The new parts of Studio that are switched on for the person (docs/agents/new-parts.md). What goes across several sources is behind the switch of the company map. */
export const studioGroupsOn = (flags: Pick<AppDeps['flags'], 'isEnabled'>, of: { orgId: string; userId: string }): GroupsOn => new Set([...STUDIO_GAPS_GROUPS.filter((group) => flags.isEnabled(`studio.gaps.${group}`, of)), ...(flags.isEnabled('cloud.company_map', of) ? (['map'] as const) : [])])

export const studioEnv = (deps: Pick<AppDeps, 'auditSink' | 'db' | 'flags' | 'now'>): StudioEnv => ({
  audit: deps.auditSink,
  now: deps.now,
  queue: createJobQueue(deps.db),
  orgRulesHold: orgRulesHold(deps.flags),
})
