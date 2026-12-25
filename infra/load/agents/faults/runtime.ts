/**
 * One Runtime of the run with faults (GTW-8): the real program, with a clock that runs faster, and without one of its protections when the run
 * says so. `runtime.ts --settings <file>`, like `main.ts run`.
 */
import { startProgram } from '../../../../apps/agent-runtime/src/program.ts'
import { readSettings } from '../../../../apps/agent-runtime/src/settings.ts'
import { parseContentPolicy } from '../../../../packages/agent-runtime/src/content-checks/index.ts'
import { CONTENT_PLACES } from '../../../../packages/agent-runtime/src/contracts/index.ts'
import { Systems } from '../../../../packages/agent-runtime/src/gateway/systems.ts'
import { fastClock, type FastClockOptions } from './clock.ts'
import { PROTECTIONS, type Protection, takeAway } from './protections.ts'

const { BENCH_CLOCK, BENCH_OFF } = process.env
const time = JSON.parse(BENCH_CLOCK!) as FastClockOptions
if (BENCH_OFF !== undefined) {
  if (!(BENCH_OFF in PROTECTIONS)) throw new Error(`There is no protection ${BENCH_OFF}.`)
  takeAway(BENCH_OFF as Protection)
}

// How long a call may take is counted by the machine and not by the clock. It has to end before the time that the ledger gives it.
const systems = Systems.prototype as unknown as { call(way: string, asking: unknown, tool: unknown, call: { timeoutMs: number }): Promise<unknown> }
const { call } = systems
systems.call = function (way, asking, tool, asked) {
  return call.call(this, way, asking, tool, { ...asked, timeoutMs: asked.timeoutMs / time.speed })
}

const told = new AbortController()
const signals = process as unknown as { once(event: 'SIGTERM', listener: () => void): void }
signals.once('SIGTERM', () => told.abort())
const settings = readSettings(process.argv[3]!, process.env)
if (BENCH_OFF === ('hiding' satisfies Protection)) {
  const content = parseContentPolicy({ places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, { iban: 'let_through' }])) })
  settings.areas = settings.areas.map((area) => ({ ...area, content }))
}
const program = await startProgram(settings, { clock: fastClock(time), signal: told.signal, env: process.env, stopMs: 5_000 })
if (!told.signal.aborted) await new Promise((resolve) => told.signal.addEventListener('abort', resolve, { once: true }))
await program.stop()
process.exit(0)
