/** Questions that a model asks, on a real PostgreSQL. */
import { askedReadTests, openPostgresAsked } from './asked-read-tests.ts'
import { reachTests } from './reach-tests.ts'

askedReadTests('postgresql', openPostgresAsked, 1_200)
reachTests('postgresql', openPostgresAsked)
