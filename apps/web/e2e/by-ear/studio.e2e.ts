/**
 * What a person hears who does not see Studio (#1693): each press with the keyboard, in Chromium and Firefox, with Orca. First where they are
 * now, and then once what became of the press. `e2e/studio/heard.e2e.ts` tests without a screen reader what a page gives to it.
 */
import type { Route } from '@playwright/test'
import { said } from '../../../agent-console/e2e/by-ear/said.ts'
import { MadeUpRuntime } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expect, signedInRequestContext, signInAs, test } from '../support/fixtures.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { bar, codePath, cursorBehind, REFUND } from '../studio/support/code.ts'
import { mapPath, objectDraft, ruleDraft, sendDrafts } from '../studio/support/map.ts'
import { example, makeProject, projectPath } from '../studio/support/projects.ts'
import { approveMap, filesOf, numbered, releasesPath, reportOf } from '../studio/support/releases.ts'
import { leaveStudio, openStudio, studioPaths } from '../studio/support/studio.ts'
import { approvers, checked, ROWS, tablesPath } from '../studio/support/tables.ts'
import { openCases, testsPath } from '../studio/support/tests.ts'
import { BOOK, BOOKED, DECIDE, INVOICE, LETTER, READ_LETTER, refundWithPause, REST, stepOf, triesPath, TryRuntime } from '../studio/support/tries.ts'
import { close, open, press } from './support.ts'

test.beforeEach(async ({ page, org }) => openStudio(page.request, org))
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

/** The answer takes its time, as on a slow line. */
const slowly = async (route: Route) => {
  await new Promise((done) => setTimeout(done, 900))
  await route.continue()
}

test('the business map', async ({ page: first, org }) => {
  const project = await makeProject(first.request, org, 'Refund a customer', example('refund'))
  await sendDrafts(first.request, org, project, [objectDraft('order', 'Order'), ruleDraft('no-question', 'Refund without asking')])
  const page = await open(first, mapPath(org, project, { entry: { kind: 'object', id: 'order' } }))
  await press(page, page.locator('[data-decide="approve"]'), en('studio.map.done.approve', { title: 'Order' }))
  await page.locator('[data-open="reject"]').press('Enter')
  await press(page, page.locator('[data-decide="reject"]'), en('studio.map.decide.reasonMissing'), { inField: true })
  await page.keyboard.type('It was a try.')
  await press(page, page.locator('[data-decide="reject"]'), en('studio.map.done.reject', { title: 'Book a refund' }))
})

test('the picture, the code and a table', async ({ page: first, org }) => {
  const project = await makeProject(first.request, org, 'Refund a customer', [...example('refund'), approvers(ROWS)])
  const page = await open(first, projectPath(org, project, { workflow: 'refund' }))
  await press(page, page.locator('[data-zoom-in]'), '125%')
  await press(page, page.locator('[data-step="invoice"]').first(), /Moved .+ before /, { key: 'Alt+ArrowUp' })
  // others use it: the dialog asks first
  await press(page, page.locator('[data-step="invoice"]').first(), /^Delete “Look at the invoice”\? dialog .* is used in one place\./, { key: 'Delete', asks: true })

  await page.goto(codePath(org, project, REFUND))
  await cursorBehind(page, REFUND, 'id: refund')
  await page.keyboard.type(' # new')
  await press(page, bar(page).getByRole('button', { name: en('studio.code.save') }), /Saved as version \d+\./)

  await page.goto(tablesPath(org, project, { rule: 'who-approves' }))
  await checked(page)
  await press(page, page.locator('[data-table-tool="delete-rows"]'), en('studio.tables.told.deleted_one'))
})

test('the tests', async ({ page: first, org }) => {
  const project = await makeProject(first.request, org, 'Refund a customer', example('refund'))
  const set = await openCases(first.request, org, project, 3)
  const page = await open(first, testsPath(org, project, { set }))
  const one = page.locator('[data-case]').first()
  await press(page, one.locator('[data-save-decision]'), en('studio.tests.decide.none'), { inField: true })
  await one.locator('[data-who="rule"]').check()
  await press(page, one.locator('[data-save-decision]'), en('studio.tests.done.decided'))
})

test('a release', async ({ page: first, org, addMember }) => {
  const admin = 'admin@acme.test'
  await addMember(org, admin, 'admin')
  // Keys and decisions need a sign-in of the last 15 minutes
  await signInAs(first, org.owner.email, studioPaths.home(org.slug), { fresh: true })
  const { request } = await signedInRequestContext(admin)
  const project = await makeProject(first.request, org, 'Refund a customer', numbered(example('refund'), '1.0.0'))
  await approveMap(org, project, [request, first.request])
  const page = await open(first, releasesPath(org, project))
  const report = await reportOf((await filesOf(first.request, org, project)).files)
  await page.locator('[data-report-file]').setInputFiles({ name: 'report.json', mimeType: 'application/json', buffer: Buffer.from(report) })
  await expect(page.locator('[data-test-report="passed"]')).toBeVisible()
  const ask = page.locator('[data-ask-form="real"]').getByRole('button')
  await press(page, ask, en('studio.releases.wordsMissing'), { inField: true })
  await page.keyboard.type('Please look at it.')
  // On a slow line the heading of the release gets the focus only when the sentence has begun
  await page.route(/\/releases\/[0-9a-f-]{36}$/, slowly)
  await press(page, ask, en('studio.releases.done.asked'), { isCutOff: true })
  await page.unrouteAll({ behavior: 'wait' })

  const id = (await page.locator('article[data-release]').getAttribute('data-release'))!
  const params = { orgId: org.id, projectId: project.id, releaseId: id }
  const { report: read } = await platformClient(request).call('studio.releases.get', { params })
  await platformClient(request).call('studio.releases.approve', { params, body: { words: 'All read.', report: read!.id } })
  await request.dispose()
  await page.reload()
  await page.locator('[data-release-part="sign"] [data-no-key] a').press('Enter')
  await page.getByLabel('Name of the key').fill('Key of 2027')
  await press(page, page.getByRole('button', { name: 'Make the key' }), en('studio.releases.done.key'))
  await page.goto(releasesPath(org, project, { release: id }))
  await press(page, page.locator('[data-sign-release]'), en('studio.releases.done.published'))
  await page.locator('[data-take-back]').press('Enter')
  const back = page.getByRole('dialog').getByRole('button', { name: 'Take back' })
  await press(page, back, en('studio.releases.wordsMissing'), { inField: true })
  await page.keyboard.type('It pays twice.')
  await press(page, back, en('studio.releases.done.takenBack'))
})

test('an error that a dialog was open over', async ({ page: first, org }) => {
  const project = await makeProject(first.request, org, 'Refund a customer', numbered(example('refund'), '1.0.0'))
  const page = await open(first, releasesPath(org, project))
  await page.locator('[data-report-file]').setInputFiles({ name: 'report.json', mimeType: 'application/json', buffer: Buffer.from('It is none.') })
  const error = await page.locator('[data-add-report]').getByRole('alert').innerText()
  for (const _ of ['the first time', 'and again']) {
    await page.getByRole('button', { name: en('studio.project.menu') }).press('Enter')
    await page.locator('[data-project-action="describe"]').press('Enter')
    await close(page, error)
  }
})

test('a try', async ({ page: first, org }) => {
  const project = await makeProject(first.request, org, 'Refund a customer', refundWithPause())
  const runtime = await TryRuntime.connect(first.request, org, 'Berlin')
  const page = await open(first, triesPath(org, project))
  await press(page, page.locator('[data-start-try]'), en('studio.try.input.missing'), { inField: true })
  await page.locator('[data-input-field="invoiceId"]').fill('INV-7')
  await page.locator('[data-input-field="letter"]').fill(LETTER)
  // The page of the try comes, and what stands on it is no news
  await press(page, page.locator('[data-start-try]'), /^Try of “Refund a customer” heading level 2/)
  const { id } = (await runtime.take())[0]!
  await runtime.tell(id, { steps: [READ_LETTER, INVOICE, DECIDE, REST], costUsd: '0.0031' })
  await expect(stepOf(page, 'rest').locator('[data-go-on]')).toBeVisible()
  await press(page, stepOf(page, 'rest').locator('[data-go-on]'), en('studio.try.ask.sent'))
  await runtime.hear(id, 1, { steps: [{ ...REST, state: 'done', endedAt: '2026-12-25T10:00:04.000Z', waits: null }, BOOK] })
  await expect(page.locator('[data-say-yes]')).toBeVisible()
  await press(page, page.locator('[data-say-yes]'), en('studio.try.ask.sent'))
  await runtime.hear(id, 2, { steps: BOOKED, costUsd: '0.0052' })
})

test('a Runtime and a new project', async ({ page: first, org }) => {
  const page = await open(first, `/o/${org.slug}/studio/runtimes`)
  await page.locator('[data-connect-runtime]').press('Enter')
  const name = page.getByRole('dialog').getByRole('textbox')
  await press(page, name, en('studio.runtimes.nameMissing'), { inField: true })
  await page.keyboard.type('Berlin')
  await press(page, name, /^Connect Berlin heading level 2/)
  const from = said().length
  const runtime = new MadeUpRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
  await runtime.pair(/--code (\S+)/.exec(await page.getByRole('dialog').innerText())![1]!)
  await expect.poll(() => said().slice(from), { timeout: 15_000 }).toContain('The Runtime is connected.')
})
