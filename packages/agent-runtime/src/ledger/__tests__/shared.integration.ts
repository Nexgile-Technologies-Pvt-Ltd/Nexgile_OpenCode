/** The tests that every ledger has to pass (`ledgerTests`), on PostgreSQL. */
import { afterAll, beforeAll, describe } from 'bun:test'
import type { RunScope } from '../../contracts/index.ts'
import { putArea } from '../../store/index.ts'
import { addTestRelease, addTestRun } from '../../store/testing/index.ts'
import { type LedgerRig, ledgerTests } from '../../testing/index.ts'
import { type LedgerWorld, ledgerWorld } from './db.ts'

describe('PostgresLedger', () => {
  let world: LedgerWorld
  let areas = 0
  beforeAll(async () => {
    world = await ledgerWorld()
  })
  afterAll(() => world.drop())

  ledgerTests(async () => {
    const clock = { at: Date.now() }
    const newLedger = () => world.newLedger({ now: () => new Date(clock.at) })
    let ledger = newLedger()
    const scope = async (areaId: string, runs: number): Promise<RunScope[]> => {
      await world.t.store.asAdministrator(tx => putArea(tx, { id: areaId, name: areaId, timeZone: 'Europe/Berlin', at: new Date(clock.at) }))
      const releaseId = await addTestRelease(world.t.store, areaId)
      const scopes: RunScope[] = []
      for (let run = 1; run <= runs; run++) scopes.push({ areaId, runId: await addTestRun(world.t.store, areaId, { releaseId, id: `${areaId}-run-${run}` }), caseId: `case-${run}`, releaseDigest: 'a'.repeat(64) })
      return scopes
    }
    const [one, two] = (await scope(`shared-${++areas}`, 2)) as [RunScope, RunScope]
    const [elsewhere] = (await scope(`shared-${areas}-other`, 1)) as [RunScope]
    const rig: LedgerRig = {
      get ledger() {
        return ledger
      },
      scopes: { one, two, elsewhere },
      setTime: time => void (clock.at = Date.parse(time)),
      async restart() {
        ledger = newLedger()
      },
      async close() {},
    }
    return rig
  })
})
