/** One whole check of a database, and what it may not work out there. */
import { expect, test } from 'bun:test'
import type { SystemName } from '../../settings.ts'
import { type DatabaseToProve, doorOfDatabase, openDatabaseToProve } from '../../../../proof/__tests__/to-prove/databases.ts'
import type { ProofReport, StepResult } from '../../../../proof/results.ts'
import { proofWithSetup } from '../with-setup.ts'

export async function prove(database: DatabaseToProve, more: Partial<Parameters<typeof proofWithSetup>[0]> = {}): Promise<ProofReport> {
  const { door, close } = doorOfDatabase(database)
  return proofWithSetup({ door, close, setup: database.setup, ...more }).run()
}
export const openOnes = (results: readonly StepResult[]): Record<string, string> => Object.fromEntries(results.filter(({ state }) => state !== 'works').map(({ step, about, state, why }) => [about === null ? step : `${step} ${about}`, why ?? state]))

/** `open`: what this database does not have. Everything else has to work. */
export const testRound = (system: SystemName, { open = {}, least }: { open?: Record<string, string>; least: number }): void => {
  test(`${system}: everything is as it should be, and nothing is left`, async () => {
    const database = await openDatabaseToProve(system)
    try {
      const report = await prove(database)
      expect(report.results.filter(({ state }) => state === 'differs' || state === 'refused')).toEqual([])
      expect(openOnes(report.results)).toEqual(open)
      expect(report).toMatchObject({ kind: 'database', system, isWhole: true, isStopped: false, made: 1, takenAway: 1, left: [] })
      expect(report.results.filter(({ state }) => state === 'works').length).toBeGreaterThanOrEqual(least)
      // two services of a cloud have no version
      expect(report.version).toEqual(system === 'bigquery' || system === 'dynamodb' ? null : expect.stringMatching(/^\d+(\.\d+)+$/))
      // five minutes are the most that a person waits for it
      expect(report.ms).toBeLessThan(300_000)
    } finally {
      await database.close()
    }
  }, 400_000)
}
