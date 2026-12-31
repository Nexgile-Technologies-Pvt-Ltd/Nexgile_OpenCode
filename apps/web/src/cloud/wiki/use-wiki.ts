/** What the pages of a wiki read from the platform (WIS-3). */
import { useSyncExternalStore } from 'react'
import type { PlatformClient, Wiki, WikiEntry, WikiHit, WikiPage } from '@nexgile/platform-client'
import { onEveryMove } from '../../shell/router'
import { useAnswer, type Read } from '../use-answer'
import { useRows, type Rows } from '../use-rows'

export type WikiClient = Pick<PlatformClient, 'call'>

export const useWiki = (client: WikiClient, orgId: string, repositoryId: string): Read<Wiki> =>
  useAnswer(repositoryId, async (signal) => (await client.call('wiki.get', { params: { orgId, repositoryId } }, { signal })).wiki)

export const useWikiPage = (client: WikiClient, orgId: string, repositoryId: string, page: string | null): Read<WikiPage> =>
  useAnswer(page, async (signal) => (await client.call('wiki.page.get', { params: { orgId, repositoryId, page: page! } }, { signal })).page)

/** What the words find, once they are typed; null words ask nothing. */
export const useWikiHits = (client: WikiClient, orgId: string, repositoryId: string, words: string): Read<WikiHit[]> =>
  useAnswer(words === '' ? null : words, async (signal) => (await client.call('wiki.search', { params: { orgId, repositoryId }, query: { q: words } }, { signal })).hits)

export interface OrgWikis {
  settings: { isAutomatic: boolean; monthlyUsd: number }
  version: number
  monthUsd: number
  may: { manage: boolean }
  problem: Wiki['problem']
}
export const useOrgWikis = (client: WikiClient, orgId: string): Read<OrgWikis> =>
  useAnswer(orgId, (signal) => client.call('wiki.org.get', { params: { orgId } }, { signal }))

export type WikiRows = Rows<WikiEntry>
/** The repositories with their wikis. */
export const useWikiRows = (client: WikiClient, orgId: string, words: string): WikiRows =>
  useRows(words, (query, signal) => client.call('wiki.list', { params: { orgId }, query: { ...query, ...(words && { query: words }) } }, { signal }), ({ repository }) => repository.id)

const onHash = (tell: () => void) => {
  const stop = onEveryMove(tell)
  window.addEventListener('hashchange', tell)
  return () => {
    stop()
    window.removeEventListener('hashchange', tell)
  }
}
/** What stands behind `#` in the address. */
export const useHash = (): string => useSyncExternalStore(onHash, () => window.location.hash, () => '')
