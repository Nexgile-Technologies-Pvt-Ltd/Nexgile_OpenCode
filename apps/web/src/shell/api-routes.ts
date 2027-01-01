/**
 * The routes of platform-api that the shell calls before any page shows (the session, the flags, the legal documents, a
 * guest's organisations, the steps of a setup handed to somebody). Every page loads them, with their schemas, in the first JavaScript; the client loads all the
 * others at the first call that needs one (`platform.ts`). A route the shell calls that is not here still works: it
 * costs a second request before the page shows, which `__tests__/api-routes.test.ts` keeps from happening unseen.
 *
 * The four of a document's page are asked for while the code of that page is on the way (`read-ahead.ts`): what it is, and
 * the ticket of the live connection that brings its text (`collab-ticket.ts`). The first three have a file of their own in
 * platform-client (`schemas/specs-opening.ts`), so that the other schemas of projects and specs stay out of the first JavaScript.
 */
import { AUTH_ROUTES, FLAGS_ROUTES, GUEST_ORGS_ROUTES, LEGAL_ROUTES, ME_ROUTES, SETUP_HANDOVER_ROUTES, SPECS_COLLAB_ROUTES, SPECS_OPENING_ROUTES } from '@nexgile/platform-client'

const DOCUMENT_PAGE_ROUTES = {
  ...SPECS_OPENING_ROUTES,
  'specs.collab.ticket': SPECS_COLLAB_ROUTES['specs.collab.ticket'],
} as const

export const SHELL_API_ROUTES = {
  ...AUTH_ROUTES, ...FLAGS_ROUTES, ...GUEST_ORGS_ROUTES, ...LEGAL_ROUTES, ...ME_ROUTES, ...SETUP_HANDOVER_ROUTES, ...DOCUMENT_PAGE_ROUTES,
} as const
