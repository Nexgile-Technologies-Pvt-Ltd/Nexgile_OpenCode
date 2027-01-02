/** Conditions and formulas over rows, whole questions and key rules, on a real Oracle: `bun run test:databases oracle`. */
import { askedTests } from './asked-tests.ts'
import { byNumberTests } from './by-number-tests.ts'
import { farDaysTests } from './far-days-tests.ts'
import { hiddenTests } from './hidden-tests.ts'
import { hiddenOnOracle } from './hiding-places.ts'
import { keptInTests } from './kept-in-tests.ts'
import { keyRuleTests } from './key-rules-tests.ts'
import { keySqlTests } from './key-sql-tests.ts'
import { placeOn } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'
import { noNumberTests } from './no-number-tests.ts'
import { partsTests } from './parts-tests.ts'
import { rateTests } from './rate-tests.ts'
import { writtenDaysTests } from './written-days-tests.ts'

meaningTests('oracle', () => placeOn('oracle'))
askedTests('oracle', () => placeOn('oracle'))
byNumberTests('oracle', () => placeOn('oracle'))
farDaysTests('oracle', () => placeOn('oracle'))
noNumberTests('oracle', () => placeOn('oracle'))
keyRuleTests('oracle', () => placeOn('oracle'), null)
keySqlTests('oracle', () => placeOn('oracle'))
partsTests('oracle', () => placeOn('oracle'))
writtenDaysTests('oracle', () => placeOn('oracle'))
keptInTests('oracle', () => placeOn('oracle'))
rateTests('oracle', () => placeOn('oracle'))
hiddenTests('oracle', hiddenOnOracle, { hasMasks: true })
