/** A suite for helpers.test.ts: one case of each outcome, and the routes it called. */
import { recordRoutes, suiteCases, waitsFor } from '../../helpers/cases.ts'

const it = suiteCases('demo')

it('passes', async () => {
  recordRoutes('demo', ['GET /api/v1/orgs', 'GET /api/v1/orgs/:orgId', 'GET /api/v1/orgs'])
})

it('waits for a feature', async () => {
  waitsFor('SPC-14', 'search')
})

it('fails', async () => {
  throw new Error('Globex saw Acme\'s workspace\nsecond line')
})
