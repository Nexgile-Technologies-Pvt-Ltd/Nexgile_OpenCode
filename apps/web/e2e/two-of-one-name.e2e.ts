/**
 * Two members of one name (#2215): an organisation is not handed over to the wrong one of two, and the lists that name people say which
 * of them it was. Their address is for Owners and Admins, so the role and the day tell them apart, as in Specs.
 */
import type { Browser } from '@playwright/test'
import { budgetsOn, seedSpend } from './support/budgets.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { signInNew } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { localStack } from './support/notifications.ts'
import { en } from './support/session-checks.ts'

const settings = (slug: string, page: string): string => `/o/${slug}/settings/${page}`

/** Somebody new, with a browser of their own. */
async function newcomer(browser: Browser) {
  const context = await browser.newContext()
  const page = await context.newPage()
  const me = await signInNew(page, `anna-${crypto.randomUUID().slice(0, 8)}@example.test`, '/account')
  return { ...me, client: platformClient(page.request), leave: () => context.close() }
}

/** An Admin and an Editor who are called the same. They join first, because a sign-in brings back the name of the sign-in service. */
async function twoAnnas(org: TestOrg, browser: Browser, addMember: (org: TestOrg, email: string, role: 'admin' | 'editor' | 'viewer') => Promise<string>) {
  const [admin, editor] = [await newcomer(browser), await newcomer(browser)]
  await addMember(org, admin.email, 'admin')
  await addMember(org, editor.email, 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  for (const { client } of [admin, editor]) await client.call('me.update', { body: { displayName: 'Anna Berg' } })
  return [admin, editor] as const
}

test('two members called the same: each choice and each list tells them apart, and the organisation goes to the one who was chosen', async ({ page, org, browser, addMember, signInAs }) => {
  const [admin, editor] = await twoAnnas(org, browser, addMember)
  try {

    await signInAs(page, org.owner.email, settings(org.slug, 'general'), { fresh: true })
    const choice = page.getByLabel(en('web.settings.general.transferTo'))
    const annas = choice.getByRole('option', { name: /^Anna Berg/ })
    await expect(annas).toHaveCount(2)
    await expect(annas.filter({ hasText: /^Anna Berg \(Admin, since .+\)$/ })).toHaveCount(1)
    const other = annas.filter({ hasText: /^Anna Berg \(Editor, since .+\)$/ })
    const name = (await other.textContent())!
    await expect(choice.getByRole('option', { name: 'Victor Viewer', exact: true })).toHaveCount(1)
    await choice.selectOption({ label: name })
    await page.getByRole('button', { name: en('web.settings.general.transferAction') }).click()
    const dialog = page.locator('[data-settings-dialog="transfer"]')
    await expect(dialog).toContainText(name)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/two-of-one-name.png` })
    await dialog.getByRole('button', { name: en('web.settings.general.transferAction') }).click()
    await expect(page.getByRole('status').filter({ hasText: en('web.settings.general.transferred', { name }) })).toBeVisible()
    const { items } = await platformClient(page.request).call('orgs.members.list', { params: { orgId: org.id } })
    expect(items.find(({ userId }) => userId === editor.id)?.role).toBe('owner')
    expect(items.find(({ userId }) => userId === admin.id)?.role).toBe('admin')

    // the buttons of the members say whose role they change, and the record who it was
    await page.goto(settings(org.slug, 'members'))
    await expect(page.getByRole('combobox', { name: /Anna Berg \(Admin, since .+\)/ })).toHaveCount(1)
    await page.goto(settings(org.slug, 'audit'))
    await expect(page.getByRole('cell', { name: /^Anna Berg \(Owner, since .+\)$/ }).first()).toBeVisible()

    // and whose token it is, before somebody revokes the one of the other
    for (const { client, id } of [admin, editor]) await client.call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: `Of ${id}`, scopes: ['org:read'], expiresInDays: 1 } })
    await page.goto(settings(org.slug, 'api-tokens'))
    await page.getByRole('tab').nth(1).click()
    const owners = page.locator('[data-org-token-owner]')
    await expect(owners.filter({ hasText: /^Anna Berg \(Admin, since .+\)$/ })).toHaveCount(1)
    await expect(owners.filter({ hasText: /^Anna Berg \(Owner, since .+\)$/ })).toHaveCount(1)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/two-of-one-name-tokens.png` })
  } finally {
    await editor.client.call('orgs.transfer', { params: { orgId: org.id }, body: { toUserId: org.owner.userId } }).catch(() => null)
    await admin.leave()
    await editor.leave()
  }
})

test('one of two members called the same asks for more money: whoever gives it sees which of them asks, and whose limit it is', async ({ page, org, browser, addMember, signInAs }) => {
  test.skip(!localStack(), 'needs the local stack: its scripts set the switch and make up what people spent')
  const [admin, editor] = await twoAnnas(org, browser, addMember)
  try {
    await budgetsOn(org)
    await signInAs(page, org.owner.email, settings(org.slug, 'general'), { fresh: true })
    const params = { orgId: org.id }
    const owners = platformClient(page.request)
    await owners.call('budgets.create', { params, body: { scope: 'each_person', work: 'all', period: 'month', warnPercent: 80, amountUsd: 10 } })
    await owners.call('budgets.create', { params, body: { scope: 'person', userId: editor.id, work: 'all', period: 'month', warnPercent: 80, amountUsd: 12 } })
    await seedSpend(org, [{ userId: editor.id, usd: 12.5 }])
    await editor.client.call('budgets.ask', { params, body: { scope: 'person', work: 'all', period: 'month', amountUsd: 30, untilDay: new Date().toISOString().slice(0, 10), reason: 'The release goes out today.' } })

    // her name stands there once, and the page says all the same which of the two it is
    await page.goto(settings(org.slug, 'usage'))
    const request = page.locator('[data-budget-request]')
    await expect(request).toContainText(/Anna Berg \(Editor, since .+\)/)
    await expect(page.getByText(/Anna Berg \(Editor, since .+\)/)).not.toHaveCount(1)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/two-of-one-name-budget.png` })
    await request.locator('[data-ask-answer="yes"]').click()
    await expect(page.locator('[data-ask-answer]')).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(/Anna Berg(?! \()/)
  } finally {
    await admin.leave()
    await editor.leave()
  }
})
