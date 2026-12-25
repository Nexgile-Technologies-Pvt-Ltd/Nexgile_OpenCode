import type { EngineRig, MakeEngine } from './engine-tests.ts'
import { ManualClock } from './manual-clock.ts'
import { MemoryEngine } from './memory-engine.ts'

/** Puts a memory engine, or one that is broken on purpose, under the tests of the engines. */
export const memoryRig =
  (Engine: typeof MemoryEngine = MemoryEngine, patienceMs?: number): MakeEngine =>
  async programs => {
    const clock = new ManualClock()
    let engine = new Engine({ clock })
    for (const [name, run] of Object.entries(programs)) engine.register(name, run)
    const rig: EngineRig = {
      get engine() {
        return engine
      },
      clock,
      tick: 1000,
      patienceMs,
      pass: ms => clock.advance(ms),
      async crash(whileDown) {
        engine.stop()
        await whileDown?.()
        engine = engine.restart()
      },
      async close() {
        engine.stop()
      },
    }
    return rig
  }
