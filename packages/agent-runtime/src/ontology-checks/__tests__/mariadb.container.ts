/** Conditions and formulas over rows, and whole questions, on a real MariaDB: `bun run test:databases mariadb`. */
import { askedTests } from './asked-tests.ts'
import { placeOn } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'

meaningTests('mariadb', () => placeOn('mariadb'))
askedTests('mariadb', () => placeOn('mariadb'))
