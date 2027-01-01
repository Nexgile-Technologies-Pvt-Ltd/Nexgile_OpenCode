/**
 * The corners of the page Quality (PRV-2, docs/cloud/company-map-quality.md), on the local stack with a made-up company in its PostgreSQL and a scripted model:
 *
 * - Enter twice, two tabs, Back and Forward, a reload in the middle: each question is there once, one measurement goes on, and both tabs say the same.
 * - Answers that take five seconds, a server that falls, a line that is gone, a sign-in that ends: it says so, and what was typed is still there.
 * - The longest words, other scripts and `<b>`; 1280 pixels, 200 % zoom, 390 and 360 pixels; in German; the keyboard alone with less movement; a personal space.
 * - With 1,000 questions the page stands within a second, and finds one.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { MapKnownNew } from '@nexgile/platform-client'
import { shopCompany } from '../../../infra/dev/fake-warehouses/shop-company.ts'
import { answersWith, askable, counted, forgetOwnModel, ownSpace, questionOf, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { ask, bodyOf, change, closeShop, connect, setDatabases, type Shop } from './support/databases.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { setLanguages } from './support/languages.ts'
import { closeMessages } from './support/notices.ts'
import { freshOwner } from './support/notifications.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

// The language is the person's: one that other tests sign in with too would read German in the middle of them
test.use({ orgOwner: freshOwner('map-quality') })

const CUSTOMERS = 'How many customers do we have?'
const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.quality.${key}`, values)
const pathOf = (org: Pick<TestOrg, 'slug'>): string => `/o/${org.slug}/map/quality`

let shop: Shop | undefined
let connectionId = ''
let customers = ''
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  ;({ shop, connectionId } = await askable(page, org))
  customers = (await ask(page.request, org, connectionId, 'Customers', 'select count(*) as n from shop.customers where not is_test and deleted_at is null')).rows[0]![0]!
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

const shown = (page: Page) => expect(page.locator('[data-quality-page]')).toBeVisible({ timeout: 60_000 })
const open = async (page: Page, org: Pick<TestOrg, 'slug'>): Promise<void> => { await page.goto(pathOf(org)); await shown(page) }
const row = (page: Page, question: string) => page.locator('[data-question]').filter({ hasText: question })
const dialog = (page: Page) => page.locator('[data-settings-dialog="map-question"]')
const field = (page: Page, name: 'question-text' | 'known-number' | 'known-rows') => dialog(page).locator(`[data-${name}]`)
const measured = (page: Page) => expect(page.locator('[data-measuring]')).toHaveCount(0, { timeout: 90_000 })
const sourceOf = async (page: Page, org: TestOrg): Promise<string> => (await platformClient(page.request).call('companySources.list', { params: { orgId: org.id }, query: {} })).items[0]!.key
const add = (page: Page, org: TestOrg, question: string, known: MapKnownNew, sources: string[]) => platformClient(page.request).call('companyMap.quality.add', { params: { orgId: org.id }, body: { id: randomUUID(), question, known, sources } })
const all = async (page: Page, org: TestOrg): Promise<string[]> => (await platformClient(page.request).call('companyMap.quality.questions', { params: { orgId: org.id }, query: { limit: 100 } })).items.map(({ question }) => question)
async function fill(page: Page, question: string, number: string): Promise<void> {
  await page.locator('[data-add-question]').click()
  await field(page, 'question-text').fill(question)
  await field(page, 'known-number').fill(number)
  await dialog(page).locator('[data-known-source]').check()
}

test('Enter twice, two tabs, Back and Forward and a reload in the middle: one question, one measurement, and both tabs say the same', async ({ page, org, scriptedModel, consoleGuard }) => {
  // a question that was taken out in the other tab is changed once
  consoleGuard.allow(/status of 404/)
  const held: { promise: Promise<void>; go(): void } = (() => { let go = () => {}; const promise = new Promise<void>((done) => { go = done }); return { promise, go } })()
  const model = await scriptedModel(() => ({ ...counted(), holdUntil: held.promise }))
  await useModel(org, model)
  await open(page, org)
  await fill(page, CUSTOMERS, customers)
  await Promise.all([page.keyboard.press('Enter'), page.keyboard.press('Enter'), dialog(page).locator('[data-save-question]').click({ force: true, timeout: 5_000 }).catch(() => {})])
  await expect(dialog(page)).toHaveCount(0)
  await expect(row(page, CUSTOMERS)).toHaveCount(1)
  expect(await all(page, org)).toEqual([CUSTOMERS])

  // two tabs order at the same moment, and it is one measurement
  const other = await page.context().newPage()
  await other.setViewportSize(WIDE)
  await open(other, org)
  await Promise.all([page.locator('[data-measure-now]').click(), other.locator('[data-measure-now]').click()])
  for (const tab of [page, other]) await expect(tab.locator('[data-measuring]')).toBeVisible({ timeout: 30_000 })
  await expect(other.locator('[data-refused]')).toHaveCount(0)
  await expect(page.locator('[data-refused]')).toHaveCount(0)

  // a reload, away and back: it goes on, and the page says where it is
  await page.reload()
  await expect(page.locator('[data-measuring]')).toBeVisible({ timeout: 60_000 })
  await page.getByRole('link', { name: en('companyMap.tabs.graph') }).click()
  await expect(page.locator('[data-quality-page]')).toHaveCount(0)
  await page.goBack()
  await expect(page.locator('[data-measuring]')).toBeVisible({ timeout: 60_000 })
  await page.goForward()
  await expect(page.locator('[data-quality-page]')).toHaveCount(0)
  await page.goBack()
  await shown(page)
  held.go()
  for (const tab of [page, other]) {
    await measured(tab)
    await expect(row(tab, CUSTOMERS)).toHaveAttribute('data-verdict', 'right')
  }
  // other work of the map may ask the model at the same time, such as what reads the notes
  expect(model.requests.filter(({ body }) => questionOf(body).includes(CUSTOMERS)).length, 'asked once, though two tabs ordered it').toBe(1)

  // taken out in the other tab while its form is open here
  await row(page, CUSTOMERS).locator('[data-why]').click()
  await row(page, CUSTOMERS).locator('[data-change-question]').click()
  await platformClient(other.request).call('companyMap.quality.remove', { params: { orgId: org.id, questionId: (await row(page, CUSTOMERS).getAttribute('data-question'))! } })
  await field(page, 'known-number').fill('7')
  await dialog(page).locator('[data-save-question]').click()
  await expect(dialog(page).locator('[data-refused]')).toBeVisible()
  await expect(field(page, 'known-number')).toHaveValue('7')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-question]')).toHaveCount(0)
  expect(await all(page, org)).toEqual([])
  await other.close()
})

test('answers that take five seconds, a server that falls, a line that is gone and a sign-in that ends: it says so, and what was typed is still there', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of (401|403|404|500)|Failed to load resource|net::ERR/)
  const path = '**/company-map/quality'
  const broken = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up', requestId: 'made-up' } }) }
  await page.route(path, async (route) => { await new Promise((done) => setTimeout(done, 5_000)); await route.continue().catch(() => {}) })
  await page.goto(pathOf(org))
  await expect(page.getByRole('status').filter({ hasText: en('companyMap.loading') }).first()).toBeVisible({ timeout: 30_000 })
  await shown(page)
  await page.unroute(path)

  // the page itself cannot be read: one sentence, and Try again
  await page.route(path, (route) => route.fulfill(broken))
  await page.goto('about:blank')
  await page.goto(pathOf(org))
  const again = page.getByRole('button', { name: en('cloud.common.tryAgain') }).first()
  await expect(again).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('main')).not.toContainText('made up')
  await shot(page, 'not-read')
  await page.unroute(path)
  await again.click()
  await shown(page)

  // a question is sent: it takes five seconds, then the server falls, then the line is gone
  await fill(page, CUSTOMERS, customers)
  const save = dialog(page).locator('[data-save-question]')
  const questions = '**/company-map/quality/questions'
  const sent: string[] = []
  for (const how of ['slow', 'falls', 'gone'] as const) {
    await page.route(questions, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      sent.push((route.request().postDataJSON() as { id: string }).id)
      if (how === 'gone') return route.abort('connectionfailed')
      if (how === 'slow') await new Promise((done) => setTimeout(done, 5_000))
      return route.fulfill(broken)
    })
    await save.click()
    if (how === 'slow') {
      await expect(save).toHaveText(words('dialog.saving'))
      await expect(save).toBeDisabled()
    }
    await expect(dialog(page).locator('[data-refused]')).toBeVisible({ timeout: 60_000 })
    await expect(dialog(page)).not.toContainText('made up')
    await expect(field(page, 'question-text')).toHaveValue(CUSTOMERS)
    await expect(save).toBeEnabled()
    await page.unroute(questions)
  }
  expect(new Set(sent).size, 'the same question each time, so that it is there once').toBe(1)
  await shot(page, 'not-saved')
  await inBothThemes(page)

  // the sign-in ends: after a new one the words are there again
  await signInEnds(page, save)
  await signInAs(page, org.owner.email, pathOf(org))
  await expect(page.locator('[data-kept-typing]').getByText(CUSTOMERS)).toBeVisible({ timeout: 30_000 })
  expect(await all(page, org)).toEqual([])
  await page.locator('[data-kept-small]').click()
  await page.locator('[data-add-question]').click()
  await expect(field(page, 'question-text')).toHaveValue(CUSTOMERS)
  await field(page, 'known-number').fill(customers)
  await dialog(page).locator('[data-known-source]').check()
  await save.click()
  await expect(row(page, CUSTOMERS)).toBeVisible()
  await expect(page.locator('[data-kept-typing]')).toHaveCount(0)
})

/** With letters of several scripts and signs that a browser could take for its own. */
const ODD = `<b>Größe</b> 😀 כמה לקוחות & كم عدد العملاء "x" ${'w'.repeat(150)}`
test('the longest words, other scripts and markup; 1280 pixels, 200 %, 390 and 360 pixels; in German', async ({ page, org }) => {
  // one that comes while a screen is measured is not of this page
  await closeMessages(page)
  await change(page.request, org, connectionId, { name: ODD.slice(0, 60) })
  const source = await sourceOf(page, org)
  await add(page, org, ODD, { kind: 'rows', rows: Array.from({ length: 100 }, (_, at) => ({ label: `${ODD.slice(0, 190)} ${at}`, is: `${'9'.repeat(30)}.${at + 10}` })), ranked: true }, [source])
  await add(page, org, 'ß'.repeat(1_000), { kind: 'none' }, [])
  for (let n = 1; n <= 7; n += 1) await add(page, org, `Number ${n}?`, { kind: 'number', is: `-${'8'.repeat(40)}`, also: ['1.5', '2.5', '3.5'] }, [source])
  const client = platformClient(page.request)
  await setLanguages(page.request, org, true)
  try {
    for (const language of [null, 'de'] as const) {
      await client.call('me.update', { body: { language } })
      await open(page, org)
      await expect(page.locator('html')).toHaveAttribute('lang', language ?? 'en')
      await expect(row(page, 'Größe').locator('p').first()).toHaveText(ODD)
      await expect(page.locator('main b')).toHaveCount(0)
      await row(page, 'Größe').locator('[data-why]').click()
      for (const [viewport, what] of [[{ width: 1280, height: 720 }, '1280 pixels'], [{ width: 1366, height: 768 }, '1366 pixels'], [{ width: 640, height: 450 }, '200 %'], [{ width: 390, height: 844 }, '390 pixels'], [{ width: 360, height: 780 }, '360 pixels']] as const) {
        await page.setViewportSize(viewport)
        await expectNoSidewaysScroll(page, `the page at ${what} (${language})`)
        expect([what, language, (await onPhone(page)).wide]).toEqual([what, language, []])
        await row(page, 'Größe').locator('[data-change-question]').click()
        await expect(field(page, 'known-rows')).toBeVisible()
        await expectNoSidewaysScroll(page, `the form at ${what} (${language})`)
        const inForm = await onPhone(page)
        expect([what, language, inForm.wide]).toEqual([what, language, []])
        if (viewport.width < 400) expect([what, language, inForm.small]).toEqual([what, language, []])
        if (viewport.width === 360) await inBothThemes(page)
        await page.keyboard.press('Escape')
        await expect(dialog(page)).toHaveCount(0)
      }
      // the tabs of the map and the frame around the page are not of this page
      expect((await onPhone(page)).small.filter((one) => !/data-map-tab|data-org-switcher|data-notification-bell|data-help-menu|"Nexgile Code"/.test(one))).toEqual([])
      await shot(page, `narrow-${language ?? 'en'}`)
      await inBothThemes(page)
      await page.setViewportSize(WIDE)
    }
  } finally {
    await client.call('me.update', { body: { language: null } })
    await setLanguages(page.request, org, false)
  }
})

test('the whole way with the keyboard alone, with less movement: add, measure, look at it, change it, take it out', async ({ page, org, scriptedModel }) => {
  await useModel(org, await scriptedModel(answersWith([['customers', counted()]])))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page, org)
  const focused = page.locator(':focus')
  const isSeen = async (what: string) => {
    await expect(focused, what).toHaveCount(1)
    expect([what, await focused.evaluate((one) => { const box = one.getBoundingClientRect(); return one !== document.body && box.width > 0 && box.height > 0 && box.top < window.innerHeight && box.bottom > 0 })]).toEqual([what, true])
  }
  /** Tab until the thing has the focus; it is in sight then. */
  const tabTo = async (selector: string, key = 'Tab') => {
    for (let n = 0; n < 80; n += 1) {
      if (await focused.count() > 0 && await focused.evaluate((one, wanted) => one.matches(wanted), selector)) return isSeen(selector)
      await page.keyboard.press(key)
    }
    throw new Error(`The focus never came to ${selector}`)
  }
  await tabTo('[data-add-question]')
  await page.keyboard.press('Enter')
  await expect(field(page, 'question-text')).toBeFocused()
  await page.keyboard.type(CUSTOMERS)
  await tabTo('[data-known-number]')
  await page.keyboard.type('3')
  await tabTo('[data-known-source]')
  await page.keyboard.press('Space')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-question-said]')).toHaveText(words('said.added'))
  await isSeen('after it was added')

  await tabTo('[data-measure-now]', 'Shift+Tab')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-measuring]')).toBeVisible()
  expect(await page.evaluate(() => document.getAnimations().filter((one) => one.playState === 'running').length)).toBe(0)
  await measured(page)
  await isSeen('after the measurement')
  await expect(row(page, CUSTOMERS)).toHaveAttribute('data-verdict', 'wrong')

  await tabTo('[data-why]')
  await page.keyboard.press('Enter')
  await expect(row(page, CUSTOMERS).locator('[data-now]')).toContainText(Number(customers).toLocaleString('en'), { timeout: 30_000 })
  await tabTo('[data-change-question]')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(row(page, CUSTOMERS).locator('[data-change-question]')).toBeFocused()
  await page.keyboard.press('Enter')
  await tabTo('[data-known-number]')
  await page.keyboard.press('Control+A')
  await page.keyboard.type(customers)
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-question-said]')).toHaveText(words('said.changed'))
  await isSeen('after it was changed')

  await tabTo('[data-remove-question]')
  await page.keyboard.press('Enter')
  await tabTo('[data-confirm]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-question]')).toHaveCount(0)
  // the button went with its line, and the focus is not lost
  await isSeen('after it was taken out')
})

test('a personal space: one person has the whole of it, and no word is about an organisation', async ({ org, browser, scriptedModel }) => {
  const context = await browser.newContext({ viewport: WIDE })
  const page = await context.newPage()
  const space = await ownSpace(page, org)
  const client = platformClient(page.request)
  const speaksOfNoOrganisation = async (where: string) =>
    expect(await page.locator('main, [role="dialog"]').allInnerTexts().then((texts) => texts.join('\n')), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|colleague|everybody|whoever|\bothers\b/i)
  await Promise.all([setDatabases(page.request, space, true), setCompanyMap(page, space, true)])
  await forgetOwnModel(page, space)
  const own = { connection: '', model: '' }
  try {
    // the space of this person is the same one in every run: a source, a question or a measurement of an earlier one is not of this one
    const { running } = await client.call('companyMap.quality.get', { params: { orgId: space.id } })
    if (running) await client.call('companyMap.quality.stop', { params: { orgId: space.id, measureId: running.id }, body: {} })
    for (const { id } of (await client.call('companyMap.quality.questions', { params: { orgId: space.id }, query: {} })).items) await client.call('companyMap.quality.remove', { params: { orgId: space.id, questionId: id } })
    for (const { key } of (await client.call('companySources.list', { params: { orgId: space.id }, query: {} })).items) await client.call('companySources.delete', { params: { orgId: space.id, source: key } })
    await open(page, space)
    await speaksOfNoOrganisation('nothing there yet')
    own.connection = (await connect(page.request, space, bodyOf(shop!, { name: 'company' }))).id
    await change(page.request, space, own.connection, { seen: { schemas: [...shopCompany().schemas], tables: [] } })
    await open(page, space)
    await fill(page, CUSTOMERS, '3')
    await speaksOfNoOrganisation('the form')
    await dialog(page).locator('[data-save-question]').click()
    await expect(row(page, CUSTOMERS)).toBeVisible()
    await speaksOfNoOrganisation('no model')
    const { model } = await scriptedModel(answersWith([[CUSTOMERS, counted()]]))
    own.model = (await client.call('ai.connections.create', {
      params: { orgId: space.id }, body: { slug: 'quick-ask', name: 'Quick', presetId: 'deepseek', providerType: 'pi', models: [`direct/${model}`], defaultModel: `direct/${model}`, apiKey: 'made-up-key-0123456789', workspaceScope: 'all' },
    })).connection.id
    await open(page, space)
    await page.locator('[data-measure-now]').click()
    await expect(row(page, CUSTOMERS)).toHaveAttribute('data-verdict', 'wrong', { timeout: 60_000 })
    await measured(page)
    await row(page, CUSTOMERS).locator('[data-why]').click()
    await expect(row(page, CUSTOMERS).locator('[data-now]')).toBeVisible({ timeout: 30_000 })
    await speaksOfNoOrganisation('a wrong answer')
    await shot(page, 'personal')
    await row(page, CUSTOMERS).locator('[data-remove-question]').click()
    await speaksOfNoOrganisation('taking it out')
    await page.locator('[data-confirm]').click()
    await expect(page.locator('[data-question]')).toHaveCount(0)
  } finally {
    if (own.model) await client.call('ai.connections.delete', { params: { orgId: space.id, connectionId: own.model } })
    if (own.connection) await client.call('data.delete', { params: { orgId: space.id, connectionId: own.connection } })
    await Promise.all([setDatabases(page.request, space, false), setCompanyMap(page, space, false)])
    await context.close()
  }
})

test('@speed with 1,000 questions the page stands within a second and finds one', async ({ page, org }) => {
  test.setTimeout(300_000)
  const source = await sourceOf(page, org)
  for (let from = 0; from < 1_000; from += 20) await Promise.all(Array.from({ length: 20 }, (_, at) => add(page, org, `How many customers came in week ${from + at}?`, { kind: 'number', is: String(from + at), also: [] }, [source])))
  const times: Record<'page' | 'find', number[]> = { page: [], find: [] }
  await open(page, org)
  await expect(page.locator('[data-known-questions="1000"]')).toBeVisible()
  // as many as there may be: it says so, and no more can be written
  await expect(page.locator('[data-add-question]')).toBeDisabled()
  await expect(page.getByText(words('refused.tooMany'))).toBeVisible()
  await expect(page.locator('[data-more-questions]')).toBeVisible()
  const first = await page.locator('[data-question]').count()
  await page.locator('[data-more-questions]').click()
  await expect(page.locator('[data-question]')).toHaveCount(first * 2)
  await expectNoSidewaysScroll(page, 'the long list')
  for (let n = 0; n < 20; n += 1) {
    await page.goto('about:blank')
    await page.goto(pathOf(org), { waitUntil: 'commit' })
    // by the clock of the page: how often Playwright looks is no part of it
    times.page.push(await page.evaluate(async (many) => {
      while (document.querySelectorAll('[data-question]').length < many) await new Promise(requestAnimationFrame)
      return Math.round(performance.now())
    }, first))
    const begun = performance.now()
    await page.getByRole('searchbox').fill(`week ${700 + n}?`)
    await expect(page.locator('[data-question]')).toHaveCount(1)
    times.find.push(performance.now() - begun)
  }
  const p95 = Object.fromEntries(Object.entries(times).map(([kind, every]) => [kind, percentile(every, 0.95)])) as Record<keyof typeof times, number>
  test.info().annotations.push({ type: 'p95 in ms', description: JSON.stringify(p95) })
  console.log('p95 in ms', JSON.stringify(p95))
  if (!await budgetCounts(page)) return
  expect(p95.page).toBeLessThan(1_000)
  expect(p95.find).toBeLessThan(1_000)
})
