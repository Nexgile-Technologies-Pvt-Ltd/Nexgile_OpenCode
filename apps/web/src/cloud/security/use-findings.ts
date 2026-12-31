/** What the page Security reads: the list, page by page, one finding, the groups and the numbers. */
import { useMemo } from 'react'
import { CODE_FINDING_LIMITS, type CodeFinding, type CodeFindingGroup, type CodeFindingNumbers, type CodeFindingRow, type PlatformClient } from '@nexgile/platform-client'
import { useAnswer, type Read } from '../use-answer'
import { type ReadPages, usePages } from '../use-pages'
import { filterOf, type Asked } from './asked'

export type SecurityClient = Pick<PlatformClient, 'call' | 'download'>

export type ReadList = ReadPages<CodeFindingRow>

export function useFindingList(client: SecurityClient, orgId: string, asked: Asked | null): ReadList {
  const filter = useMemo(() => (asked ? filterOf(asked) : null), [asked])
  const limit = CODE_FINDING_LIMITS.perPage
  return usePages(filter && JSON.stringify(filter), limit, (cursor, signal) => client.call('security.findings.list', { params: { orgId }, query: { ...filter!, limit, ...(cursor && { cursor }) } }, { signal }), (one, than) => one.version >= than.version)
}

export const useFinding = (client: SecurityClient, orgId: string, findingId: string | null): Read<CodeFinding> =>
  useAnswer(findingId, (signal) => client.call('security.findings.get', { params: { orgId, findingId: findingId! } }, { signal }))

export const useNumbers = (client: SecurityClient, orgId: string): Read<CodeFindingNumbers> => useAnswer(orgId, (signal) => client.call('security.numbers.get', { params: { orgId } }, { signal }))

export function useGroups(client: SecurityClient, orgId: string, asked: Asked): Read<{ items: readonly CodeFindingGroup[] }> {
  const { by } = asked
  return useAnswer(by && JSON.stringify([by, filterOf(asked)]), (signal) => client.call('security.groups.list', { params: { orgId }, query: { ...filterOf(asked), by: by! } }, { signal }))
}
