/**
 * What somebody typed into a form of Studio and did not send (#1568) on the local stack. The editors of files keep drafts of their own
 * (code-rights.e2e.ts, edit.e2e.ts, tables.e2e.ts).
 *
 * - The business map: a change, a reason, a note and a new owner are there again after another entry, another page and a reload. Cancel and
 *   sending take them away.
 * - Somebody else changes the entry meanwhile: the words are put on the newest one, the page says so, and both changes are saved.
 * - The tests and the trial runs: a new set, who was right about a case, the input of a try, and a no with its reason.
 * - The session ends by itself: nothing is lost, also not the words for the assistant and the name of a new key. The next person in the same tab
 *   is shown nothing of it, and signing out takes all of it away.
 * - A browser that keeps nothing, or has no room left: the page itself has the words until it is loaded again.
 */
import type { Page } from '@playwright/test'
import type { StudioMapKey, StudioProject } from '@nexgile/platform-client'
import { allowsNothing, hasNoRoom } from '@nexgile/ui/strict-browser'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, signedInRequestContext, test, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { assistant } from './support/assistant.ts'
import { mapPath } from './support/map.ts'
import { shareModel } from './support/model.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { releasesPath } from './support/releases.ts'
import { leaveStudio, expectNoSidewaysScroll, openStudio } from './support/studio.ts'
import { openCases, testsPath } from './support/tests.ts'
import { BOOK, INVOICE, triesPath, TryRuntime } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const RULE: StudioMapKey = { kind: 'rule', id: 'refund-allowed' }
const OTHER: StudioMapKey = { kind: 'object', id: 'invoice' }
const entry = (page: Page, { kind, id }: StudioMapKey) => page.locator(`[data-map-entry="${kind}/${id}"]`)
const openEntry = async (page: Page, { kind, id }: StudioMapKey) => {
  await page.locator(`[data-map-row="${kind}/${id}"]`).getByRole('link').click()
  await expect(entry(page, { kind, id })).toBeVisible()
}
const openForm = (page: Page, what: string) => page.locator(`[data-open="${what}"]`).click()
const value = (page: Page, name: string) => page.locator(`[data-change-value="${name}"]`)
const older = (page: Page) => page.locator('[data-written-before]')
const reason = (page: Page) => page.getByLabel(en('studio.map.decide.reason'))
const ready = (page: Page) => page.locator('[data-try-view="all"] [data-ready]')
const field = (page: Page, id: string) => page.locator(`[data-input-field="${id}"]`)

const paramsOf = (org: TestOrg, project: Pick<StudioProject, 'id'>) => ({ orgId: org.id, projectId: project.id })
const entryNow = (page: Page, org: TestOrg, project: StudioProject, { kind, id }: StudioMapKey) =>
  platformClient(page.request).call('studio.map.get', { params: { ...paramsOf(org, project), kind, entryId: id } })

test('the business map: another entry, another page and a reload', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(mapPath(org, project))
  await openEntry(page, RULE)
  await openForm(page, 'change')
  // opened and left alone is nothing to come back to
  await openEntry(page, OTHER)
  await openEntry(page, RULE)
  await expect(page.locator('[data-open="change"]')).toBeVisible()

  await openForm(page, 'change')
  await value(page, 'description').fill('Only for what arrived broken. 💶 استرداد')
  await value(page, 'valid.until').fill('2027-12-31')
  const isThere = async () => {
    await expect(value(page, 'description')).toHaveValue('Only for what arrived broken. 💶 استرداد')
    await expect(value(page, 'valid.until')).toHaveValue('2027-12-31')
    await expect(older(page)).toHaveCount(0)
  }
  await openEntry(page, OTHER)
  await expect(page.locator('[data-change-entry]')).toHaveCount(0)
  // each entry has its own words
  await openForm(page, 'reject')
  await reason(page).fill('We have no invoices here.')
  await openEntry(page, RULE)
  await isThere()
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('H2')
  await page.reload()
  await isThere()
  await page.goto(projectPath(org, project))
  await page.goto(mapPath(org, project, { entry: OTHER }))
  await expect(reason(page)).toHaveValue('We have no invoices here.')

  // Cancel is the way to throw them away
  await page.getByRole('button', { name: en('common.cancel') }).click()
  await page.reload()
  await expect(page.locator('[data-open="reject"]')).toBeVisible()
  await openForm(page, 'give')
  await page.getByLabel(en('studio.map.give.roleName')).fill('finance-lead')
  await page.getByLabel(en('studio.map.decide.note')).fill('They know it.')
  await page.reload()
  await expect(page.getByLabel(en('studio.map.give.roleName'))).toHaveValue('finance-lead')
  await expect(page.getByLabel(en('studio.map.decide.note'))).toHaveValue('They know it.')

  // the text of the whole entry, also half written
  await openEntry(page, RULE)
  await isThere()
  await page.locator('[data-change-as-text]').click()
  const text = page.getByLabel(en('studio.map.change.text'))
  await expect(text).toHaveValue(/Only for what arrived broken/)
  await text.press('ControlOrMeta+End')
  await text.pressSequentially('half: [writ')
  await page.reload()
  await expect(text).toHaveValue(/half: \[writ\n?$/)
  await text.fill((await text.inputValue()).replace(/half: \[writ\n?$/, ''))
  await page.locator('[data-decide="change"]').click()
  await expect(page.locator('[data-map-done]')).toBeVisible()
  expect((await entryNow(page, org, project, RULE)).content).toMatchObject({ description: 'Only for what arrived broken. 💶 استرداد', valid: { until: '2027-12-31' } })

  // what was sent does not come back
  await page.goto(mapPath(org, project, { state: 'all', entry: RULE }))
  await expect(page.locator('[data-open="change"]')).toBeVisible()
  await openForm(page, 'change')
  await value(page, 'valid.until').fill('')
  await page.locator('[data-decide="change"]').click()
  await expect(page.locator('[data-map-done]')).toBeVisible()
  expect((await entryNow(page, org, project, RULE)).content.valid).toMatchObject({ until: null })
})

for (const [browser, strict] of Object.entries({ 'keeps nothing': allowsNothing, 'has no room left': hasNoRoom }))
  test(`in a browser that ${browser}, the words are there again after another entry and another page`, async ({ page, org }) => {
    const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
    await page.addInitScript(strict)
    await page.goto(mapPath(org, project))
    await openEntry(page, RULE)
    await openForm(page, 'change')
    await value(page, 'description').fill('Only for what arrived broken.')
    await openEntry(page, OTHER)
    await openForm(page, 'reject')
    await reason(page).fill('We have no invoices here.')
    await openEntry(page, RULE)
    await expect(value(page, 'description')).toHaveValue('Only for what arrived broken.')
    // another page, as a link leads there: what the page itself keeps is gone after a reload, and nobody can change that
    await page.locator(`a[href="${projectPath(org, project)}"]`).first().click()
    await expect(page).toHaveURL((url) => url.pathname === projectPath(org, project))
    await expect(page.locator('[data-change-value]')).toHaveCount(0)
    await page.goBack()
    await expect(value(page, 'description')).toHaveValue('Only for what arrived broken.')
    await openEntry(page, OTHER)
    await expect(reason(page)).toHaveValue('We have no invoices here.')
    // Cancel throws them away here too
    await page.getByRole('button', { name: en('common.cancel') }).click()
    await openEntry(page, RULE)
    await openEntry(page, OTHER)
    await expect(page.locator('[data-open="reject"]')).toBeVisible()
  })

test('somebody else changes the entry while a person writes', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, 'admin@acme.test', 'admin')
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const adam = await signedInRequestContext('admin@acme.test')
  try {
    await page.goto(mapPath(org, project, { entry: RULE }))
    await openForm(page, 'change')
    await value(page, 'description').fill('Written for ten minutes')
    const { revision, content } = await entryNow(page, org, project, RULE)
    await platformClient(adam.request).call('studio.map.decide', { params: { ...paramsOf(org, project), kind: RULE.kind, entryId: RULE.id }, body: { decision: 'change', revision, content: { ...content, title: 'The title of Adam' } } })

    await page.locator('[data-decide="change"]').click()
    await expect(older(page)).toHaveText(en('studio.map.decide.older'))
    await expect(value(page, 'description')).toHaveValue('Written for ten minutes')
    await expect(value(page, 'title')).toHaveValue('The title of Adam')
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await page.setViewportSize({ width: 320, height: 800 })
    await expectNoSidewaysScroll(page, 'a change of an older entry at 320 px')
    await page.setViewportSize({ width: 1280, height: 800 })
    // it says so until the person decides, also after a reload
    await page.reload()
    await expect(older(page)).toBeVisible()
    await page.locator('[data-decide="change"]').click()
    await expect(page.locator('[data-map-done]')).toBeVisible()
    expect((await entryNow(page, org, project, RULE)).content).toMatchObject({ title: 'The title of Adam', description: 'Written for ten minutes' })
  } finally {
    await adam.request.dispose()
  }
})

test('the tests and the trial runs', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(testsPath(org, project, { page: 'new' }))
  await page.locator('[data-set-title]').fill('Refunds of the summer')
  await page.reload()
  await expect(page.locator('[data-set-title]')).toHaveValue('Refunds of the summer')
  await page.locator('[data-save-set]').click()
  await expect(page.locator('[data-tests-view="file"]')).toBeVisible()
  await page.goto(testsPath(org, project, { page: 'new' }))
  await expect(page.locator('[data-set-title]')).toHaveValue('')

  const set = await openCases(page.request, org, project)
  await page.goto(testsPath(org, project, { set }))
  await page.locator('[data-who="other"]').check()
  await page.locator('[data-decide-note]').fill('The shop decides below 500 euros.')
  await page.goto(projectPath(org, project))
  await page.goto(testsPath(org, project, { set }))
  await expect(page.locator('[data-who="other"]')).toBeChecked()
  await expect(page.locator('[data-decide-note]')).toHaveValue('The shop decides below 500 euros.')
  await page.locator('[data-who="rule"]').check()
  await page.locator('[data-save-decision]').click()
  await expect(page.locator('[data-case-decided="rule"]')).toContainText('The shop decides below 500 euros.')
  await page.goto(testsPath(org, project, { set, list: 'ready' }))
  await expect(page.locator('[data-case-decided="rule"]')).toBeVisible()
  await expect(page.locator('[data-decide-note]')).toHaveCount(0)

  // the input of a try, for each thing that can be tried
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  await page.goto(triesPath(org, project))
  await expect(ready(page)).toBeVisible()
  await field(page, 'invoiceId').fill('INV-7')
  await field(page, 'letter').fill('The lamp arrived broken.')
  await page.locator('[data-try-what]').selectOption({ index: 1 })
  await page.locator('[data-try-what]').selectOption({ index: 0 })
  await expect(field(page, 'letter')).toHaveValue('The lamp arrived broken.')
  await page.goto(projectPath(org, project))
  await page.goto(triesPath(org, project))
  await expect(field(page, 'invoiceId')).toHaveValue('INV-7')
  await expect(field(page, 'letter')).toHaveValue('The lamp arrived broken.')
  await page.locator('[data-start-try]').click()
  await expect(page.locator('[data-try-state="waiting"]')).toBeVisible()
  const [order] = await runtime.take()
  await runtime.tell(order!.id, { steps: [INVOICE, BOOK] })

  // a no with its reason: another page, and then a reload
  const ask = page.locator('[data-try-ask="ask-1"]')
  await ask.locator('[data-say-no]').click()
  await ask.locator('[data-no-reason]').fill('The invoice is not paid.')
  await page.locator('[data-try-back]').click()
  await expect(ask).toHaveCount(0)
  await page.goBack()
  await expect(ask.locator('[data-no-reason]')).toHaveValue('The invoice is not paid.')
  await page.reload()
  await expect(ask.locator('[data-no-reason]')).toHaveValue('The invoice is not paid.')
  await ask.locator('[data-send-no]').click()
  await expect(ask).toContainText(en('studio.try.ask.sent'))
  await page.goto(triesPath(org, project))
  await expect(ready(page)).toBeVisible()
  await expect(field(page, 'invoiceId')).toHaveValue('')
})

test('the session ends by itself: the same person goes on, and nobody else is shown a word', async ({ page: ofTheRun, org, addMember, browser, scriptedModel }) => {
  // Fifteen pages and three sign-ins one after the other
  test.setTimeout(240_000)
  await addMember(org, 'admin@acme.test', 'admin')
  const project = await makeProject(ofTheRun.request, org, 'Refund a customer', example('refund'))
  await shareModel(ofTheRun.request, org, await scriptedModel(assistant({})))
  const set = await openCases(ofTheRun.request, org, project)
  await TryRuntime.connect(ofTheRun.request, org, 'Berlin')
  // a browser of its own: this test ends sessions, and other tests act as the same person with the one that is kept for all of them
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    const places = [
      { path: mapPath(org, project, { entry: RULE }), open: () => openForm(page, 'reject'), box: reason(page) },
      { path: testsPath(org, project, { set }), box: page.locator('[data-decide-note]') },
      { path: triesPath(org, project), box: field(page, 'letter') },
      { path: releasesPath(org, project, { page: 'key' }), box: page.locator('[data-set-key]').getByLabel(en('studio.releases.key.name')) },
      { path: `${projectPath(org, project)}/assistant`, box: page.locator('[data-assistant-text]') },
    ]
    await signInAs(page, 'owner@acme.test', projectPath(org, project), { fresh: true })
    for (const [number, { path, open, box }] of places.entries()) {
      await page.goto(path)
      await open?.()
      await box.fill(`Words ${number} of Olivia`)
    }
    await signInEnds(page, page.locator('[data-assistant-send]'))

    await signInAs(page, 'admin@acme.test', projectPath(org, project), { fresh: true })
    for (const { path, open, box } of places) {
      await page.goto(path)
      await open?.()
      await expect(box, path).toHaveValue('')
    }
    await context.clearCookies()
    await signInAs(page, 'owner@acme.test', projectPath(org, project), { fresh: true })
    for (const [number, { path, box }] of places.entries()) {
      await page.goto(path)
      await expect(box, path).toHaveValue(`Words ${number} of Olivia`)
    }

    // signing out is another thing: nothing of it stays in the browser
    const kept = () => page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith('nexgile.studio.')))
    expect((await kept()).filter((key) => key.startsWith('nexgile.studio.unsent.'))).toHaveLength(places.length)
    expect(await kept()).toContain('nexgile.studio.places')
    await page.locator('[data-org-switcher]').click()
    await page.getByRole('menuitem', { name: en('web.signOut.action') }).click()
    await expect(page).toHaveURL(`${stack.web}/sign-in`)
    expect(await kept()).toEqual([])
  } finally {
    await context.close()
  }
})
