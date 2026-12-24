/** What the app does with a `nexgilecode://` link that arrived (`deeplink:navigate`). */
import { allowedLinkAction } from '@nexgile/shared/utils/app-link'
import { parseRouteToNavigationState } from './route-parser'
import type { DeepLinkNavigation } from './types'

export type LinkRoute =
  | { route: string }
  /** `page`: no page of the app; `action`: something a link can't do by itself (`allowedLinkAction`) */
  | { refused: 'page' | 'action' }

/**
 * The route to navigate to, null for a link that names nothing. Anybody can write a link, so of its action only what is
 * harmless without a question is done; the app's own page (`fromApp`) gets what it asks for.
 */
export function linkRoute(nav: DeepLinkNavigation): LinkRoute | null {
  if (nav.view) return parseRouteToNavigationState(nav.view) ? { route: nav.view } : { refused: 'page' }
  if (!nav.action) return null
  const allowed = nav.fromApp ? { action: nav.action, actionParams: nav.actionParams } : allowedLinkAction(nav.action, nav.actionParams)
  if (!allowed) return { refused: 'action' }
  const { id, ...others } = allowed.actionParams ?? {}
  const query = new URLSearchParams(others).toString()
  return { route: `action/${allowed.action}${id ? `/${id}` : ''}${query ? `?${query}` : ''}` }
}
