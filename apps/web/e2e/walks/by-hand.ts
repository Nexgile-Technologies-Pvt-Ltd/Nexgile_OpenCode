/**
 * The administrator of the long walk at the pages themselves (LST-3): each rule is set with clicks, as somebody who has never seen the API sets it. What stands on
 * the pages before is what the walk set there: a role for each person, a budget, a list of addresses that only watches, a set of rules and a rule about messages.
 */
import type { Locator, Page } from '@playwright/test'
import { PLUGIN } from '../../../../infra/tests/doors-and-rules/rules.ts'
import type { RuleId } from '../../../../infra/tests/doors-and-rules/table.ts'
import { expect } from '../support/fixtures.ts'
import { chooseForMember } from '../support/member-row.ts'
import { en } from '../support/session-checks.ts'
import type { Person } from './company.ts'

export interface AtThePages {
  /** The browser of the administrator. */
  page: Page
  slug: string
  who: Person
  /** The workspace of somebody else in which the person works. */
  workspace: string
  /** The name of the role that the walk gave them. */
  role: string
  /** A browser of the person, signed in. */
  theirs(): Promise<Page>
}

async function opens(page: Page, path: string, shown: Locator): Promise<void> {
  // the first visit of a page may come before its switch is heard of
  await expect(async () => {
    await page.goto(path)
    await expect(shown).toBeVisible({ timeout: 10_000 })
  }).toPass({ timeout: 60_000 })
}
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const closed = (page: Page) => expect(page.locator('dialog[open][data-settings-dialog]')).toHaveCount(0)

/** Turns these rights of a role off. What needs one of them goes with it. */
async function without({ page, slug, role }: AtThePages, rights: readonly string[]): Promise<void> {
  const card = page.locator('[data-role-card]')
  const link = page.locator('[data-role-list]').getByRole('link', { name: role })
  await opens(page, `/o/${slug}/settings/roles`, link)
  await link.click()
  await expect(card).toContainText(role)
  for (const right of rights) {
    const toggle = card.locator(`[data-role-right="${right}"]`).getByRole('switch')
    if (await toggle.isChecked()) await toggle.click()
    await expect(toggle).not.toBeChecked()
  }
  await page.locator('[data-role-save]').click()
  // its words, not its place: that is there before, one pixel high, so that a screen reader hears what comes into it
  await expect(page.locator('[data-role-saved]')).toHaveText(/\S/)
}

export const BY_HAND: Readonly<Record<RuleId, (at: AtThePages) => Promise<void>>> = {
  right: (at) => without(at, ['cowork.threads.start', 'cowork.terminal', 'cowork.browser.use']),
  merge: (at) => without(at, ['cowork.merge']),
  async address({ page, slug }) {
    const mode = page.locator('[data-mode="on"]')
    await opens(page, `/o/${slug}/settings/sign-in-data`, mode)
    await mode.click()
    await dialog(page, 'address-mode').getByRole('button', { name: en('web.settings.addresses.onConfirm'), exact: true }).click()
    await closed(page)
  },
  async budget({ page, slug, who }) {
    const row = page.locator('tr[data-budget]', { has: page.getByRole('rowheader', { name: new RegExp(who.name, 'i') }) })
    await opens(page, `/o/${slug}/settings/usage`, row)
    await row.getByRole('button', { name: /change/i }).click()
    await dialog(page, 'budget').locator('[data-budget-amount-field]').fill('10')
    await dialog(page, 'budget').locator('[data-budget-save]').click()
    await expect(row).toHaveAttribute('data-budget-state', 'ended')
  },
  async place({ page, slug, who, workspace }) {
    const row = page.locator('[data-settings-table="workspaces"] [data-row-key]').filter({ hasText: workspace })
    await opens(page, `/o/${slug}/settings/workspaces`, row.first())
    await row.getByRole('button', { name: en('web.settings.workspaces.accessOf', { name: workspace }) }).click()
    const theirs = page.locator(`[data-access-user="${who.userId}"]`)
    await theirs.getByRole('button', { name: en('web.settings.workspaces.remove') }).click()
    await theirs.getByRole('button', { name: en('web.settings.workspaces.remove'), exact: true }).click()
    await expect(theirs).toHaveCount(0)
  },
  async repository({ page, slug }) {
    const card = page.locator('[data-repository-rule]')
    await opens(page, `/o/${slug}/settings/git`, card)
    if ((await card.getAttribute('data-repository-rule')) === 'person') return
    await page.locator('[data-choice="repository-rule:person"]').click()
    await dialog(page, 'repository-rule').getByRole('button', { name: en('web.settings.git.commitNames.takeAway') }).click()
    await closed(page)
    await expect(card).toHaveAttribute('data-repository-rule', 'person')
  },
  async left({ page, slug, who }) {
    const row = page.locator(`[data-settings-table="members"] tr[data-row-key="${who.userId}"]`)
    await opens(page, `/o/${slug}/settings/members`, row)
    await chooseForMember(row, 'remove', row.getByRole('button', { name: en('web.settings.members.remove') }))
    await dialog(page, 'remove-member').getByRole('button', { name: en('web.settings.members.remove') }).click()
    await expect(row).toHaveCount(0)
  },
  async 'sign-in'({ page, slug }) {
    const enforce = page.locator('[data-sso-enforce="on"]')
    await opens(page, `/o/${slug}/settings/sso`, enforce)
    await enforce.click()
    await page.getByRole('dialog').getByRole('button', { name: en('web.sso.enforcement.turnOn') }).click()
    await expect(page.locator('[data-sso-enforcement="on"]')).toBeVisible()
  },
  async set({ page, slug }) {
    const card = page.locator('[data-rule-set]').filter({ hasText: 'Strict' })
    await opens(page, `/o/${slug}/settings/rule-sets`, card)
    await card.locator('[data-rule-set-edit]').click()
    const making = dialog(page, 'rule-set')
    const hosts = making.locator('textarea[data-rule-field="network"]')
    // the sign-in of the ticket desk stays, the shop's own system goes
    await hosts.fill((await hosts.inputValue()).split('\n').slice(0, 1).join('\n'))
    await making.locator('select[data-rule-field="sharing"]').selectOption('nobody')
    await making.locator('[data-rule-set-save]').click()
    await closed(page)
  },
  async message({ page, slug }) {
    const row = page.locator('[data-settings-table="message-rules"] [data-row-key]').filter({ has: page.locator('[data-rule="Kestrel"]') })
    await opens(page, `/o/${slug}/settings/message-rules`, row)
    await row.getByRole('button', { name: en('web.settings.messages.changeOf', { name: 'Kestrel' }) }).click()
    const on = dialog(page, 'message-rule').locator('[data-rule-on]')
    if (!(await on.isChecked())) await on.click()
    await dialog(page, 'message-rule').locator('[data-rule-save]').click()
    await closed(page)
  },
  /** The person signs out of the desk, on their own page. */
  async source({ theirs }) {
    const page = await theirs()
    const source = page.locator('[data-own-source]')
    await opens(page, '/account/connected-apps', source)
    await source.locator('[data-own-sign-in-button]').click()
    await expect(source).toHaveAttribute('data-state', 'none')
  },
  async plugin({ page, slug }) {
    const add = page.locator('[data-plugin-add]')
    await opens(page, `/o/${slug}/settings/plugins`, add)
    await add.click()
    const forbids = page.locator('dialog[open]')
    await forbids.locator('[data-choice="what:forbid"]').check()
    await forbids.locator('[data-plugin-name]').fill(PLUGIN)
    await forbids.locator('[data-plugin-add-submit]').click()
    await expect(page.locator(`[data-plugin="${PLUGIN}"] [data-plugin-standing]`)).toHaveAttribute('data-plugin-standing', 'forbidden')
  },
}
