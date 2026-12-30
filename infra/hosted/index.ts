#!/usr/bin/env bun
/**
 * What runs in the machine of a hosted Runtime for real work (RDY-6, docs/agents/hosted-runtime-operators.md): the Runtime with its database (apps/agent-runtime/src/hosted).
 *
 * The image of infra/hosted/Dockerfile has it at the place where the platform starts the program of a runner. In development and in tests the provider `made-up` starts it as a program of the
 * same computer (apps/platform-api/src/studio/hosted/made-up.ts), and reads its port from the first line.
 */
import { runMachine } from '../../apps/agent-runtime/src/hosted/machine.ts'
import { jsonLog } from '../../apps/agent-runtime/src/log.ts'

const told = new AbortController()
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => told.abort())
// whoever started it as a child is gone, however that ended
if (process.env.NEXGILE_HOSTED_ENDS_WITH_INPUT === '1') {
  for (const event of ['end', 'close', 'error']) process.stdin.once(event, () => told.abort())
  process.stdin.resume()
}
process.exit(await runMachine(process.env, jsonLog(), told.signal, (port) => console.log(JSON.stringify({ event: 'hosted_listens', port }))))
