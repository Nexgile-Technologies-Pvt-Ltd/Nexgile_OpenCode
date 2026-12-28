/** Conditions and formulas over rows on a real MySQL: `bun run test:databases mysql`. */
import { placeOn } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'

meaningTests('mysql', () => placeOn('mysql'))
