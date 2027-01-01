/** What the connector for databases does on a real MariaDB: `bun run test:databases`. */
import { mysqlTests } from './mysql-tests.ts'
import { changesOn, sourceChangesTests } from './source-changes-tests.ts'

mysqlTests('mariadb')
sourceChangesTests('MariaDB', changesOn('mariadb'))
