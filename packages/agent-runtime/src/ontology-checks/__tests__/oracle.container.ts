/** Conditions and formulas over rows on a real Oracle: `bun run test:databases oracle`. */
import { placeOn } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'

meaningTests('oracle', () => placeOn('oracle'))
