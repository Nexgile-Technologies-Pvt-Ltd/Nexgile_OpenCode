/** Conditions and formulas over rows, whole questions and key rules, on a real MySQL: `bun run test:databases mysql`. */
import { signsOf } from '@nexgile/agent-ontology/questions'
import { askedTests } from './asked-tests.ts'
import { byNumberTests } from './by-number-tests.ts'
import { farDaysTests } from './far-days-tests.ts'
import { inTheMiddleTests } from './in-the-middle-tests.ts'
import { keptInTests } from './kept-in-tests.ts'
import { keyRuleTests } from './key-rules-tests.ts'
import { keySqlTests } from './key-sql-tests.ts'
import { placeOn } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'
import { partsTests } from './parts-tests.ts'
import { insideTests } from './inside-tests.ts'
import { rateTests } from './rate-tests.ts'
import { writtenDaysTests } from './written-days-tests.ts'
import { workingDaysTests } from './working-days-tests.ts'

/** As tables are that were made before everything was kept in UTF-8. What is called latin1 there is the alphabet of Windows. */
const IN_LATIN = { name: 'latin1', signs: signsOf('WIN1252')!, types: { text: 'varchar(400) character set latin1', short: 'varchar(40) character set latin1', fixed: 'char(12) character set latin1', long: 'longtext character set latin1' } }

meaningTests('mysql', () => placeOn('mysql'))
askedTests('mysql', () => placeOn('mysql'))
byNumberTests('mysql', () => placeOn('mysql'))
farDaysTests('mysql', () => placeOn('mysql'))
keyRuleTests('mysql', () => placeOn('mysql'))
keySqlTests('mysql', () => placeOn('mysql'))
keySqlTests('mysql', () => placeOn('mysql'), 500, IN_LATIN)
partsTests('mysql', () => placeOn('mysql'))
writtenDaysTests('mysql', () => placeOn('mysql'))
keptInTests('mysql', () => placeOn('mysql'))
rateTests('mysql', () => placeOn('mysql'))
insideTests('mysql', () => placeOn('mysql'))
workingDaysTests('mysql', () => placeOn('mysql'))
inTheMiddleTests('mysql', () => placeOn('mysql'))
