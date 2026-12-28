/** Asks a Databricks about its rows for the checks. */
import type { SqlConnection } from '../from-sql/connection.ts'
import { databricksMayRead, databricksSql } from '../from-sql/databricks.ts'
import { QUESTION_SQL } from '../questions/sql.ts'
import { plainRows } from './plain.ts'
import type { RowQuestions } from './rows.ts'

export const databricksRows = (connection: SqlConnection): RowQuestions => plainRows(connection, databricksSql, QUESTION_SQL.databricks, (table) => databricksMayRead(connection, table))
