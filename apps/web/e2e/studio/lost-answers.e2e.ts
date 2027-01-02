/**
 * When something goes wrong between the browser and Studio (#1587), on the local stack:
 *
 * - The service is away, because it starts again: each page says why it has nothing to show, for as long as that is so, and Retry brings it.
 * - One answer gets lost: the person notices nothing, and everything happened once.
 * - Answers get lost for longer: the same press once more finishes what it began. A Runtime, a release that is taken back, a signing key, the
 *   decision about a case and a deleted set are there once, and no page blames somebody else.
 */
import type { Page } from '@playwright/test'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { loseAnswers, serverAway } from './support/lost-answers.ts'
import { mapPath } from './support/map.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { ADMIN, as, askedRelease, EDITOR, filesOf, makeKey, releasesPath } from './support/releases.ts'
import { leaveStudio, openStudio, studioPaths } from './support/studio.ts'
import { openCases, testsPath } from './support/tests.ts'
import { BOOK, INVOICE, stepOf, triesPath, TryRuntime } from './support/tries.ts'

test.beforeEach(async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  // 403: a filter in between. 404: what is deleted already. 409: somebody else was faster
  consoleGuard.allow(/status of (403|404|409|502)|net::ERR_FAILED/)
  await openStudio(page.request, org)
  // Keys and decisions need a sign-in of the last 15 minutes, and a run of all tests is longer
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

/** Not the ones of the inbox: the tests beside this one write to the same person. */
const toasts = (page: Page) => page.locator('[data-sonner-toast][data-type="error"]')
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const words = (page: Page, name: string) => page.locator(`[data-release-words="${name}"]`)
const release = (page: Page) => page.locator('article[data-release]')
const said = (page: Page) => page.locator('[data-tests-done]')
const list = (page: Page, name: string) => page.locator(`[data-case-list="${name}"]`)
const offline = (page: Page) => expect(page.getByText(en('cloud.common.offline')).first()).toBeVisible()

test('while the service starts again, each page says so until it can be read', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const why = page.locator('main').getByRole('alert').filter({ hasText: en('cloud.errors.unavailable') })
  const at = projectPath(org, project)
  const PAGES: Array<[path: string, reads: RegExp, there: string]> = [
    [studioPaths.home(org.slug), /\/studio$/, '[data-studio-home][data-ready]'],
    [at, new RegExp(`/studio/projects/${project.id}$`), '[data-studio-project][data-ready]'],
    [`${at}/code`, /\/versions\/1\/package$/, '[data-studio-code="1"][data-ready]'],
    [mapPath(org, project), /\/map$/, '[data-map-total]'],
    [mapPath(org, project, { entry: { kind: 'rule', id: 'refund-allowed' } }), /\/map\/entries\/rule\/refund-allowed$/, '[data-map-entry]'],
    [mapPath(org, project, { page: 'people' }), /\/map\/reviewers$/, '[data-map-people="0"]'],
    [triesPath(org, project), /\/tries$/, '[data-try-view="all"] [data-ready]'],
    [testsPath(org, project), /\/tests$/, '[data-tests-view="all"][data-ready]'],
    [`${at}/versions`, /\/sittings$/, '[data-version="1"]'],
    [releasesPath(org, project), /\/release$/, '[data-release-part="next"]'],
    [releasesPath(org, project, { page: 'key' }), /\/signing$/, '[data-key-page="none"]'],
    [`${at}/git`, /\/git$/, '[data-git-view][data-ready]'],
    [`${at}/assistant`, /\/assistant$/, '[data-studio-assistant][data-ready]'],
    [`${studioPaths.home(org.slug)}/runtimes`, /\/studio\/runtimes$/, '[data-studio-runtimes][data-ready]'],
  ]
  for (const [path, reads, there] of PAGES) {
    await test.step(path.replace(at, ''), async () => {
      const service = await serverAway(page, reads)
      await page.goto(path)
      await expect(why).toHaveCount(1)
      await expect(toasts(page)).toHaveCount(0)
      await expect(page.locator(there)).toHaveCount(0)
      await service.back()
      // the page asks again by itself as well, and can be faster than the press
      await page.locator('main').getByRole('button', { name: en('common.retry') }).click({ timeout: 10_000 }).catch(async (error: unknown) => { if (!(await page.locator(there).first().isVisible())) throw error })
      await expect(page.locator(there).first()).toBeVisible()
      await expect(why).toHaveCount(0)
    })
  }
})

test('a filter of the network, or a sign-in of it, answers with a page of its own: nobody reads that it is their role, or that something is gone', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const at = projectPath(org, project)
  const words = page.getByText(en('studio.errors.onTheWay'))
  const PAGES: Array<[path: string, reads: RegExp, there: string]> = [
    [studioPaths.home(org.slug), /\/studio$/, '[data-studio-home][data-ready]'],
    [at, new RegExp(`/studio/projects/${project.id}$`), '[data-studio-project][data-ready]'],
    [`${at}/code`, /\/versions\/1\/package$/, '[data-studio-code="1"][data-ready]'],
    [mapPath(org, project), /\/map$/, '[data-map-total]'],
    [releasesPath(org, project, { page: 'key' }), /\/signing$/, '[data-key-page="none"]'],
    [`${studioPaths.home(org.slug)}/runtimes`, /\/studio\/runtimes$/, '[data-studio-runtimes][data-ready]'],
  ]
  for (const [number, [path, reads, there]] of PAGES.entries()) {
    const status = [403, 404, 200][number % 3]!
    await test.step(`${status} ${path.replace(at, '')}`, async () => {
      const service = await serverAway(page, reads, status)
      await page.goto(path)
      await expect(page.locator('main').getByRole('alert').filter({ has: words })).toHaveCount(1)
      for (const wrong of ['studio.errors.notAllowed', 'studio.errors.gone'] as const) await expect(page.getByText(en(wrong))).toHaveCount(0)
      await service.back()
      await page.locator('main').getByRole('button', { name: en('common.retry') }).click({ timeout: 10_000 }).catch(async (error: unknown) => { if (!(await page.locator(there).first().isVisible())) throw error })
      await expect(page.locator(there).first()).toBeVisible()
    })
  }

  // what somebody has typed stays, and the next press does it once
  await page.goto(studioPaths.home(org.slug))
  await page.locator('[data-studio-new]').first().click()
  const box = page.getByRole('dialog')
  await box.getByRole('textbox').first().fill('Answer a letter')
  const filter = await serverAway(page, /\/studio\/projects$/, 403)
  await box.locator('button[type="submit"]').click()
  await expect(words.first()).toBeVisible()
  await expect(page.getByText(en('studio.errors.notAllowed'))).toHaveCount(0)
  await expect(box.getByRole('textbox').first()).toHaveValue('Answer a letter')
  await filter.back()
  await box.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/studio\/projects\/[0-9a-f-]{36}/)
  const all = await platformClient(page.request).call('studio.projects.list', { params: { orgId: org.id } })
  expect(all.projects.filter(({ title }) => title === 'Answer a letter')).toHaveLength(1)
})

test('one lost answer: the person notices nothing, and each thing happened once', async ({ page, org, addMember }) => {
  test.slow()
  const { project, asked } = await askedRelease(page, org, addMember)
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id }

  await page.goto(releasesPath(org, project, { release: asked.id }))
  await words(page, 'review').fill('I looked at the rule.')
  const approve = await loseAnswers(page, /\/approve$/, 1)
  await page.locator('[data-approve]').click()
  await expect(release(page)).toHaveAttribute('data-state', 'approved')
  await expect(page.locator('[data-release-done]')).toHaveText(en('studio.releases.done.approved'))
  const sign = await loseAnswers(page, /\/sign$/, 1)
  await page.locator('[data-sign-release]').click()
  await expect(release(page)).toHaveAttribute('data-state', 'published')
  await expect(page.locator('[data-release-done]')).toHaveText(en('studio.releases.done.published'))
  await expect(toasts(page)).toHaveCount(0)

  // an answer to a try that waits for one
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin')
  const { version } = await filesOf(page.request, org, project)
  const { tries: [one] } = await client.call('studio.tries.start', { params, body: { runtimeId: runtime.id, area: 'try-out', version, start: { kind: 'workflow', id: 'refund' }, models: [null], input: { invoiceId: 'INV-7', letter: 'It arrived broken.' } } })
  await runtime.take()
  await runtime.tell(one!.id, { steps: [INVOICE, BOOK] })
  await page.goto(triesPath(org, project, { open: one!.id }))
  const say = await loseAnswers(page, /\/say$/, 1)
  const answerOfThen = page.waitForResponse((response) => response.url().endsWith('/say') && response.headers()['idempotent-replayed'] === 'true')
  await stepOf(page, 'book').getByRole('button', { name: en('studio.try.ask.yes') }).click()
  await answerOfThen
  expect((await client.call('studio.tries.look', { params: { ...params, tryId: one!.id }, query: {} })).said).toHaveLength(1)
  await expect(stepOf(page, 'book').locator('[data-said]')).toHaveText(en('studio.try.ask.sent'))
  await expect(toasts(page)).toHaveCount(0)
  // each of them got lost once
  expect([approve.lost(), sign.lost(), say.lost()]).toEqual([1, 1, 1])

  // This page looks for itself every two seconds: without the service it says why there is nothing, and it needs no press when that is back
  const service = await serverAway(page, new RegExp(`/tries/${one!.id}$`))
  await page.reload()
  await expect(page.locator('main').getByRole('alert')).toHaveText(en('cloud.errors.unavailable'))
  await expect(page.locator('main').getByRole('button', { name: en('common.retry') })).toBeVisible()
  await service.back()
  await expect(stepOf(page, 'book').locator('[data-said]')).toHaveText(en('studio.try.ask.sent'))
  // it still looks every second, and Studio is turned off after the test
  await page.goto('about:blank')
})

test('answers get lost for longer: a release is taken back once, and a signing key is made once', async ({ page, org, addMember }) => {
  test.slow()
  const { project, asked } = await askedRelease(page, org, addMember)
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id }
  const path = releasesPath(org, project, { release: asked.id })
  await page.goto(path)
  await words(page, 'review').fill('I looked at the rule.')
  const approve = await loseAnswers(page, /\/approve$/)
  await page.locator('[data-approve]').click()
  // the page looks for itself, and what was written is not kept for a form that is gone
  await expect(release(page)).toHaveAttribute('data-state', 'approved')
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter((name) => name.includes('.release.review.')))).toEqual([])
  await approve.arrive()

  await page.locator('[data-sign-release]').click()
  await expect(release(page)).toHaveAttribute('data-state', 'published')
  await page.locator('[data-take-back]').click()
  const question = dialog(page, 'take-back-release')
  await words(page, 'take-back').fill('The limit is wrong.')
  const takeBack = await loseAnswers(page, /\/take-back$/)
  const press = question.getByRole('button', { name: en('studio.releases.takeBack.press') })
  await press.click()
  await expect(question.getByRole('alert')).toHaveText(en('cloud.common.offline'))
  await expect(release(page)).toHaveAttribute('data-state', 'taken_back')
  await expect(words(page, 'take-back')).toHaveValue('The limit is wrong.')
  await takeBack.arrive()
  await press.click()
  await expect(question).toHaveCount(0)
  await expect(page.locator('[data-release-done]')).toHaveText(en('studio.releases.done.takenBack'))
  await expect(page.locator('[data-release-step="taken_back"]')).toContainText('The limit is wrong.')

  // The page shows the new key although its answer got lost. The same press replaces the old one, and not the new one once more
  await page.goto(releasesPath(org, project, { page: 'key' }))
  await page.locator('[data-replace-key] > summary').click()
  await page.getByLabel(en('studio.releases.key.name')).fill('Key of 2028')
  const set = await loseAnswers(page, /\/signing\/key$/)
  const form = page.locator('[data-set-key]')
  await form.locator('button[type="submit"]').click()
  await offline(page)
  await expect(form.locator('[data-replaces]')).toContainText('Key of 2028')
  await set.arrive()
  await form.locator('button[type="submit"]').click()
  await expect(page.getByLabel(en('studio.releases.key.name'))).toHaveValue('')
  const signing = await client.call('studio.signing.get', { params: { orgId: params.orgId } })
  expect([signing.key?.name, signing.older.map(({ name }) => name)]).toEqual(['Key of 2028', ['Key of 2027']])
  // and after that the same name is a new key again
  await page.getByLabel(en('studio.releases.key.name')).fill('Key of 2028')
  await form.locator('button[type="submit"]').click()
  await expect(page.getByLabel(en('studio.releases.key.name'))).toHaveValue('')
  expect((await client.call('studio.signing.get', { params: { orgId: params.orgId } })).older).toHaveLength(2)
})

test('answers get lost for longer: a Runtime is there once, with its code, and that of a colleague is left alone', async ({ page, org, addMember }) => {
  await addMember(org, ADMIN, 'admin')
  const client = platformClient(page.request)
  const params = { orgId: org.id }
  const runtimes = async () => (await client.call('studio.runtimes.list', { params })).runtimes
  // one of this name was there before
  const old = await client.call('studio.runtimes.create', { params, body: { name: 'Berlin' } })
  await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
  await page.locator('[data-connect-runtime]').click()
  const connect = dialog(page, 'studio-connect-runtime')
  await connect.getByLabel(en('studio.runtimes.name')).fill('Berlin')
  const make = connect.getByRole('button', { name: en('studio.runtimes.code.make') })
  // and a colleague makes one at the same time
  const theirs = await as(ADMIN, (admin) => platformClient(admin).call('studio.runtimes.create', { params, body: { name: 'Berlin' } }))
  const answers = await loseAnswers(page, /\/studio\/runtimes$/)
  await make.click()
  await expect(connect.getByRole('alert')).toHaveText(en('cloud.common.offline'))
  // the list behind the dialog has it already
  await expect(page.locator('[data-studio-runtimes="3"]')).toBeVisible()
  await answers.arrive()
  await make.click()
  await expect(connect.locator('[data-pairing="waiting"]')).toBeVisible()
  expect(answers.lost()).toBe(1)
  const all = await runtimes()
  expect(all.map(({ name, state }) => [name, state])).toEqual(Array.from({ length: 3 }, () => ['Berlin', 'waiting']))
  // the codes of the other two are still the ones that somebody wrote down
  for (const { runtime, pairing } of [old, theirs]) expect(all.find(({ id }) => id === runtime.id)!.codeExpiresAt).toBe(pairing.expiresAt)

  // Somebody else removes one while this person was asked, or their own answer got lost: gone is gone
  await connect.getByRole('button', { name: en('common.close'), exact: true }).click()
  await page.locator(`[data-runtime="${theirs.runtime.id}"] [data-runtime-action="remove"]`).click()
  const remove = await loseAnswers(page, /\/studio\/runtimes\/[^/]+$/)
  const question = dialog(page, 'studio-runtime-remove')
  await question.getByRole('button', { name: en('studio.runtimes.remove.button') }).click()
  await expect(question.getByRole('alert')).toHaveText(en('cloud.common.offline'))
  await remove.arrive()
  await question.getByRole('button', { name: en('studio.runtimes.remove.button') }).click()
  await expect(question).toHaveCount(0)
  await expect(page.locator('[data-studio-runtimes="2"]')).toBeVisible()
})

test('answers get lost for longer: a case is decided once, somebody who was faster is named as that, and a deleted set is gone', async ({ page, org }) => {
  const client = platformClient(page.request)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const setId = await openCases(page.request, org, project, 3)
  const params = { orgId: org.id, projectId: project.id, setId }
  await page.goto(testsPath(org, project, { set: setId }))
  const open = page.locator('[data-cases="open"] [data-case]')
  await expect(open).toHaveCount(3)
  const decide = async (at: number, note: string) => {
    await open.nth(at).locator('[data-who="rule"]').check()
    await open.nth(at).locator('[data-decide-note]').fill(note)
    await open.nth(at).locator('[data-save-decision]').click()
  }
  const answers = await loseAnswers(page, /\/cases\/[0-9a-f]{16}$/)
  await decide(0, 'Finance decides.')
  await offline(page)
  await answers.arrive()
  await open.nth(0).locator('[data-save-decision]').click()
  await expect(said(page)).toHaveText(en('studio.tests.done.decided'))
  await expect(list(page, 'open')).toContainText('(2)')
  await expect(list(page, 'ready')).toContainText('(1)')
  expect((await client.call('studio.tests.cases', { params, query: { state: 'ready' } })).cases).toMatchObject([{ note: 'Finance decides.', revision: 2 }])

  // Somebody else really is faster: the case goes with a word, and the numbers are right
  const caseId = (await open.nth(1).getAttribute('data-case'))!
  await client.call('studio.tests.decide', { params: { ...params, caseId }, body: { revision: 1, who: 'nobody', note: 'Nobody can say.' } })
  await decide(1, 'I was second.')
  await expect(said(page)).toHaveText(en('studio.tests.decide.elsewhere'))
  await expect(page.locator(`[data-case="${caseId}"]`)).toHaveCount(0)
  await expect(list(page, 'open')).toContainText('(1)')
  await expect(list(page, 'left_out')).toContainText('(1)')
  await expect(page.getByRole('heading', { name: 'Refunds of 2027' })).toBeFocused()

  await page.locator('[data-delete-set]').click()
  const question = dialog(page, 'delete-test-set')
  const press = question.getByRole('button', { name: en('studio.tests.delete.confirm') })
  const remove = await loseAnswers(page, /\/tests\/sets\/[^/]+$/)
  await press.click()
  await expect(question.getByRole('alert')).toHaveText(en('cloud.common.offline'))
  await remove.arrive()
  await press.click()
  await expect(said(page)).toHaveText(en('studio.tests.done.deleted', { title: 'Refunds of 2027' }))
  await expect(page.locator('[data-no-sets]')).toBeVisible()
})
