/** What the connector for databases does on a real MySQL: `bun run test:databases`. */
import { mysqlTests } from './mysql-tests.ts'
import { changesOn, sourceChangesTests } from './source-changes-tests.ts'

mysqlTests('mysql')
sourceChangesTests('MySQL', changesOn('mysql'))
