/** What "Repair in groups" reads (SCN-3): what could be started now, and what was started. */
import type { CodeQualityArea, RepairBatches, RepairGroups } from '@nexgile/platform-client'
import { type Read, useAnswer } from '../use-answer'
import type { SecurityClient } from './use-findings'

export interface ReadGroups {
  offer: Read<RepairGroups>
  batches: Read<RepairBatches>
  again(): void
}

/** `area`: of one of the other searches; null: of what is about security. */
export function useRepairGroups(client: SecurityClient, orgId: string, area: CodeQualityArea | null, isAsked: boolean): ReadGroups {
  const key = isAsked ? `${orgId} ${area ?? ''}` : null
  const query = area ? { area } : {}
  const offer = useAnswer<RepairGroups>(key, (signal) => client.call('security.batches.offer', { params: { orgId }, query }, { signal }))
  const batches = useAnswer<RepairBatches>(key, (signal) => client.call('security.batches.list', { params: { orgId }, query }, { signal }))
  return { offer, batches, again: () => { offer.again(); batches.again() } }
}

/** Something that was started is not over. */
export const isAnyOpen = (batches: RepairBatches | null): boolean => batches?.items.some(({ endedAt }) => endedAt === null) ?? false
