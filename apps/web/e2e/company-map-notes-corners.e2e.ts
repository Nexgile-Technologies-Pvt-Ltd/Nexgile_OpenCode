/**
 * The pages of notes and terms beside the company map (CMP-6, docs/cloud/company-map-notes.md) where it gets difficult, on the local stack.
 *
 * - Names of every script and a text as long as they get, narrow pages and 200 %, both languages for one word, a table that is hidden, one word with two meanings in two projects.
 * - The keyboard alone, a double press, two tabs, a slow answer, one that fails, a sign-in that ends, somebody who left; a personal space.
 */
import type { Page } from '@playwright/test'
import { ownSpace, setCompanyMap } from './support/company-map-ask.ts'
import { approveAll, asPerson, openEntry, sendDrafts } from './support/company-map.ts'
import { becomes, notesOf, noteRow, notesPath, withPlaces, words, writeNote, writeTerm, type Written } from './support/company-map-notes.ts'
import { change, closeShop, setDatabases } from './support/databases.ts'
import { dialog, inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, signInEnds, test } from './support/fixtures.ts'
import { layoutProblems } from './support/layout.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { recordUnsafeApiCalls } from './support/session-checks.ts'
import { expectFocusInSight, expectNoSidewaysScroll } from './studio/support/studio.ts'

const [MIA, EDDIE, ADAM] = ['member@acme.test', 'editor@acme.test', 'admin@acme.test']
const KEY = 'word/active-customer'
const NINETY = 'One with a paid order in the last 90 days, without the customers of tests.'
const ACTIVE = { kind: 'word' as const, content: { id: 'active-customer', title: 'Active customer', description: NINETY, source: { kind: 'person', ref: 'Olivia' } } }
const ODD = `<b>Größe</b> 😀 שלום & دفع "x" ${'w'.repeat(60)}`
const LONG = `${'Whoever bought something in the shop, in a store or by phone, and has paid for it by now. '.repeat(5).trim()} ${'v'.repeat(40)}`
let places: Written | undefined
test.beforeEach(async ({ page }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  // the program reads once a minute
  test.slow()
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (places) await closeShop(places.shop)
  places = undefined
})
/** Letters alone: two words that differ in a number would be told apart by it. */
const wordOf = (n: number): string => [...String(n).padStart(4, '0')].map((one) => 'abcdefghij'[Number(one)]).join('')
/** A word of 60 letters has to be broken somewhere. */
const problems = async (page: Page) => (await layoutProblems(page)).filter(({ kind, text }) => !(kind === 'broken word' && /w{20}|v{20}/.test(text)))

test('every script and length, two projects with two meanings, by the keyboard alone, pressed twice, in two tabs, slow and broken answers', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of (401|409|500)/)
  await addMember(org, ADAM, 'admin')
  await addMember(org, MIA, 'editor')
  const eddie = await addMember(org, EDDIE, 'editor')
  places = await withPlaces(page, org, [eddie])
  const client = platformClient(page.request)
  const params = { orgId: org.id }
  const { id: finance } = await client.call('specs.projects.create', { params, body: { name: 'Finance', key: 'FIN', visibility: 'organisation' } })
  await sendDrafts(page, org, [ACTIVE])
  await asPerson(browser, org, ADAM, (his) => approveAll(his, org, [KEY]))
  const german = await writeNote(org, places, MIA, { term: 'Aktiver Kunde' }, 'Ein Kunde mit einer bezahlten Bestellung in den letzten 90 Tagen.')
  const odd = await writeTerm(org, places, EDDIE, ODD, LONG)
  const shops = await writeTerm(org, places, EDDIE, 'Active customer', 'Customer with an order in the last 12 months.')
  const theirs = await writeTerm(org, { projectId: finance }, org.owner.email, 'active customers', 'One whose contract runs for 24 months or more.')
  const hidden = await writeNote(org, places, MIA, { schema: 'sales', table: 'orders' }, 'Always leave out the orders whose state is cancelled.')
  await change(page.request, org, places.connectionId, { seen: { schemas: [], tables: [{ schema: 'sales', name: 'customers' }] } })
  await becomes(page, org, theirs.id, 'differs')
  const read = new Map((await notesOf(page, org)).map((one) => [one.of, one]))
  expect([german, odd, shops, hidden].map(({ id }) => [read.get(id)?.state, read.get(id)?.why])).toEqual([['proposed', null], ['proposed', null], ['differs', null], ['none', 'hidden']])

  // ── the list ──
  await page.goto(notesPath(org))
  await expect(page.locator('[data-note]')).toHaveCount(5)
  await expect(noteRow(page, LONG).getByRole('heading', { level: 3 })).toHaveText(ODD)
  for (const width of [1_280, 720, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the list at ${width} px`)
    expect(await problems(page), `${width} px`).toEqual([])
  }
  await shot(page, 'corner-360')
  await page.setViewportSize(WIDE)
  await page.locator('[data-only="differs"]').focus()
  await page.keyboard.press('Space')
  await expect(page.locator('[data-note]')).toHaveCount(2)
  await page.reload()
  await expect(page.locator('[data-note]')).toHaveCount(2)
  await expect(page.locator('[data-only="differs"]')).toBeChecked()
  await inBothThemes(page)
  await shot(page, 'corner-list')

  // ── by the keyboard alone, and pressed twice ──
  const calls = recordUnsafeApiCalls(page.context())
  const button = page.locator(`[data-note="${theirs.id}"] [data-decide-note]`)
  for (let n = 0; n < 60 && !(await button.evaluate((one) => one === document.activeElement)); n++) await page.keyboard.press('Tab')
  await expect(button).toBeFocused()
  await expectFocusInSight(page)
  await page.keyboard.press('Enter')
  const decide = dialog(page, 'decide-note')
  await expect(decide).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(decide).toHaveCount(0)
  await expect(button).toBeFocused()
  await page.keyboard.press('Enter')
  for (let n = 0; n < 20 && !(await decide.locator('[data-right]').evaluateAll((all) => all.includes(document.activeElement as never))); n++) await page.keyboard.press('Tab')
  // it is the last one; WebKit does not go round from the first
  for (let n = 0; n < 4 && !(await decide.locator('[data-right="both"]').isChecked()); n++) await page.keyboard.press('ArrowDown')
  await expect(decide.locator('[data-right="both"]')).toBeChecked()
  await page.route('**/company-map/notes/*', async (route) => { await new Promise((done) => { setTimeout(done, 1_500) }); await route.continue() })
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(decide.locator('[data-decide-note-now]')).toHaveText(words('decide.busy'))
  await expect(decide).toHaveCount(0)
  await expect(page.locator('[data-note-said]')).toHaveText(words('done.both'))
  await expect(page.locator('[data-note]')).toHaveCount(1)
  expect(calls.filter(({ url }) => url.includes('/company-map/notes/'))).toHaveLength(1)
  // the decided one left the list, and the keyboard is on the next one
  await expect(page.locator('[data-note]:focus-within')).toHaveCount(1)
  await page.unrouteAll({ behavior: 'wait' })
  // in Finance it means something else from now on, and the map says so to whoever looks at the entry
  await openEntry(page, org, KEY)
  await expect(page.locator(`[data-entry-part="source"] [data-note="${theirs.id}"]`)).toContainText(words('state.own'))

  // ── two tabs, a slow answer, one that fails ──
  const other = await page.context().newPage()
  await other.goto(notesPath(org, `query=${encodeURIComponent('12 months')}`))
  await other.locator('[data-decide-note]').click()
  await dialog(other, 'decide-note').locator('[data-right="this"]').check()
  await page.locator('[data-decide-note]').first().click()
  await decide.locator('[data-right="entry"]').check()
  await decide.locator('[data-decide-note-now]').click()
  await expect(decide).toHaveCount(0)
  await dialog(other, 'decide-note').locator('[data-decide-note-now]').click()
  await expect(dialog(other, 'decide-note').getByRole('alert')).toHaveText(words('refused.changed'))
  await other.keyboard.press('Escape')
  await expect(other.locator('[data-note-state="taken_over"]')).toHaveCount(1)
  await other.close()

  let isBroken = true
  await page.route('**/company-map/notes?*', async (route) => { await new Promise((done) => { setTimeout(done, 2_000) }); await (isBroken ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"no"}}' }) : route.continue()) })
  await page.goto(notesPath(org))
  await expect(page.getByText(words('loading'))).toBeVisible()
  await expect(page.getByRole('alert')).toBeVisible({ timeout: 30_000 })
  isBroken = false
  await page.getByRole('button', { name: 'Try again' }).or(page.getByRole('button', { name: 'Retry' })).first().click()
  await expect(page.locator('[data-note]')).toHaveCount(5)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.unrouteAll({ behavior: 'wait' })

  // ── the sign-in ends, and whoever wrote it leaves ──
  await page.goto(notesPath(org, 'state=proposed'))
  await expect(page.locator('[data-note]')).toHaveCount(2)
  await signInEnds(page, page.locator('[data-only="all"]'))
  await signInAs(page, org.owner.email, notesPath(org))
  await client.call('orgs.members.remove', { params: { orgId: org.id, userId: eddie } })
  await page.goto(notesPath(org, `query=${encodeURIComponent('12 months')}`))
  await expect(page.locator('[data-note]')).toHaveCount(1)
  await expect(page.locator('[data-ask-writer]')).toHaveCount(0)
  await shot(page, 'corner-left')
})

test('a personal space: the one person decides about their own, and no word is about an organisation', async ({ org, browser }) => {
  const context = await browser.newContext({ viewport: WIDE })
  try {
    const page = await context.newPage()
    const space = await ownSpace(page, org)
    await setCompanyMap(page, space, true)
    try {
      await page.goto(notesPath(space))
      await expect(page.locator('[data-notes-page]')).toBeVisible()
      await expect(page.getByText(words('none.title')).or(page.locator('[data-note]').first()).first()).toBeVisible()
      await expectNoSidewaysScroll(page, 'the list')
      expect(await page.locator('main').innerText()).not.toMatch(/organisation|\bowners?\b|\badmins?\b|administrator|colleague|\bteam\b/i)
      await shot(page, 'corner-personal')
    } finally {
      await setCompanyMap(page, space, false)
    }
  } finally {
    await context.close()
  }
})

test('whoever comes with a link to an entry waits once: its notes and its uses are asked beside it, and for one that is not there nothing stays on the page', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  await setCompanyMap(page, org, true)
  await sendDrafts(page, org, [ACTIVE])
  let letGo = () => {}
  const held = new Promise<void>((resolve) => { letGo = resolve })
  await page.route(/company-map\/entries\/word\/active-customer(?:\?|$)/, async (route) => { await held; await route.continue() })
  const beside = Promise.all([/company-map\/notes\?entry=word%2Factive-customer/, /company-map\/uses\?entries=word%2Factive-customer/].map((one) => page.waitForResponse((answer) => one.test(answer.url()))))
  await page.goto(`/o/${org.slug}/map/entries?entry=${KEY}`)
  for (const answer of await beside) expect(answer.status()).toBe(200)
  await expect(page.locator('[data-entry-part="source"]')).toHaveCount(0)
  letGo()
  await expect(page.locator('[data-entry-part="source"]')).toBeVisible()
  await page.goto(`/o/${org.slug}/map/entries?entry=word/nobody-wrote-it`)
  await expect(page.locator('[data-entry-problem]')).toBeVisible()
  await expect(page.locator('[data-entry-part="source"]')).toHaveCount(0)
})

test('@speed a list of 1,000 notes, each with its entry, stands within a second and finds one', async ({ page, org }) => {
  test.setTimeout(600_000)
  places = await withPlaces(page, org)
  const { connectionId } = places
  const client = platformClient(page.request)
  const params = { orgId: org.id, connectionId }
  for (let from = 0; from < 1_000; from += 20) await Promise.all(Array.from({ length: 20 }, (_, n) => client.call('data.addNote', { params, body: { about: { term: `Word ${wordOf(from + n)}` }, note: `What people of the shop mean by it, in the sense of number ${from + n}.` } })))
  await expect.poll(async () => (await client.call('companyMapNotes.list', { params: { orgId: org.id }, query: { limit: 1 } })).counts.proposed, { timeout: 240_000, intervals: [2_000] }).toBe(1_000)
  const times: Record<'page' | 'entry' | 'find', number[]> = { page: [], entry: [], find: [] }
  for (let n = 0; n < 20; n += 1) {
    for (const [kind, path, stands] of [['page', notesPath(org), '[data-note]'], ['entry', `/o/${org.slug}/map/entries?entry=word/word-${wordOf(700 + n)}`, '[data-entry-part="source"] [data-note]']] as const) {
      await page.goto('about:blank')
      await page.goto(path, { waitUntil: 'commit' })
      times[kind].push(await page.evaluate(async (stands) => {
        while (!document.querySelector(stands)) await new Promise(requestAnimationFrame)
        return Math.round(performance.now())
      }, stands))
    }
    await page.goto(notesPath(org))
    await expect(page.locator('[data-note]').first()).toBeVisible()
    times.find.push(await page.getByRole('searchbox').evaluate(async (box, words) => {
      const begun = performance.now()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, words)
      box.dispatchEvent(new Event('input', { bubbles: true }))
      const isFound = () => { const all = document.querySelectorAll('[data-note]'); return all.length === 1 && all[0]!.textContent!.includes(words) }
      while (!isFound()) await new Promise(requestAnimationFrame)
      return Math.round(performance.now() - begun)
    }, `number ${700 + n}.`))
  }
  const p95 = Object.fromEntries(Object.entries(times).map(([kind, all]) => [kind, percentile(all, 0.95)])) as Record<keyof typeof times, number>
  console.log('p95 in ms', JSON.stringify(p95))
  if (!await budgetCounts(page)) return
  for (const one of [p95.page, p95.entry, p95.find]) expect(one).toBeLessThan(1_000)
})
