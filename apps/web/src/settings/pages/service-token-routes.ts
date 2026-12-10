/**
 * Whether WEB-18's API tokens page can be offered: it is registered only while platform-client's `ROUTES` has PLT-14's
 * three organisation token routes, so it could land before PLT-14 (as WEB-15's personal tab does). Kept apart from
 * the page's rules, so `pages/index.ts` (in the shell's first load) imports nothing else for it.
 */
import { ROUTES } from '@nexgile/platform-client'

/** PLT-14's organisation token routes. */
export const SERVICE_TOKEN_ROUTES = ['orgs.apiTokens.list', 'orgs.apiTokens.create', 'orgs.apiTokens.revoke'] as const

/** Whether the route table has every route the page calls. */
export function serviceTokensAvailable(routes: object = ROUTES): boolean {
  return SERVICE_TOKEN_ROUTES.every(id => Object.hasOwn(routes, id))
}
