/** Where published creations are in the web app (SHW-3, docs/cloud/published-creations.md). */
import { PUBLICATION_NAME, WEB_PUBLICATION_PATH } from '@nexgile/platform-client'

export const publishedPagesPath = (orgSlug: string): string => `/o/${encodeURIComponent(orgSlug)}/agents/published`
/** The page of who looks after one: who opens it, its versions, its end. */
export const publishedPath = (orgSlug: string, publicationId: string): string => `${publishedPagesPath(orgSlug)}/${encodeURIComponent(publicationId)}`
/** The same for a creation of a workspace, whether it is published or not. */
export const publishPath = (orgSlug: string, workspaceId: string, creationId: string): string =>
  `${publishedPagesPath(orgSlug)}/of/${encodeURIComponent(workspaceId)}/${encodeURIComponent(creationId)}`

export type PublishedPlace = { at: 'list' } | { at: 'one'; publicationId: string } | { at: 'creation'; workspaceId: string; creationId: string } | { at: 'nowhere' }

/** What the rest of the address names. */
export function placeOf(rest: string): PublishedPlace {
  const parts = rest.split('/').filter((part) => part !== '')
  if (parts.length === 0) return { at: 'list' }
  if (parts.length === 1) return { at: 'one', publicationId: parts[0]! }
  const [of, workspaceId, creationId] = parts
  return parts.length === 3 && of === 'of' ? { at: 'creation', workspaceId: workspaceId!, creationId: creationId! } : { at: 'nowhere' }
}

/** The name in an address, which opens the page; null for something else. */
export function nameOf(url: string): string | null {
  const name = url.slice(url.lastIndexOf(WEB_PUBLICATION_PATH) + WEB_PUBLICATION_PATH.length)
  return PUBLICATION_NAME.test(name) ? name : null
}
