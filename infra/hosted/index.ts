#!/usr/bin/env bun
/**
 * What runs in the machine of a hosted Runtime for real work (RDY-6, docs/agents/hosted-runtime-operators.md): the Runtime with its database (apps/agent-runtime/src/hosted).
 *
 * The image of infra/hosted/Dockerfile has it at the place where the platform starts the program of a runner. In development and in tests the provider `made-up` starts it as a program of the
 * same computer (apps/platform-api/src/studio/hosted/made-up.ts), and reads its port from the first line.
 *
 * What it prints leaves the machine, so it prints nothing but the lines of `hostedLog` (RDY-8): also a program that breaks says where and not why, because the words of an error can hold what somebody wrote.
 */
import { join } from 'node:path'
import { hostedLog } from '../../apps/agent-runtime/src/hosted/logs.ts'
import { hostedFolder, runMachine } from '../../apps/agent-runtime/src/hosted/machine.ts'
import { errorWords } from '../../apps/agent-runtime/src/log.ts'

const log = hostedLog({ folder: join(hostedFolder(process.env), 'logs') })
for (const event of ['uncaughtException', 'unhandledRejection'] as const) {
  process.on(event, (err: unknown) => {
    log.error('hosted_broke', errorWords(err))
    process.exit(1)
  })
}
const told = new AbortController()
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => told.abort())
// whoever started it as a child is gone, however that ended
if (process.env.NEXGILE_HOSTED_ENDS_WITH_INPUT === '1') {
  for (const event of ['end', 'close', 'error']) process.stdin.once(event, () => told.abort())
  process.stdin.resume()
}
process.exit(await runMachine(process.env, log, told.signal, (port) => log.info('hosted_listens', { port })))
