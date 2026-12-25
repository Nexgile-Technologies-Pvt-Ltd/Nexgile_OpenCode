/**
 * The test Runtime of ours (STU-10) for a browser test: the real program (apps/agent-runtime/src/__tests__/test-runtime-program.ts), connected
 * with an organisation of ours, and marked by the operator's command. The mark holds for every organisation of the stack, so only try.e2e.ts,
 * whose tests run one after the other, may set it.
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { APIRequestContext } from '@playwright/test'
import { platformScript, stackSetting } from '../../support/admin.ts'
import { REPO_ROOT } from '../../support/people.ts'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import { closeStudio, openStudio } from './studio.ts'

const PROGRAM = join(REPO_ROOT, 'apps/agent-runtime/src/__tests__/test-runtime-program.ts')
const mark = (...change: string[]) => platformScript(['src/admin/cli.ts', 'studio', 'test-runtime', ...change, '--reason', 'e2e', '--operator', 'e2e@example.test'])

/** `request`: of the person who connects it, for an organisation that is made for it. */
export async function startTestRuntime(request: APIRequestContext, name: string): Promise<{ close(): Promise<void> }> {
  const client = platformClient(request)
  const slug = `e2e-ours-${randomUUID().slice(0, 8)}`
  const { org } = await client.call('orgs.create', { body: { name: `E2E ours ${slug}`, slug } })
  const home = { ...org, slug }
  await openStudio(request, home)
  const { runtime, pairing } = await client.call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })

  const port = process.env.NEXGILE_DEV_PG_PORT || stackSetting('NEXGILE_DEV_PG_PORT') || '5442'
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^https?_proxy$/i.test(key)))
  const program = spawn(process.env.NEXGILE_E2E_BUN ?? 'bun', [PROGRAM, stack.api, pairing.code], {
    cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, TEST_DATABASE_URL: `postgres://nexgile:nexgile-dev@127.0.0.1:${port}/postgres` },
  })
  let said = ''
  const ended = new Promise<void>((done) => program.on('exit', () => done()))
  const close = async () => {
    await mark('--off')
    if (program.exitCode === null) program.kill('SIGTERM')
    await ended
    await closeStudio(request, home)
  }
  try {
    await new Promise<void>((done, fail) => {
      for (const out of [program.stdout, program.stderr]) {
        out.on('data', (text: Buffer) => {
          said += text.toString()
          if (/^ready$/m.test(said)) done()
        })
      }
      program.on('error', fail)
      program.on('exit', (code) => fail(new Error(`The Runtime ended with ${code}: ${said.slice(-2_000)}`)))
    })
    // it says which areas it has with its first question
    for (;;) {
      const { areas } = await client.call('studio.runtimes.get', { params: { orgId: org.id, runtimeId: runtime.id } })
      if (areas.length > 0) break
      await new Promise((done) => setTimeout(done, 200))
    }
    await mark('--runtime', runtime.id)
  } catch (err) {
    await close()
    throw err
  }
  return { close }
}
