/** The check of a database on the real program: `bun run test:databases mongodb`. */
import { testRound } from './round.ts'

// it keeps documents, and has neither times of its own nor questions that count
testRound('mongodb', { open: { row_rights: 'not_there', clock: 'not_there', count: 'not_there', question: 'not_there', zone: 'not_there' }, least: 20 })
