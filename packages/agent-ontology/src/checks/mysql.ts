/** Asks a MySQL or a MariaDB about its rows for the checks. */
import type { SqlConnection } from '../from-sql/connection.ts'
import { mysqlMayRead, mysqlSql } from '../from-sql/mysql.ts'
import { QUESTION_SQL } from '../questions/sql.ts'
import { plainRows } from './plain.ts'
import type { RowQuestions } from './rows.ts'

export const mysqlRows = (connection: SqlConnection): RowQuestions => plainRows(connection, mysqlSql, QUESTION_SQL.mysql, (table) => mysqlMayRead(connection, table))
