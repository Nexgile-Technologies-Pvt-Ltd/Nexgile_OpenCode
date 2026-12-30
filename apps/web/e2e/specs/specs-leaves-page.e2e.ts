/**
 * Somebody has typed something and leaves the page by mistake: a link of the menu, Back, Escape in a dialog (the second walk of QAL).
 * The words stand in their fields again when they come back, and a longer form asks before it is left. What was sent, or let go of, does
 * not come back.
 */
import type { Locator, Page } from '@playwright/test'
import { clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { en } from '../support/session-checks.ts'

const key = () => ({ idempotencyKey: crypto.randomUUID() })
const menu = (page: Page, place: string) => page.locator(`[data-project-menu] a[data-place="${place}"]`)
const question = (page: Page) => page.locator('[data-settings-dialog="leave-page"]')
const type = async (page: Page, field: Locator, words: string) => {
  await field.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(words)
}
/** The page looks for the fields of what waits three times a second: nothing has come back after eight looks of ours. */
async function staysEmpty(field: Locator): Promise<void> {
  const seen: string[] = []
  await expect.poll(async () => seen.push(await field.inputValue()), { intervals: [200] }).toBeGreaterThanOrEqual(8)
  expect(new Set(seen)).toEqual(new Set(['']))
}

test('the words of a field are there again after a link and after Back; what was sent, and what somebody else stored, is not written over', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHOP' })
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.workItems.create', { params, body: { title: 'Save the basket' } }, key())
  await client.call('specs.workItems.create', { params, body: { title: 'Print the invoice' } }, key())
  const item = specsPaths.item(team.orgSlug, 'SHOP', 'SHOP-1')
  const comment = page.getByRole('textbox', { name: en('specs.workItems.page.addComment') })
  await openShown(page, team, item, comment)

  await test.step('a link of the menu, and back', async () => {
    await type(page, comment, 'The bank answers')
    await menu(page, 'tests').click()
    await expect(page).toHaveURL(/\/tests$/)
    await expect(question(page)).toHaveCount(0)
    await page.goBack()
    await expect(comment).toHaveValue('The bank answers')
  })

  await test.step('Back away from the page, and a link to it; another item has nothing of it', async () => {
    await comment.press('End')
    await page.keyboard.type(' on Monday.')
    await page.goBack()
    await expect(page).not.toHaveURL(new RegExp(`${item}$`))
    await page.goForward()
    await expect(comment).toHaveValue('The bank answers on Monday.')
    await page.evaluate((to) => { history.pushState({}, '', to); dispatchEvent(new PopStateEvent('popstate', { state: {} })) }, specsPaths.item(team.orgSlug, 'SHOP', 'SHOP-2'))
    await expect(page.locator('#main')).toContainText('Print the invoice')
    await expect(comment).toHaveValue('')
    await page.goBack()
    await expect(comment).toHaveValue('The bank answers on Monday.')
    await page.reload()
    await expect(comment).toHaveValue('The bank answers on Monday.')
  })

  await test.step('it is sent once, and does not come back', async () => {
    await page.getByRole('button', { name: en('specs.workItems.page.postComment'), exact: true }).click()
    await expect(comment).toHaveValue('')
    await menu(page, 'tests').click()
    await expect(page).toHaveURL(/\/tests$/)
    await page.goBack()
    await expect(page.locator('#main')).toContainText('The bank answers on Monday.')
    await staysEmpty(comment)
    await expect(page.locator('#main').getByText('The bank answers on Monday.')).toHaveCount(1)
  })

  await test.step('the name of the project has a Save button, so its page asks; who goes on finds what somebody else stored', async () => {
    const name = page.getByRole('textbox', { name: en('specs.project.form.name'), exact: true })
    await page.goto(specsPaths.settings(team.orgSlug, 'SHOP', 'general'))
    await expect(name).toHaveValue('Shop')
    await type(page, name, 'Shop of the north')
    await menu(page, 'tests').click()
    await question(page).getByRole('button', { name: en('specs.sheet.leave.stay') }).click()
    await expect(name).toHaveValue('Shop of the north')
    expect((await client.call('specs.projects.get', { params })).name).toBe('Shop')
    await client.call('specs.projects.update', { params, body: { name: 'Shop of the south' } })
    await menu(page, 'tests').click()
    await question(page).getByRole('button', { name: en('specs.sheet.leave.go') }).click()
    await expect(page).toHaveURL(/\/tests$/)
    await page.goBack()
    await expect(name).toHaveValue('Shop of the south')
  })
})

test('a new automation asks before it is left, and does not ask once it is stored; a dialog closed with Escape has its words again', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await createProject(team, { name: 'Shop', key: 'SHOP' })
  const base = specsPaths.project(team.orgSlug, 'SHOP')
  const form = page.locator('[data-automation-field="name"]')
  const open = page.locator('#main a[href$="/automations/new"]').first()
  await openShown(page, team, `${base}/automations`, open)
  await open.click()
  await expect(form).toBeVisible()

  await test.step('nothing typed, nothing asked', async () => {
    await menu(page, 'tests').click()
    await expect(page).toHaveURL(/\/tests$/)
    await page.goBack()
    await expect(form).toBeVisible()
  })

  await test.step('a link and Back wait for the answer; who stays has everything', async () => {
    await type(page, form, 'Review on Friday')
    await menu(page, 'tests').click()
    await expect(question(page)).toContainText(en('specs.sheet.leave.about'))
    await page.keyboard.press('Escape')
    await expect(question(page)).toHaveCount(0)
    await expect(form).toHaveValue('Review on Friday')
    await page.goBack()
    await question(page).getByRole('button', { name: en('specs.sheet.leave.stay') }).click()
    await expect(form).toHaveValue('Review on Friday')
    await expect(page).toHaveURL(/\/automations\/new$/)
  })

  await test.step('who goes on lets go of the words', async () => {
    await menu(page, 'tests').click()
    await question(page).getByRole('button', { name: en('specs.sheet.leave.go') }).click()
    await expect(page).toHaveURL(/\/tests$/)
    await page.goBack()
    await expect(form).toBeVisible()
    await staysEmpty(form)
  })

  await test.step('once it is stored nobody is asked, and the next one begins empty', async () => {
    await type(page, form, 'Review on Friday')
    await page.locator('[data-automation-field="actionType"]').selectOption('agent_prompt')
    await type(page, page.locator('[data-automation-field="agentInstructions"]'), 'Say what is new since last Friday.')
    await page.getByRole('button', { name: en('specs.automations.editor.create'), exact: true }).click()
    await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}$/)
    await expect(form).toHaveValue('Review on Friday')
    await menu(page, 'automations').click()
    await open.click()
    await expect(page).toHaveURL(/\/automations\/new$/)
    await staysEmpty(form)
  })

  await test.step('Escape in a dialog, and its Cancel', async () => {
    const add = page.locator('[data-point-add]').first()
    const dialog = page.locator('[data-settings-dialog="add-open-point"]')
    const title = dialog.locator('[data-point-title]')
    await page.goto(`${base}/open-points`)
    await add.click()
    await type(page, title, 'Who may see the basket of a customer?')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await add.click()
    await expect(title).toHaveValue('Who may see the basket of a customer?')
    await dialog.getByRole('button', { name: en('specs.project.cancel') }).click()
    await expect(dialog).toHaveCount(0)
    await add.click()
    await staysEmpty(title)
  })
})
