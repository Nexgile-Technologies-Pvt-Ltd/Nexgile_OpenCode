import type { RunScope } from '../contracts/index.ts'
import type { LedgerRig, MakeLedger } from './ledger-tests.ts'
import { ManualClock } from './manual-clock.ts'
import { MemoryLedger } from './memory-ledger.ts'

const scope = (areaId: string, runId: string, caseId: string): RunScope => ({ areaId, runId, caseId, releaseDigest: 'a'.repeat(64) })

/** Puts a memory ledger, or one that is broken on purpose, under the tests of the ledgers. */
export const memoryLedgerRig =
  (MadeUp: typeof MemoryLedger = MemoryLedger): MakeLedger =>
  async () => {
    const clock = new ManualClock()
    let ledger = new MadeUp(clock)
    const rig: LedgerRig = {
      get ledger() {
        return ledger
      },
      scopes: { one: scope('finance', 'run-1', 'case-1'), two: scope('finance', 'run-2', 'case-2'), elsewhere: scope('sales', 'run-3', 'case-1') },
      setTime: time => void clock.jump(time),
      async restart() {
        ledger = new MadeUp(clock, ledger.store)
      },
      async close() {},
    }
    return rig
  }
