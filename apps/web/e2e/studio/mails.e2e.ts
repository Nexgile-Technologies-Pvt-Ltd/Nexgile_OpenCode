/**
 * The email of a question and of an approval in the words of the package, and people outside the company who may answer (FLW-9), in Studio:
 *
 * - Somebody writes the email of a question, sees at once how it will be read, in both languages, and which value an area has to allow.
 * - The approval of an action has the same, and the words about it say that somebody outside may decide.
 * - While the group is off nobody is offered any of it, and what a package has already still shows.
 * - Both themes, the keyboard, and a phone (320 px).
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, noGaps, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})

const step = (page: Page, id: string) => page.locator(`[data-step="${id}"]`)
const form = (page: Page, id: string) => page.locator(`[data-step-form][data-step-details="${id}"]`)
const field = (within: Page | Locator, path: string) => within.locator(`[data-field="${path}"]`)
const more = (within: Page | Locator, name: string) => within.locator(`[data-more-field="${name}"]`)
const preview = (within: Page | Locator) => within.locator('[data-mail-preview]')
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const shot = (page: Page | Locator, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

async function fileOf(page: Page, org: StudioOrg, project: { id: string }, path: string): Promise<string> {
  const params = { orgId: org.id, projectId: project.id }
  const { version } = await platformClient(page.request).call('studio.projects.get', { params })
  const { files } = await platformClient(page.request).call('studio.versions.package', { params: { ...params, version } })
  return files.find(file => file.path === path)!.content
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('the email of a question is written, and its preview shows what somebody will read', async ({ page, org }) => {
  await setGaps(page.request, org, 'flw', true)
  const project = await makeProject(page.request, org, 'Ask a customer', example('offer'))
  await page.goto(projectPath(org, project, { workflow: 'offer' }))
  await step(page, 'ask-customer').click()
  const ask = form(page, 'ask-customer')
  const drawing = preview(ask).locator('[data-mail-drawing]')
  await expect(preview(ask)).toHaveAttribute('data-mail-preview', 'en')
  await expect(drawing.locator('[data-mail-subject]')).toHaveText(/^Please look at our offer \[number\] until \w+day,? \d+ \w+ \d{4}$/)
  await expect(drawing).toContainText('Dear [contact name],')
  await expect(drawing).toContainText('Open and answer')
  // it is a drawing: nothing in it can be pressed
  await expect(drawing.locator('a, button')).toHaveCount(0)
  await expect(preview(ask)).toContainText(en('studio.mail.free'))
  await preview(ask).scrollIntoViewIfNeeded()
  await shot(page, 'question')
  await expectAccessible(page)

  await preview(ask).locator('[data-mail-language="de"]').press('Enter')
  await expect(preview(ask)).toHaveAttribute('data-mail-preview', 'de')
  await expect(drawing).toHaveAttribute('lang', 'de')
  await expect(drawing).toContainText('Guten Tag [contact name],')
  await preview(ask).locator('[data-mail-language="en"]').click()

  // Another text is in the drawing as soon as it is written, and a value of a kind is named
  const text = field(ask, 'mail.texts.en.text').getByRole('textbox')
  await text.fill('the price is ${steps.offer.output.total}, and ${steps.offer.output.contact_name} knows it.')
  await text.blur()
  await expect(drawing.locator('[data-mail-text]')).toHaveText('the price is €1,234.50, and [contact name] knows it.')
  await expect(preview(ask).locator('[data-mail-not-named]')).toContainText(`${en('studio.changes.word.inMail.amount')} and ${en('studio.changes.word.inMail.person')}`)
  await isSaved(page)
  expect(await fileOf(page, org, project, 'workflows/offer.yaml')).toContain('the price is ${steps.offer.output.total}, and ${steps.offer.output.contact_name} knows it.')
  await expectNoSeriousViolations(page)

  // Undo brings both back
  await page.locator('[data-undo]').click()
  await expect(drawing.locator('[data-mail-text]')).toContainText('we want to deliver order [number] in two parts')
  await isSaved(page)
})

test('a question without an email gets one, and somebody outside, from the first press on', async ({ page, org }) => {
  await setGaps(page.request, org, 'flw', true)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(projectPath(org, project, { workflow: 'refund' }))
  await step(page, 'ask-finance').click()
  const ask = form(page, 'ask-finance')
  await expect(preview(ask)).toHaveCount(0)
  await more(ask, 'mail').click()
  await more(field(ask, 'mail'), 'en').click()
  const subject = field(ask, 'mail.texts.en.subject').getByRole('textbox')
  await subject.fill('Please help us until ${deadline.day}')
  await subject.blur()
  // The text is still missing, so the file cannot be read yet
  await expect(preview(ask)).toContainText(en('studio.mail.unreadable'))
  const text = field(ask, 'mail.texts.en.text').getByRole('textbox')
  await text.fill('an invoice does not fit.')
  await text.blur()
  await expect(preview(ask).locator('[data-mail-subject]')).toHaveText(/^Please help us until \w+day/)
  await expect(preview(ask)).toContainText(en('studio.mail.toArea'))

  await more(ask, 'outside').click()
  await field(ask, 'outside.people').getByRole('button', { name: en('studio.form.addTo', { name: en('studio.form.label.outside_people') }) }).click()
  const email = field(ask, 'outside.people.0.email').getByRole('textbox')
  await email.fill('audit@auditor.test')
  await email.blur()
  await expect(preview(ask)).toContainText('To: audit@auditor.test')
  await expect(preview(ask)).toContainText('Hello,')
  await isSaved(page)
  await shot(page, 'new')
  await expect(step(page, 'ask-finance')).toContainText('somebody outside the company')
})

test('the approval of an action has the same, and says that somebody outside may decide', async ({ page, org }) => {
  await setGaps(page.request, org, 'flw', true)
  const project = await makeProject(page.request, org, 'Publish a report', example('offer'))
  await page.goto(projectPath(org, project, { workflow: 'month-report' }))
  await step(page, 'publish').click()
  const approval = form(page, 'publish').locator('[data-question="approval"]')
  await expect(approval).toContainText('Two people always have to say yes. One may be outside the company, the other has the role finance-lead.')
  await expect(approval).toContainText('Asked outside the company: Audit Office (audit@auditor.test), in German.')
  await approval.locator('[data-change-answer]').click()
  await preview(approval).locator('[data-mail-language="de"]').click()
  await expect(preview(approval)).toContainText('Guten Tag Audit Office,')
  await expect(preview(approval).locator('[data-mail-needs]')).toContainText(en('studio.changes.word.inMail.amount'))
  await preview(approval).scrollIntoViewIfNeeded()
  await shot(page, 'approval')
  await expectAccessible(page)
})

test('while the group is off nothing of it is offered, and what a package has already still shows', async ({ page, org }) => {
  await noGaps(page.request, org)
  const [refund, offer] = [await makeProject(page.request, org, 'Refund a customer', example('refund')), await makeProject(page.request, org, 'Ask a customer', example('offer'))]
  await page.goto(projectPath(org, refund, { workflow: 'refund' }))
  await step(page, 'ask-finance').click()
  await expect(more(form(page, 'ask-finance'), 'description')).toBeVisible()
  for (const name of ['mail', 'outside']) await expect(more(page, name)).toHaveCount(0)
  await page.goto(projectPath(org, offer, { workflow: 'offer' }))
  await step(page, 'ask-customer').click()
  const ask = form(page, 'ask-customer')
  await expect(field(ask, 'mail.texts.en.subject').getByRole('textbox')).toHaveValue(/^Please look at our offer/)
  await expect(field(ask, 'outside')).toBeVisible()
  await expect(preview(page)).toHaveCount(0)
})

test('on a phone the preview fits', async ({ page, org }) => {
  await setGaps(page.request, org, 'flw', true)
  const project = await makeProject(page.request, org, 'Ask a customer', example('offer'))
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(projectPath(org, project, { workflow: 'offer', step: 'ask-customer' }))
  await preview(page).scrollIntoViewIfNeeded()
  await expectNoSidewaysScroll(page, 'the form with the preview of an email')
  await shot(page, 'phone')
})
