/** The texts of `format: sql` on a real PostgreSQL. For the other databases: `bun run test:databases`. */
import { afterAll, beforeAll } from 'bun:test'
import { SQL } from 'bun'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { rightSqlTests } from './right-sql.ts'

let database: TestDatabase
let sql: SQL

beforeAll(async () => {
  database = await createTestDatabase({ migrate: false, report: false })
  sql = new SQL(database.url, { max: 1 })
}, 60_000)
afterAll(async () => {
  await sql?.end()
  await database?.drop()
})

rightSqlTests('postgres', () => async (text) => {
  // the whole text is read before the first statement of it runs, and that one ends it
  try {
    await sql.unsafe(`do $only$ begin raise exception using errcode = 'P0168'; end $only$; ${text}`)
  } catch (error) {
    const { errno, message } = error as { errno?: string; message: string }
    return errno === 'P0168' ? null : `${errno} ${message}`
  }
  return 'it ran'
  // PostgreSQL 17
}, { newer: /json_value\(|json_table\(/, later: /ignore nulls/ })
