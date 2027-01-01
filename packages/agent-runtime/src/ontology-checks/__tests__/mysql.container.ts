/** Conditions and formulas over rows, whole questions and key rules, on a real MySQL: `bun run test:databases mysql`. */
import { askedTests } from './asked-tests.ts'
import { byNumberTests } from './by-number-tests.ts'
import { farDaysTests } from './far-days-tests.ts'
import { keyRuleTests } from './key-rules-tests.ts'
import { keySqlTests } from './key-sql-tests.ts'
import { placeOn } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'
import { partsTests } from './parts-tests.ts'
import { writtenDaysTests } from './written-days-tests.ts'

meaningTests('mysql', () => placeOn('mysql'))
askedTests('mysql', () => placeOn('mysql'))
byNumberTests('mysql', () => placeOn('mysql'))
farDaysTests('mysql', () => placeOn('mysql'))
keyRuleTests('mysql', () => placeOn('mysql'))
keySqlTests('mysql', () => placeOn('mysql'))
partsTests('mysql', () => placeOn('mysql'))
writtenDaysTests('mysql', () => placeOn('mysql'))
