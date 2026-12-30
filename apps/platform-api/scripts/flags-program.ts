/**
 * `admin flags set` again and again from one start, for the browser tests of the web app (apps/web/e2e/support/admin.ts).
 * A start of the admin CLI costs more than two seconds of a processor and a test sets several flags, so a third of the
 * machine went into starts. Run it from apps/platform-api with `--env-file=../../infra/.env.local`.
 *
 * Each line of its input is `{ "id": 1, "args": ["studio.enabled", "--allow-org", "acme-dev", …] }`, and each line of its
 * output is the answer: `{ "id": 1, "code": 0, "out": "…", "err": "…" }`. One change after the other, each by the CLI's
 * own `runAdmin`, so with its checks, its audit entry and its codes. It can do nothing else, and ends with its input.
 */
import { createInterface } from 'node:readline'
import { runAdmin } from '../src/admin/cli.ts'

for await (const line of createInterface({ input: process.stdin })) {
  if (line.trim() === '') continue
  const { id, args } = JSON.parse(line) as { id: number; args: string[] }
  const out: string[] = []
  const err: string[] = []
  let code: number
  try {
    code = await runAdmin(['flags', 'set', ...args], process.env, { io: { out: (said) => out.push(said), err: (said) => err.push(said) } })
  } catch (error) {
    code = 1
    err.push(String(error))
  }
  process.stdout.write(`${JSON.stringify({ id, code, out: out.join('\n'), err: err.join('\n') })}\n`)
}
