/** Conditions and formulas over rows on a real SQL Server: `bun run test:databases sqlserver`. */
import { placeOnSqlServer } from './meanings-servers.ts'
import { meaningTests } from './meanings-tests.ts'

meaningTests('sqlserver', placeOnSqlServer)
