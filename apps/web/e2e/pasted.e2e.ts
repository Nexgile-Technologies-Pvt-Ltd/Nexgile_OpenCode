/**
 * What somebody pastes into a field of the app out of an email, a chat, a mail program or a file of settings (#2215): what belongs to it is taken, what came
 * along is left out, and behind dots the page says what that was.
 */
import { copyElsewhere } from './support/clipboard.ts'
import { expect, test } from './support/fixtures.ts'
import { en } from './support/session-checks.ts'
import { asOwner } from './support/workspace.ts'

test('a secret out of a file of settings, with its name and quotation marks', async ({ page, org }) => {
  await page.goto(`/o/${org.slug}/settings/secrets`)
  await page.getByRole('button', { name: en('web.settings.secrets.add'), exact: true }).click()
  const dialog = page.locator('dialog[data-settings-dialog="add-secret"]')
  const name = dialog.getByLabel(en('web.settings.secrets.name'), { exact: true })
  await copyElsewhere(page, '\u{200B}DEPLOY_\u{AD}TOKEN\r\n')
  await name.press('ControlOrMeta+v')
  await expect(name).toHaveValue('DEPLOY_TOKEN')
  const value = dialog.getByLabel(en('web.settings.secrets.value'), { exact: true })
  await copyElsewhere(page, 'DEPLOY_TOKEN="made-up-token-7731"\n')
  await value.press('ControlOrMeta+v')
  await expect(value).toHaveValue('made-up-token-7731')
  await expect(dialog.getByRole('alert').filter({ hasText: 'DEPLOY_TOKEN=' })).toHaveText(en('web.pasteLeft', { what: 'DEPLOY_TOKEN=, "…"' }))
  await dialog.getByRole('button', { name: en('web.settings.secrets.save'), exact: true }).click()
  await expect(dialog).toHaveCount(0)
  const { items } = await asOwner(org, (client) => client.call('secrets.org.list', { params: { orgId: org.id } }))
  expect(items.map((one) => [one.name, one.valueHint])).toEqual([['DEPLOY_TOKEN', '7731']])
})

test('the address of a person as a mail program copies it, to sign in', async ({ browser }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto('/sign-in')
  const email = page.getByRole('textbox', { name: en('web.signIn.email.label') })
  await copyElsewhere(page, 'Fischer, Lena <lena@acme.test>; ')
  await email.press('ControlOrMeta+v')
  await expect(email).toHaveValue('lena@acme.test')
  await context.close()
})
