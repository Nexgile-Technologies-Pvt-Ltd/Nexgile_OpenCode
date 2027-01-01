/**
 * The sign-in ends by itself while somebody writes in Studio (#2215), on the local stack. Most forms of Studio keep their words themselves, for
 * another page and a reload too (unsent.e2e.ts). Here is what none of them keeps: the name of something new, a step, a cell that is being
 * filled. After the sign-in a card says what it was, and puts it back (`shell/kept-typing.ts`).
 *
 * - In a dialog, in a panel and in the grid of a table. Nothing stands on the card that a form has kept itself, or that is in the draft already.
 * - An address that is a key, and words that are secret: the page says before that it does not keep them, and they stand nowhere.
 * - Nobody else who signs in there is shown anything of it, and signing out takes it away.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { allPath } from './support/all-findings.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { agentFile, dialog, openRegistry } from './support/registry.ts'
import { ADMIN } from './support/releases.ts'
import { leaveStudio, openStudio, setGaps, studioPaths } from './support/studio.ts'
import { active, approvers, checked, ROWS, tablesPath } from './support/tables.ts'
import { keep, makeSet, refunds, testsPath } from './support/tests.ts'
import { platformClient } from '../support/platform.ts'

const GROUPS = ['qua', 'lib'] as const
test.beforeEach(async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  consoleGuard.allow(/status of 401/)
  page.setDefaultTimeout(20_000)
  await openStudio(page.request, org)
  for (const group of GROUPS) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of GROUPS) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

const card = (page: Page): Locator => page.locator('[data-kept-typing]')
/** Each field on the card with its words. */
const kept = (page: Page) => card(page).locator('[data-kept-field]').evaluateAll((all) => all.map((one) => [one.getAttribute('data-kept-field'), one.querySelector('[data-kept-words]')!.textContent]))
/** Everything that this tab has kept. */
const inTab = (page: Page): Promise<string> => page.evaluate(() => JSON.stringify(Object.entries(window.sessionStorage)))

/**
 * The sign-in is over, and the page notices it by itself, without a press: somebody comes back to the window. Then the same person signs in again.
 * `press`: a page that asks for nothing then notices it when they press this.
 */
async function signsInAgain(page: Page, email: string, path: string, press?: Locator): Promise<void> {
  await page.context().clearCookies()
  await page.evaluate(() => void window.dispatchEvent(new Event('focus')))
  await press?.click()
  await page.waitForURL((url) => url.pathname === '/sign-in')
  await signInAs(page, email, path, { fresh: true })
}

test('the name of something new, a step and a cell: a card says what it was, and it stands in its field again', async ({ page, org }) => {
  test.setTimeout(150_000)
  const project = await makeProject(page.request, org, 'Refund a customer', [...example('refund'), approvers(ROWS)])

  await test.step('a new project: the words are in the field as soon as the dialog is open', async () => {
    const path = studioPaths.home(org.slug)
    await page.goto(path)
    await page.locator('[data-studio-new]').first().click()
    const title = page.getByRole('dialog').getByLabel(en('studio.projects.title'), { exact: true })
    await title.fill('Invoices')
    await signsInAgain(page, org.owner.email, path)
    await expect(card(page)).toBeVisible()
    expect(await kept(page)).toEqual([[en('studio.projects.title'), 'Invoices']])
    await expectNoSeriousViolations(page)
    await page.locator('[data-studio-new]').first().click()
    await expect(title).toHaveValue('Invoices')
    await expect(card(page)).toHaveCount(0)
    await page.keyboard.press('Escape')
  })

  await test.step('a folder for agents', async () => {
    await openRegistry(page, org)
    await page.locator('[data-new-folder]').click()
    const name = dialog(page, 'registry-folder-name').locator('[data-folder-name]')
    await name.fill('Purchasing')
    await signsInAgain(page, org.owner.email, new URL(page.url()).pathname)
    await expect(card(page)).toContainText('Purchasing')
    await page.locator('[data-new-folder]').click()
    await expect(name).toHaveValue('Purchasing')
    await expect(card(page)).toHaveCount(0)
    await page.keyboard.press('Escape')
  })

  await test.step('a new step of a procedure, in a panel', async () => {
    const path = projectPath(org, project, { workflow: 'refund' })
    await page.goto(path)
    await page.locator('[data-insert="after:invoice"]').click()
    const title = page.locator('[data-new-step-title]')
    await title.fill('Ask the customer')
    await signsInAgain(page, org.owner.email, path)
    await expect(card(page)).toContainText('Ask the customer')
    await page.locator('[data-insert="after:invoice"]').click()
    await card(page).locator('[data-kept-put-back]').click()
    await expect(title).toHaveValue('Ask the customer')
    await expect(card(page)).toHaveCount(0)
  })

  await test.step('a cell of a table, before Enter', async () => {
    const path = tablesPath(org, project, { rule: 'who-approves' })
    await page.goto(path)
    await checked(page)
    await active(page).focus()
    await page.keyboard.type('only what nobody has approved')
    await signsInAgain(page, org.owner.email, path)
    await expect(card(page)).toContainText('only what nobody has approved')
    await card(page).locator('[data-kept-close]').click()
    await expect(card(page)).toHaveCount(0)
  })
})

test('what a form has kept itself is not on the card, a secret address is nowhere, and the page has said so before', async ({ page, org, addMember, browser }) => {
  test.setTimeout(120_000)
  await addMember(org, ADMIN, 'admin')
  await makeProject(page.request, org, 'Help', [agentFile('desk', 'Desk')])

  await test.step('a field of the company keeps its words itself', async () => {
    await openRegistry(page, org)
    await page.locator('[data-add-field]').click()
    const name = dialog(page, 'registry-field').locator('[data-field-name]')
    await name.fill('Region where it works')
    await signsInAgain(page, org.owner.email, new URL(page.url()).pathname)
    await expect(page.locator('[data-studio-registry][data-ready]')).toBeVisible()
    await page.locator('[data-add-field]').click()
    await expect(name).toHaveValue('Region where it works')
    await expect(card(page)).toHaveCount(0)
    await page.keyboard.press('Escape')
  })

  await test.step('the address of a chat is a key', async () => {
    const path = allPath(org, {}, '/messages')
    await page.goto(path)
    await page.locator('[data-chat-add]').click()
    const open = page.getByRole('dialog')
    await expect(open).toContainText(en('studio.findings.chat.addressNotKept'))
    await open.locator('[data-chat-name]').fill('Finance, every day')
    await open.locator('[data-chat-address]').fill('https://chat.example.test/hooks/T0-made-up-key')
    await signsInAgain(page, org.owner.email, path)
    await expect(card(page)).toBeVisible()
    expect(await kept(page)).toEqual([[en('studio.findings.chat.name'), 'Finance, every day']])
    expect(await inTab(page)).not.toContain('made-up-key')
  })

  await test.step('somebody else who signs in in this tab sees nothing of it', async () => {
    const context = await browser.newContext()
    const tab = await context.newPage()
    const path = allPath(org, {}, '/messages')
    await signInAs(tab, org.owner.email, path)
    await tab.locator('[data-chat-add]').click()
    await tab.getByRole('dialog').locator('[data-chat-name]').fill('Words of Olivia')
    await tab.context().clearCookies()
    await tab.evaluate(() => void window.dispatchEvent(new Event('focus')))
    await tab.waitForURL((url) => url.pathname === '/sign-in')
    await signInAs(tab, ADMIN, path, { fresh: true })
    await expect(tab.locator('[data-chat-add]')).toBeVisible()
    await expect(card(tab)).toHaveCount(0)
    await expect(tab.locator('body')).not.toContainText('Words of Olivia')
    await context.close()
  })
})

test('words that are saved already and still stand in their field are on no card, and what is typed after that is', async ({ page, org }) => {
  test.setTimeout(120_000)

  await test.step('a shared text', async () => {
    // with the library it is a skill, and has another page
    await setGaps(page.request, org, 'lib', false)
    const { text } = await platformClient(page.request).call('studio.texts.create', { params: { orgId: org.id }, body: { title: 'Polite letters', description: 'How we write to customers.', body: 'Say thank you first.' } })
    const path = `${studioPaths.home(org.slug)}/texts/${text.id}`
    await page.goto(path)
    const form = page.locator('[data-text-form]')
    const body = form.locator('[data-text-body]')
    await body.fill('Say thank you first, and say what happens next.')
    await form.locator('[data-text-save]').click()
    await expect(form.locator('[data-text-said]')).toContainText('2')
    await expect(body).toHaveValue('Say thank you first, and say what happens next.')
    await signsInAgain(page, org.owner.email, path, page.locator('[data-text-versions] button').last())
    await expect(body).toHaveValue('Say thank you first, and say what happens next.')
    await expect(card(page)).toHaveCount(0)
  })

  await test.step('a share of the cases that is locked', async () => {
    const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
    const set = await makeSet(page.request, org, project)
    await keep(page.request, org, project, set, refunds(4))
    const path = testsPath(org, project, { set: set.id })
    await page.goto(path)
    const share = page.locator('[data-lock-share]')
    await share.fill('50')
    await share.press('Enter')
    await expect(page.getByText('2 more cases are locked. 2 in all.')).toBeVisible()
    await expect(share).toHaveValue('50')
    await signsInAgain(page, org.owner.email, path)
    await expect(share).toHaveValue('20')
    await expect(card(page)).toHaveCount(0)
    await share.fill('70')
    await signsInAgain(page, org.owner.email, path)
    await expect(card(page)).toContainText('70')
  })
})
