/** Conditions and formulas over rows, and whole questions, on a real Oracle: `bun run test:databases oracle`. */
import { askedTests } from './asked-tests.ts'
import { placeOn } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'

meaningTests('oracle', () => placeOn('oracle'))
askedTests('oracle', () => placeOn('oracle'))
