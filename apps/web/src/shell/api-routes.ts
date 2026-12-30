/**
 * The routes of platform-api that the shell calls before any page shows (the session, the flags, the legal documents, a
 * guest's organisations, the steps of a setup handed to somebody). Every page loads them, with their schemas, in the first JavaScript; the client loads all the
 * others at the first call that needs one (`platform.ts`). A route the shell calls that is not here still works: it
 * costs a second request before the page shows, which `__tests__/api-routes.test.ts` keeps from happening unseen.
 *
 * The four of a document's page are asked for while the code of that page is on the way (`read-ahead.ts`): what it is, and
 * the ticket of the live connection that brings its text (`collab-ticket.ts`). The schemas of the first three are in the
 * first JavaScript in any case, since the session names projects and specs; that of the ticket is five fields.
 */
import { AUTH_ROUTES, FLAGS_ROUTES, GUEST_ORGS_ROUTES, LEGAL_ROUTES, ME_ROUTES, SETUP_HANDOVER_ROUTES, SPECS_COLLAB_ROUTES, SPECS_ROUTES } from '@nexgile/platform-client'

const DOCUMENT_PAGE_ROUTES = {
  'specs.projects.getByKey': SPECS_ROUTES['specs.projects.getByKey'],
  'specs.specs.getBySlug': SPECS_ROUTES['specs.specs.getBySlug'],
  'specs.document.get': SPECS_ROUTES['specs.document.get'],
  'specs.collab.ticket': SPECS_COLLAB_ROUTES['specs.collab.ticket'],
} as const

export const SHELL_API_ROUTES = {
  ...AUTH_ROUTES, ...FLAGS_ROUTES, ...GUEST_ORGS_ROUTES, ...LEGAL_ROUTES, ...ME_ROUTES, ...SETUP_HANDOVER_ROUTES, ...DOCUMENT_PAGE_ROUTES,
} as const
