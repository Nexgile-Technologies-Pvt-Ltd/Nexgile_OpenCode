/**
 * #2522: who changed that, over Specs (docs/cloud/audit-log.md, "What an entry is about"). On the page Settings, Audit log, a spec, a ticket and a test case stand by their name,
 * also when they are deleted or called otherwise by now, a comment by the document that it belongs to, and the log is found by these names. Who reads the log and has no role
 * in a private project reads its numbers.
 *
 * Every kind of thing, and every route that changes something: apps/platform-api/src/specs/__tests__/every-change.integration.ts.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { expectNoSidewaysScroll } from '../studio/support/studio.ts'
import { systemSql } from './support/chat-turns.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, test, type SpecsTeam } from './support/specs-fixtures.ts'

const [EDITOR, AUDITOR] = ['editor@acme.test', 'viewer@acme.test']

const LIST = '[data-settings-table="audit"]'
const row = (page: Page, action: string) => page.locator(`${LIST} tbody tr`).filter({ has: page.locator('[data-audit-action]', { hasText: new RegExp(`^${action.replaceAll('.', String.raw`\.`)}$`) }) }).first()
const named = (page: Page, action: string) => row(page, action).locator('[data-audit-named]').last()
const since = (page: Page, action: string) => row(page, action).locator('[data-audit-named-since]').last()
const thing = (page: Page) => page.getByRole('combobox', { name: en('web.settings.audit.filters.thing') })
const proposed = (page: Page) => page.getByRole('listbox', { name: en('web.settings.audit.filters.thing') }).getByRole('option')
/** `at`: what the picture begins with. */
const shot = async (page: Page, name: string, at?: string): Promise<void> => {
  if (!process.env.SHOTS) return
  if (at) await page.locator(at).first().evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
}

/** In a private project, the editor writes a spec, comments on it and gives it another name; they write a ticket and a test case, and the owner deletes the test case. */
async function work(team: SpecsTeam): Promise<void> {
  await systemSql([`update memberships set auditor = true where org_id = '${team.orgId}' and user_id = '${team.people[AUDITOR]!.userId}'`])
  const project = await createProject(team, { name: 'Web shop', key: 'SHOP', visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const editor = team.people[EDITOR]!
  const spec = await createSpec(team, project.id, { name: 'Pay by card', type: 'feature', flow: 'requirements-first' } as never, { as: editor })
  const [owner, eddie] = [clientOf(team), clientOf(team, editor)]
  const org = { orgId: team.orgId }
  const document = spec.documents.find((one) => one.kind === 'requirements')!
  await eddie.call('specs.comments.createThread', { params: { ...org, documentId: document.id }, body: { anchor: { type: 'document' }, body: 'Vouchers too?' } } as never)
  await eddie.call('specs.specs.update', { params: { ...org, specId: spec.id }, body: { title: 'Pay by card or voucher' } })
  await eddie.call('specs.workItems.create', { params: { ...org, projectId: project.id }, body: { title: 'Print the receipt' } } as never)
  const { testCase } = await eddie.call('specs.testCases.create', { params: { ...org, projectId: project.id }, body: { title: 'A card is refused', steps: [{ action: 'Pay', expected: 'A reason is shown' }] } } as never)
  await owner.call('specs.testCases.delete', { params: { ...org, caseId: testCase.id } } as never)
}
const team = { members: [{ email: EDITOR, orgRole: 'editor' }, { email: AUDITOR, orgRole: 'viewer' }] } as const

test('what somebody did in Specs stands in the log by its name, and is found by it, also by the name of before', async ({ browser, specsTeam }) => {
  const s = await specsTeam(browser, [...team.members])
  await work(s)
  const { page } = s.owner
  await page.goto(`/o/${s.orgSlug}/settings/audit`)
  await expect(named(page, 'specs.test_case.deleted')).toHaveText('TC-1 A card is refused')
  await expect(since(page, 'specs.test_case.deleted')).toHaveText('Test case, deleted, in “Web shop”')
  await expect(named(page, 'specs.work_item.created')).toHaveText('SHOP-1 Print the receipt')
  // the entry of the new name has the old one
  await expect(named(page, 'specs.spec.updated')).toHaveText('Pay by card')
  await expect(since(page, 'specs.spec.updated')).toHaveText('Spec, now called “Pay by card or voucher”, in “Web shop”')
  // a comment has no name, and says where it is
  await expect(since(page, 'specs.comment.thread_created')).toHaveText('in “Pay by card or voucher: Requirements”')
  await expect(row(page, 'specs.work_item.created').locator('[data-audit-actor]')).toHaveText('Eddie Editor')
  await shot(page, 'desk-light', LIST)
  await expectNoSeriousViolations(page)

  await thing(page).pressSequentially('card', { delay: 20 })
  await expect(proposed(page).filter({ hasText: 'Pay by card or voucher' }).first()).toBeVisible()
  await expect(proposed(page).filter({ hasText: 'TC-1 A card is refused' })).toContainText('deleted')
  await shot(page, 'proposed')
  await thing(page).fill('SHOP-1')
  await expect(proposed(page)).toHaveCount(1)
  await page.keyboard.press('Enter')
  await page.locator('[data-audit-apply]').click()
  await expect.poll(async () => new Set(await page.locator(`${LIST} [data-audit-action]`).allTextContents())).toEqual(new Set(['specs.work_item.created']))
  await row(page, 'specs.work_item.created').locator('[data-audit-details]').click()
  await expect(page.getByRole('dialog').locator('[data-audit-detail-target]')).toContainText('SHOP-1 Print the receipt')
  await shot(page, 'details')
  await expectNoSeriousViolations(page)
})

test('who reads the log and has no role in the private project reads no name of it, and finds none', async ({ browser, specsTeam }) => {
  const s = await specsTeam(browser, [...team.members])
  await work(s)
  const { page } = s.people[AUDITOR]!
  await page.goto(`/o/${s.orgSlug}/settings/audit`)
  await expect(row(page, 'specs.test_case.deleted').locator('[data-audit-target-number]')).toBeVisible()
  await expect(page.locator(LIST)).not.toContainText(/Pay by card|A card is refused|Print the receipt|Web shop/)
  await thing(page).fill('card')
  await expect(page.getByText(en('web.settings.audit.filters.noThing'))).toBeVisible()
  await shot(page, 'auditor', LIST)
})

test('on a telephone each line has the name and the place, in both themes', async ({ browser, specsTeam }) => {
  const s = await specsTeam(browser, [...team.members])
  await work(s)
  const { page } = s.owner
  await page.goto(`/o/${s.orgSlug}/settings/audit`)
  for (const [width, height] of [[390, 844], [320, 640]] as const) {
    await page.setViewportSize({ width, height })
    await expect(row(page, 'specs.test_case.deleted')).toContainText('TC-1 A card is refused')
    await expect(row(page, 'specs.comment.thread_created')).toContainText('in “Pay by card or voucher: Requirements”')
    await expectNoSidewaysScroll(page, `the audit log at ${width} px`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  const line = row(page, 'specs.test_case.deleted')
  const right = async (what: string) => { const box = (await line.locator(what).boundingBox())!; return Math.round(box.x + box.width) }
  expect(await right('[data-audit-details]'), '"Details" ends where the word above it ends').toBe(await right('[data-audit-outcome]'))
  await shot(page, 'phone-light', LIST)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await shot(page, 'phone-dark', LIST)
  await page.setViewportSize({ width: 1440, height: 900 })
  await shot(page, 'desk-dark', LIST)
})

test('on a small desk a name is read in words, the day stays on one line, and "Details" is in view', async ({ browser, specsTeam }) => {
  const s = await specsTeam(browser, [...team.members])
  await work(s)
  const { page } = s.owner
  await page.goto(`/o/${s.orgSlug}/settings/audit`)
  const line = row(page, 'specs.test_case.deleted')
  const box = async (what: Locator) => (await what.boundingBox())!
  for (const width of [1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    const name = line.locator('[data-audit-named]').locator('visible=true')
    await expect(name).toHaveText('TC-1 A card is refused')
    expect((await box(name.locator('xpath=ancestor::td[1]'))).width, `the column with the names at ${width} px`).toBeGreaterThanOrEqual(155)
    expect((await box(line.locator('time'))).height, `the day and the time at ${width} px`).toBeLessThan(45)
    const [button, list] = [await box(line.locator('[data-audit-details]')), await box(page.locator(LIST))]
    expect(button.x + button.width, `"Details" at ${width} px`).toBeLessThanOrEqual(list.x + list.width)
    await expectNoSidewaysScroll(page, `the audit log at ${width} px`)
    await shot(page, `desk-${width}`, LIST)
  }
})
