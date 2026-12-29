#!/usr/bin/env bun
/**
 * What runs in the machine of a trial (HST-1, docs/agents/trial-runtime-operators.md): the Runtime with its database (apps/agent-runtime/src/trial), and beside it
 * the made-up systems that its packages use (infra/dev/trial-systems.ts).
 *
 * The image of infra/trial/Dockerfile has it at the place where the platform starts the program of a runner. In development and in tests the provider `made-up`
 * starts it as a program of the same computer (apps/platform-api/src/studio/hosted/made-up.ts), and reads its port from the first line.
 */
import { jsonLog } from '../../apps/agent-runtime/src/log.ts'
import { runMachine } from '../../apps/agent-runtime/src/trial/machine.ts'
import { startSystems } from '../dev/trial-systems.ts'

const told = new AbortController()
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => told.abort())
// whoever started it as a child is gone, however that ended
if (process.env.NEXGILE_TRIAL_ENDS_WITH_INPUT === '1') {
  for (const event of ['end', 'close', 'error']) process.stdin.once(event, () => told.abort())
  process.stdin.resume()
}
const systems = await startSystems()
const code = await runMachine(process.env, systems, jsonLog(), told.signal, (port) => console.log(JSON.stringify({ event: 'trial_listens', port })))
await systems.stop()
process.exit(code)
