/**
 * The feedback pages' addresses name items and themes by their keys (`FB-12`, `THM-3`), the routes by their ids. These
 * find one from the other: an item by searching for its key (the list matches a key exactly), a theme by asking for
 * the one of its key. And the change of an item, which the inbox, the desk and the item's page share.
 */
import { THEME_KEY_PATTERN, type FeedbackAnswer, type FeedbackSummary, type Theme, type UpdateFeedbackBody } from '@nexgile/platform-client'
import { sendUnlessSo } from '../hooks/already-so'
import type { SpecsClient } from '../hooks/useSpecsProject'

/** The project's item with this key, or null. */
export async function findItemByKey(client: SpecsClient, orgId: string, projectId: string, key: string): Promise<FeedbackSummary | null> {
  const page = await client.call('specs.feedback.list', { params: { orgId, projectId }, query: { query: key, limit: 100 } })
  return page.items.find((item) => item.key === key) ?? null
}

/** The project's theme with this key, or null. */
export async function findThemeByKey(client: SpecsClient, orgId: string, projectId: string, key: string): Promise<Theme | null> {
  if (!THEME_KEY_PATTERN.test(key)) return null
  const list = await client.call('specs.themes.list', { params: { orgId, projectId }, query: { key } })
  return list.items.find((theme) => theme.key === key) ?? null
}

/** Changes an item as its person saw it. What is stored already, by a save whose answer never came, is no conflict. */
export function changeItem(client: SpecsClient, orgId: string, item: Pick<FeedbackSummary, 'id' | 'updatedAt'>, change: Omit<UpdateFeedbackBody, 'updatedAt'>): Promise<FeedbackAnswer> {
  const params = { orgId, itemId: item.id }
  return sendUnlessSo(
    { status: change.status, theme: change.themeId, duplicateOf: change.duplicateOf },
    () => client.call('specs.feedback.update', { params, body: { ...change, updatedAt: item.updatedAt } }),
    () => client.call('specs.feedback.get', { params }),
  )
}
