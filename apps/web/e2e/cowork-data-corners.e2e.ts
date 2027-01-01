/**
 * The corners of the answers that people keep and of the notes on tables (WIS-5, docs/cloud/data-questions.md), on the local stack with a made-up shop in its PostgreSQL:
 *
 * - Answers that take long, a server that falls, a line that is gone, and a sign-in that ends while somebody types.
 * - A title and a note of every script, a press twice, a reload in the middle, Back and Forward.
 * - The whole of it with the keyboard alone and with less movement: the focus is never lost, and Escape closes what was opened last.
 * - A personal space, where no word is about an organisation.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { bodyOf, change, closeShop, connect, keep, openShop, setDatabases, type Shop } from './support/databases.ts'
import { dialog, inBothThemes, pathOf, shot, WIDE, words } from './support/databases-page.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'

let shop: Shop
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setDatabases(page.request, org, true)
  shop = await openShop(`edges_${randomUUID().slice(0, 8)}`)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setDatabases(page.request, org, false)
  await closeShop(shop)
})

const kept = (org: TestOrg, pageId = '') => `/o/${org.slug}/agents/data${pageId && `/${pageId}`}`
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true })
const HOW_MANY = { title: 'How many orders are there?', statement: 'SELECT count(*) AS n FROM sales.orders', second: 'SELECT sum(1) AS n FROM sales.orders', look: { unit: 'orders', checkedHow: 'one after the other' } }
async function salesOf(page: Page, org: TestOrg): Promise<string> {
  const { id } = await connect(page.request, org, bodyOf(shop))
  await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] } })
  return id
}
const pagesOf = async (page: Page, org: TestOrg) => (await platformClient(page.request).call('data.pages', { params: { orgId: org.id }, query: {} })).items

test('answers that take long, a server that falls, a line that is gone, and a sign-in that ends while somebody types', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (401|403|500)|Failed to load resource|net::ERR/)
  await page.setViewportSize(WIDE)
  const connectionId = await salesOf(page, org)
  const { id } = await keep(page.request, org, connectionId, HOW_MANY)

  // every answer takes five seconds: something says so, and nothing says that there is nothing
  await page.route('**/data-pages**', async (route) => { await new Promise((done) => setTimeout(done, 5_000)); await route.continue().catch(() => {}) })
  await page.goto(kept(org))
  await expect(page.getByRole('status').filter({ hasText: words('reading') })).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-no-page]')).toHaveCount(0)
  await expect(page.locator('[data-page]')).toBeVisible({ timeout: 20_000 })
  await page.locator('[data-page] a').click()
  await expect(page.locator('[data-page-said]')).toHaveText(new RegExp(`${words('page.asking')}|${words('page.askingOver')}`), { timeout: 20_000 })
  await expect(page.locator('[data-ask-again]')).toBeDisabled()
  await expect(page.locator('[data-page-answer="now"]')).toBeVisible({ timeout: 20_000 })
  await page.unroute('**/data-pages**')

  // the server falls, then the line is gone: what was typed stays, and the same press works afterwards
  await page.locator('[data-change-page]').click()
  const title = dialog(page, 'data-page').locator('[data-page-title]')
  await title.fill('All orders')
  for (const falls of [true, false]) {
    await page.route(`**/data-pages/${id}`, (route) => (route.request().method() !== 'PATCH' ? route.continue() : falls
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up', requestId: 'made-up' } }) }) : route.abort('connectionfailed')))
    await dialog(page, 'data-page').locator('[data-save-page]').click()
    await expect(dialog(page, 'data-page').getByText(en(falls ? 'web.common.unexpected' : 'cloud.common.offline'))).toBeVisible()
    await expect(title).toHaveValue('All orders')
    await page.unroute(`**/data-pages/${id}`)
  }
  await dialog(page, 'data-page').locator('[data-save-page]').click()
  await expect(heading(page, 'All orders')).toBeVisible()

  // the list and the notes do not come at first: a sentence and "Try again"
  await page.route('**/data-pages?**', (route) => route.abort('connectionfailed'))
  await page.goto(kept(org))
  await expect(page.getByRole('button', { name: en('cloud.common.tryAgain') })).toBeVisible({ timeout: 20_000 })
  await page.unroute('**/data-pages?**')
  await page.getByRole('button', { name: en('cloud.common.tryAgain') }).click()
  await expect(page.locator('[data-page]')).toBeVisible()

  // the sign-in ends while a note is written: the words wait for the same person
  const said = 'One with a paid order in the last 90 days, without the customers of our tests.'
  await page.goto(pathOf(org, connectionId))
  await page.locator('[data-add-note]').click()
  await dialog(page, 'data-note').locator('[data-choice="term"]').check()
  await dialog(page, 'data-note').locator('[data-note-term]').fill('active customer')
  await dialog(page, 'data-note').locator('[data-note-text]').fill(said)
  await signInEnds(page, dialog(page, 'data-note').locator('[data-save-note]'))
  await signInAs(page, org.owner.email, pathOf(org, connectionId))
  await expect(page.locator('[data-kept-typing] [data-kept-words]').filter({ hasText: said })).toBeVisible({ timeout: 30_000 })

  // … and while a page gets another title
  await page.goto(kept(org, id))
  await page.locator('[data-change-page]').click()
  await title.fill('All orders since the shop began, with those of our tests')
  await signInEnds(page, dialog(page, 'data-page').locator('[data-save-page]'))
  await signInAs(page, org.owner.email, kept(org, id))
  await expect(page.locator('[data-kept-typing] [data-kept-words]').filter({ hasText: 'since the shop began' })).toBeVisible({ timeout: 30_000 })
})

test('a title and a note of every script, a press twice, a reload in the middle, Back and Forward', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize(WIDE)
  const connectionId = await salesOf(page, org)
  const { id } = await keep(page.request, org, connectionId, HOW_MANY)
  const ODD = `<b>Größe</b> 😀 שלום & دفع "x" ${'w'.repeat(80)}`.slice(0, 119)
  await page.goto(kept(org, id))
  await page.locator('[data-change-page]').click()
  await dialog(page, 'data-page').locator('[data-page-title]').fill(ODD)
  await dialog(page, 'data-page').locator('[data-save-page]').dblclick()
  await expect(dialog(page, 'data-page')).toHaveCount(0)
  await expect(heading(page, ODD)).toBeVisible()
  await expect(page.locator('main b')).toHaveCount(0)
  await inBothThemes(page)

  // Enter while the first one is on its way is no second schedule
  await page.locator('[data-each-monday]').click()
  await dialog(page, 'data-schedule').locator('[data-time]').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(dialog(page, 'data-schedule')).toHaveCount(0)
  await expect(page.locator('[data-schedule]')).toHaveCount(1)
  // a reload while it asks: it asks once more, and says the same
  await page.locator('[data-ask-again]').click()
  await page.reload()
  await expect(page.locator('[data-page-answer="now"]')).toBeVisible()
  await expect(page.locator('[data-schedule]')).toHaveCount(1)

  await page.goto(kept(org))
  await expect(page.locator('[data-page]')).toContainText(ODD)
  await page.locator('[data-page] a').click()
  await expect(heading(page, ODD)).toBeFocused()
  await page.goBack()
  await expect(page.locator('[data-page]')).toHaveCount(1)
  await page.goForward()
  await expect(page.locator('[data-page-answer="now"]')).toBeVisible()
  // a dialog does not stand over another page after Back
  await page.locator('[data-change-page]').click()
  await page.goBack()
  await expect(dialog(page, 'data-page')).toHaveCount(0)
  await expect(page.locator('[data-page]')).toHaveCount(1)

  const word = `<i>Kundin</i> עם ${'k'.repeat(80)}`.slice(0, 80)
  const note = `<b>Eine mit einer Bestellung</b> 😀 دفع ${'z'.repeat(120)} `.repeat(3).slice(0, 500).trim()
  await page.goto(pathOf(org, connectionId))
  await page.locator('[data-add-note]').click()
  await dialog(page, 'data-note').locator('[data-choice="term"]').check()
  await dialog(page, 'data-note').locator('[data-note-term]').fill(word)
  await dialog(page, 'data-note').locator('[data-note-text]').fill(note)
  await dialog(page, 'data-note').locator('[data-save-note]').dblclick()
  await expect(page.locator('[data-note]')).toHaveCount(1)
  await expect(page.locator('[data-note]')).toContainText(word)
  await expect(page.locator('[data-note]')).toContainText('<b>Eine mit einer Bestellung</b>')
  await inBothThemes(page)
})

test('with the keyboard alone and less movement: the focus is never lost, and Escape closes what was opened last', async ({ page, org }) => {
  test.slow()
  page.setDefaultTimeout(10_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize(WIDE)
  const connectionId = await salesOf(page, org)
  await keep(page.request, org, connectionId, HOW_MANY)
  /** Presses Tab until this one has the focus, as a person would, and sees that the focus shows. */
  const to = async (selector: string) => {
    await expect(page.locator(selector).first()).toBeVisible({ timeout: 10_000 })
    for (let n = 0; n < 80; n++) {
      const has = await page.evaluate((wanted) => {
        const one = document.activeElement
        if (!one?.matches(wanted)) return null
        const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(one)
        return (outlineStyle !== 'none' && outlineWidth !== '0px') || boxShadow !== 'none'
      }, selector)
      if (has !== null) return expect(has, `${selector} shows its focus`).toBe(true)
      await page.keyboard.press('Tab')
    }
    throw new Error(`Tab does not come to ${selector}`)
  }
  const isStill = async (where: string) => expect(await page.evaluate(() => document.getAnimations().filter((one) => one.playState === 'running' && Number(one.effect?.getComputedTiming().duration) > 10).map((one) => (one.effect as KeyframeEffect).target?.outerHTML.slice(0, 120))), where).toEqual([])

  await page.goto(`/o/${org.slug}/agents`)
  await expect(page.locator('[data-open-answers]')).toBeVisible()
  await to('[data-open-answers]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-page]')).toBeVisible()
  await to('[data-page] a')
  await page.keyboard.press('Enter')
  await expect(heading(page, HOW_MANY.title)).toBeFocused()
  await expect(page.locator('[data-page-answer="now"]')).toBeVisible()

  await to('[data-ask-again]')
  await page.keyboard.press('Enter')
  await isStill('while it asks')
  await expect(page.locator('[data-ask-again]')).toBeEnabled()
  await to('[data-each-monday]')
  await page.keyboard.press('Enter')
  const clock = dialog(page, 'data-schedule')
  await expect(clock).toBeVisible()
  await isStill('a dialog that opens')
  await page.keyboard.press('Escape')
  await expect(clock).toHaveCount(0)
  await expect(page.locator('[data-each-monday]')).toBeFocused()
  await page.keyboard.press('Enter')
  await to('[data-settings-dialog="data-schedule"] [data-day="1"]')
  await page.keyboard.press('Space')
  await expect(clock.locator('[data-save-schedule]')).toBeDisabled()
  await page.keyboard.press('Space')
  await to('[data-settings-dialog="data-schedule"] [data-save-schedule]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-schedule]')).toHaveCount(1)
  // the button that opened it is gone, and the focus is not at the top of nowhere
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)
  await to('[data-send-now]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-run="sent"]').first()).toBeAttached({ timeout: 30_000 })
  await to('[data-delete-schedule]')
  await page.keyboard.press('Enter')
  await to('[data-settings-dialog="data-schedule-delete"] [data-confirm]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-schedule]')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)

  // the notes
  await page.goto(pathOf(org, connectionId))
  await expect(page.locator('[data-add-note]')).toBeVisible()
  await page.locator('[data-add-note]').focus()
  await page.keyboard.press('Enter')
  await to('[data-settings-dialog="data-note"] [data-note-table]')
  await page.keyboard.type('sales.orders')
  await to('[data-settings-dialog="data-note"] [data-note-text]')
  await page.keyboard.type('One row for each order.')
  await to('[data-settings-dialog="data-note"] [data-save-note]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-note]')).toHaveCount(1)
  await expect(page.locator('[data-add-note]')).toBeFocused()
  await to('[data-delete-note]')
  await page.keyboard.press('Enter')
  await to('[data-settings-dialog="data-note-delete"] [data-confirm]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-note]')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)
})

test('a personal space: no word is about an organisation', async ({ org, browser }) => {
  test.slow()
  const context = await browser.newContext({ viewport: WIDE })
  const page = await context.newPage()
  const email = 'member@acme.test'
  await signInAs(page, email)
  const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
  const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email } }
  await setDatabases(page.request, space, true)
  // the space stays from run to run: what a run before left in it goes, and what was kept of a database goes with it
  const empty = async () => {
    const client = platformClient(page.request)
    for (const { id: connectionId } of (await client.call('data.list', { params: { orgId: space.id } })).items) await client.call('data.delete', { params: { orgId: space.id, connectionId } })
    expect(await pagesOf(page, space)).toEqual([])
  }
  try {
    await empty()
    const speaksOfNoOrganisation = async (where: string) => expect(await page.locator('main, [role="dialog"]').allInnerTexts().then((all) => all.join('\n').replaceAll('Mia Member', '')), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|administrator|colleague|\bmembers?\b|everybody|other people/i)
    await page.goto(kept(space))
    await expect(page.locator('[data-no-page]')).toBeVisible()
    await speaksOfNoOrganisation('nothing kept yet')
    const connectionId = await salesOf(page, space)
    const { id } = await keep(page.request, space, connectionId, HOW_MANY)
    await page.goto(kept(space))
    await expect(page.locator('[data-page]')).toBeVisible()
    await speaksOfNoOrganisation('one page')
    await page.goto(kept(space, id))
    await expect(page.locator('[data-page-answer="now"]')).toBeVisible()
    await speaksOfNoOrganisation('a page')
    for (const [opens, name] of [['[data-each-monday]', 'data-schedule'], ['[data-change-page]', 'data-page'], ['[data-delete-page]', 'data-page-delete']] as const) {
      await page.locator(opens).click()
      await expect(dialog(page, name)).toBeVisible()
      await speaksOfNoOrganisation(name)
      await page.keyboard.press('Escape')
    }
    await shot(page, 'personal-space')
    await page.goto(pathOf(space, connectionId))
    await page.locator('[data-add-note]').click()
    await speaksOfNoOrganisation('a note')
    await page.keyboard.press('Escape')
    await empty()
  } finally {
    await setDatabases(page.request, space, false)
    await context.close()
  }
})
