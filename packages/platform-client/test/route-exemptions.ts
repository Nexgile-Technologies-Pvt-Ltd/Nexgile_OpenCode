/**
 * Exemptions from the route rules of `src/route-rules.ts`, each with its reason. Add a line only in the pull request
 * that adds the route, and say why the rule does not fit.
 */
import type { RouteRuleExemptions } from '../src/route-rules.ts'

export const ROUTE_EXEMPTIONS: RouteRuleExemptions = {
  /** Routes that are not `scope: 'org'` but take an `orgId` body or query field. */
  orgIdField: {
    'me.currentOrg.set': 'PUT /api/v1/me/current-org chooses the current organisation of the signed-in person (PLT-04)',
    'me.company.join': 'POST /api/v1/me/company/join names the organisation that the signed-in person, not a member yet, was shown and joins',
    'me.notifications.list': "the person's own inbox across their organisations, filtered by one of them (PLT-12)",
    'me.notifications.unreadCount': "the person's own unread count, of all their organisations or one (PLT-12)",
    'me.notifications.read': "marks the person's own notifications read, of all their organisations or one (PLT-12)",
    'me.notificationPreferences.put': "the person's own switches, for one organisation or (orgId null) every one (PLT-12)",
    'me.connectionTries.start': 'the person who runs the product names the organisation, of which they are an Owner or Admin, in which a connection is tried (SWI-2)',
    'me.gitSigning.add': 'the person names the one of their organisations that puts their name on commits, for which they add their own signing key (PRQ-7)',
    'me.gitAccounts.link': 'the person names the one of their organisations that puts their name on commits, for which they link their account at a Git server (PRQ-6)',
    'me.waysBack.send': 'the Owner names the one of their organisations whose own routes refuse them from this address (CTL-4)',
    'me.notificationPreferences.reset': "removes the person's own switches of one organisation, which then follows their setting for every one (WEB-15)",
  },
  /** `/internal/` paths of the internal listener that are neither runner nor operator routes. */
  internalPaths: {
    '/metrics': 'Prometheus scrape on the internal listener, served outside the route table with its bearer token (PLT-01)',
    '/internal/v1/jwks.json': 'public keys of the runner tokens, read by runners on the private network (PLT-09)',
  },
}
