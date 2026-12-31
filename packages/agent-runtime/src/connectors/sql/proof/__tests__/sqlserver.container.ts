/** The check of a database on the real program: `bun run test:databases sqlserver`. */
import { testRound } from './round.ts'

testRound('sqlserver', { least: 26 })
