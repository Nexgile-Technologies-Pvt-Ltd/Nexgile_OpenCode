/** The check of a database on a PostgreSQL, and on the made-up copies of the warehouses that run only in the cloud. */
import { testRound } from './round.ts'

/** A warehouse gets no person with a read (`person_setting`), so its rules for rows can ask for nobody. */
const open = { row_rights: 'not_there' }

testRound('postgresql', { least: 30 })
testRound('snowflake', { open, least: 20 })
testRound('databricks', { open, least: 20 })
testRound('bigquery', { open, least: 20 })
testRound('redshift', { open, least: 20 })
// it keeps documents, and has neither times of its own nor questions that count
testRound('dynamodb', { open: { ...open, clock: 'not_there', count: 'not_there', question: 'not_there', zone: 'not_there' }, least: 15 })
