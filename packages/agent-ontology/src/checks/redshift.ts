/** Asks a Redshift about its rows for the checks. */
import type { SqlConnection } from '../from-sql/connection.ts'
import { redshiftMayRead, redshiftSql } from '../from-sql/redshift.ts'
import { plainRows } from './plain.ts'
import type { RowQuestions } from './rows.ts'

export const redshiftRows = (connection: SqlConnection): RowQuestions => plainRows(connection, redshiftSql, 'redshift', (table) => redshiftMayRead(connection, table))
