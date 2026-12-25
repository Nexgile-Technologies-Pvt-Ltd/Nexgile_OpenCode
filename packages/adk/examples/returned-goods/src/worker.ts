/**
 * The worker that runs the company's own function beside the Runtime. It asks the Runtime for work and listens nowhere:
 *
 *   NEXGILE_RUNTIME=http://127.0.0.1:4150 NEXGILE_WORKER_KEY_FILE=worker.key bun src/worker.ts
 *
 * `nexgile-agents test` starts it by itself, and gives it a key of its own in NEXGILE_ACCESS_KEY.
 */
import { readFileSync } from 'node:fs'
import { startWorker } from '@nexgile/adk/worker'
import { valueOfReturn } from './value-of-return.ts'

const setting = (name: string): string => {
  const value = process.env[name]
  if (value) return value
  console.error(`Set ${name}.`)
  process.exit(1)
}

const worker = startWorker({
  address: setting('NEXGILE_RUNTIME'),
  key: process.env.NEXGILE_ACCESS_KEY ?? readFileSync(setting('NEXGILE_WORKER_KEY_FILE'), 'utf8').trim(),
  connection: 'return-desk-code',
  functions: [valueOfReturn],
})
await worker.ended
