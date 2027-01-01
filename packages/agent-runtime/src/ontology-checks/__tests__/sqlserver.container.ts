/** Conditions and formulas over rows, whole questions and key rules, on a real SQL Server: `bun run test:databases sqlserver`. */
import { askedTests } from './asked-tests.ts'
import { byNumberTests } from './by-number-tests.ts'
import { farDaysTests } from './far-days-tests.ts'
import { hiddenTests } from './hidden-tests.ts'
import { hiddenOnSqlServer } from './hiding-places.ts'
import { keyRuleTests } from './key-rules-tests.ts'
import { keySqlTests } from './key-sql-tests.ts'
import { placeOnSqlServer } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'
import { storedReaderTests } from './stored-reader-tests.ts'
import { partsTests } from './parts-tests.ts'
import { writtenDaysTests } from './written-days-tests.ts'

meaningTests('sqlserver', placeOnSqlServer)
askedTests('sqlserver', placeOnSqlServer)
byNumberTests('sqlserver', placeOnSqlServer)
farDaysTests('sqlserver', placeOnSqlServer)
keyRuleTests('sqlserver', placeOnSqlServer)
keySqlTests('sqlserver', placeOnSqlServer)
storedReaderTests('sqlserver', placeOnSqlServer)
partsTests('sqlserver', placeOnSqlServer)
writtenDaysTests('sqlserver', placeOnSqlServer)
hiddenTests('sqlserver', hiddenOnSqlServer, { hasMasks: true })
