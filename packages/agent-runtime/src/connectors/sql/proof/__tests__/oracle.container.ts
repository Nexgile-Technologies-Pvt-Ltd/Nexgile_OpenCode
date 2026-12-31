/** The check of a database on the real program: `bun run test:databases oracle`. */
import { testRound } from './round.ts'

testRound('oracle', { least: 26 })
