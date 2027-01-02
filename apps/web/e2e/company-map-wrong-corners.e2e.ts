/**
 * The corners of "This is wrong" (DRF-5, docs/cloud/company-map-wrong-answers.md), on the local stack with one company in two systems and a scripted model:
 *
 * - Enter twice, two tabs, a reload, Back and Forward while the agent looks: it is said once, looked at once, and both tabs say the same.
 * - Answers that take five seconds, a server that falls, a line that is gone, a sign-in that ends: it says so, and what was typed is still there.
 * - The longest words, other scripts and `<b>`; 1280 pixels, 200 % zoom, 390 and 360 pixels; in German; the keyboard alone with less movement; a personal space.
 * - With 1,000 entries and 1,000 questions of which somebody said it, the page Quality stands within a second.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { answersWith, ask as askIt, call, ended, openAsk, questionOf, setCompanyMap, useModel } from './support/company-map-ask.ts'
import { ANSWERS, became, BILLED, button, dialog, EDITOR, INVOICES, isLook, openBefore, openQuality, plantMistake, say, takeAway, words, WRONG, wrongs } from './support/company-map-wrong.ts'
import { approveAll, asPerson, readEntry, sendDrafts } from './support/company-map.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { fillWrong, setDatabases } from './support/databases.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { setLanguages } from './support/languages.ts'
import { freshOwner } from './support/notifications.ts'
import { signInNew, STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { CUSTOMERS, twoSources, type TwoSources } from './support/two-sources.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

// The language is the person's: one that other tests sign in with too would read German in the middle of them
test.use({ orgOwner: freshOwner('map-wrong') })

let sources: TwoSources | undefined
test.beforeEach(async ({ page, org, addMember, browser }, { title }) => {
  test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not')
  test.setTimeout(300_000)
  if (!title.startsWith('a personal space')) sources = await plantMistake(page, org, { addMember, browser })
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  if (sources) await takeAway(page, org, sources)
  sources = undefined
})
const field = (page: Page, name: 'words' | 'number') => dialog(page).locator(`[data-wrong-${name}]`)
const send = (page: Page) => dialog(page).locator('[data-send-wrong]')
/** The agent finds nothing when it asks its model why an answer is wrong. */
const findsNothing = answersWith(ANSWERS)
const nothing = (body: unknown) => (isLook(questionOf(body)) ? call('finish', { verdict: 'unknown' }) : findsNothing(body as never))
const SAID = '**/company-map/wrong-answers'

test('Enter twice, two tabs, a reload and Back and Forward while the agent looks: said once, looked at once, and both tabs say the same', async ({ page, org, scriptedModel }) => {
  const held: { promise: Promise<void>; go(): void } = (() => { let go = () => {}; const promise = new Promise<void>((done) => { go = done }); return { promise, go } })()
  const model = await scriptedModel((body) => (isLook(questionOf(body)) ? { ...call('finish', { verdict: 'unknown' }), holdUntil: held.promise } : findsNothing(body)))
  await useModel(org, model)
  await openAsk(page, org)
  const one = await askIt(page, BILLED)
  await ended(one, 'card')
  const id = (await one.getAttribute('data-asked'))!
  const sent: string[] = []
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().endsWith('/company-map/wrong-answers')) sent.push((request.postDataJSON() as { id: string }).id) })
  await button(one).click()
  await field(page, 'words').fill('There have to be fewer.')
  await field(page, 'number').fill('371')
  await Promise.all([page.keyboard.press('Enter'), page.keyboard.press('Enter'), send(page).click({ force: true, timeout: 5_000 }).catch(() => {})])
  await expect(dialog(page)).toHaveCount(0)
  expect(new Set(sent).size, 'one thing was said').toBe(1)
  await expect(became(one)).toHaveAttribute('data-wrong-state', 'looking')

  const other = await page.context().newPage()
  await other.setViewportSize(WIDE)
  await expect(became(await openBefore(other, org, id))).toHaveAttribute('data-wrong-state', 'looking')
  const reloaded = await openBefore(page, org, id)
  await expect(became(reloaded)).toHaveAttribute('data-wrong-state', 'looking')
  await became(reloaded).locator('[data-wrong-more]').click()
  await expect(wrongs(page)).toHaveAttribute('data-wrong-state', 'looking')
  await page.goBack()
  await expect(became(reloaded)).toHaveAttribute('data-wrong-state', 'looking')
  await page.goForward()
  await expect(wrongs(page)).toHaveAttribute('data-wrong-state', 'looking')
  await expect(wrongs(page).locator('[data-wrong-look], [data-wrong-no]')).toHaveCount(0)
  held.go()
  // neither tab is touched: each hears it by itself
  await expect(wrongs(page)).toHaveAttribute('data-wrong-state', 'unsure', { timeout: 90_000 })
  await expect(other.locator('[data-answer-card] [data-wrong-state]')).toHaveAttribute('data-wrong-state', 'unsure', { timeout: 90_000 })
  await expect(wrongs(page)).toHaveCount(1)
  expect(model.requests.filter(({ body }) => isLook(questionOf(body))).length, 'the model was asked once why').toBe(1)

  // "No" in both tabs at the same moment: one decision, and nobody reads an error
  await openQuality(other, org)
  await Promise.all([page, other].map((tab) => wrongs(tab).locator('[data-wrong-no]').click()))
  for (const tab of [page, other]) await expect(wrongs(tab).locator('[data-wrong-told]')).toHaveText(words('card.state.refused'))
  await other.close()
})

test('answers that take five seconds, a server that falls, a line that is gone and a sign-in that ends: it says so, and what was typed is still there', async ({ page, org, scriptedModel, consoleGuard }) => {
  consoleGuard.allow(/status of (401|403|404|500)|Failed to load resource|net::ERR/)
  await useModel(org, await scriptedModel(nothing))
  const broken = { status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up', requestId: 'made-up' } }) }
  await openAsk(page, org)
  const one = await askIt(page, BILLED)
  await ended(one, 'card')
  const where = new URL(page.url())
  await button(one).click()
  const SAYS = 'A customer with three invoices counts three times.'
  await field(page, 'words').fill(SAYS)
  await field(page, 'number').fill('371')
  const sent: string[] = []
  for (const how of ['slow', 'falls', 'gone'] as const) {
    await page.route(SAID, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      sent.push((route.request().postDataJSON() as { id: string }).id)
      if (how === 'gone') return route.abort('connectionfailed')
      if (how === 'slow') await new Promise((done) => setTimeout(done, 5_000))
      return route.fulfill(broken)
    })
    await send(page).click()
    if (how === 'slow') {
      await expect(send(page)).toHaveText(words('dialog.sending'))
      await expect(send(page)).toBeDisabled()
    }
    await expect(dialog(page).locator('[data-refused]')).toBeVisible({ timeout: 60_000 })
    await expect(dialog(page)).not.toContainText('made up')
    await expect(field(page, 'words')).toHaveValue(SAYS)
    await expect(send(page)).toBeEnabled()
    await page.unroute(SAID)
  }
  expect(new Set(sent).size, 'the same one each time, so that it is there once').toBe(1)
  await shot(page, 'wrong-not-sent')
  await inBothThemes(page)

  // the sign-in ends: after a new one the words are there again
  await signInEnds(page, send(page))
  await signInAs(page, org.owner.email, `${where.pathname}${where.search}`)
  await expect(page.locator('[data-kept-typing]').getByText(SAYS)).toBeVisible({ timeout: 30_000 })
  await page.locator('[data-kept-small]').click()
  await button(one).click()
  await expect(field(page, 'words')).toHaveValue(SAYS)
  await field(page, 'number').fill('371')
  await send(page).click()
  await expect(became(one)).toHaveAttribute('data-wrong-state', 'unsure', { timeout: 90_000 })
  await expect(page.locator('[data-kept-typing]')).toHaveCount(0)

  // the card on the page Quality cannot be read: one sentence and Try again, and the rest of the page stands there
  await page.route(`${SAID}?*`, (route) => route.fulfill(broken))
  await openQuality(page, org)
  const card = page.locator('[data-somebody-said]')
  await expect(card.getByRole('button', { name: en('cloud.common.tryAgain') })).toBeVisible({ timeout: 60_000 })
  await expect(card).not.toContainText('made up')
  await expect(page.locator('[data-add-question]')).toBeVisible()
  await shot(page, 'wrong-not-read')
  await page.unroute(`${SAID}?*`)
  await card.getByRole('button', { name: en('cloud.common.tryAgain') }).click()
  await expect(wrongs(page)).toHaveCount(1)
  // a decision that does not come through
  await page.route('**/company-map/wrong-answers/*/*', (route) => route.fulfill(broken))
  await wrongs(page).locator('[data-wrong-no]').click()
  await expect(page.locator('[data-sonner-toast]')).toBeVisible()
  await expect(page.locator('[data-sonner-toast]')).not.toContainText('made up')
  await expect(wrongs(page)).toHaveAttribute('data-wrong-state', 'unsure')
  await page.unroute('**/company-map/wrong-answers/*/*')
  await wrongs(page).locator('[data-wrong-no]').click()
  await expect(wrongs(page).locator('[data-wrong-told]')).toHaveText(words('card.state.refused'))
})

/** With letters of several scripts and signs that a browser could take for its own. */
const ODD = `<b>Größe</b> 😀 כמה לקוחות & كم عدد العملاء "x" ${'w'.repeat(150)}`
test('the longest words, other scripts and markup; 1280 pixels, 200 %, 390 and 360 pixels; in German', async ({ page, org, scriptedModel }) => {
  await useModel(org, await scriptedModel((body) => (isLook(questionOf(body)) ? call('finish', { verdict: 'unknown' }) : ANSWERS[0][1])))
  const said = await say(page, org, { question: `${BILLED} ${ODD}`, said: `${ODD} ${'ß'.repeat(370)}`, right: `-${'9'.repeat(40)}` })
  await expect(became(said)).toHaveAttribute('data-wrong-state', 'unsure', { timeout: 90_000 })
  const id = (await said.getAttribute('data-asked'))!
  // and one that has something to decide
  await expect(became(await say(page, org, { question: `${BILLED} Of ${ODD}`, right: String(CUSTOMERS) }))).toHaveAttribute('data-wrong-state', 'found', { timeout: 90_000 })
  const client = platformClient(page.request)
  await setLanguages(page.request, org, true)
  const sizes = [[{ width: 1280, height: 720 }, '1280 pixels'], [{ width: 640, height: 450 }, '200 %'], [{ width: 390, height: 844 }, '390 pixels'], [{ width: 360, height: 780 }, '360 pixels']] as const
  try {
    for (const language of [null, 'de'] as const) {
      await client.call('me.update', { body: { language } })
      await openQuality(page, org)
      await expect(page.locator('html')).toHaveAttribute('lang', language ?? 'en')
      await expect(wrongs(page)).toHaveCount(2)
      await expect(wrongs(page).filter({ hasText: 'ßßß' }).locator('[data-wrong-voice]')).toContainText(ODD)
      await expect(page.locator('main b')).toHaveCount(0)
      for (const [viewport, what] of sizes) {
        await page.setViewportSize(viewport)
        await expectNoSidewaysScroll(page, `the page at ${what} (${language})`)
        const { wide, small } = await onPhone(page)
        expect([what, language, wide]).toEqual([what, language, []])
        // the tabs of the map and the frame around the page are not of this page
        if (viewport.width < 400) expect([what, language, small.filter((one) => !/data-map-tab|data-org-switcher|data-notification-bell|data-help-menu|"Nexgile Code"/.test(one))]).toEqual([what, language, []])
      }
      await shot(page, `wrong-narrow-${language ?? 'en'}`)
      await inBothThemes(page)
      const one = await openBefore(page, org, id)
      for (const [viewport, what] of sizes) {
        await page.setViewportSize(viewport)
        await expectNoSidewaysScroll(page, `the answer at ${what} (${language})`)
        await button(one).click()
        await expect(field(page, 'number')).toBeVisible()
        await expectNoSidewaysScroll(page, `the window at ${what} (${language})`)
        const { wide, small } = await onPhone(page)
        expect([what, language, wide]).toEqual([what, language, []])
        if (viewport.width < 400) expect([what, language, small]).toEqual([what, language, []])
        if (viewport.width === 360) { await shot(page, `wrong-window-${language ?? 'en'}`); await inBothThemes(page) }
        await page.keyboard.press('Escape')
        await expect(dialog(page)).toHaveCount(0)
      }
      await page.setViewportSize(WIDE)
    }
  } finally {
    await client.call('me.update', { body: { language: null } })
    await setLanguages(page.request, org, false)
  }
})

test('the whole way with the keyboard alone, with less movement: say it, take it back, say it again, look at the change', async ({ page, org, scriptedModel }) => {
  await useModel(org, await scriptedModel(nothing))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openAsk(page, org)
  const one = await askIt(page, BILLED)
  await ended(one, 'card')
  const focused = page.locator(':focus')
  const isSeen = async (what: string) => {
    await expect(focused, what).toHaveCount(1)
    expect([what, await focused.evaluate((at) => { const box = at.getBoundingClientRect(); return at !== document.body && box.width > 0 && box.height > 0 && box.top < window.innerHeight && box.bottom > 0 })]).toEqual([what, true])
  }
  /** Tab until the thing has the focus; it is in sight then. */
  const tabTo = async (selector: string, key = 'Tab') => {
    for (let n = 0; n < 80; n += 1) {
      if (await focused.count() > 0 && await focused.evaluate((at, wanted) => at.matches(wanted), selector)) return isSeen(selector)
      await page.keyboard.press(key)
    }
    throw new Error(`The focus never came to ${selector}`)
  }
  const sayIt = async () => {
    await tabTo('[data-this-is-wrong]')
    await page.keyboard.press('Enter')
    await expect(field(page, 'words')).toBeFocused()
    await page.keyboard.type('Each customer once.')
    await tabTo('[data-wrong-number]')
    await page.keyboard.type(String(CUSTOMERS))
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toHaveCount(0)
    await expect(button(one)).toBeFocused()
  }
  await sayIt()
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((at) => at.playState === 'running').length)).toBe(0)
  await expect(became(one)).toHaveAttribute('data-wrong-state', 'found', { timeout: 90_000 })
  await tabTo('[data-wrong-take-back]')
  await page.keyboard.press('Enter')
  await expect(became(one)).toHaveCount(0)
  // the button went with its line, and the focus is not lost
  await isSeen('after it was taken back')
  await sayIt()
  await expect(became(one)).toHaveAttribute('data-wrong-state', 'found', { timeout: 90_000 })
  await tabTo('[data-wrong-more]')
  await page.keyboard.press('Enter')
  await expect(wrongs(page)).toBeFocused()
  await tabTo('[data-wrong-look]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-entry-part="proposals"]')).toBeFocused({ timeout: 30_000 })
  await isSeen('the change beside its entry')
})

test('a personal space: one person has the whole of it, and no word is about an organisation', async ({ org, browser, scriptedModel }) => {
  const context = await browser.newContext({ viewport: WIDE })
  const page = await context.newPage()
  // somebody of their own, so that nothing stands there from a run before: a personal space stays with its account
  const email = `wrong-${randomBytes(4).toString('hex')}@example.test`
  await signInNew(page, email, '/')
  const client = platformClient(page.request)
  const { org: personal } = await client.call('me.personalSpace.create', {})
  const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email } }
  const params = { orgId: space.id }
  const speaksOfNoOrganisation = async (where: string) =>
    expect(await page.locator('main, [role="dialog"]').allInnerTexts().then((texts) => texts.join('\n')), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|colleague|everybody|whoever|somebody who looks after|\bothers\b/i)
  await Promise.all([setDatabases(page.request, space, true), setCompanyMap(page, space, true)])
  const own = { model: '', sources: undefined as TwoSources | undefined }
  try {
    own.sources = await twoSources(page, space)
    const { model } = await scriptedModel(nothing)
    own.model = (await client.call('ai.connections.create', {
      params, body: { slug: 'quick-wrong', name: 'Quick', presetId: 'deepseek', providerType: 'pi', models: [`direct/${model}`], defaultModel: `direct/${model}`, apiKey: 'made-up-key-0123456789', workspaceScope: 'all' },
    })).connection.id
    await openQuality(page, space)
    await speaksOfNoOrganisation('nothing was said yet')
    await sendDrafts(page, space, [WRONG])
    await approveAll(page, space, ['number/billed-customers'])
    await openAsk(page, space)
    const one = await askIt(page, BILLED)
    await ended(one, 'card')
    await button(one).click()
    await speaksOfNoOrganisation('the window')
    await field(page, 'number').fill(String(CUSTOMERS))
    await send(page).click()
    await expect(became(one)).toHaveAttribute('data-wrong-state', 'found', { timeout: 90_000 })
    await speaksOfNoOrganisation('below the answer')
    await openQuality(page, space)
    await speaksOfNoOrganisation('what the agent proposes')
    await shot(page, 'wrong-personal')
    await wrongs(page).locator('[data-wrong-look]').click()
    await expect(page.locator('[data-entry-part="proposals"]')).toBeFocused({ timeout: 30_000 })
    await page.locator('[data-entry-part="proposals"] [data-decide="take"]').click()
    await expect.poll(async () => (await readEntry(page, space, 'number/billed-customers')).content.formula).toBe('count_different(customer_no)')
    await approveAll(page, space, ['number/billed-customers'])
    await openQuality(page, space)
    await page.locator('[data-wrong-only]').click()
    await expect(wrongs(page).first()).toHaveAttribute('data-wrong-state', 'better', { timeout: 150_000 })
    await speaksOfNoOrganisation('what ended')
  } finally {
    if (own.model) await client.call('ai.connections.delete', { params: { ...params, connectionId: own.model } })
    await own.sources?.close()
    await Promise.all([setDatabases(page.request, space, false), setCompanyMap(page, space, false)])
    await context.close()
  }
})

test('@speed with 1,000 entries and 1,000 questions of which somebody said it, the page stands within a second', async ({ page, org, browser, scriptedModel }) => {
  await useModel(org, await scriptedModel(nothing))
  await expect(became(await say(page, org, { question: INVOICES, right: '371' }))).toHaveAttribute('data-wrong-state', 'unsure', { timeout: 90_000 })
  await fillWrong(sources!.erp, 999)
  for (let from = 0; from < 1_000; from += 250) {
    await sendDrafts(page, org, Array.from({ length: 250 }, (_, at) => ({
      kind: 'word' as const, content: { id: `word-${from + at}`, title: `Word ${from + at}`, description: 'What we mean by it.', source: { kind: 'person', ref: 'person:somebody' } },
    })))
  }
  const times: Record<'keeper' | 'person', number[]> = { keeper: [], person: [] }
  const measure = async (tab: Page, who: keyof typeof times) => {
    await openQuality(tab, org)
    await expect(wrongs(tab).first()).toBeVisible()
    const shown = await wrongs(tab).count()
    for (let n = 0; n < 20; n += 1) {
      await tab.goto('about:blank')
      await tab.goto(`/o/${org.slug}/map/quality`, { waitUntil: 'commit' })
      // by the clock of the page: how often Playwright looks is no part of it
      times[who].push(await tab.evaluate(async (many) => {
        while (document.querySelectorAll('[data-somebody-said] [data-wrong]').length < many) await new Promise(requestAnimationFrame)
        return Math.round(performance.now())
      }, shown))
    }
  }
  await measure(page, 'keeper')
  await page.locator('[data-more-wrong]').click()
  await expect(wrongs(page)).toHaveCount(13)
  await expectNoSidewaysScroll(page, 'the long list')
  await asPerson(browser, org, EDITOR, (editor) => measure(editor, 'person'))
  const p95 = Object.fromEntries(Object.entries(times).map(([who, every]) => [who, percentile(every, 0.95)])) as Record<keyof typeof times, number>
  test.info().annotations.push({ type: 'p95 in ms', description: JSON.stringify(p95) })
  console.log('p95 in ms', JSON.stringify(p95))
  if (!await budgetCounts(page)) return
  expect(p95.keeper).toBeLessThan(1_000)
  expect(p95.person).toBeLessThan(1_000)
})
