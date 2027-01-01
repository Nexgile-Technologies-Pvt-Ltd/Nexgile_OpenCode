/** Asks a BigQuery about its rows for the checks. */
import { bigqueryMayRead, bigquerySql } from '../from-sql/bigquery.ts'
import type { SqlConnection } from '../from-sql/connection.ts'
import { plainRows } from './plain.ts'
import type { RowQuestions } from './rows.ts'

export const bigqueryRows = (connection: SqlConnection): RowQuestions => plainRows(connection, bigquerySql, 'bigquery', (table) => bigqueryMayRead(connection, table))
