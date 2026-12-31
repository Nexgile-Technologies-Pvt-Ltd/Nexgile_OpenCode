/**
 * A door for threads that start outside the app (DOR-1), for the tests with real workspace containers (apps/web/e2e/thread-from-outside.e2e.ts):
 * it does what a door does, a call of the functions of `src/cowork/threads/service.ts`, and has no sign-in, so it is a program of the tests
 * and never a route. Run it from apps/platform-api with `--env-file=../../infra/.env.local`.
 *
 * It is a second copy of platform-api (its API role, on free ports) beside the one of the stack, whose worker takes the threads to their
 * runners. Each line of its input is `{ "id": 1, "args": ["start", "<json>"] }`; each answer is `{ "id": 1, "code": 0, "out": "<json>" }`, with
 * `{ "refused": { code, status, message, details } }` for what a door is refused.
 */
import { createInterface } from 'node:readline'
import { loadConfig } from '../../src/config.ts'
import { listThreads, readThread, sendMessage, startThread, stopThread, threadStates, type DoorCaller } from '../../src/cowork/threads/service.ts'
import { ApiError } from '../../src/http/errors.ts'
import { createLogger } from '../../src/observability/logger.ts'
import { startPlatform } from '../../src/main.ts'

const env = process.env
const config = loadConfig({
  ...env,
  PLATFORM_ROLE: 'api',
  PLATFORM_PORT: '0',
  PLATFORM_INTERNAL_PORT: '0',
  // a runner that this copy asks for speaks with the copy of the stack
  RUNNER_DOCKER_PLATFORM_URL: env.RUNNER_DOCKER_PLATFORM_URL || `http://host.docker.internal:${env.PLATFORM_INTERNAL_PORT || 8081}`,
})
const platform = await startPlatform(config, createLogger({ env: config.env, version: config.version, level: 'warn', format: 'json' }))

type Asked = { caller: DoorCaller; threadId: string; input: never }
const verbs: Record<string, (asked: Asked) => Promise<unknown>> = {
  start: ({ caller, input }) => startThread(caller, input),
  send: ({ caller, threadId, input }) => sendMessage(caller, threadId, input),
  stop: ({ caller, threadId }) => stopThread(caller, threadId),
  read: ({ caller, threadId }) => readThread(caller, threadId),
  states: ({ caller, threadId }) => threadStates(caller, threadId),
  list: ({ caller, input }) => listThreads(caller, input),
}

async function answer(id: number, [verb, json]: string[]): Promise<void> {
  const said = { id, code: 0, out: '', err: '' }
  try {
    said.out = JSON.stringify(await verbs[verb!]!(JSON.parse(json!) as Asked))
  } catch (error) {
    if (error instanceof ApiError) said.out = JSON.stringify({ refused: { code: error.code, status: error.status, message: error.message, details: error.details } })
    else Object.assign(said, { code: 1, err: String(error instanceof Error ? error.stack : error) })
  }
  process.stdout.write(`${JSON.stringify(said)}\n`)
}

// several at once, as the requests of a door come
const open = new Set<Promise<void>>()
for await (const line of createInterface({ input: process.stdin })) {
  if (line.trim() === '') continue
  const { id, args } = JSON.parse(line) as { id: number; args: string[] }
  const one = answer(id, args).finally(() => open.delete(one))
  open.add(one)
}
await Promise.all(open)
process.exit(await platform.shutdown('SIGTERM'))
