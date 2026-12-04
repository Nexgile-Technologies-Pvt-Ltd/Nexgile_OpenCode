/**
 * The feedback pages' addresses name items and themes by their keys (`FB-12`, `THM-3`), the routes by their ids. These
 * find one from the other: an item by searching for its key (the list matches a key exactly), a theme in the
 * project's themes (at most 1,000, one read).
 */
import type { FeedbackSummary, Theme } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'

/** The project's item with this key, or null. */
export async function findItemByKey(client: SpecsClient, orgId: string, projectId: string, key: string): Promise<FeedbackSummary | null> {
  const page = await client.call('specs.feedback.list', { params: { orgId, projectId }, query: { query: key, limit: 100 } })
  return page.items.find((item) => item.key === key) ?? null
}

/** The project's theme with this key, or null. */
export async function findThemeByKey(client: SpecsClient, orgId: string, projectId: string, key: string): Promise<Theme | null> {
  const list = await client.call('specs.themes.list', { params: { orgId, projectId }, query: {} })
  return list.items.find((theme) => theme.key === key) ?? null
}
