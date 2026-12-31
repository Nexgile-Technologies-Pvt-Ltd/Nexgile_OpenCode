/**
 * What the browser tests of the web app do again and again beside the page, from one start (apps/web/e2e/support/admin.ts): the switches
 * of a team (`admin flags set`), and the text and the lock of a document before anyone opened it (scripts/spec-texts.ts). A start costs
 * two to five seconds of a processor and a test does several of these, so a third of the machine went into starts. Run it from
 * apps/platform-api with `--env-file=../../infra/.env.local`.
 *
 * Each line of its input is `{ "id": 1, "args": ["flag", "studio.enabled", "--allow-org", "acme-dev", …] }` or
 * `{ "id": 2, "args": ["seed", "--org", …] }`, and each line of its output is the answer: `{ "id": 1, "code": 0, "out": "…", "err": "…" }`.
 * One after the other. A switch is changed by the CLI's own `runAdmin`, so with its checks, its audit entry and its codes. It can do
 * nothing else, and ends with its input.
 */
import { createInterface } from 'node:readline'
import { runAdmin } from '../src/admin/cli.ts'
import { isTextCommand, TextArgumentsError, textsJob, withDatabase } from './spec-texts.ts'

interface Said {
  code: number
  out: string
  err: string
}

async function flag(args: readonly string[]): Promise<Said> {
  const out: string[] = []
  const err: string[] = []
  const code = await runAdmin(['flags', 'set', ...args], process.env, { io: { out: (said) => out.push(said), err: (said) => err.push(said) } })
  return { code, out: out.join('\n'), err: err.join('\n') }
}

async function answer([command, ...args]: readonly string[]): Promise<Said> {
  try {
    if (command === 'flag') return await flag(args)
    if (isTextCommand(command)) return { code: 0, out: await withDatabase(textsJob(command, args)), err: '' }
    return { code: 2, out: '', err: `unknown command ${String(command).slice(0, 40)}` }
  } catch (error) {
    return { code: error instanceof TextArgumentsError ? 2 : 1, out: '', err: error instanceof Error ? error.message : String(error) }
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  if (line.trim() === '') continue
  const { id, args } = JSON.parse(line) as { id: number; args: string[] }
  process.stdout.write(`${JSON.stringify({ id, ...(await answer(args)) })}\n`)
}
