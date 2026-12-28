/** Conditions and formulas over rows, and whole questions, on a real SQL Server: `bun run test:databases sqlserver`. */
import { askedTests } from './asked-tests.ts'
import { placeOnSqlServer } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'

meaningTests('sqlserver', placeOnSqlServer)
askedTests('sqlserver', placeOnSqlServer)
