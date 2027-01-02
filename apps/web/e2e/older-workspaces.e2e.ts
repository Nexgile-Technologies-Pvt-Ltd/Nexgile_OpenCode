/**
 * Workspaces that run an older version of the program (docs/cloud/rule-sets.md): it holds nothing of what came after it, so the pages that show such a rule name
 * them. The workspaces here are rows only; whether a real older program is found out is `rule-sets/__tests__/older.integration.ts`.
 *
 * - sets of rules, roles and the use: the sentence with the names, the way to the workspaces, the mark there; nothing without a role or a budget, and nothing
 *   once the machine said that it holds everything;
 * - "What holds here?" names the rules that do not hold, and does not promise that they will within a minute;
 * - seven of them, with a name that looks like HTML; light and dark, 1440 to 320 pixels, axe.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { budgetsOn } from './support/budgets.ts'
import { expect, test } from './support/fixtures.ts'
import { madeUpWorkspaces, runsAnOlderVersion, saysThatItHoldsAll } from './support/made-up-workspaces.ts'
import { localStack } from './support/notifications.ts'
import { platformClient } from './support/platform.ts'
import { makeRole, rolesOn } from './support/roles.ts'
import { giveSet, makeSet, ruleSetsOn } from './support/rule-sets.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'

test.skip(!localStack(), 'needs the local stack: its scripts set the switches')

const older = (page: Page) => page.locator('[data-older-workspaces]')
const sentence = (names: string) => en('web.settings.olderWorkspaces.says_one', { number: '1', names })

async function open(page: Page, path: string, shown: string): Promise<void> {
  await expect(async () => {
    await page.goto(path)
    await expect(page.locator(shown).first()).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
}

test('the pages with rules name a workspace that runs an older version, and lead to where it is stopped', async ({ page, org }) => {
  test.setTimeout(180_000)
  await ruleSetsOn(org)
  await rolesOn(org)
  await budgetsOn(org)
  const client = platformClient(page.request)
  const [checkout, search] = await madeUpWorkspaces(org, org.owner.userId, ['Checkout', 'Search', 'Payments'])
  await runsAnOlderVersion(checkout!)
  await runsAnOlderVersion(search!)
  await saysThatItHoldsAll(org, search!)
  const set = await makeSet(client, org, { name: 'Strict', rules: { mode: 'ask', threadsAtOnce: 3, size: 'small' } })
  await giveSet(client, org, set.id, [{ kind: 'workspace', id: checkout!.id }])

  const settings = `/o/${org.slug}/settings`
  await open(page, `${settings}/rule-sets`, '[data-rule-sets]')
  await expect(older(page)).toContainText(sentence('Checkout'))
  // "What holds here?": the kinds that do not hold there, and no promise that they will in a minute
  const here = page.locator('[data-rules-here]')
  await here.locator('[data-rule-here-place]').fill('Checkout')
  await here.getByRole('option', { name: 'Checkout' }).first().click()
  const kinds = [en('web.settings.ruleSets.kind.mode'), en('web.settings.ruleSets.kind.threadsAtOnce')]
  await expect(here.locator('[data-rules-not-held]')).toHaveText(en('web.settings.ruleSets.here.tooOld_other', { rules: kinds.join(' and ') }))
  await expect(here.locator('[data-rules-held]')).toHaveCount(0)

  // without an own role and without a budget there is nothing that it does not hold
  await open(page, `${settings}/roles`, '[data-roles]')
  await expect(older(page)).toHaveCount(0)
  await makeRole(client, org, { name: 'Without merging', rights: ['cowork.threads.start'] })
  await open(page, `${settings}/roles`, '[data-roles="1"]')
  await expect(older(page)).toContainText(sentence('Checkout'))
  await open(page, `${settings}/usage`, '[data-budgets]')
  await expect(older(page)).toHaveCount(0)
  await client.call('budgets.create', { params: { orgId: org.id }, body: { scope: 'each_person', period: 'day', amountUsd: 5 } })
  await open(page, `${settings}/usage`, '[data-budgets]')
  await expect(older(page)).toContainText(sentence('Checkout'))

  await older(page).getByRole('link', { name: en('web.settings.olderWorkspaces.open') }).click()
  const row = (name: string) => page.locator('tr', { has: page.locator('[data-workspace-name]', { hasText: name }) })
  await expect(row('Checkout').locator('[data-workspace-older]')).toHaveText(en('web.settings.workspaces.older'))
  await expect(row('Checkout').getByRole('button', { name: en('web.settings.workspaces.stopOf', { name: 'Checkout' }) })).toBeVisible()
  await expect(row('Search').locator('[data-workspace-older]')).toHaveCount(0)
  await expect(row('Payments').locator('[data-workspace-older]')).toHaveCount(0)

  await saysThatItHoldsAll(org, checkout!)
  await open(page, `${settings}/workspaces`, '[data-workspace-name]')
  await expect(page.locator('[data-workspace-older]')).toHaveCount(0)
  await open(page, `${settings}/rule-sets`, '[data-rule-sets]')
  await expect(older(page)).toHaveCount(0)
})

test('seven of them: five by name and how many more; on a wide and a narrow screen, light and dark', async ({ page, org }) => {
  test.setTimeout(180_000)
  await ruleSetsOn(org)
  const names = ['<b>Bold</b>', 'Araç kiralama', 'שלום עולם', 'The workspace of everybody who works on the shop and on its warehouse', 'Checkout', 'Search', 'Payments']
  for (const workspace of await madeUpWorkspaces(org, org.owner.userId, names)) await runsAnOlderVersion(workspace)
  // without a set nothing can be missed, and the page says nothing
  await makeSet(platformClient(page.request), org, { name: 'Strict', rules: { mode: 'ask' } })
  for (const [width, scheme] of [[1440, 'light'], [1440, 'dark'], [320, 'light'], [320, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: scheme })
    for (const [path, shown] of [['rule-sets', '[data-rule-sets]'], ['workspaces', '[data-workspace-older]']] as const) {
      await open(page, `/o/${org.slug}/settings/${path}`, shown)
      if (path === 'rule-sets') {
        await expect(older(page)).toHaveAttribute('data-older-workspaces', '7')
        await expect(older(page)).toContainText('<b>Bold</b>')
        await expect(older(page)).toContainText(en('web.settings.messages.notHeldMore_other', { number: '2' }))
      }
      expect(await sideways(page)).toEqual([])
      await expectNoSeriousViolations(page)
      await page.screenshot({ path: test.info().outputPath(`${path}-${width}-${scheme}.png`), fullPage: true })
    }
  }
})
