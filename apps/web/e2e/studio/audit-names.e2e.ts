/**
 * END-5: who changed that (docs/agents/audit-overview.md, "Who changed that?"). What an event of the audit log is about stands there by its name, also when it is deleted or
 * called otherwise by now, and the log is found by that name: on the page Settings, Audit log, on the local stack.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, test, type AddMember, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'

const [EDITOR, ADMIN] = ['editor@acme.test', 'admin@acme.test']

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'org', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'org', false)
  await leaveStudio(page, org)
})

const rows = (page: Page) => page.locator('[data-settings-table="audit"] tbody tr')
const row = (page: Page, action: string) => rows(page).filter({ has: page.locator('[data-audit-action]', { hasText: new RegExp(`^${action.replaceAll('.', String.raw`\.`)}$`) }) }).first()
const thing = (page: Page) => page.getByRole('combobox', { name: en('web.settings.audit.filters.thing') })
const actions = (page: Page) => page.locator('[data-settings-table="audit"] [data-audit-action]').allTextContents()
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

/** The editor writes a skill and deletes it; the admin makes a group and gives it another name. */
async function work(org: TestOrg, addMember: AddMember): Promise<{ skill: string; group: string }> {
  await addMember(org, EDITOR, 'editor')
  await addMember(org, ADMIN, 'admin')
  const [eddie, adam] = [await signedInRequestContext(EDITOR), await signedInRequestContext(ADMIN)]
  try {
    const [editor, admin] = [platformClient(eddie.request), platformClient(adam.request)]
    const params = { orgId: org.id }
    const { text } = await editor.call('studio.texts.create', { params, body: { title: 'Refund letters', description: 'How a letter about a refund is written', body: '# Refund letters\n' } } as never)
    await editor.call('studio.texts.delete', { params: { ...params, textId: text.id } })
    const { group } = await admin.call('studio.groups.create', { params, body: { name: 'Refund team' } })
    await admin.call('studio.groups.update', { params: { ...params, groupId: group.id }, body: { name: 'Refund crew' } })
    return { skill: text.id, group: group.id }
  } finally {
    await eddie.request.dispose()
    await adam.request.dispose()
  }
}

test('who deleted the skill "Refund letters"? By its name, with the keyboard, and then everything that happened to it', async ({ page, org, addMember }) => {
  const { skill, group } = await work(org, addMember)
  await page.goto(`/o/${org.slug}/settings/audit`)
  const deleted = row(page, 'studio.text.deleted')
  await expect(deleted.locator('[data-audit-named]').last()).toHaveText('Refund letters')
  await expect(deleted.locator('[data-audit-named-since]').last()).toHaveText('Skill, deleted')
  await expect(deleted.locator('[data-audit-actor]')).toHaveText('Eddie Editor')
  await expect(deleted.locator('[data-audit-means]')).toHaveText(/^[A-Z].*\.$/)

  // the name is typed, and what was called so is proposed: the skill that is gone, and the group by its name of before
  const asked = page.waitForResponse(answer => /\/audit-events\/things\?q=Refund/.test(answer.url()))
  await thing(page).pressSequentially('Refund', { delay: 20 })
  expect((await asked).status()).toBe(200)
  const proposed = page.getByRole('listbox', { name: en('web.settings.audit.filters.thing') }).getByRole('option')
  await expect(proposed).toHaveCount(2)
  await expect(proposed.filter({ hasText: 'Refund letters' })).toContainText('deleted')
  await expect(proposed.filter({ hasText: 'Refund crew' })).toContainText('Group')
  await shot(page, 'proposed')
  await expectNoSeriousViolations(page)
  await thing(page).fill('Refund le')
  await expect(proposed).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(thing(page)).toHaveValue('Refund letters')
  await expect(page.locator('[data-audit-target-id]')).toHaveValue(skill)
  await page.locator('[data-audit-apply]').click()
  await expect.poll(async () => new Set(await actions(page))).toEqual(new Set(['studio.text.written', 'studio.text.deleted']))

  // the details: what it means, what it was, with its number
  await row(page, 'studio.text.deleted').locator('[data-audit-details]').click()
  const details = page.getByRole('dialog')
  await expect(details.locator('[data-audit-detail-target]')).toContainText('Refund letters')
  await expect(details.locator('[data-audit-detail-target]')).toContainText(`studio_text:${skill}`)
  await shot(page, 'details')
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')

  // the group by the name that it had before, and its whole story from one of its lines
  await thing(page).fill('Refund team')
  await expect(proposed).toHaveCount(1)
  await expect(proposed).toContainText('now called “Refund crew”')
  await proposed.click()
  await page.locator('[data-audit-apply]').click()
  await expect.poll(async () => new Set(await actions(page))).toEqual(new Set(['studio.group.created', 'studio.group.changed']))
  await expect(row(page, 'studio.group.changed').locator('[data-audit-named]').last()).toHaveText('Refund team')
  await page.locator('[data-audit-reset]').click()
  await expect(thing(page)).toHaveValue('')
  await expect(row(page, 'studio.text.deleted')).toBeVisible()
  await row(page, 'studio.group.created').locator('[data-audit-details]').click()
  await page.locator('[data-audit-show-all]').click()
  await expect.poll(async () => new Set(await actions(page))).toEqual(new Set(['studio.group.created', 'studio.group.changed']))
  await expect(page.locator('[data-audit-target-id]')).toHaveValue(group)
  await expect(thing(page)).toHaveValue('Refund crew')
  await shot(page, 'everything')

  // and nothing is called this
  await thing(page).fill('Nobody is called this')
  await expect(page.getByText(en('web.settings.audit.filters.noThing'))).toBeVisible()
})

test('a telephone shows the name in each line, in both themes', async ({ page, org, addMember }) => {
  await work(org, addMember)
  await page.goto(`/o/${org.slug}/settings/audit`)
  for (const [width, height] of [[390, 844], [320, 640]] as const) {
    await page.setViewportSize({ width, height })
    await expect(row(page, 'studio.text.deleted')).toContainText('Refund letters')
    await expectNoSidewaysScroll(page, `the audit log at ${width} px`)
  }
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoSeriousViolations(page)
  await row(page, 'studio.text.deleted').scrollIntoViewIfNeeded()
  await shot(page, 'telephone')
})
