/** Conditions and formulas over rows, whole questions and key rules, on a real MySQL: `bun run test:databases mysql`. */
import { askedTests } from './asked-tests.ts'
import { keyRuleTests } from './key-rules-tests.ts'
import { placeOn } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'

meaningTests('mysql', () => placeOn('mysql'))
askedTests('mysql', () => placeOn('mysql'))
keyRuleTests('mysql', () => placeOn('mysql'))
