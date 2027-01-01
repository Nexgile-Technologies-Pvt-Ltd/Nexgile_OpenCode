/** The list of all agents with what is noted about them, page by page, and the lists that this person keeps (LIB-1). */
import { useCallback } from 'react'
import type { StudioRegistryItem, StudioRegistryList } from '@nexgile/platform-client'
import { browserTimeZone } from '../../../format'
import type { StudioClient } from '../../home-store'
import { usePaged, type Paged } from '../use-paged'
import { filtersOf, filtersPath, keyOfItem, type Filters } from './filters'

export type Registry = Paged<StudioRegistryList, StudioRegistryItem>

const itemsOf = ({ items }: StudioRegistryList) => items

export function useRegistry(client: StudioClient, orgId: string, filters: Filters): Registry {
  // The same filters are another object in each drawing, and the same words here
  const words = filtersPath('', filters)
  const ask = useCallback((after: number, signal: AbortSignal) =>
    client.call('studio.registry.list', { params: { orgId }, query: { ...filtersOf(words.split('?')[1] ?? ''), timeZone: browserTimeZone() ?? 'UTC', after } }, { signal }), [client, orgId, words])
  return usePaged('registry', ask, itemsOf, keyOfItem)
}
