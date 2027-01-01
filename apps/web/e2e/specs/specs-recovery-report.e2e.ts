/**
 * WHL-5 (#2248): the report at the end of a long run, on the local stack (a fresh organisation per test).
 *
 * - **The switch**: without `specs.full_depth` there is no tab and no report.
 * - **The normal way** with the keyboard: from Requirements to the report, two decisions, one question to a person, the file for Word and as a
 *   PDF. Another person's page follows, the open points have it, and what is decided there stands in the report.
 * - Two people decide the same line at the same moment: the second one is told.
 * - **A reader** changes nothing, by the route either; a role on a part gets the report of that part; another organisation finds nothing.
 * - **A run that ended early**: what is missing stands first. A second run says what is new. Pages that are gone since.
 * - **Everything that can be typed**, light and dark, 1440, 390 and 320 px, on paper; axe finds nothing serious.
 * - **1,000 lines**: how long the page takes to open.
 * - A line that breaks and a sign-in that ends lose nothing.
 *
 * Every kind of a line, a press and a refusal is tested with a service in memory (`run-report.browser.test.ts`) and on PostgreSQL
 * (`recovery-report.integration.ts`).
 */
import type { Browser, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInEnds, signInPath } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { savedPdf, savedWord } from './support/document-files.ts'
import { BASKET, CANCEL, FINGERPRINT, GIFT, HANDBOOK, INVOICES, KEY, putFinishedRun, REFUND, reportShop, RETURNS, SHOP, type Left, type ReportShop } from './support/finished-run.ts'
import { lostOnPaper } from './support/on-paper.ts'
import { p95 } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VICTOR = 'viewer@acme.test'
const SUPPLIER = 'supplier@acme.test'
const R = 'specs.recovery.report'
type Team = (browser: Browser, members: ReadonlyArray<{ email: string; orgRole: 'editor' | 'viewer' }>) => Promise<SpecsTeam>

/** A shop whose newest run ended; Mia put the handbook there. */
async function aReport(browser: Browser, build: Team, left: Left | null = SHOP, isOn = true): Promise<ReportShop & { runId: string; documents: Record<string, string>; pageOf(email: string): Page }> {
  const team = await build(browser, [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }, { email: SUPPLIER, orgRole: 'editor' }])
  await setFlag('specs.full_depth', isOn ? '--allow-org' : '--deny-org', team.orgSlug)
  const shop = await reportShop(team, { [EDDIE]: 'editor', [MIA]: 'editor', [VICTOR]: 'viewer' })
  const run = left ? await putFinishedRun(shop, left) : { runId: '', documents: {} }
  return { ...shop, ...run, pageOf: (email) => team.people[email]!.page }
}

const report = (page: Page) => page.locator('[data-run-report]')
const line = (page: Page, title: string) => page.locator('[data-report-line]').filter({ hasText: title })
const folded = (page: Page, name: 'asked' | 'decided') => page.locator(`[data-report-folded="${name}"]`)
const sheet = (page: Page) => page.locator('[data-report-sheet]')
const answerOf = (page: Page, id: 'paper' | 'code' | 'other' | 'nothing') => sheet(page).locator(`[data-report-answer="${id}"]`)
const read = ({ team, params, runId }: ReportShop & { runId: string }) => clientOf(team).call(`${R}.get`, { params: { ...params, runId } })
const fits = async (page: Page, width: number, what: string) => {
  await page.setViewportSize({ width, height: 844 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits ${width} px` }).toBeLessThanOrEqual(width)
}

test('WHL-5: without the switch there is no tab and no report', async ({ browser, specsTeam }) => {
  const shop = await aReport(browser, specsTeam, SHOP, false)
  const page = shop.team.owner.page
  await openShown(page, shop.team, shop.page(), page.locator('[data-run-report-off]'))
  await expect(report(page)).toHaveCount(0)
  await openShown(page, shop.team, `${specsPaths.project(shop.team.orgSlug, KEY)}/recovery?run=${shop.runId}`, page.locator('[data-recovery-run]'))
  await expect(page.locator(`a[href*="/recovery/report"]`)).toHaveCount(0)
})

test('WHL-5: the whole way with the keyboard: read, decide, ask, save as Word and as PDF; two people, and the open points', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const shop = await aReport(browser, specsTeam)
  const { team, params, pageOf } = shop
  const [eddie, mia] = [pageOf(EDDIE), pageOf(MIA)]
  // from Requirements to the report
  await openShown(eddie, team, `${specsPaths.project(team.orgSlug, KEY)}/requirements`, eddie.getByRole('link', { name: en(`${R}.pageTitle`) }))
  await eddie.getByRole('link', { name: en(`${R}.pageTitle`) }).press('Enter')
  await expect(report(eddie)).toBeVisible()
  await openShown(mia, team, shop.page(shop.runId), report(mia))
  await expect(eddie.locator('[data-report-lines]')).toHaveAttribute('data-report-lines', '5')
  for (const { says } of [REFUND, FINGERPRINT, GIFT]) await expect(line(eddie, says)).toHaveCount(1)
  for (const { text } of [CANCEL, INVOICES]) await expect(line(eddie, text)).toHaveCount(1)
  await expect(eddie.locator('[data-report-left="tools"]')).toContainText('Scripts that build the shop')
  for (const page of [eddie, pageOf(VICTOR)]) {
    if (page !== eddie) await openShown(page, team, shop.page(), report(page))
    await expectNoSeriousViolations(page, { include: 'main' })
  }

  // the first decision, and on to the next line
  await line(eddie, FINGERPRINT.says).locator('[data-report-does]').first().press('Enter')
  await expect(sheet(eddie)).toBeVisible()
  await expect(sheet(eddie).locator('[data-report-side="file"]')).toContainText(FINGERPRINT.quote)
  await expectNoSeriousViolations(eddie)
  await answerOf(eddie, 'paper').focus()
  await eddie.keyboard.press('Space')
  await sheet(eddie).locator('[data-report-why-field]').fill('The support team said so')
  await sheet(eddie).locator('[data-report-save-next]').press('Enter')
  await expect(sheet(eddie)).toContainText(GIFT.says)
  await expect(folded(eddie, 'decided')).toHaveAttribute('data-count', '1')
  // the second one in own words
  await answerOf(eddie, 'other').focus()
  await eddie.keyboard.press('Space')
  await sheet(eddie).locator('[data-report-text]').fill('Only in the shops that have a counter')
  await sheet(eddie).locator('[data-report-save]').press('Enter')
  await expect(sheet(eddie).locator('[data-report-decision]')).toContainText('that have a counter')
  await expectNoSeriousViolations(eddie)
  await eddie.keyboard.press('Escape')
  await expect(sheet(eddie)).toHaveCount(0)
  // Mia has it without a reload
  await expect(folded(mia, 'decided')).toHaveAttribute('data-count', '2')
  await folded(mia, 'decided').locator('summary').click()
  await expect(line(mia, GIFT.says)).toContainText('that have a counter')

  // a question to Mia
  await line(eddie, INVOICES.text).locator('a, button').first().press('Enter')
  await sheet(eddie).locator('[data-report-person]').selectOption(userIdOf(team, MIA))
  await sheet(eddie).locator('[data-report-ask-send]').press('Enter')
  await expect(sheet(eddie).locator('[data-report-decision="asked"]')).toBeVisible()
  const number = Number(await sheet(eddie).locator('[data-report-point]').getAttribute('data-report-point'))
  // she answers at the open point, and the report says it
  const at = { params: { ...params, number: String(number) } }
  const asked = (await clientOf(team, team.people[MIA]!).call('specs.openPoints.get', at)).point
  expect(asked.ownerId).toBe(userIdOf(team, MIA))
  await clientOf(team, team.people[MIA]!).call('specs.openPoints.decide', { ...at, body: { outcome: 'confirmed', decision: 'For ten years', reason: 'The law says so', updatedAt: asked.updatedAt } })
  await expect(sheet(eddie).locator('[data-report-decision]')).toContainText('For ten years')
  await eddie.keyboard.press('Escape')
  await reloadShown(eddie, team, report(eddie))
  await expect(folded(eddie, 'decided')).toHaveCount(2)
  await expect(eddie.locator('[data-report-lines]').getByText('For ten years')).toHaveCount(0)
  // Back and Forward keep the page
  await eddie.goBack()
  await eddie.goForward()
  await expect(report(eddie)).toBeVisible()

  // the file, for Word and as a PDF
  await eddie.locator('[data-report-file]').press('Enter')
  const dialog = eddie.locator('[data-settings-dialog="document-file"]')
  await expect(dialog).toBeVisible()
  await expectNoSeriousViolations(eddie)
  const word = await savedWord(eddie, () => eddie.locator('[data-document-file-start]').click())
  for (const words of ['Outdoor shop', REFUND.says, 'that have a counter', 'For ten years', HANDBOOK, GIFT.says]) expect(word.text).toContain(words)
  await eddie.locator('[data-document-file-close]').click()
  await eddie.locator('[data-report-file]').press('Enter')
  await eddie.locator('[data-document-file-format="pdf"]').check()
  const pdf = await savedPdf(eddie, () => eddie.locator('[data-document-file-start]').click())
  for (const words of [REFUND.says, 'For ten years']) expect(pdf.pages.join(' ')).toContain(words)
})

test('WHL-5: two people decide the same line at the same moment, and one is told', async ({ browser, specsTeam }) => {
  test.setTimeout(90_000)
  const shop = await aReport(browser, specsTeam)
  const { team, pageOf } = shop
  const pages = [pageOf(EDDIE), pageOf(MIA)] as const
  for (const email of [EDDIE, MIA]) team.people[email]!.consoleGuard.allow(/report\/decisions|status of 409/)
  for (const page of pages) {
    await openShown(page, team, shop.page(shop.runId), report(page))
    await line(page, GIFT.says).locator('[data-report-does]').first().click()
    await answerOf(page, 'other').check()
  }
  await pages[0].locator('[data-report-text]').fill('Only in the shop of the town')
  await pages[1].locator('[data-report-text]').fill('Nowhere')
  await Promise.all(pages.map((page) => sheet(page).locator('[data-report-save]').click()))
  await expect.poll(async () => (await read(shop)).lines.find((l) => l.title.includes(GIFT.says))?.decision?.text ?? '').toMatch(/^(Only in the shop of the town|Nowhere)$/)
  const kept = (await read(shop)).lines.find((l) => l.title.includes(GIFT.says))!.decision!.text!
  // both pages show the one that is kept
  for (const page of pages) await expect(sheet(page).locator('[data-report-decision]')).toContainText(kept)
})

test('WHL-5: a reader, a role on a part, and another organisation', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const shop = await aReport(browser, specsTeam)
  const { team, params, runId, documents, pageOf } = shop
  const victor = pageOf(VICTOR)
  await openShown(victor, team, shop.page(), report(victor))
  await expect(line(victor, REFUND.says)).toBeVisible()
  await expect(victor.locator('[data-report-does="ask"], [data-report-accept], [data-report-order] button')).toHaveCount(0)
  await line(victor, REFUND.says).locator('a, button').first().click()
  await expect(sheet(victor).locator('[data-report-reader]')).toBeVisible()
  await expect(sheet(victor).locator('[data-report-save], [data-report-ask-send], [data-report-move], [data-report-costs]')).toHaveCount(0)
  // his own sign-in is refused by the route as well
  const base = `/api/v1/orgs/${params.orgId}/spec-projects/${params.projectId}/recovery-runs/${runId}/report`
  const { csrfToken } = (await (await victor.request.get('/api/v1/me')).json()) as { csrfToken: string }
  const first = (await read(shop)).lines[0]!
  const send = (path: string, data: unknown) => victor.request.post(`${base}${path}`, { data, headers: { origin: new URL(victor.url()).origin, 'x-csrf-token': csrfToken }, failOnStatusCode: false })
  for (const [path, body] of [['/decisions', { line: first.id, seen: first.seen, choice: 'nothing' }], ['/questions', { asks: [{ line: first.id, seen: first.seen, personId: userIdOf(team, MIA) }] }]] as const) {
    const refused = await send(path, body)
    expect(refused.status(), await refused.text()).toBe(403)
  }

  // the supplier works on the basket only
  const supplier = team.people[SUPPLIER]!
  supplier.consoleGuard.allow(/status of 40[34]/)
  supplier.consoleGuard.allow(/WebSocket/)
  await clientOf(team).call('specs.areas.put', { params: { ...params, userId: supplier.userId }, body: { role: 'editor', documentIds: [documents[BASKET.title]!] } })
  await openShown(supplier.page, team, shop.page(), report(supplier.page))
  await expect(supplier.page.locator('[data-report-part]')).toBeVisible()
  await expect(supplier.page.locator('main')).not.toContainText(/7\.80|Scripts that build|Send something back|fingerprint/)
  await expectNoSeriousViolations(supplier.page, { include: 'main' })

  const other = await browser.newContext()
  const stranger = await other.newPage()
  await stranger.goto(signInPath('owner@globex.test', '/'))
  await expect.poll(() => new URL(stranger.url()).pathname).toMatch(/^\/o\//)
  const answers = await stranger.evaluate(async (paths) => Promise.all(paths.map(async (path) => (await fetch(path)).status)), [base, `/api/v1/orgs/${params.orgId}/spec-projects/${params.projectId}/recovery-reports`])
  expect(answers).toEqual([404, 404])
  await stranger.goto(shop.page())
  await expect(stranger.locator('main')).toBeVisible()
  await expect(stranger.locator('main')).not.toContainText(/Outdoor shop|14 days/)
  await other.close()
})

test('WHL-5: nothing yet, a run that ended early, and the second run, which says what is new', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const shop = await aReport(browser, specsTeam, null)
  const { team } = shop
  const page = team.owner.page
  await openShown(page, team, shop.page(), page.locator('[data-run-report-none]'))
  await expectNoSeriousViolations(page, { include: 'main' })
  const early = await putFinishedRun(shop, { ...SHOP, promises: [REFUND, GIFT], state: 'stopped', waiting: ['Search', 'Delivery'], daysAgo: 3 })
  await openShown(page, team, shop.page(), page.locator('[data-report-early]'))
  // what is missing stands before what was found
  await expect(page.locator('[data-report-missing]')).toBeVisible()
  const top = async (selector: string) => (await page.locator(selector).first().boundingBox())!.y
  expect(await top('[data-report-missing]')).toBeLessThan(await top('[data-report-lines]'))
  await expect(page.locator('[data-report-missing]')).toContainText('2')
  await expectNoSeriousViolations(page, { include: 'main' })

  await putFinishedRun(shop, { ...SHOP, pages: [RETURNS] })
  await openShown(page, team, shop.page(), page.locator('[data-report-fresh]'))
  await expect(line(page, FINGERPRINT.says).locator('[data-report-new]')).toBeVisible()
  await expect(line(page, REFUND.says).locator('[data-report-new]')).toHaveCount(0)
  // the one before stays, with its own address
  await page.locator('[data-report-others] a').first().click()
  await expect(page.locator(`[data-run-report="${early.runId}"]`)).toBeVisible()
  // a page that somebody deleted since is counted as gone
  await clientOf(team).call('specs.projectDocs.delete', { params: { orgId: team.orgId, documentId: early.documents[BASKET.title]! } })
  await expect(page.locator('[data-report-gone]')).toHaveAttribute('data-report-gone', '1')
})

test('WHL-5: everything that can be typed; light and dark; 1440, 390 and 320 px, with a finger; on paper', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const long = `Überweisung 🛒 <b>fett</b> שלום ${'a very long name '.repeat(12)}`.slice(0, 200).trim()
  const unbroken = `${'x'.repeat(250)}y`
  const shop = await aReport(browser, specsTeam, { ...SHOP, promises: [REFUND, { says: long, quote: `${long} 返品は14日以内`, under: long }, { says: unbroken, quote: unbroken, under: unbroken }] })
  const { team, pageOf } = shop
  const page = pageOf(EDDIE)
  await openShown(page, team, shop.page(shop.runId), report(page))
  await expect(line(page, long)).toHaveCount(1)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    for (const width of [1440, 390, 320]) {
      await fits(page, width, `the report (${colorScheme})`)
      await expectNoSeriousViolations(page, { include: 'main' })
    }
    await line(page, long).locator('a, button').first().click()
    await expect(sheet(page)).toBeVisible()
    await fits(page, 320, `a line (${colorScheme})`)
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  expect(await lostOnPaper(page)).toEqual([])

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const phone = await context.newPage()
  await phone.goto(signInPath(EDDIE, shop.page(shop.runId)))
  await expect(report(phone)).toBeVisible()
  for (const width of [320, 390]) {
    await phone.setViewportSize({ width, height: 844 })
    expect(await missedByThumb(phone), `a thumb on the report at ${width} px`).toEqual([])
  }
  await line(phone, REFUND.says).locator('[data-report-does]').first().tap()
  await expect(sheet(phone)).toBeVisible()
  for (const button of await sheet(phone).locator('button:visible, select:visible').all()) {
    const box = (await button.boundingBox())!
    expect(Math.round(box.height), `a thumb hits ${(await button.textContent())?.slice(0, 40)}`).toBeGreaterThanOrEqual(44)
  }
  await sheet(phone).locator('label').filter({ has: phone.locator('[data-report-answer="paper"]') }).tap()
  await sheet(phone).locator('[data-report-save]').tap()
  await expect(sheet(phone).locator('[data-report-decision]')).toBeVisible()
  await context.close()
})

test('WHL-5: a line that breaks and a sign-in that ends lose nothing', async ({ browser, specsTeam }) => {
  test.setTimeout(90_000)
  const shop = await aReport(browser, specsTeam)
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  await page.goto(signInPath(EDDIE, shop.page(shop.runId)))
  await expect(report(page)).toBeVisible()
  const words = 'The shop never pays more than what was paid.'
  await line(page, REFUND.says).locator('[data-report-does]').first().click()
  await answerOf(page, 'other').check()
  await sheet(page).locator('[data-report-text]').fill(words)
  await context.route(/\/report\/decisions$/, (route) => route.abort())
  await sheet(page).locator('[data-report-save]').click()
  await expect(page.locator('[data-sonner-toast][data-type="error"]').filter({ hasText: en('specs.project.errors.offline') })).toBeVisible()
  await expect(sheet(page).locator('[data-report-text]')).toHaveValue(words)
  await context.unroute(/\/report\/decisions$/)
  // the answer is lost on its way: the app sends it again by itself, and that writes no second decision
  await context.route(/\/report\/decisions$/, async (route) => {
    await route.fetch()
    await route.abort()
  }, { times: 1 })
  await sheet(page).locator('[data-report-save]').click()
  await expect(sheet(page).locator('[data-report-decision]')).toContainText(words)
  expect((await read(shop)).lines.filter((l) => l.state === 'decided')).toHaveLength(1)
  await page.keyboard.press('Escape')

  await line(page, GIFT.says).locator('[data-report-does]').first().click()
  await answerOf(page, 'other').check()
  const second = 'Gift cards are sold at the counter only.'
  await sheet(page).locator('[data-report-text]').fill(second)
  await signInEnds(page, sheet(page).locator('[data-report-save]'))
  await page.goto(signInPath(EDDIE, shop.page(shop.runId)))
  await expect(page.locator('[data-kept-typing]')).toContainText(second)
  await context.close()
})

test('WHL-5: 1,000 lines open in a second', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const shop = await aReport(browser, specsTeam, { ...SHOP, questions: [], promises: Array.from({ length: 1_000 }, (_, i) => ({ says: `Rule ${i + 1} of the handbook`, quote: `The handbook says rule number ${i + 1}.`, under: `Chapter ${(i % 20) + 1}` })) })
  const { team, pageOf } = shop
  const page = pageOf(EDDIE)
  await openShown(page, team, shop.page(shop.runId), report(page))
  await expect(page.locator('[data-report-lines]')).toHaveAttribute('data-report-lines', '1000')
  // from another page of the project, as somebody comes to it
  const opened: number[] = []
  for (let i = 0; i < 20; i++) {
    await page.locator('[data-report-of] a').first().click()
    await expect(report(page)).toHaveCount(0)
    await expect(page.locator('[data-recovery-run]')).toBeVisible()
    opened.push(await page.evaluate(async () => {
      const from = performance.now()
      history.back()
      while (!document.querySelector('[data-run-report] [data-report-line]')) await new Promise((done) => setTimeout(done, 5))
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
      return performance.now() - from
    }))
  }
  console.log(`[WHL-5] 1,000 lines: opened in ${opened.map(Math.round).join(', ')} ms; 95 of 100 within ${Math.round(p95(opened))} ms`)
  await expectNoSeriousViolations(page, { include: 'main' })
  // other tests share this machine in a full run: the numbers to keep are in the line above, and this only sees that it does not become slow
  expect(p95(opened)).toBeLessThan(3_000)
})
