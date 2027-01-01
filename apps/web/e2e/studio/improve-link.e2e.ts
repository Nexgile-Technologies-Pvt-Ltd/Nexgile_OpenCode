/**
 * From the low marks of a round of judging to the improvement of the agent (EVA-4, docs/agents/improve.md) on the local stack, behind `studio.gaps.qua`, with a
 * made-up Runtime. The page of the Console that has this link is in apps/agent-console/e2e/judge-chosen-runs.e2e.ts, and who finds which project in
 * apps/platform-api/src/studio/tries/__tests__/try-place.integration.ts.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { answers, ImproveRuntime, improvePath, isShown } from './support/improve.ts'
import { example, makeProject } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'qua', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'qua', false)
  await leaveStudio(page, org)
})

const link = (runtime: string, name: string) => `/improve-agent?${new URLSearchParams({ runtime, package: name }).toString()}`
const nameOf = (files: ReturnType<typeof answers>): string => /^name: (.+)$/m.exec(files.find(({ path }) => path === 'agent-package.yaml')!.content)![1]!
async function refused(page: Page, to: string): Promise<void> {
  await page.goto(to)
  await expect(page.getByRole('heading', { level: 1, name: en('studio.improve.link.cannotOpen') })).toBeFocused()
  await expect(page.locator('body')).not.toContainText('Answers from your help texts')
}

test('the link opens what goes wrong most in the project that has the package, and Back leads out of Studio', async ({ page, org }) => {
  test.slow()
  // another package of the same organisation
  await makeProject(page.request, org, 'Post room', example('helpdesk').map((file) => (file.path === 'agent-package.yaml' ? { ...file, content: file.content.replace(/^name: .+$/m, 'name: post-room') } : file)))
  const project = await makeProject(page.request, org, 'Answers from your help texts', answers())
  const runtime = await ImproveRuntime.connect(page.request, org)
  await page.goto('/unsubscribe')
  await page.goto(link(runtime.id, nameOf(answers())))
  await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search).toBe(improvePath(org, project))
  await isShown(page)
  // nothing begins by itself
  await expect(page.locator('[data-first-look]')).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/unsubscribe$/)
})

test('somebody of another organisation, a link that is not whole, and the switch off: one sentence that says nothing of it', async ({ page, org, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/40[04] \((Not Found|Bad Request)\)/)
  const files = answers()
  await makeProject(page.request, org, 'Answers from your help texts', files)
  const runtime = await ImproveRuntime.connect(page.request, org)
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'owner@globex.test')
    await refused(theirs, link(runtime.id, nameOf(files)))
    for (const colorScheme of ['dark', 'light'] as const) {
      await theirs.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(theirs)
    }
    for (const width of [390, 320]) {
      await theirs.setViewportSize({ width, height: 800 })
      await expectNoSidewaysScroll(theirs, `the refusal at ${width} px`)
    }
  } finally {
    await context.close()
  }
  for (const [id, name] of [['plant', nameOf(files)], [runtime.id, ''], [runtime.id, 'never-was-there'], [runtime.id, '<b>']] as const) await refused(page, link(id, name))
  await setGaps(page.request, org, 'qua', false)
  await refused(page, link(runtime.id, nameOf(files)))
})
