/**
 * The corners of Ask (USE-10, docs/cloud/company-map-ask.md), on the local stack with a made-up company in its PostgreSQL and a scripted model:
 *
 * - Who may not ask, and what is missing: a model, a database, money. Each person reads what they can do about it themselves, and nobody reads the name of a source they may not ask.
 * - Enter twice, leaving in the middle, Back and Forward, a reload, two tabs: one question, and one answer.
 * - Answers that take long, a server that falls, a line that is gone, a sign-in that ends: the words are still there.
 * - The longest name, other scripts and `<b>`; 200 % zoom, 360 pixels, the keyboard alone, less movement; a personal space.
 * - With 1,000 questions the page stands within a second, and an answer with a scripted model within three.
 */
import type { Page } from '@playwright/test'
import { type MadeUpSentence, sayInTones, writtenDown } from '../../../infra/dev/made-up-speech.ts'
import { shopCompany } from '../../../infra/dev/fake-warehouses/shop-company.ts'
import { setFlag } from './support/admin.ts'
import { BUDGETS_FLAG, budgetsOn, seedSpend } from './support/budgets.ts'
import { after, answersWith, ask, askable, asked, before, byCountry, call, counted, ended, forgetOwnModel, inCountry, line, noMapTours, openAsk, pathOf, questionOf, resultsOf, setCompanyMap, useModel, words } from './support/company-map-ask.ts'
import { bodyOf, change, closeShop, companyIn, connect, fillAsked, setDatabases, type Shop } from './support/databases.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { madeUpMicrophone, say } from './support/microphone.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { asOwner } from './support/workspace.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const QUESTION = 'How many customers do we have?'
let shop: Shop | undefined
let connectionId = ''
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  ;({ shop, connectionId } = await askable(page, org))
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})
const waits = (page: Page, why: string) => expect(page.locator(`[data-waits="${why}"]`)).toBeVisible({ timeout: 60_000 })
const questions = (page: Page, org: TestOrg) => platformClient(page.request).call('companyMap.ask.questions', { params: { orgId: org.id }, query: {} }).then(({ items }) => items)

test('who may not ask reads why, and never the name of a source; another organisation finds nothing; switched off it is nowhere', async ({ page, org, addMember, browser, scriptedModel, consoleGuard }) => {
  consoleGuard.allow(/status of (403|404)/)
  await useModel(org, await scriptedModel(answersWith([[QUESTION, counted()]])))
  for (const [email, role] of [['viewer@acme.test', 'viewer'], ['editor@acme.test', 'editor'], ['admin@acme.test', 'admin']] as const) await addMember(org, email, role)
  const as = async (email: string, what: (page: Page) => Promise<void>) => {
    const context = await browser.newContext({ viewport: WIDE })
    try {
      const own = await context.newPage()
      await signInAs(own, email, '/account')
      // somebody of another organisation has no tours here
      if (email.endsWith('@acme.test')) await noMapTours(own, org)
      await what(own)
    } finally {
      await context.close()
    }
  }
  const box = (own: Page) => own.locator('[data-home-box] textarea')
  const offers = async (own: Page): Promise<boolean> => {
    const read = own.waitForResponse((answer) => new URL(answer.url()).pathname === `/api/v1/orgs/${org.id}/home`)
    await own.goto(`/o/${org.slug}/home`)
    const { asks } = await (await read).json() as { asks?: boolean }
    await expect(own.locator('main')).not.toBeEmpty()
    return asks === true
  }

  await as('viewer@acme.test', async (viewer) => {
    await viewer.goto(pathOf(org))
    await waits(viewer, 'right')
    await expect(line(viewer)).toHaveCount(0)
    await expect(viewer.locator('main')).not.toContainText('company')
    await inBothThemes(viewer)
    expect(await offers(viewer)).toBe(false)
    await expect(viewer.getByText(en('web.home.ask.hint'))).toHaveCount(0)
  })
  await as('admin@acme.test', async (admin) => {
    await openAsk(admin, org)
    await ended(await ask(admin, QUESTION), 'card')
  })
  await as('editor@acme.test', async (editor) => {
    expect(await offers(editor)).toBe(true)
    await expect(box(editor)).toBeVisible()
    await openAsk(editor, org)
    // the questions of the admin are theirs
    await expect(before(editor)).toHaveCount(0)
    await ended(await ask(editor, QUESTION), 'card')
    // the source is closed for them while they look: from now on there is nothing of it
    await change(page.request, org, connectionId, { audience: { of: 'people', people: [org.owner.userId] } })
    await asked(editor).getByRole('button', { name: en('companyMap.wrong.button') }).waitFor()
    await after(editor).fill('And how many are in Germany?')
    await after(editor).press('Enter')
    await expect(asked(editor).last()).toHaveAttribute('data-asked-state', 'failed')
    await expect(asked(editor).last()).toContainText(words('problem.source'))
    await editor.goto(pathOf(org))
    await waits(editor, 'source')
    await expect(editor.locator('[data-waits-lead]')).toHaveCount(0)
    await expect(editor.locator('main')).not.toContainText('company')
    expect(await offers(editor)).toBe(false)
  })
  await as('owner@globex.test', async (stranger) => {
    await stranger.goto(pathOf(org))
    await expect(stranger.locator('[data-ask-page]')).toHaveCount(0)
    await expect(stranger.locator('body')).not.toContainText(org.name)
  })

  // the switch goes off while the page is open, and then everything is as it was
  await openAsk(page, org)
  await setCompanyMap(page, org, false)
  await line(page).fill(QUESTION)
  await line(page).press('Enter')
  await expect(asked(page).getByRole('alert')).toHaveText(en('web.flags.disabled'))
  await expect(asked(page)).toContainText(QUESTION)
  await asked(page).getByRole('button', { name: en('common.close') }).click()
  await expect(page.locator('[data-ask-page]')).toHaveCount(0)
  await expect(page.locator('main')).toContainText(en('web.flags.disabled'))
  expect(await offers(page)).toBe(false)
  await expect(box(page)).toBeVisible()
  await expect(page.getByText(en('web.home.ask.hint'))).toHaveCount(0)
  await box(page).fill(QUESTION)
  await expect(page.locator('[data-home-start]')).not.toHaveText(en('web.home.ask.start'))
})

test('nothing to ask, no model and no money: each says what to do, to who can do it and to who cannot', async ({ page, org, addMember, browser, scriptedModel, consoleGuard }) => {
  consoleGuard.allow(/status of 4\d\d/)
  await addMember(org, 'editor@acme.test', 'editor')
  const context = await browser.newContext({ viewport: WIDE })
  const member = await context.newPage()
  await signInAs(member, 'editor@acme.test', '/account')
  await noMapTours(member, org)
  const both = async (why: string, lead: string) => {
    await page.goto(pathOf(org))
    await waits(page, why)
    await expect(page.locator('[data-waits]')).toContainText(words(`waits.${why}.yours`))
    await expect(page.locator('[data-waits-lead]')).toHaveAttribute('href', lead)
    await expect(line(page)).toHaveCount(0)
    await member.goto(pathOf(org))
    await waits(member, why)
    await expect(member.locator('[data-waits]')).toContainText(words(`waits.${why}.others`))
    await expect(member.locator('[data-waits-lead]')).toHaveCount(0)
    await expect(line(member)).toHaveCount(0)
  }
  try {
    await both('model', `/o/${org.slug}/settings/ai`)
    await shot(page, 'no-model')
    await inBothThemes(page)
    await useModel(org, await scriptedModel(answersWith([[QUESTION, counted()]])))

    // the money of each person is used up
    await budgetsOn(org)
    await asOwner(org, (client) => client.call('budgets.create', { params: { orgId: org.id }, body: { scope: 'each_person', period: 'month', amountUsd: 1 } }))
    await seedSpend(org, [{ usd: 2, userId: org.owner.userId }])
    await openAsk(page, org)
    const one = await ask(page, QUESTION)
    await expect(one).toHaveAttribute('data-asked-state', 'failed')
    await expect(one.getByRole('alert')).toContainText('1.00 US dollars')
    await expect(one).toContainText(QUESTION)
    await shot(page, 'no-money')
    await inBothThemes(page)
    // whoever has money left is answered
    await openAsk(member, org)
    await ended(await ask(member, QUESTION), 'card')

    // and there is no source at all
    await platformClient(page.request).call('data.delete', { params: { orgId: org.id, connectionId } })
    await both('source', `/o/${org.slug}/settings/databases`)
    await shot(page, 'no-source')
    await inBothThemes(page)
  } finally {
    await setFlag(BUDGETS_FLAG, '--remove-allow-org', org.slug)
    await context.close()
  }
})

test('Enter twice, leaving in the middle, Back and Forward, a reload and two tabs: one question, one answer', async ({ page, org, scriptedModel, consoleGuard }) => {
  // a question that was deleted in the other tab is asked for once
  consoleGuard.allow(/status of 404/)
  const held: { promise: Promise<void>; go(): void } = (() => { let go = () => {}; const promise = new Promise<void>((done) => { go = done }); return { promise, go } })()
  let isHeld = true
  const model = await scriptedModel((body) => {
    const question = questionOf(body)
    if (question.includes('by country')) return byCountry()
    return { ...counted(), ...(isHeld && { holdUntil: held.promise }) }
  })
  await useModel(org, model)
  await openAsk(page, org)
  await line(page).fill(QUESTION)
  await Promise.all([line(page).press('Enter'), line(page).press('Enter'), page.locator('[data-ask]').first().click()])
  await expect(asked(page)).toHaveCount(1)
  await expect(asked(page).locator('[data-asked-step]')).toBeVisible()
  await expect(asked(page).locator('[data-stop]')).toBeVisible()
  // typed again while it works: still the same one
  await line(page).fill(`  ${QUESTION} `)
  await line(page).press('Enter')
  await expect(asked(page)).toHaveCount(1)
  const address = page.url()

  // away and back, and another tab: both show that it works
  await page.locator('a[href$="/home"]').first().click()
  await expect(page.locator('[data-ask-page]')).toHaveCount(0)
  const other = await page.context().newPage()
  await other.goto(address)
  await expect(asked(other)).toHaveAttribute('data-asked-state', 'asking', { timeout: 60_000 })
  await page.goBack()
  await expect(asked(page)).toHaveAttribute('data-asked-state', 'asking')
  isHeld = false
  held.go()
  for (const tab of [page, other]) {
    await ended(asked(tab), 'card')
    await expect(asked(tab).locator('[data-asked-question]')).toHaveText(QUESTION)
  }
  expect(await questions(page, org)).toHaveLength(1)
  const number = await asked(page).locator('[data-answer-number]').textContent()

  // Back and Forward go from question to question, and nothing is asked again in this tab
  await ended(await ask(page, 'How many customers do we have by country?'), 'card')
  const sent = model.requests.length
  await page.goBack()
  await expect(asked(page)).toHaveCount(1)
  await expect(asked(page).locator('[data-answer-number]')).toHaveText(number!)
  await page.goForward()
  await expect(asked(page).locator('[data-asked-question]')).toContainText('by country')
  // words that are not sent wait where they were typed: another question and another tab of the map take their line away
  await after(page).fill('And in Poland?')
  await line(page).fill('How many orders')
  await page.getByRole('link', { name: en('companyMap.tabs.graph') }).click()
  await expect(line(page)).toHaveCount(0)
  await page.goBack()
  await expect(line(page)).toHaveValue('How many orders')
  await expect(after(page)).toHaveValue('And in Poland?')
  await page.goBack()
  await expect(after(page)).toHaveValue('')
  await page.goForward()
  await expect(after(page)).toHaveValue('And in Poland?')
  await after(page).fill('')
  await line(page).fill('')
  // a page that was loaded again counts by the way of before, without a model
  await page.reload()
  await ended(asked(page), 'card')
  await expect(asked(page).locator('[data-asked-question]')).toContainText('by country')
  expect(model.requests.length).toBe(sent)
  await expect.poll(async () => (await questions(page, org)).length).toBe(2)

  // deleted in the other tab: here it is gone, and the words can be asked anew
  await other.reload()
  await expect(before(other)).toHaveCount(2)
  await before(other).filter({ hasText: 'by country' }).locator('[data-forget]').click()
  await expect(before(other)).toHaveCount(1)
  await page.reload()
  await expect(asked(page)).toContainText(words('problem.gone'), { timeout: 60_000 })
  await other.locator('[data-forget-all]').click()
  await other.locator('[data-forget-all-yes]').click()
  await expect(before(other)).toHaveCount(0)
  await expect(asked(other)).toHaveCount(0)
  expect(await questions(page, org)).toEqual([])
  await other.close()
})

test('a stop, a model that fails, answers that take long, a server that falls and a line that is gone: the words stay, and "Try again" answers them', async ({ page, org, scriptedModel, consoleGuard }) => {
  consoleGuard.allow(/status of (401|403|500)|Failed to load resource|net::ERR/)
  let isDown = true
  await useModel(org, await scriptedModel((body) => {
    const question = questionOf(body)
    if (question.includes('fails') && isDown) return { error: { status: 400, message: 'made up: the model is broken' } }
    if (question.includes('for ever') && isDown) return { text: 'Hm.', delayMs: 120_000 }
    return counted()
  }))

  // every answer of ours takes five seconds: something says that it is read
  await page.route('**/company-map/ask', async (route) => { await new Promise((done) => setTimeout(done, 5_000)); await route.continue().catch(() => {}) })
  await page.goto(pathOf(org))
  await expect(page.getByRole('status').filter({ hasText: en('companyMap.loading') }).first()).toBeVisible({ timeout: 30_000 })
  await expect(line(page)).toBeVisible({ timeout: 30_000 })
  await line(page).fill(QUESTION)
  await line(page).press('Enter')
  await expect(asked(page).locator('[data-asked-step]')).toBeVisible()
  await ended(asked(page), 'card')
  await page.unroute('**/company-map/ask')

  // stopped by the person
  const long = await ask(page, 'How many customers for ever?')
  await long.locator('[data-stop]').click()
  await expect(long.locator('[data-asked-stopped]')).toBeVisible()
  isDown = false
  await long.locator('[data-try-again]').click()
  await ended(long, 'card')
  isDown = true
  const broken = await ask(page, 'How many customers when it fails?')
  await expect(broken).toHaveAttribute('data-asked-state', 'failed')
  await expect(broken.getByRole('alert')).not.toContainText('made up')
  await shot(page, 'failed')
  await inBothThemes(page)
  isDown = false
  await broken.locator('[data-try-again]').click()
  await ended(broken, 'card')

  // the server falls, then the line is gone. It is tried for half a minute, then it is said
  for (const answer of ['falls', 'gone'] as const) {
    await page.route('**/company-map/ask', (route) => (route.request().method() !== 'POST' ? route.continue() : answer === 'gone' ? route.abort('connectionfailed')
      : route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up', requestId: 'made-up' } }) })))
    const one = await ask(page, `How many customers when the line ${answer}?`)
    await expect(one.locator('[data-asked-step="wait"]')).toBeVisible()
    await expect(one.getByRole('alert')).toHaveText(words('problem.away'), { timeout: 60_000 })
    await page.unroute('**/company-map/ask')
    await one.locator('[data-try-again]').click()
    await ended(one, 'card')
  }

  // the sign-in ends while two lines hold words: both are there again
  const [first, further] = ['How many customers came in July?', 'And how many of them are in Germany since the first of June?']
  await after(page).fill(further)
  await line(page).fill(first)
  await signInEnds(page, before(page).first().locator('[data-forget]'))
  await signInAs(page, org.owner.email, pathOf(org))
  const kept = page.locator('[data-kept-typing]')
  await expect(kept.getByText(further)).toBeVisible({ timeout: 30_000 })
  await kept.locator('li').filter({ hasText: first }).locator('[data-kept-put-back]').click()
  await expect(line(page)).toHaveValue(first)
  // and once more with the question that was just sent, whose line is empty already
  await signInEnds(page, page.locator('[data-ask-line="new"] [data-ask]'))
  await signInAs(page, org.owner.email, pathOf(org))
  await expect(kept.getByText(first)).toBeVisible({ timeout: 30_000 })
})

/** As long as a question may be to look at, with letters of several scripts and signs that a browser could take for its own. */
const ODD = `<b>Größe</b> 😀 כמה לקוחות & كم عدد العملاء "x" ${'w'.repeat(150)}`
test('the longest words, other scripts and markup; 1280 pixels, 200 % and a narrow phone; no thumb misses', async ({ page, org, scriptedModel }) => {
  await change(page.request, org, connectionId, { name: ODD.slice(0, 60) })
  await useModel(org, await scriptedModel((body) => {
    const question = questionOf(body)
    const source = { source: ODD.slice(0, 60) }
    if (question.includes('which')) return call('ask_back', { question: 'Which customers?', options: ['All customers', 'Customers who bought something'] })
    if (question.includes('by country')) return { toolCalls: byCountry().toolCalls.map((one) => ({ ...one, arguments: { ...one.arguments, ...source } })) }
    return question.includes('Größe') ? counted(source) : call('cannot_answer', { reasons: [{ why: 'missing', of: 'weather' }, { why: 'future' }], closest: [1, 2, 3] })
  }))
  await openAsk(page, org)
  await ended(await ask(page, ODD), 'card')
  await expect(asked(page).locator('[data-asked-question]')).toHaveText(ODD)
  await expect(page.locator('main b')).toHaveCount(0)
  await after(page).fill('And by country?')
  await after(page).press('Enter')
  await ended(asked(page).last(), 'card')
  await ended(await ask(page, 'And which of them?'), 'which')
  const which = page.url()
  await ended(await ask(page, 'Will it rain in October?'), 'none')
  const none = page.url()
  for (const [viewport, what] of [[{ width: 1280, height: 720 }, '1280 pixels'], [{ width: 640, height: 450 }, '200 %'], [{ width: 390, height: 844 }, '390 pixels'], [{ width: 360, height: 780 }, '360 pixels']] as const) {
    await page.setViewportSize(viewport)
    for (const address of [which, none]) {
      await page.goto(address)
      await expect(asked(page)).toHaveAttribute('data-asked-state', /card|which|none/, { timeout: 60_000 })
      await expectNoSidewaysScroll(page, `${address} at ${what}`)
    }
    // the odd one with what goes on from it
    await before(page).filter({ hasText: 'And by country' }).locator('a').click()
    await expect(asked(page).last()).toHaveAttribute('data-asked-state', 'card', { timeout: 30_000 })
    await expectNoSidewaysScroll(page, `the longest words at ${what}`)
    const { wide } = await onPhone(page)
    expect([what, wide]).toEqual([what, []])
  }
  await shot(page, 'narrow')
  await inBothThemes(page)
  // 4,000 characters are the most, and it says so
  await line(page).fill('x'.repeat(4_100))
  await expect(line(page)).toHaveValue('x'.repeat(4_000))
  await expect(page.locator('[data-question-full]')).toBeVisible()
  await line(page).fill('   ')
  await line(page).press('Enter')
  await expect(line(page)).toBeFocused()
})

test('the whole way with the keyboard alone, with less movement: ask, go on, keep, say what is wrong, delete', async ({ page, org, scriptedModel }) => {
  await useModel(org, await scriptedModel(answersWith([['in Germany', inCountry('DE', 'How many customers do we have in Germany?')], [QUESTION, counted()]])))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openAsk(page, org)
  const focused = page.locator(':focus')
  const isSeen = async (what: string) => {
    const shown = await focused.evaluate((one) => { const box = one.getBoundingClientRect(); return box.width > 0 && box.height > 0 && box.top < window.innerHeight && box.bottom > 0 })
    expect([what, shown]).toEqual([what, true])
  }
  /** Tab until the thing has the focus; each stop on the way is in sight. */
  const tabTo = async (selector: string, back = false) => {
    for (let n = 0; n < 80; n += 1) {
      if (await focused.count() > 0 && await focused.evaluate((one, wanted) => one.matches(wanted), selector)) return isSeen(selector)
      await page.keyboard.press(back ? 'Shift+Tab' : 'Tab')
    }
    throw new Error(`The focus never came to ${selector}`)
  }
  await tabTo('[data-ask-line="new"] textarea')
  await page.keyboard.type('How many customers', { delay: 0 })
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('do we have?')
  await expect(line(page)).toHaveValue('How many customers\ndo we have?')
  await page.keyboard.press('Control+A')
  await page.keyboard.type(QUESTION)
  await page.keyboard.press('Enter')
  await ended(asked(page), 'card')
  // what was said of it, for who does not see it
  await expect(page.locator('[data-answer-read]')).toContainText('customers')
  expect(await page.evaluate(() => document.getAnimations().filter((one) => one.playState === 'running').length)).toBe(0)

  await tabTo('[data-ask-line="after"] textarea')
  await page.keyboard.type('And in Germany?')
  await page.keyboard.press('Enter')
  await expect(asked(page)).toHaveCount(2)
  await ended(asked(page).last(), 'card')

  const last = asked(page).last()
  await last.locator('[data-keep-page]').focus()
  await page.keyboard.press('Enter')
  await expect(last.locator('[data-open-page]')).toBeVisible()
  await last.locator('[data-this-is-wrong]').focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(en('companyMap.wrong.dialog.title'))
  await expect(dialog.locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(last.locator('[data-this-is-wrong]')).toBeFocused()
  // what the database should know for the next question is a note, and that form is one press away
  await page.keyboard.press('Enter')
  await dialog.locator('[data-write-note]').focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toContainText(words('wrongTitle'))
  await expect(dialog.locator(':focus')).toHaveCount(1)
  await dialog.locator('textarea').focus()
  await page.keyboard.type('Customers of our tests do not count.')
  await inBothThemes(page)
  await dialog.locator('[data-save-note]').focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(last.locator('[data-wrong-said]')).toHaveText(words('wrongSaved'))
  await expect(last.locator('[data-wrong-said]')).toBeFocused()
  await ended(last, 'card')
  expect((await platformClient(page.request).call('data.notes', { params: { orgId: org.id, connectionId } })).items.map(({ note }) => note)).toContain('Customers of our tests do not count.')

  await tabTo('[data-forget]')
  await page.keyboard.press('Enter')
  await expect(before(page)).toHaveCount(1)
  // the button went with its line, and the focus is not lost
  await isSeen('after one is deleted')
  await expect(focused).toHaveText(words('before.title'))
  await tabTo('[data-forget-all]', true)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toContainText(words('before.forgetAllTitle'))
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-forget-all]')).toBeFocused()
})

test('a personal space: one person has the whole of it, and no word is about an organisation', async ({ org, browser, scriptedModel }) => {
  const context = await browser.newContext({ viewport: WIDE })
  const page = await context.newPage()
  const email = 'member@acme.test'
  await signInAs(page, email)
  const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
  const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email } }
  const speaksOfNoOrganisation = async (where: string) =>
    expect(await page.locator('main, [role="dialog"]').allInnerTexts().then((all) => all.join('\n')), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|colleague|everybody|whoever/i)
  const client = platformClient(page.request)
  await Promise.all([setDatabases(page.request, space, true), setCompanyMap(page, space, true)])
  await forgetOwnModel(page, space)
  const own = { connection: '', model: '' }
  try {
    await page.goto(pathOf(space))
    await expect(page.locator('[data-waits]')).toBeVisible({ timeout: 60_000 })
    await speaksOfNoOrganisation('nothing there yet')
    const made = await connect(page.request, space, bodyOf(shop!, { name: 'company' }))
    own.connection = made.id
    await change(page.request, space, made.id, { seen: { schemas: [...shopCompany().schemas], tables: [] } })
    await page.goto(pathOf(space))
    await waits(page, 'model')
    await speaksOfNoOrganisation('no model')
    const { model } = await scriptedModel(answersWith([[QUESTION, counted()]]))
    const connection = await client.call('ai.connections.create', {
      params: { orgId: space.id }, body: { slug: 'quick-ask', name: 'Quick', presetId: 'deepseek', providerType: 'pi', models: [`direct/${model}`], defaultModel: `direct/${model}`, apiKey: 'made-up-key-0123456789', workspaceScope: 'all' },
    })
    own.model = connection.connection.id
    await openAsk(page, space)
    await ended(await ask(page, QUESTION), 'card')
    await speaksOfNoOrganisation('an answer')
    await asked(page).locator('[data-this-is-wrong]').click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await speaksOfNoOrganisation('this is wrong')
    await page.keyboard.press('Escape')
    await ended(await ask(page, 'What is the weather?'), 'none')
    await speaksOfNoOrganisation('no answer')
    await client.call('companyMap.ask.forgetAll', { params: { orgId: space.id } })
  } finally {
    if (own.model) await client.call('ai.connections.delete', { params: { orgId: space.id, connectionId: own.model } })
    if (own.connection) await client.call('data.delete', { params: { orgId: space.id, connectionId: own.connection } })
    await Promise.all([setDatabases(page.request, space, false), setCompanyMap(page, space, false)])
    await context.close()
  }
})

test('a question is spoken: the microphone stands at the line, the words come into it, and Enter asks them', async ({ page, org, scriptedModel }) => {
  const sentence = ['de', 0, 1, 2, 3, 4, 5, 6, 7] as MadeUpSentence
  const spoken = writtenDown([sentence]).join(' ')
  await setFlag('cloud.dictation_languages', '--allow-org', org.slug)
  try {
    await useModel(org, await scriptedModel(answersWith([[spoken, counted()]])))
    await asOwner(org, (client) => client.call('ai.connections.create', { params: { orgId: org.id }, body: { slug: 'speech', name: 'Our speech service', presetId: 'openai', providerType: 'pi', workspaceScope: 'all', apiKey: 'made-up-key-0123456789' } }))
    await madeUpMicrophone(page)
    await openAsk(page, org)
    await line(page).click()
    await page.locator('[data-dictation-mic]').click()
    await expect(page.locator('[data-dictation-bar]')).toHaveAttribute('data-dictation-bar', 'listening', { timeout: 30_000 })
    await say(page, sayInTones([sentence], { sampleRate: 48_000 }), 48_000)
    await expect(line(page)).toHaveValue(spoken, { timeout: 30_000 })
    await shot(page, 'spoken')
    await page.locator('[data-dictation-stop]').click()
    await line(page).press('Enter')
    await expect(asked(page).locator('[data-asked-question]')).toHaveText(spoken)
    await ended(asked(page), 'card')
    await expect(line(page)).toHaveValue('')
  } finally {
    await setFlag('cloud.dictation_languages', '--remove-allow-org', org.slug)
  }
})

test('@speed with 1,000 questions the page stands within a second and finds one; an answer comes within three', async ({ page, org, scriptedModel }) => {
  test.setTimeout(300_000)
  await useModel(org, await scriptedModel((body) => (resultsOf(body) === 0 && questionOf(body).includes('look first') ? call('find_tables', { source: 'company', words: 'customers' }) : counted())))
  await fillAsked(connectionId, 1_000)
  const times: Record<'page' | 'find' | 'answer', number[]> = { page: [], find: [], answer: [] }
  const since = async (kind: keyof typeof times, what: () => Promise<unknown>) => { const begun = performance.now(); await what(); times[kind].push(performance.now() - begun) }
  await openAsk(page, org)
  await expect(before(page)).toHaveCount(50)
  await page.locator('[data-more]').click()
  await expect(before(page)).toHaveCount(100)
  await expectNoSidewaysScroll(page, 'the long list')
  const find = page.getByRole('searchbox', { name: words('before.find') })
  // in a list that stands below itself the field took a share of the height, with nothing above and below it
  for (const viewport of [{ width: 390, height: 844 }, WIDE]) {
    await page.setViewportSize(viewport)
    expect(await find.evaluate((field) => Math.round(field.parentElement!.getBoundingClientRect().height - field.getBoundingClientRect().height))).toBeLessThanOrEqual(2)
  }
  for (let n = 0; n < 20; n += 1) {
    await page.goto('about:blank')
    await page.goto(pathOf(org), { waitUntil: 'commit' })
    // by the clock of the page: how often Playwright looks is no part of it
    times.page.push(await page.evaluate(async () => {
      while (document.querySelectorAll('[data-asked-before-one]').length < 50 || !document.querySelector('[data-ask-line="new"] textarea')) await new Promise(requestAnimationFrame)
      return Math.round(performance.now())
    }))
    await since('find', async () => {
      await find.fill(`week ${700 + n}?`)
      await expect(before(page)).toHaveCount(1)
    })
    await line(page).fill(`How many customers do we have, look first, number ${n}?`)
    await since('answer', async () => {
      await line(page).press('Enter')
      await ended(asked(page), 'card')
    })
  }
  const p95 = Object.fromEntries(Object.entries(times).map(([kind, all]) => [kind, percentile(all, 0.95)])) as Record<keyof typeof times, number>
  test.info().annotations.push({ type: 'p95 in ms', description: JSON.stringify(p95) })
  console.log('p95 in ms', JSON.stringify(p95))
  if (!await budgetCounts(page)) return
  expect(p95.page).toBeLessThan(1_000)
  expect(p95.find).toBeLessThan(1_000)
  expect(p95.answer).toBeLessThan(3_000)
})
