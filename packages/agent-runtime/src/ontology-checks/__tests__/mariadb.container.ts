/** Conditions and formulas over rows, whole questions and key rules, on a real MariaDB: `bun run test:databases mariadb`. */
import { askedTests } from './asked-tests.ts'
import { byNumberTests } from './by-number-tests.ts'
import { farDaysTests } from './far-days-tests.ts'
import { keyRuleTests } from './key-rules-tests.ts'
import { keySqlTests } from './key-sql-tests.ts'
import { placeOn } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'
import { partsTests } from './parts-tests.ts'
import { writtenDaysTests } from './written-days-tests.ts'

meaningTests('mariadb', () => placeOn('mariadb'))
askedTests('mariadb', () => placeOn('mariadb'))
byNumberTests('mariadb', () => placeOn('mariadb'))
farDaysTests('mariadb', () => placeOn('mariadb'))
keyRuleTests('mariadb', () => placeOn('mariadb'), null)
keySqlTests('mariadb', () => placeOn('mariadb'))
partsTests('mariadb', () => placeOn('mariadb'))
writtenDaysTests('mariadb', () => placeOn('mariadb'))
