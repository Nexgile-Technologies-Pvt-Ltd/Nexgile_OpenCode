/** What the connector for databases does on a real MariaDB: `bun run test:databases`. */
import { mysqlTests } from './mysql-tests.ts'

mysqlTests('mariadb')
