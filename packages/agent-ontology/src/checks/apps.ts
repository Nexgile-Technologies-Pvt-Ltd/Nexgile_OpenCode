/** Asks the systems that are no database about their records for the checks (ACR-8): like those with documents, and a number and the keys in SQL, which our program works out there. */
import type { SqlConnection } from '../from-sql/connection.ts'
import type { AppEngine } from '../from-sql/describe.ts'
import { appsWhyOf } from '../from-sql/apps.ts'
import { QUESTION_SQL } from '../questions/sql.ts'
import { commonKeyQuestions } from './common-keys.ts'
import { documentRows } from './documents.ts'
import { numberFrom, type RowQuestions } from './rows.ts'

export const appRows = (engine: AppEngine) => (connection: SqlConnection): RowQuestions => ({ ...documentRows(connection, appsWhyOf), number: numberFrom(connection, QUESTION_SQL[engine], appsWhyOf), keys: commonKeyQuestions(connection, engine) })
