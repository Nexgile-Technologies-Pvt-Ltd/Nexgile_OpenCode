/**
 * QAL: somebody who works alone, in their personal space (ADR 0014). Nobody else is there, so the pages offer nothing
 * that needs a second person, and what is left goes through with one person. The project is the big one of
 * `support/big-project.ts`, made by that person.
 */
import type { Page } from '@playwright/test'
import { buildBigProject } from './support/big-project.ts'
import { hasTool, pressTool, tool } from './support/own-bar.ts'
import { expect, HAS_NEW_SCREENS, openShown, personalTeam, specsPaths, test } from './support/specs-fixtures.ts'

test.skip(!HAS_NEW_SCREENS, 'the pages of the new screens')

const dialog = (page: Page) => page.getByRole('dialog')

test('in a personal space nothing asks for a second person, and one person gets through', async ({ page, browser, consoleGuard, signInNew }) => {
  test.setTimeout(420_000)
  const team = await personalTeam(page, consoleGuard, signInNew, `alone-${test.info().workerIndex}-${Date.now().toString(36)}@example.test`)
  const shop = await buildBigProject(browser, async () => team, { isPersonal: true })
  const base = specsPaths.project(team.orgSlug, shop.project.key)
  const settings = (tab: string) => `${base}/settings/${tab}`

  await test.step('the settings ask for nobody else', async () => {
    await openShown(page, team, settings('general'), page.locator('[data-general-settings]'))
    await expect(page.locator('[data-general-settings]').getByRole('radio')).toHaveCount(0)
    await page.getByLabel('Description').fill('The basket and the checkout, by one person.')
    await page.locator('[data-save-project]').click()
    await expect(page.getByText('The project was saved.').or(page.locator('[data-general-settings] [aria-live="polite"]').filter({ hasText: /\w/ })).first()).toBeVisible()

    await openShown(page, team, settings('members'), page.locator('[data-members-settings]'))
    await expect(page.locator('[data-member-role="owner"]')).toHaveText('Owner')
    await expect(page.locator('[data-members-settings]').getByRole('button')).toHaveCount(0)

    const contacts = page.locator('[data-security-contacts]')
    await openShown(page, team, settings('security-contacts'), contacts)
    await expect(contacts.getByRole('listitem')).toHaveCount(1)
    await expect(contacts.locator('input, button')).toHaveCount(0)

    const requests = page.locator('[data-request-settings="edit"]')
    await openShown(page, team, settings('requests'), requests)
    await expect(requests.getByRole('combobox')).toHaveCount(0)
    await requests.locator('[data-request-setting="allowed"]').check()
    await requests.locator('[data-request-settings-save]').click()
    await expect(requests).toContainText('The settings are saved.')

    await openShown(page, team, settings('approvals'), page.locator('[data-approvals-settings]'))
    await page.locator('[data-approval-template-new]').click()
    await expect(dialog(page).locator('[data-policy-block]').first()).toBeVisible()
    await expect(dialog(page).locator('[data-policy-person], [data-policy-required], [data-policy-use-steps]')).toHaveCount(0)
    await dialog(page).locator('[data-approval-template-name]').fill('Nothing open')
    await dialog(page).locator('[data-policy-block="comments"]').check()
    await dialog(page).locator('[data-approval-template-save]').click()
    await expect(page.locator('[data-approval-templates]')).toContainText('Nothing open')
  })

  await test.step('a document is approved by its one person', async () => {
    const [spec] = shop.specs.filter((one) => one.slug === 'pay-by-invoice')
    await openShown(page, team, specsPaths.spec(team.orgSlug, shop.project.key, spec!.slug, 'requirements'), page.locator('.ProseMirror').first())
    for (const second of ['[data-document-action="shares.share"]', '[data-step-action="requestReview"]', '[data-step-action="sendBack"]']) expect(await hasTool(page, second), second).toBe(false)
    await pressTool(page, '[data-approval-policy-open]')
    await expect(dialog(page).locator('[data-policy-block]').first()).toBeVisible()
    await expect(dialog(page).locator('[data-policy-person], [data-policy-required], [data-policy-use-steps], [data-policy-scope]')).toHaveCount(0)
    await dialog(page).getByRole('button', { name: 'Cancel' }).click()
    await pressTool(page, '[data-step-action="approve"]')
    await dialog(page).getByRole('button', { name: 'Approve' }).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(await tool(page, '[data-step-action="reopen"]')).toBeVisible()
  })

  await test.step('stories go to an agent, and nobody is asked who is not there', async () => {
    const builders = page.locator('[data-builder]')
    await openShown(page, team, specsPaths.spec(team.orgSlug, shop.project.key, shop.specs[0]!.slug, 'plan'), builders.first())
    expect(await builders.evaluateAll((all) => all.map((one) => one.getAttribute('data-builder')))).toEqual(['cloud', 'computer', 'agent'])
    await openShown(page, team, `${base}/topics`, page.locator('[data-topic-action]').first())
    await expect(page.locator('[data-topic-action="people"]')).toHaveCount(0)
    await openShown(page, team, `${base}/open-points/1`, page.locator('[data-point-actions]'))
    await expect(page.locator('[data-point-action="people"]')).toHaveCount(0)
  })

  await test.step('a new change says who sees it', async () => {
    await openShown(page, team, `${specsPaths.home(team.orgSlug)}/start?project=${shop.project.key}`, page.locator('[data-spec-start-step]'))
    await expect(page.locator('[data-spec-start-step]')).toHaveText('Only you see it.')
  })
})
