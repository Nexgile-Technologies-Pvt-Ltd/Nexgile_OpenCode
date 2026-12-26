/**
 * Studio while an answer is on its way (#1618), on the local stack. A person does not wait for it: they go to the next entry, to another view,
 * or into a field.
 *
 * - The answer does not pull them back, and does not take the focus out of a field or from another button.
 * - What they opened meanwhile appears, with the filters and the search of now.
 * - What failed is told where they are, with the reason and the way back, and what they had written is still there.
 * - Words about what was done do not stand above something else, and an older answer does not undo a newer one.
 */
import type { Page } from '@playwright/test'
import { expect, signInAs, signedInRequestContext, test, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { slowAnswer } from './support/lost-answers.ts'
import { mapPath } from './support/map.ts'
import { shareModel } from './support/model.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { addReport, approveMap, filesOf, numbered, releasesPath } from './support/releases.ts'
import { closeStudio, openStudio, studioPaths } from './support/studio.ts'
import { file, openCases, refunds, makeSet, testsPath } from './support/tests.ts'
import { triesPath, TryRuntime } from './support/tries.ts'

const ADMIN = 'admin@acme.test'

test.beforeEach(async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  // 409: somebody else was faster
  consoleGuard.allow(/status of (403|409)/)
  await openStudio(page.request, org)
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
})
test.afterEach(async ({ page, org }) => closeStudio(page.request, org))

const INVOICE = { kind: 'object', id: 'invoice' } as const, REFUND = { kind: 'rule', id: 'refund-allowed' } as const
/** What failed is told in one of these. The person's other news (a member of another test's organisation joined) come beside it. */
const toast = (page: Page) => page.locator('[data-sonner-toast][data-type="error"]')
const entry = (page: Page, name: string) => page.locator(`[data-map-entry="${name}"]`)
const row = (page: Page, name: string) => page.locator(`[data-map-row="${name}"]`)
/** Another view of the project, by its tab. */
async function goTo(page: Page, view: string): Promise<void> {
  await page.getByRole('navigation', { name: en('studio.project.views.label') }).getByRole('link', { name: en(`studio.project.views.${view}`), exact: true }).click()
  await page.waitForURL(new RegExp(`/${view}$`))
}
const isAt = (page: Page, end: string) => expect(new URL(page.url()).pathname.endsWith(end), page.url()).toBe(true)

test('the business map: approve, and go on before the answer is there', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await test.step('to another entry, which is slow too: it appears, and the approval is said with its name', async () => {
    await page.goto(mapPath(org, project, { entry: INVOICE }))
    const approval = await slowAnswer(page, /\/map\/entries\/object\/invoice$/)
    const other = await slowAnswer(page, /\/map\/entries\/rule\/refund-allowed$/, { method: 'GET' })
    await page.locator('[data-decide="approve"]').click()
    await approval.reached
    await row(page, 'rule/refund-allowed').getByRole('link').click()
    await other.reached
    await approval.arrive()
    await other.arrive()
    await expect(entry(page, 'rule/refund-allowed')).toBeVisible()
    await expect(page).toHaveURL(/entry=rule%2Frefund-allowed/)
    await expect(page.locator('[data-map-done]')).toContainText('Invoice')
    await expect(row(page, 'object/invoice')).toHaveCount(0)
  })
  await test.step('into the search: the next entry is one that it finds, and the letters go on into it', async () => {
    await page.goto(mapPath(org, project, { entry: REFUND }))
    const approval = await slowAnswer(page, /\/map\/entries\/rule\/refund-allowed$/)
    await page.locator('[data-decide="approve"]').click()
    await approval.reached
    const search = page.getByRole('searchbox', { name: en('studio.map.filter.search') })
    await search.click()
    await page.keyboard.type('refu')
    await expect(page).toHaveURL(/search=refu/)
    await approval.arrive()
    await expect(page).toHaveURL(/search=refu&entry=(?!rule%2Frefund-allowed)/)
    await expect(page.locator('[data-map-entry]:not([data-map-entry="rule/refund-allowed"])')).toBeVisible()
    await expect(search).toBeFocused()
    await page.keyboard.type('n')
    await expect(search).toHaveValue('refun')
    await expect(page).toHaveURL(/search=refun&/)
  })
  await test.step('to another view: it stays, and the way back shows what was done', async () => {
    const left = page.locator('[data-map-row]').first()
    await page.goto(mapPath(org, project))
    await expect(left).toBeVisible()
    const name = (await left.getAttribute('data-map-row'))!
    await left.getByRole('link').click()
    await expect(entry(page, name)).toBeVisible()
    const approval = await slowAnswer(page, new RegExp(`/map/entries/${name}$`))
    await page.locator('[data-decide="approve"]').click()
    await approval.reached
    await goTo(page, 'versions')
    await approval.arrive()
    isAt(page, '/versions')
    await expect(toast(page)).toHaveCount(0)
    await page.goBack()
    await expect(entry(page, name)).toBeVisible()
    await expect(page.locator('[data-decide="approve"]')).toHaveCount(0)
  })
})

test('the business map: a decision that fails after the person went on is told there, and its words are kept', async ({ page, org, addMember }) => {
  await addMember(org, ADMIN, 'admin')
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(mapPath(org, project, { entry: INVOICE }))
  await page.locator('[data-open="reject"]').click()
  const why = page.locator('[data-map-pane] textarea')
  await why.fill('We have no such invoices.')
  const decision = await slowAnswer(page, /\/map\/entries\/object\/invoice$/, { isWaiting: true })
  await page.locator('[data-decide="reject"]').click()
  await decision.reached
  // somebody else is faster
  const { request: admin } = await signedInRequestContext(ADMIN)
  const client = platformClient(admin)
  const at = { orgId: org.id, projectId: project.id, kind: INVOICE.kind, entryId: INVOICE.id }
  const now = await client.call('studio.map.get', { params: at })
  await client.call('studio.map.decide', { params: at, body: { decision: 'give', revision: now.revision, owner: 'role:finance-lead', note: 'For the team.' } })
  await admin.dispose()
  await goTo(page, 'versions')
  await decision.arrive()
  isAt(page, '/versions')
  await expect(toast(page)).toContainText('Invoice')
  await expect(toast(page)).toContainText('because Adam Admin was faster')
  await toast(page).getByRole('button', { name: en('studio.meanwhile.open') }).click()
  await expect(entry(page, 'object/invoice')).toBeVisible()
  await expect(toast(page)).toHaveCount(0)
  await expect(why).toHaveValue('We have no such invoices.')

  // The entry comes back with its open form, and leaves the focus to the search
  await row(page, 'rule/refund-allowed').getByRole('link').click()
  await expect(entry(page, 'rule/refund-allowed')).toBeVisible()
  const reading = await slowAnswer(page, /\/map\/entries\/object\/invoice$/, { method: 'GET' })
  await row(page, 'object/invoice').getByRole('link').click()
  await reading.reached
  const search = page.getByRole('searchbox', { name: en('studio.map.filter.search') })
  await search.click()
  await reading.arrive()
  await expect(why).toHaveValue('We have no such invoices.')
  await expect(search).toBeFocused()
  // with nobody anywhere else it goes to the name of the entry, not into the form
  await row(page, 'rule/refund-allowed').getByRole('link').click()
  await row(page, 'object/invoice').getByRole('link').click()
  await expect(entry(page, 'object/invoice').getByRole('heading', { level: 2 })).toBeFocused()
  await expect(why).toHaveValue('We have no such invoices.')
})

/** A project of the owner that lacks nothing for a release. */
async function readyToAsk(page: Page, org: TestOrg, addMember: (org: TestOrg, email: string, role: 'admin') => Promise<unknown>) {
  await addMember(org, ADMIN, 'admin')
  const project = await makeProject(page.request, org, 'Refund a customer', numbered(example('refund'), '1.0.0'))
  const { request: admin } = await signedInRequestContext(ADMIN)
  await approveMap(org, project, [admin, page.request])
  await admin.dispose()
  await addReport(page.request, org, project)
  await platformClient(page.request).call('studio.signing.setKey', { params: { orgId: org.id }, body: { heldBy: 'studio', name: 'Key of 2027', instead: null } })
  return project
}

test('releases: ask, and look at another one, another view or another button before the answer is there', async ({ page, org, addMember }) => {
  test.slow()
  const project = await readyToAsk(page, org, addMember)
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id }
  const { version, files } = await filesOf(page.request, org, project)
  const older = await client.call('studio.releases.ask', { params, body: { version, words: 'For tests.', forTests: true } })
  const words = page.locator('[data-release-words="ask"]')
  const withdraw = async () => {
    const { releases: [newest] } = await client.call('studio.releases.list', { params, query: {} })
    await client.call('studio.releases.withdraw', { params: { ...params, releaseId: newest!.id } })
  }
  const ask = async () => {
    await page.goto(releasesPath(org, project))
    await words.fill('Refunds up to 5,000.')
    const answer = await slowAnswer(page, /\/releases$/)
    await page.locator('[data-ask-form="real"]').getByRole('button').press('Enter')
    await answer.reached
    return answer
  }
  const article = page.locator('article[data-release]')

  let answer = await ask()
  await page.locator(`[data-open-release="${older.id}"]`).first().click()
  await expect(article).toHaveAttribute('data-release', older.id)
  await answer.arrive()
  await expect(article).toHaveAttribute('data-release', older.id)
  // the words are about the other one
  await expect(page.locator('[data-release-done]')).toBeEmpty()
  await withdraw()

  answer = await ask()
  await goTo(page, 'versions')
  await answer.arrive()
  isAt(page, '/versions')
  await withdraw()

  // the person stays, so the new one opens; but they are at another button already
  answer = await ask()
  const tab = page.getByRole('navigation', { name: en('studio.project.views.label') }).getByRole('link', { name: en('studio.project.views.git'), exact: true })
  await tab.focus()
  await answer.arrive()
  await expect(page.locator('[data-release-done]')).toHaveText(en('studio.releases.done.asked'))
  await expect(article).toBeVisible()
  await expect(tab).toBeFocused()
  await withdraw()

  // and with nobody anywhere else it goes to what opened, also when they press the locked button again, which gives the focus to the page around it
  answer = await ask()
  await page.locator('[data-ask-form="real"]').getByRole('button').click({ force: true })
  expect(await page.evaluate(() => document.activeElement!.matches('button, input, textarea'))).toBe(false)
  await answer.arrive()
  await expect(article.getByRole('heading', { level: 2 })).toBeFocused()

  // what was done with this one is not said above the other one
  answer = await slowAnswer(page, /\/withdraw$/)
  await article.locator('[data-withdraw]').click()
  await answer.reached
  await page.locator('[data-releases-back]').click()
  await page.locator(`[data-open-release="${older.id}"]`).first().click()
  await expect(article).toHaveAttribute('data-release', older.id)
  await answer.arrive()
  await expect(page.locator('[data-release-done]')).toBeEmpty()

  // refused after they left: another version is there by then
  await page.goto(releasesPath(org, project))
  await words.fill('Refunds up to 5,000.')
  answer = await slowAnswer(page, /\/releases$/, { isWaiting: true })
  await page.locator('[data-ask-form="real"]').getByRole('button').click()
  await answer.reached
  await client.call('studio.versions.save', { params, body: { base: version, message: 'A note.', files: [{ path: files[0]!.path, content: `${files[0]!.content}# A note.\n` }], deleted: [] } })
  await goTo(page, 'versions')
  await answer.arrive()
  await expect(toast(page)).toContainText(en('studio.meanwhile.failed', { what: en('studio.project.views.releases') }))
  await toast(page).getByRole('button', { name: en('studio.meanwhile.open') }).click()
  await page.waitForURL(/\/releases$/)
  await expect(page.locator('[data-releases-view="all"]')).toBeVisible()
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).toContain('Refunds up to 5,000.')
})

test('a try, a first message to the assistant and a set of cases: the person is at another view when they are there', async ({ page, org, scriptedModel }) => {
  test.slow()
  await shareModel(page.request, org, await scriptedModel(() => ({ text: 'Hello.' })))
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await TryRuntime.connect(page.request, org, 'Berlin')

  await test.step('a try', async () => {
    await page.goto(triesPath(org, project))
    await page.locator('[data-input-field="invoiceId"]').fill('INV-7')
    await page.locator('[data-input-field="letter"]').fill('The lamp arrived broken.')
    const answer = await slowAnswer(page, /\/tries$/)
    await page.locator('[data-try-start] button[type="submit"]').click()
    await answer.reached
    await goTo(page, 'versions')
    await answer.arrive()
    isAt(page, '/versions')
    await goTo(page, 'try')
    await expect(page.locator('[data-try-line]')).toHaveCount(1)
    await expect(page.locator('[data-input-field="letter"]')).toHaveValue('')
  })
  await test.step('the assistant', async () => {
    await page.goto(`${projectPath(org, project)}/assistant`)
    await page.locator('[data-assistant-text]').fill('What does this do?')
    const answer = await slowAnswer(page, /\/assistant\/chats$/)
    await page.locator('[data-assistant-send]').click()
    await answer.reached
    await goTo(page, 'versions')
    await answer.arrive()
    isAt(page, '/versions')
    await goTo(page, 'assistant')
    await expect(page.locator('[data-assistant-chats="1"]')).toBeVisible()
    await expect(page.locator('[data-assistant-text]')).toHaveValue('')
  })
  await test.step('a set of cases', async () => {
    await page.goto(testsPath(org, project, { page: 'new' }))
    await page.locator('[data-set-title]').fill('Refunds of 2027')
    const answer = await slowAnswer(page, /\/tests\/sets$/)
    await page.locator('[data-save-set]').click()
    await answer.reached
    await goTo(page, 'versions')
    await answer.arrive()
    isAt(page, '/versions')
    await goTo(page, 'tests')
    await expect(page.getByRole('link', { name: 'Refunds of 2027' })).toBeVisible()
  })
})

test('cases: the note about the next one is not interrupted, and a page that was read before a decision does not undo it', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const setId = await openCases(page.request, org, project, 60)
  await page.goto(testsPath(org, project, { set: setId }))
  const cases = page.locator('[data-cases="open"] [data-case]')
  await expect(cases).toHaveCount(50)
  const [first, second] = [cases.nth(0), cases.nth(1)]
  await first.locator('[data-who="rule"]').check()
  const decision = await slowAnswer(page, /\/cases\/[0-9a-f]{16}$/)
  await first.locator('[data-save-decision]').click()
  await decision.reached
  const note = second.locator('[data-decide-note]')
  await note.click()
  await page.keyboard.type('Because ')
  await decision.arrive()
  await expect(first).toHaveAttribute('data-case-state', 'ready')
  await page.keyboard.type('it was paid twice.')
  await expect(note).toHaveValue('Because it was paid twice.')

  // more cases are on their way while the second one is decided
  const more = await slowAnswer(page, /\/cases$/, { method: 'GET' })
  await page.locator('[data-more-cases]').click()
  await more.reached
  await second.locator('[data-who="rule"]').check()
  await second.locator('[data-save-decision]').click()
  await expect(second).toHaveAttribute('data-case-state', 'ready')
  // without another button in between, the focus is at the case that was decided
  await expect(second.getByRole('heading')).toBeFocused()
  await more.arrive()
  await expect(cases.nth(55)).toBeAttached()
  await expect(second.getByRole('heading')).toBeFocused()
  await expect(second).toHaveAttribute('data-case-state', 'ready')
})

test('cases: the file that was chosen last is the one that is shown, also when the one before it takes longer', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const { id } = await makeSet(page.request, org, project)
  await page.addInitScript(() => {
    const read = FileReader.prototype.readAsDataURL
    FileReader.prototype.readAsDataURL = function (blob: Blob) {
      if ((blob as File).name !== 'large.csv') return read.call(this, blob)
      window.addEventListener('test-large-is-read', () => read.call(this, blob), { once: true })
    }
  })
  await page.goto(testsPath(org, project, { set: id, page: 'file' }))
  const input = page.locator('[data-tests-file]')
  await input.setInputFiles(file('large.csv', refunds(40)))
  await input.setInputFiles(file('small.csv', refunds(2)))
  await expect(page.locator('[data-tests-view]')).toContainText('small.csv')
  const looks: string[] = []
  page.on('request', (request) => { if (/\/past\/look$/.test(new URL(request.url()).pathname) && request.method() === 'POST') looks.push(request.url()) })
  await page.evaluate(() => new Promise<void>((resolve) => {
    window.dispatchEvent(new Event('test-large-is-read'))
    setTimeout(() => requestAnimationFrame(() => resolve()), 0)
  }))
  await expect(page.locator('[data-tests-view]')).toContainText('small.csv')
  expect(looks).toEqual([])
})
