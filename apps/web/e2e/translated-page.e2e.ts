/**
 * The web app while the browser translates it (`packages/ui/src/lib/translated-page.ts`; `translator.ts` beside it does to the page what
 * Chrome's translator does). In Settings, API tokens, pressing "Create service token" ended the page: React took away a
 * text that the translator had put another element for. Now an owner makes a token on the translated page, sees it once,
 * finds it in the list and revokes it; every word that came on the way is the translator's.
 */
import { translate } from '@nexgile/ui/translator'
import { expect, test } from './support/fixtures.ts'
import { en } from './support/session-checks.ts'

const said = (words: string) => `«${words}»`

test('a token is made and revoked on a page that the browser translates', async ({ page, org, signInAs }) => {
  // Making a token needs a sign-in within 15 minutes: the run's cached session may be older
  await signInAs(page, 'owner@acme.test', `/o/${org.slug}/settings/api-tokens`, { fresh: true })
  await expect(page.locator('[data-org-tokens-empty="service"]')).toHaveText(en('web.settings.apiTokens.serviceEmpty'))
  await page.evaluate(translate, false)
  await expect(page.locator('[data-org-tokens-empty="service"]')).toHaveText(said(en('web.settings.apiTokens.serviceEmpty')))

  await page.locator('[data-org-tokens-create]').click()
  const create = page.locator('dialog[data-settings-dialog="create-token"]')
  await create.locator('input[type="text"], input:not([type])').first().fill('Deploy')
  await create.locator('[data-create-token-scope="org:read"] input[type="checkbox"]').check()
  await create.getByRole('button', { name: said(en('web.apiTokens.create.submit')), exact: true }).click()

  const reveal = page.locator('dialog[data-settings-dialog="token-reveal"]')
  await expect(reveal.locator('[data-token-reveal-value]')).toHaveValue(/^ngs_/)
  await reveal.getByRole('button', { name: said(en('web.apiTokens.reveal.close')), exact: true }).click()
  await page.locator('dialog[data-settings-dialog="token-reveal-confirm"]').getByRole('button', { name: said(en('web.apiTokens.reveal.done')), exact: true }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  const row = page.locator('[data-org-tokens-panel="service"] tr[data-row-key]')
  await expect(row.locator('[data-org-token-name]')).toHaveText(said('Deploy'))
  await expect(page.locator('[data-org-tokens-empty="service"]')).toHaveCount(0)
  await row.getByRole('button').last().click()
  const revoke = page.locator('dialog[data-settings-dialog="revoke-org-token"]')
  await revoke.getByRole('button', { name: said(en('web.apiTokens.revoke.confirm')), exact: true }).click()
  await expect(revoke).toHaveCount(0)
  await expect(row).toHaveCount(0)
})
