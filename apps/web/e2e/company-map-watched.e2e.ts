/**
 * Numbers of the company map that somebody watches (USE-6 #2470, docs/cloud/company-map-watched-numbers.md), on the local stack with one source.
 *
 * - The normal way: a limit, "Try it now", "Watch", a look that finds a fall, who hears what of it, another limit, a pause, the page "Watched numbers", and out again.
 * - Who may not ask for the number sees no card, and never the watches of somebody else.
 * - An answer that fails, a sign-in that ends, two windows, ten presses at once, and a source that is away.
 * - The number means something else: the watch waits until somebody looked at its limit.
 * - 1440, 390 and 360 pixels, a thumb, light and dark, the keyboard alone, and no serious finding of axe.
 *
 * The clock, the days of silence, twice in a row and 50 falls in a year: apps/platform-api/src/company-map/watched-numbers/__tests__. A goal that a number measures: company-map-goals.e2e.ts.
 */
import type { Page } from '@playwright/test'
import { NUMBER_WATCH_LIMITS } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from './support/axe.ts'
import { asPerson, readEntry } from './support/company-map.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { button, choose, deliveries, type Deliveries, form, limit, lookNow, makeWatch, openNumber, openPart, part, rows, says, TITLE, watchCard, watchedPath, watchesOf, words } from './support/company-map-watched.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { answersNow, setDatabases } from './support/databases.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { pressUntilFocused } from './support/keys.ts'
import { layoutProblems } from './support/layout.ts'
import { signInEnds, STAGING_DIR } from './support/people.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let source: Deliveries | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not')
  test.slow()
  await page.setViewportSize(WIDE)
  source = await deliveries(page, org)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await source?.close()
  source = undefined
})
const inbox = async (page: Page, org: TestOrg) => (await platformClient(page.request).call('me.notifications.list', { query: { orgId: org.id } })).items.filter(({ type }) => type.startsWith('company_map.'))

test('a person watches a number, hears that it fell with its value, and somebody who may not ask for it hears only that', async ({ page, browser, org, addMember }) => {
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'viewer@acme.test', 'viewer')
  await openNumber(page, org)
  await expect(watchCard(page)).toContainText(words('title'))
  // what is missing is said where it is missing
  await button(page, 'save').click()
  await expect(page.getByRole('alert')).toHaveText(words('wrong.limit'))
  await expect(limit(page)).toBeFocused()
  await limit(page).fill('412,300')
  await button(page, 'try').click()
  await expect(page.getByRole('alert')).toHaveText(words('wrong.limitMany'))
  await limit(page).fill('95')

  // a try asks the source and tells nobody
  await button(page, 'try').click()
  await expect(page.locator('[data-watch-tried="fine"]')).toContainText('95%', { timeout: 30_000 })
  await source!.yesterday(40, 30)
  await openPart(page, 'over')
  await page.locator('[data-watch-tick="least"]').check()
  await expect(page.locator('[data-watch-tried]')).toHaveCount(0)
  await button(page, 'try').click()
  await expect(page.locator('[data-watch-tried="told"]')).toContainText('75%', { timeout: 30_000 })
  await expect(page.locator('[data-watch-tried="told"]')).toContainText('40')
  expect(await inbox(page, org)).toEqual([])

  await openPart(page, 'then')
  await choose(page, 'people', 'adam', 'Adam Admin')
  await choose(page, 'people', 'victor', 'Victor Viewer')
  await expect(page.locator('[data-watch-one]').filter({ hasText: 'Adam Admin' })).toContainText(words('mayAsk'))
  await expect(page.locator('[data-watch-one]').filter({ hasText: 'Victor Viewer' })).toContainText(words('mayNotAsk'))
  await shot(page, 'watched-form')
  await button(page, 'save').click()
  const row = rows(page)
  await expect(row).toHaveAttribute('data-watch-state', 'new')
  await expect(row.locator('[data-watch-rule]')).toBeFocused()
  await expect(says(row, 'then')).toContainText('Adam Admin')
  await expect(form(page)).toHaveCount(0)

  await lookNow(row, 'told')
  await expect(row.locator('[data-watch-last]')).toContainText('75%')
  expect((await inbox(page, org)).map(({ type }) => type)).toEqual(['company_map.number_told'])
  await row.locator('[data-watch-history] summary').click()
  await expect(row.locator('[data-look="told"]')).toContainText('75%')
  await expect(row.locator('[data-look="told"]')).toContainText('40')
  await asPerson(browser, org, 'admin@acme.test', async (admin) => {
    const [heard] = await inbox(admin, org)
    expect(JSON.stringify(heard)).toContain(TITLE)
    // whoever hears of it has a watch of their own only when they make one
    await openNumber(admin, org)
    await expect(rows(admin)).toHaveCount(0)
    await expect(form(admin)).toBeVisible()
    expect(await watchesOf(admin, org)).toEqual([])
  })
  await asPerson(browser, org, 'viewer@acme.test', async (viewer) => {
    const [heard] = await inbox(viewer, org)
    expect(heard!.type).toBe('company_map.number_told')
    // as words of their own: an id can have a 75 in it
    for (const secret of [TITLE, 'on-time', '75', '95']) expect([secret, new RegExp(`(?<![\\w-])${secret}(?![\\w-])`).test(JSON.stringify(heard!.payload))]).toEqual([secret, false])
  })

  // said once more only after the days of silence
  await lookNow(row, 'quiet')
  await expect(row).toContainText(words('state.told'))
  expect(await inbox(page, org)).toHaveLength(1)

  // another limit: what was found before says nothing about it
  await button(row, 'change').click()
  await expect(limit(page)).toHaveValue('95')
  await limit(page).fill('70')
  await button(page, 'save').click()
  await expect(row.locator('[data-watch-rule]')).toContainText('70%')
  await expect(row).toContainText(words('state.new'))
  await expect(row.locator('[data-watch-last]')).toHaveCount(0)
  await expect(row.locator('[data-look-old]')).toHaveCount(2)
  await lookNow(row, 'fine')
  await expect(row).toContainText(words('state.fine'))

  await button(row, 'pause').click()
  await expect(row).toHaveAttribute('data-watch-state', 'person')
  await expect(button(row, 'look')).toHaveCount(0)
  await button(row, 'go-on').click()
  await expect(row).toHaveAttribute('data-watch-state', 'fine')

  // all of them on one page, each with the way to its number
  await button(page, 'more').click()
  await page.locator('[data-watch-is]').selectOption('changes')
  await button(page, 'save').click()
  await expect(rows(page)).toHaveCount(2)
  await page.locator('[data-watch-all]').click()
  await expect(page).toHaveURL(new RegExp(`${watchedPath(org)}$`))
  await expect(page.locator('[data-watched-page="2"]')).toBeVisible()
  await expect(page.locator('[data-watched-count]')).toHaveText(words('count_other', { number: 2, max: NUMBER_WATCH_LIMITS.ofPerson }))
  await shot(page, 'watched-page')
  for (const left of [1, 0]) {
    await button(rows(page).first(), 'take-out').click()
    // on a busy computer a frame comes before the page was drawn again: what gives the focus by a frame alone gives it to a page with a dialog, and it is lost with that
    await page.evaluate(() => {
      const frame = window.requestAnimationFrame.bind(window)
      window.requestAnimationFrame = (run) => (/focus\(\)/.test(String(run)) ? (queueMicrotask(() => run(performance.now())), 0) : frame(run))
    })
    await page.getByRole('dialog').getByRole('button', { name: words('takeOut') }).click()
    await expect(rows(page)).toHaveCount(left)
    await expect(page.locator('#watched-numbers')).toBeFocused()
  }
  await expect(page.locator('[data-watched-none]')).toBeVisible()
  await expect(page.getByRole('link', { name: words('toNumbers') })).toBeVisible()
  expect(await watchesOf(page, org)).toEqual([])
})

test('whoever may not ask for a number sees no card, a number without a day has no days to choose, and without the switch nothing is there', async ({ page, browser, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await makeWatch(page, org)
  await openNumber(page, org, 'all-late')
  await expect(says(page, 'over')).toHaveText(words('days.all'))
  await openPart(page, 'over')
  await expect(page.locator('[data-watch-no-days]')).toHaveText(words('noDays'))
  await expect(page.locator('[data-watch-days]')).toHaveCount(0)
  await limit(page).fill('10')
  await button(page, 'try').click()
  await expect(page.locator('[data-watch-tried="fine"]')).toContainText('40', { timeout: 30_000 })

  await asPerson(browser, org, 'viewer@acme.test', async (viewer) => {
    // what rests on a source that they may not ask is not there for them at all
    await expect(viewer.locator('main')).toContainText(en('studio.errors.gone'), { timeout: 30_000 })
    await expect(watchCard(viewer)).toHaveCount(0)
    await viewer.goto(watchedPath(org))
    await expect(viewer.locator('[data-watched-page]')).toContainText(words('noRight'), { timeout: 30_000 })
  }, 'entry=number/on-time')

  await setCompanyMap(page, org, false)
  await page.goto(watchedPath(org))
  await expect(page.locator('[data-watched-page]')).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText(words('pageAbout'))
})

test('a save that fails, a sign-in that ends, two windows and ten presses: nothing is lost and nothing is there twice', async ({ page, browser, org, consoleGuard }) => {
  consoleGuard.allow(/watched-numbers/)
  await openNumber(page, org)
  await limit(page).fill('95,5')
  await openPart(page, 'over')
  await page.locator('[data-watch-days]').selectOption('7')

  // the service does not answer
  await page.route(/\/company-map\/watched-numbers$/, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }) : route.fallback()))
  await button(page, 'save').click()
  await expect(page.locator('.web-request-error')).toBeVisible({ timeout: 30_000 })
  await expect(button(page, 'save')).toBeEnabled()
  await expect(limit(page)).toHaveValue('95,5')
  await page.unroute(/\/company-map\/watched-numbers$/)

  // the sign-in ends: what was chosen is there again
  await signInEnds(page, button(page, 'save'))
  await signInAs(page, org.owner.email, '/account')
  await openNumber(page, org)
  await expect(limit(page)).toHaveValue('95,5')
  await expect(says(page, 'over')).toHaveText(words('days.last_other', { number: 7 }))

  // ten presses at once are one watch
  await button(page, 'save').evaluate((one: HTMLButtonElement) => { for (let n = 0; n < 10; n += 1) one.click() })
  await expect(rows(page)).toHaveCount(1)
  expect(await watchesOf(page, org)).toMatchObject([{ rule: { is: 'under', limit: '95.5' }, days: 7, version: 1 }])

  // the same watch in two windows
  const [watch] = await watchesOf(page, org)
  await button(page, 'change').click()
  await limit(page).fill('90')
  await platformClient(page.request).call('companyMapWatched.change', { params: { orgId: org.id, watchId: watch!.id }, body: { expectedVersion: 1, quietDays: 9 } })
  await button(page, 'save').click()
  await expect(page.locator('[data-watch-refused="save"]')).toContainText(words('refused.changed'))
  await expect(limit(page)).toHaveValue('90')
  // once it is saved the button is gone, and a press that waits for it would use up the time
  await expect.poll(async () => { await button(page, 'save').click({ timeout: 1_000 }).catch(() => {}); return (await watchesOf(page, org))[0] }, { timeout: 20_000 }).toMatchObject({ rule: { is: 'under', limit: '90' }, quietDays: 9 })
  await expect(form(page)).toHaveCount(0)

  // it was taken out in the other window
  await platformClient(page.request).call('companyMapWatched.remove', { params: { orgId: org.id, watchId: watch!.id } })
  await button(rows(page), 'pause').click()
  await expect(page.locator('[data-watch-lost]')).toHaveText(words('refused.gone'))
  await expect(rows(page)).toHaveCount(0)
  await page.reload()
  await expect(form(page)).toBeVisible({ timeout: 30_000 })
  await expect(limit(page)).toHaveValue('')

  // 50 are enough
  for (let n = 0; n < NUMBER_WATCH_LIMITS.ofPerson; n += 1) await makeWatch(page, org, { numberId: 'deliveries' })
  await limit(page).fill('95')
  await button(page, 'save').click()
  await expect(page.locator('[data-watch-refused="save"]')).toContainText(words('refused.tooMany', { max: NUMBER_WATCH_LIMITS.ofPerson }))
  await page.goto(watchedPath(org))
  await expect(rows(page)).toHaveCount(NUMBER_WATCH_LIMITS.ofPerson, { timeout: 30_000 })
  void browser
})

test('a source that is away is no fall, and a number that means something else waits until somebody looked at its limit', async ({ page, org }) => {
  await source!.yesterday(40, 30)
  await makeWatch(page, org)
  await answersNow(source!.erp, 'away')
  await openNumber(page, org)
  const row = rows(page)
  await button(row, 'look').click()
  await expect(row).toContainText(words('state.waits'), { timeout: 30_000 })
  await expect(row.locator('[data-watch-message]')).toBeVisible()
  await expect(button(row, 'look')).toBeDisabled()
  expect(await inbox(page, org)).toEqual([])
  await button(row, 'pause').click()
  await expect(row).toHaveAttribute('data-watch-state', 'person')
  await answersNow(source!.erp, 'usual')
  await button(row, 'go-on').click()
  await lookNow(row, 'told')

  const { revision, content } = await readEntry(page, org, 'number/on-time')
  await platformClient(page.request).call('companyMap.change', { params: { orgId: org.id, kind: 'number', entryId: 'on-time' }, body: { revision, content: { ...content, formula: '100 * count(state == "late") / count()' } } })
  const changed = await readEntry(page, org, 'number/on-time')
  await platformClient(page.request).call('companyMap.decide', { params: { orgId: org.id, kind: 'number', entryId: 'on-time' }, body: { decision: 'approve', seen: changed.digest, revision: changed.revision } })
  await page.reload()
  await button(row, 'look').click()
  await expect(row).toHaveAttribute('data-watch-state', 'meaning', { timeout: 30_000 })
  await expect(row.locator('[data-watch-stopped]')).toContainText(words('stopped.meaning'))
  await expect(button(row, 'go-on')).toHaveCount(0)
  await shot(page, 'watched-meaning')
  await button(row, 'right').click()
  await expect(row).not.toHaveAttribute('data-watch-state', 'meaning')
  await expect(row).toContainText(words('state.new'))
  await lookNow(row, 'told')
  await expect(row.locator('[data-watch-last]')).toContainText('25%')
})

test('on a wide screen, on a phone, in the dark and with the keyboard alone', async ({ page, browser, org, addMember }) => {
  await addMember(org, 'admin@acme.test', 'admin')
  await source!.yesterday(40, 30)
  await openNumber(page, org)
  // the keyboard alone: from the limit to the watch
  await limit(page).focus()
  await page.keyboard.type('95')
  await pressUntilFocused(part(page, 'over').locator('button[aria-expanded]'), 'Tab', 3)
  await page.keyboard.press('Enter')
  await pressUntilFocused(page.locator('[data-watch-tick="twice"]'), 'Tab', 4)
  await page.keyboard.press('Space')
  await expect(says(page, 'over')).toContainText(words('onlyTwice'))
  await pressUntilFocused(part(page, 'then').locator('button[aria-expanded]').first(), 'Tab', 6)
  await page.keyboard.press('Enter')
  await pressUntilFocused(page.locator('[data-watch-quiet]'), 'Tab', 8)
  await pressUntilFocused(button(page, 'try'), 'Tab', 3)
  await expectNoSeriousViolations(page)
  await pressUntilFocused(button(page, 'save'), 'Tab', 3)
  await page.keyboard.press('Enter')
  await expect(rows(page).locator('[data-watch-rule]')).toBeFocused()
  // Escape closes what was opened last, and the keyboard is where it was
  await pressUntilFocused(button(rows(page), 'take-out'), 'Tab', 8)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alertdialog').or(page.getByRole('dialog'))).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('alertdialog').or(page.getByRole('dialog'))).toHaveCount(0)
  await expect(button(rows(page), 'take-out')).toBeFocused()
  await lookNow(rows(page), 'first')
  await rows(page).locator('[data-watch-history] summary').click()
  await expect(rows(page).locator('[data-look="first"]')).toBeVisible()
  await button(rows(page), 'change').click()
  for (const name of ['over', 'look', 'then'] as const) {
    await openPart(page, name)
    await expectNoSeriousViolations(page)
  }
  await inBothThemes(page)
  for (const width of [390, 360]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() })
    const phone = await context.newPage()
    try {
      for (const path of ['number', 'page'] as const) {
        if (path === 'number') await openNumber(phone, org)
        else { await phone.goto(watchedPath(org)); await expect(rows(phone)).toHaveCount(1, { timeout: 30_000 }) }
        const at = `${path} ${width}`
        // a thumb hits everything, also what is there before the form is open
        await rows(phone).scrollIntoViewIfNeeded()
        expect([at, await onPhone(phone)]).toEqual([at, { wide: [], small: [] }])
        if (await button(rows(phone), 'change').count()) await button(rows(phone), 'change').click()
        for (const name of ['over', 'look', 'then'] as const) {
          await openPart(phone, name)
          await part(phone, name).scrollIntoViewIfNeeded()
          await expectNoSidewaysScroll(phone, `${at} ${name}`)
          expect(await layoutProblems(phone)).toEqual([])
          expect([at, name, await onPhone(phone)]).toEqual([at, name, { wide: [], small: [] }])
        }
        // the list of names goes with Escape, and the form stays
        const people = phone.locator('[data-watch-add="people"] input')
        await people.fill('a')
        await expect(phone.locator('[role="option"]').first()).toBeVisible({ timeout: 30_000 })
        await people.press('Escape')
        await expect(phone.locator('[role="option"]')).toHaveCount(0)
        await expect(people).toBeFocused()
        await expect(form(phone)).toBeVisible()
        await expectNoSeriousViolations(phone)
        if (width === 390) await shot(phone, `watched-phone-${path}`)
      }
    } finally {
      await context.close()
    }
  }
})
