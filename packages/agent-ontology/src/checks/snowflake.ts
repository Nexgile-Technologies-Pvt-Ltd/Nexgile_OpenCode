/** Asks a Snowflake about its rows for the checks. */
import type { SqlConnection } from '../from-sql/connection.ts'
import { snowflakeMayRead, snowflakeSql } from '../from-sql/snowflake.ts'
import { QUESTION_SQL } from '../questions/sql.ts'
import { plainRows } from './plain.ts'
import type { RowQuestions } from './rows.ts'

export const snowflakeRows = (connection: SqlConnection): RowQuestions => plainRows(connection, snowflakeSql, QUESTION_SQL.snowflake, (table) => snowflakeMayRead(connection, table))
