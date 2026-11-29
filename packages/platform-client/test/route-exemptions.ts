/**
 * Exemptions from the route rules of `src/route-rules.ts`, each with its reason. Add a line only in the pull request
 * that adds the route, and say why the rule does not fit.
 */
import type { RouteRuleExemptions } from '../src/route-rules.ts'

export const ROUTE_EXEMPTIONS: RouteRuleExemptions = {
  /** Routes that are not `scope: 'org'` but take an `orgId` body or query field. */
  orgIdField: {
    // 'me.currentOrg.set': 'PUT /api/v1/me/current-org chooses the current organisation of the signed-in person (PLT-04)',
  },
  /** `/internal/` paths of the internal listener that are neither runner nor operator routes. */
  internalPaths: {
    '/metrics': 'Prometheus scrape on the internal listener, served outside the route table with its bearer token (PLT-01)',
    '/internal/v1/jwks.json': 'public keys of the runner tokens, read by runners on the private network (PLT-09)',
  },
}
