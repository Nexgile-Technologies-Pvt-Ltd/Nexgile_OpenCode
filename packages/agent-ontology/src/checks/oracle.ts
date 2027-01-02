/** Asks an Oracle database about its rows for the checks. */
import type { SqlConnection } from '../from-sql/connection.ts'
import { oracleSql } from '../from-sql/oracle.ts'
import { plainRows } from './plain.ts'
import type { RowQuestions } from './rows.ts'

/** Oracle has no right to read only some columns of a table. */
export const oracleRows = (connection: SqlConnection): RowQuestions => plainRows(connection, oracleSql, 'oracle', async (table) => new Set(table.columns.map((column) => column.name)))
