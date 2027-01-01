/**
 * RPO-10: the releases of a project that name code (a branch, tag or commit in a repository of the project), planned and
 * frozen: what a document can be about, whose coverage can be counted, and what the agent can be asked about.
 */
import { useCallback } from 'react'
import type { Release } from '@nexgile/platform-client'
import { useChoices, type Choices } from '../components/choices'
import type { SpecsClient } from '../hooks/useSpecsProject'

/** Pages of 100 read for a choice; a project keeps at most 200 releases. */
const PAGES = 3

/** A frozen release keeps the names of repositories that the project has left since: their code is not read. */
export const namesCode = (release: Pick<Release, 'repositories'>): boolean => release.repositories.some((r) => r.repositoryId !== null)

export async function readReleasesWithCode(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string): Promise<Release[]> {
  const out: Release[] = []
  let cursor: string | null = null
  for (let page = 0; page < PAGES; page++) {
    const answer: { items: Release[]; nextCursor: string | null } = await client.call('specs.releases.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    out.push(...answer.items.filter(namesCode))
    cursor = answer.nextCursor
    if (!cursor) break
  }
  return out
}

/** The releases to choose from, read once for the page; nothing is read while `on` is false. */
export function useReleasesWithCode(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string, on: boolean): Choices<Release> {
  const read = useCallback(() => readReleasesWithCode(client, orgId, projectId), [client, orgId, projectId])
  return useChoices('releases', on ? read : null)
}
