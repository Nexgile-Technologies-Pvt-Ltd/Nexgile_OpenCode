/**
 * "For people without an account" in the page of an agent (TLK-2, docs/agents/public-agents.md), on the local stack: one switch with everything that
 * belongs to it, what a visitor may have of each tool, the words of the window beside its picture, undo, a second person, the viewer, the other
 * organisation, and the organisation without it. How somebody talks with such an agent is tested in apps/agent-console/e2e/visitors.e2e.ts.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { colleagueSaves, filesOf } from './support/code.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'cht', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'cht', false)
  await leaveStudio(page, org)
})

const HELP = 'agents/help.yaml'
const lamps = example('lamp-help')
/** The same agent before somebody thought of visitors. */
const inside = lamps.map((file) => (file.path === HELP ? { ...file, content: file.content.replace(/^chat:\n(?: .*\n)+/m, '') } : file))
const row = (page: Page) => page.locator('[data-visitors]')
const turned = (page: Page) => row(page).getByRole('switch')
const tool = (page: Page, use: string) => row(page).locator(`[data-visitor-tool="${use}"]`)
const picture = (page: Page) => row(page).locator('[data-visitors-window]')
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const textOf = async (page: Page, org: StudioOrg, project: Parameters<typeof filesOf>[2]) => (await filesOf(page, org, project)).files.get(HELP)!
async function looksRight(page: Page): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await picture(page).scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `at ${width} pixels`)
  }
  await page.setViewportSize(size)
}
async function open(page: Page, org: StudioOrg, files: TextFile[]) {
  const project = await makeProject(page.request, org, 'Help of the shop', files)
  await page.goto(projectPath(org, project, { workflow: 'service', thing: 'agents/help' }))
  await expect(page.locator('[data-thing="agents/help"]')).toBeVisible()
  return project
}

test('one switch makes the agent, a person says what the check cannot know, and one step back takes it away', async ({ page, org }) => {
  const project = await open(page, org, inside)
  const before = await textOf(page, org, project)
  expect(before).not.toContain('chat:')
  await expect(row(page)).toContainText('On a page with a link, in a window on your website, or for agents of others')
  await turned(page).focus()
  await page.keyboard.press('Space')
  await expect(turned(page)).toHaveAttribute('aria-checked', 'true')
  await expect(turned(page)).toBeFocused()
  await expect(row(page)).toContainText('Nobody reaches this agent before an administrator of the area opens it in the Console')
  // an order has the address of its person, and the parcel has none: how somebody proves that one is theirs, a person says
  await expect(tool(page, 'read:get-order')).toHaveAttribute('data-way', 'email')
  await expect(tool(page, 'read:get-parcel')).toHaveAttribute('data-way', 'not_named')
  await expect(tool(page, 'read:get-parcel')).toContainText('does not say that they may have "read:get-parcel"')
  const parcel = tool(page, 'read:get-parcel')
  await parcel.getByLabel('Look for a parcel').selectOption('Only with a number that they know')
  await expect(parcel).toHaveAttribute('data-way', 'number')
  await expect(parcel.getByLabel('The field with the number')).toHaveValue('customerNumber')
  // the number with which somebody asks proves nothing, so it is not offered
  await expect(parcel.getByLabel('The field with the number').locator('option')).toHaveText(['customerNumber', 'place'])
  await expect(parcel).not.toContainText('does not say')
  await parcel.getByLabel('What the window asks for, in English').fill('Number on your invoice')
  await page.keyboard.press('Enter')
  await isSaved(page)
  expect(await textOf(page, org, project)).toContain('asks: { en: Number on your invoice }')
  await expect(row(page).locator('.text-destructive').filter({ hasText: /\S/ })).toHaveCount(0)
  await looksRight(page)

  for (let n = 0; n < 6 && (await turned(page).getAttribute('aria-checked')) === 'true'; n++) await page.locator('[data-undo]').click()
  await expect(turned(page)).toHaveAttribute('aria-checked', 'false')
  await isSaved(page)
  await expect.poll(() => textOf(page, org, project)).toBe(before)
})

test('the picture follows the words and the look, in each language', async ({ page, org }) => {
  const project = await open(page, org, lamps)
  await expect(row(page)).toContainText('4 tools for visitors. The window speaks: English and German')
  await row(page).getByRole('button', { name: 'What visitors see and may have' }).click()
  await expect(picture(page)).toContainText('Hello. I answer questions about lamps, sending and your order.')
  await expect(picture(page).getByRole('listitem')).toHaveCount(4)
  await picture(page).getByRole('button', { name: 'German' }).click()
  await expect(picture(page)).toContainText('Hallo. Ich beantworte Fragen zu Lampen')
  await expect(picture(page).locator('[lang="de"]').getByText('Hilfe im Laden')).toHaveCSS('background-color', 'rgb(15, 58, 102)')

  const long = `<b>${'Größe 🪔 مرحبا '.repeat(6)}</b>`.slice(0, 60)
  await row(page).locator('[data-field="look.color"]').getByRole('textbox').fill('#ffe066')
  await page.keyboard.press('Tab')
  await row(page).locator('[data-field="look.sign"]').getByRole('textbox').fill('Hilfe')
  await page.keyboard.press('Tab')
  await row(page).locator('[data-field="texts.de.name"]').getByRole('textbox').fill(long)
  await page.keyboard.press('Tab')
  // dark letters on a light colour, and what somebody types is text and never markup
  await expect(picture(page).getByText(long)).toHaveCSS('color', 'rgb(0, 0, 0)')
  await expect(picture(page).getByText('Hilfe', { exact: true })).toHaveCSS('background-color', 'rgb(255, 224, 102)')
  await isSaved(page)
  expect(await textOf(page, org, project)).toContain('"#ffe066"')
  await looksRight(page)

  // no colour: the check says so at its place, and the picture stays as it can
  await row(page).locator('[data-field="look.color"]').getByRole('textbox').fill('blue')
  await page.keyboard.press('Tab')
  await expect(row(page)).toContainText('Write a colour as "#" and six digits')
  await expect(picture(page).getByText('Hilfe', { exact: true })).toHaveCSS('background-color', 'rgb(0, 102, 94)')
})

test('a tool that somebody gives the agent later is for no visitor before a person says so, and an action never', async ({ page, org }) => {
  const files = lamps.map((file) => (file.path === HELP ? { ...file, content: file.content.replace('tools: [read:search-help, ', 'tools: [action:open-gate, read:search-help, ').replace('      - { use: read:search-help }\n', '') } : file))
  const project = await open(page, org, files)
  await expect(row(page)).toContainText('No visitor may do that by talking')
  await row(page).getByRole('button', { name: 'What visitors see and may have' }).click()
  await expect(tool(page, 'action:open-gate')).toContainText('No visitor may have this')
  await expect(tool(page, 'action:open-gate').getByRole('combobox')).toHaveCount(0)
  await expect(tool(page, 'read:search-help')).toHaveAttribute('data-way', 'not_named')
  await tool(page, 'read:search-help').getByRole('combobox').selectOption('Everybody may see it')
  await isSaved(page)
  await expect.poll(() => textOf(page, org, project)).toContain('- { use: read:search-help }')
  // two presses at once are one
  await turned(page).dblclick()
  await expect(turned(page)).toHaveAttribute('aria-checked', 'false')
  await isSaved(page)
  // somebody had said more about the talk, so it stays, and the check asks who may have it now
  const text = await textOf(page, org, project)
  expect(text).toContain('history: { last: 8, older: left_out }')
  expect(text).not.toContain('role:visitor')
})

test('a colleague at the same agent is asked, a viewer changes nothing, the other organisation learns nothing, and without the group none is offered', async ({ page, org, addMember, browser, signInAs }) => {
  const project = await open(page, org, lamps)
  await row(page).getByRole('button', { name: 'What visitors see and may have' }).click()
  const own = lamps.find(({ path }) => path === HELP)!
  await colleagueSaves(page, org, project, 1, [{ ...own, content: own.content.replace('color: "#0f3a66"', 'color: "#7a1f1f"') }])
  await page.reload()
  await row(page).getByRole('button', { name: 'What visitors see and may have' }).click()
  await expect(picture(page).getByText('Help for the shop')).toHaveCSS('background-color', 'rgb(122, 31, 31)')

  await addMember(org, 'viewer@acme.test', 'viewer')
  for (const [person, sees] of [['viewer@acme.test', true], ['owner@globex.test', false]] as const) {
    const context = await browser.newContext()
    try {
      const theirs = await context.newPage()
      await signInAs(theirs, person, projectPath(org, project, { workflow: 'service' }))
      if (sees) await expect(theirs.locator('main')).toContainText('Help of the shop')
      else await expect(theirs.locator('main')).not.toContainText('Help of the shop')
      await expect(row(theirs)).toHaveCount(0)
      const answer = await theirs.request.get(`/api/v1/orgs/${org.id}/studio/projects/${project.id}`)
      expect(answer.status()).toBe(sees ? 200 : 404)
    } finally {
      await context.close()
    }
  }

  await setGaps(page.request, org, 'cht', false)
  // what a package has shows in any case, and nobody is offered it for another one
  await page.reload()
  await expect(turned(page)).toHaveAttribute('aria-checked', 'true')
  await open(page, org, inside)
  await expect(page.locator('[data-field="tools"]')).toBeVisible()
  await expect(row(page)).toHaveCount(0)
})
