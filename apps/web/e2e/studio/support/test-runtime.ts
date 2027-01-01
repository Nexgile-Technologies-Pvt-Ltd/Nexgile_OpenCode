/**
 * The test Runtime of ours (STU-10) for a browser test: the real program (apps/agent-runtime/src/__tests__/test-runtime-program.ts), connected
 * with an organisation of ours, and marked by the operator's command. The mark holds for every organisation of the stack, so only try.e2e.ts,
 * whose tests run one after the other, may set it. A test beside it that needs an organisation without any Runtime asks for `withoutOurs`.
 */
import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Page } from '@playwright/test'
import { platformScript } from '../../support/admin.ts'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import { startProgram } from './runtime-program.ts'
import { closeStudio, openStudio } from './studio.ts'

const mark = (...change: string[]) => platformScript(['src/admin/cli.ts', 'studio', 'test-runtime', ...change, '--reason', 'e2e', '--operator', 'e2e@example.test'])

/** `request`: of the person who connects it, for an organisation that is made for it. */
export async function startTestRuntime(request: APIRequestContext, name: string): Promise<{ close(): Promise<void> }> {
  const client = platformClient(request)
  const slug = `e2e-ours-${randomUUID().slice(0, 8)}`
  const { org } = await client.call('orgs.create', { body: { name: `E2E ours ${slug}`, slug } })
  const home = { ...org, slug }
  await openStudio(request, home)
  const { runtime, pairing } = await client.call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })

  const program = startProgram('test-runtime-program.ts', [stack.api, pairing.code])
  const close = async () => {
    await mark('--off')
    await program.close()
    await closeStudio(request, home)
    // one person may have ten organisations: the eleventh run on a stack would find no place
    await client.call('orgs.delete', { params: { orgId: org.id }, body: { confirmSlug: slug } })
  }
  try {
    await program.says('ready')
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

/** On this page nothing is lent by us, whatever a test beside this one has marked at this moment. */
export const withoutOurs = (page: Page): Promise<unknown> =>
  page.route(({ pathname }) => /^\/api\/v1\/orgs\/[^/]+\/studio\/runtimes$/.test(pathname), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const answer = await route.fetch()
    return route.fulfill({ response: answer, ...(answer.ok() && { json: { ...(await answer.json()), ours: null } }) })
  })
