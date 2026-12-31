/** A check that makes its own schema with a second login, which somebody has given for this alone, and takes it away again. */
import type { Around } from '../../connectors/sql/driver.ts'
import type { SqlSettings } from '../../connectors/sql/index.ts'
import { type ProofOptions, Proof } from '../proof.ts'
import type { DatabaseDoor } from './door.ts'
import { databasePlan, newPlace, statementsToDrop, statementsToMake, withSetup } from './index.ts'

export interface Setup {
  /** The same database with a login that may make a schema. */
  settings: SqlSettings
  password: string
  /** The account of the connection, as the database calls it. */
  reader: string | null
  around: Around
}
export function proofWithSetup({ door, setup, close, ...options }: { door: DatabaseDoor; setup: Setup; close?(): void | Promise<void> } & ProofOptions): Proof {
  const { settings, password, reader, around } = setup
  const { system } = settings
  const name = newPlace()
  const run = (statements: readonly string[], signal: AbortSignal) => withSetup(settings, password, around, statements, signal)
  const proof: Proof = new Proof(databasePlan({
    door, place: { name, isMade: true }, ...(close && { close }),
    make: async (signal) => {
      await proof.makes(name)
      await run(statementsToMake({ system, name, reader }), signal)
    },
    takeAway: (one, signal) => run(statementsToDrop({ system, name: one }), signal),
  }), options)
  return proof
}
