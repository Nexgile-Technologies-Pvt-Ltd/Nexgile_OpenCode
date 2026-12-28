/** Conditions and formulas over rows on a real MariaDB: `bun run test:databases mariadb`. */
import { placeOn } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'

meaningTests('mariadb', () => placeOn('mariadb'))
