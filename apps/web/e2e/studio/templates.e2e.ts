/**
 * A new project from a template (TMS-2) on the local stack:
 *
 * - The dialog offers an empty project and five ways to let agents work, each with when to take it and when not. With the keyboard alone, with
 *   axe in both themes, on a phone and at 320 px.
 * - Each template becomes a project without a finding, called as the person said, and its history says where it is from.
 * - The answer is lost: a second press gives the same project. Another choice after that is another project.
 */
import type { Locator, Page } from '@playwright/test'
import { TEMPLATES } from '@nexgile/agent-spec/templates'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { ALL_ON, leaveStudio, expectNoSidewaysScroll, openStudio, studioPaths } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const radio = (dialog: Locator, name: string) => dialog.getByRole('radio', { name, exact: true })
const steps = (page: Page) => page.locator('[data-step]').evaluateAll(cards => cards.map(card => card.getAttribute('data-step')!))
async function openDialog(page: Page, slug: string): Promise<Locator> {
  await page.goto(studioPaths.home(slug))
  await page.locator('[data-studio-new]').click()
  const dialog = page.getByRole('dialog', { name: en('studio.projects.new') })
  await expect(dialog.getByLabel(en('studio.projects.title'))).toBeFocused()
  return dialog
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('with the keyboard: what each template is, when to take it, and a whole process under the name of the project', async ({ page, org }) => {
  const dialog = await openDialog(page, org.slug)
  // with every part on, a file of another program can be the beginning, too
  await expect(dialog.getByRole('radio')).toHaveCount(TEMPLATES.length + 1 + Number(ALL_ON))
  await expect(radio(dialog, en('studio.templates.empty.title'))).toBeChecked()
  for (const { title, description, when, whenNot } of TEMPLATES) await expect(radio(dialog, title)).toHaveAccessibleDescription(`${description} Take it when: ${when} Not when: ${whenNot}`)
  await expectAccessible(page)
  await shot(page, 'dialog')

  await page.keyboard.type('Check: new bank details #1')
  // The part that scrolls, and then the choice, where the arrows go from one to the next
  await expect(async () => {
    await page.keyboard.press('Tab')
    await expect(radio(dialog, en('studio.templates.empty.title'))).toBeFocused({ timeout: 100 })
  }).toPass()
  if (ALL_ON) await page.keyboard.press('ArrowDown')
  for (const { title } of TEMPLATES.slice(0, 4)) {
    await page.keyboard.press('ArrowDown')
    await expect(radio(dialog, title)).toBeChecked()
    await expect(radio(dialog, title)).toBeInViewport()
  }
  await shot(page, 'chosen')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/studio\/projects\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Check: new bank details #1', exact: true })).toBeFocused()
  await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
  expect((await steps(page)).length).toBeGreaterThan(3)
  await expect(page.locator('[data-package-findings]')).toHaveCount(0)
  await shot(page, 'project')

  // Where it is from, in its history, and its name in the package
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())![1]!
  const params = { orgId: org.id, projectId }
  const client = platformClient(page.request)
  const { versions } = await client.call('studio.versions.list', { params })
  expect(versions.map(({ version, message, madeBy }) => ({ version, message, madeBy }))).toEqual([{ version: 1, message: 'From the template “Maker and reviewer”', madeBy: 'person' }])
  const { files } = await client.call('studio.versions.package', { params: { ...params, version: 1 } })
  const manifest = files.find(({ path }) => path === 'agent-package.yaml')!.content
  expect(manifest).toContain('\nname: check-new-bank-details-1\n')
  expect(manifest).toContain('\ntitle: "Check: new bank details #1"\n')
})

test('each of them becomes a project without a finding, on a phone too', async ({ page, org }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  for (const { id, title } of TEMPLATES) {
    const dialog = await openDialog(page, org.slug)
    await dialog.getByLabel(en('studio.projects.title')).fill(`Mine: ${title}`)
    await dialog.getByText(title, { exact: true }).click()
    await expect(radio(dialog, title)).toBeChecked()
    if (id === 'handover') {
      await expectNoSidewaysScroll(page, 'the dialog at 320 px')
      expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
      await expectAccessible(page)
      await shot(page, 'phone')
    }
    await dialog.getByRole('button', { name: en('studio.projects.make') }).click()
    await expect(page.getByRole('heading', { level: 1, name: `Mine: ${title}`, exact: true })).toBeVisible()
    await expect(page.locator('[data-workflow-canvas]')).toBeVisible()
    await expect(page.locator('[data-package-findings]')).toHaveCount(0)
  }
  await page.goto(studioPaths.home(org.slug))
  await expect(page.locator('[data-studio-projects] a')).toHaveText(TEMPLATES.map(({ title }) => `Mine: ${title}`).reverse())
})

test('a lost answer: the second press gives the same project, and another choice is another project', async ({ page, org, consoleGuard }) => {
  const dialog = await openDialog(page, org.slug)
  const make = dialog.getByRole('button', { name: en('studio.projects.make') })
  await dialog.getByLabel(en('studio.projects.title')).fill('Once')
  await radio(dialog, 'Handover').check()
  consoleGuard.allow(/Failed to load resource/)
  // It is made, and nobody hears of it, also when the page asks again by itself
  const address = `**/api/v1/orgs/${org.id}/studio/projects`
  let asked = 0
  await page.route(address, async (route) => {
    asked += 1
    await route.fetch()
    await route.abort()
  })
  await make.click()
  await expect(dialog.getByText(en('cloud.common.offline'))).toBeInViewport()
  await expect(radio(dialog, 'Handover')).toBeChecked()
  const before = asked
  await make.click()
  await expect(make).toBeDisabled()
  await expect(make).toBeEnabled()
  expect(asked).toBeGreaterThan(before)
  await page.unroute(address)
  const projects = async () => (await platformClient(page.request).call('studio.projects.list', { params: { orgId: org.id } })).projects.map(({ title, files }) => ({ title, files }))
  expect(await projects()).toEqual([{ title: 'Once', files: expect.any(Number) }])
  // Nothing: another beginning, so another project
  await radio(dialog, en('studio.templates.empty.title')).check()
  await make.click()
  await expect(page).toHaveURL(new RegExp(`^${stack.web}/o/${org.slug}/studio/projects/`))
  await expect(page.getByRole('heading', { level: 2, name: en('studio.canvas.noWorkflowTitle') })).toBeVisible()
  expect(await projects()).toEqual([{ title: 'Once', files: 0 }, { title: 'Once', files: expect.any(Number) }])
})
