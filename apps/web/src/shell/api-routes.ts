/**
 * The routes of platform-api that the shell calls before any page shows (the session, the flags, the legal documents, a
 * guest's organisations, the steps of a setup handed to somebody). Every page loads them, with their schemas, in the first JavaScript; the client loads all the
 * others at the first call that needs one (`platform.ts`). A route the shell calls that is not here still works: it
 * costs a second request before the page shows, which `__tests__/api-routes.test.ts` keeps from happening unseen.
 */
import { AUTH_ROUTES, FLAGS_ROUTES, GUEST_ROUTES, LEGAL_ROUTES, ME_ROUTES, SETUP_HANDOVER_ROUTES } from '@nexgile/platform-client'

export const SHELL_API_ROUTES = { ...AUTH_ROUTES, ...FLAGS_ROUTES, ...GUEST_ROUTES, ...LEGAL_ROUTES, ...ME_ROUTES, ...SETUP_HANDOVER_ROUTES } as const
