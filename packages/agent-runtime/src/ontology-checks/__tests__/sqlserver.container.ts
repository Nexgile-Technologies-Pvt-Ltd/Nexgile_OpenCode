/** Conditions and formulas over rows, whole questions and key rules, on a real SQL Server: `bun run test:databases sqlserver`. */
import { signsOf } from '@nexgile/agent-ontology/questions'
import { askedTests } from './asked-tests.ts'
import { byNumberTests } from './by-number-tests.ts'
import { farDaysTests } from './far-days-tests.ts'
import { hiddenTests } from './hidden-tests.ts'
import { hiddenOnSqlServer } from './hiding-places.ts'
import { inTheMiddleTests } from './in-the-middle-tests.ts'
import { keptInTests } from './kept-in-tests.ts'
import { keyRuleTests } from './key-rules-tests.ts'
import { keySqlTests } from './key-sql-tests.ts'
import { placeOnSqlServer } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'
import { storedReaderTests } from './stored-reader-tests.ts'
import { partsTests } from './parts-tests.ts'
import { insideTests } from './inside-tests.ts'
import { rateTests } from './rate-tests.ts'
import { writtenDaysTests } from './written-days-tests.ts'
import { workingDaysTests } from './working-days-tests.ts'

meaningTests('sqlserver', placeOnSqlServer)
askedTests('sqlserver', placeOnSqlServer)
byNumberTests('sqlserver', placeOnSqlServer)
farDaysTests('sqlserver', placeOnSqlServer)
keyRuleTests('sqlserver', placeOnSqlServer)
keySqlTests('sqlserver', placeOnSqlServer)
// columns of `varchar` have the alphabet of Windows that goes with their order of letters
keySqlTests('sqlserver', placeOnSqlServer, 500, { name: 'varchar', signs: signsOf('WIN1252')!, types: { text: 'varchar(400)', short: 'varchar(40)', fixed: 'char(20)', long: 'varchar(max)' } })
storedReaderTests('sqlserver', placeOnSqlServer)
partsTests('sqlserver', placeOnSqlServer)
writtenDaysTests('sqlserver', placeOnSqlServer)
keptInTests('sqlserver', placeOnSqlServer)
rateTests('sqlserver', placeOnSqlServer)
insideTests('sqlserver', placeOnSqlServer)
workingDaysTests('sqlserver', placeOnSqlServer)
inTheMiddleTests('sqlserver', placeOnSqlServer)
hiddenTests('sqlserver', hiddenOnSqlServer, { hasMasks: true })
