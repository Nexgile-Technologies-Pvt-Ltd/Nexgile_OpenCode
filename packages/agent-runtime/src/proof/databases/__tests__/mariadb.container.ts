/** The check of a database on the real program: `bun run test:databases mariadb`. */
import { testRound } from './round.ts'

// it has no rules for rows, and no type that keeps a zone beside its time
testRound('mariadb', { open: { row_rights: 'not_there', 'zone with its zone': 'not_there' }, least: 25 })
