/** Conditions and formulas over rows, and whole questions, on a real MySQL: `bun run test:databases mysql`. */
import { askedTests } from './asked-tests.ts'
import { placeOn } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'

meaningTests('mysql', () => placeOn('mysql'))
askedTests('mysql', () => placeOn('mysql'))
