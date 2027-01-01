/**
 * DRF-1 (#2446): Let the agent draft (docs/cloud/company-map-drafts.md), on the local stack with two made-up systems of one company in its PostgreSQL and a scripted model:
 *
 * - From an empty map over the form, a question and its answer to a group on which somebody decided, with the keyboard, light and dark, on a phone and with everything twice as large.
 * - A model that says words, one that lies, one that is slow: what it cost, what was thrown away, and Stop in the middle.
 * - Two people, the line that breaks, a source that is taken, the page that was left.
 * - A draft of 1,000 entries stands within a second.
 * - Who may not ask one of its sources, a viewer and another organisation: nothing of it is there.
 */
import type { Browser, Page } from '@playwright/test'
import { call, useModel } from './support/company-map-ask.ts'
import { begin, card, closeSystems, group, isIn, openQuestion, pathOf, readRun, runOf, twoSystems, type TwoSystems, words } from './support/company-map-drafts.ts'
import { sendDrafts } from './support/company-map.ts'
import { change, fillDraft } from './support/databases.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let systems: TwoSystems | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  if (process.env.E2E_SHORT) test.setTimeout(45_000); else test.slow()
  systems = await twoSystems(page, org)
  await page.setViewportSize(WIDE)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await closeSystems(page, org, systems)
  systems = undefined
})
/** 200 signs, as somebody may type them. */
const LONG = `Größe 🙂 مصباح <b>fett</b> ${'Lampenladen'.repeat(20)}`.slice(0, 200)
const entries = async (page: Page, org: TestOrg) => (await platformClient(page.request).call('companyMap.list', { params: { orgId: org.id }, query: { limit: 100 } })).entries
const as = async (browser: Browser, email: string, what: (page: Page) => Promise<void>) => {
  const context = await browser.newContext({ viewport: WIDE })
  try {
    const own = await context.newPage()
    await signInAs(own, email, '/account')
    await what(own)
  } finally {
    await context.close()
  }
}

test('from an empty map to a group on which somebody decided, without having written anything', async ({ page, org }) => {
  await page.goto(pathOf(org))
  await page.locator('[data-new-draft]').click()
  await expect(page.locator('[data-draft-source]')).toHaveCount(2)
  await expect(page.getByRole('heading', { name: words('start.title') })).toBeFocused()
  // what is missing is said where it is missing
  for (const source of await page.locator('[data-draft-source]').all()) await source.uncheck()
  await page.locator('[data-begin-draft]').click()
  await expect(page.getByRole('alert')).toHaveText(words('form.noSource'))
  await inBothThemes(page)
  for (const source of await page.locator('[data-draft-source]').all()) await source.check()
  await shot(page, 'form')
  await page.locator('[data-begin-draft]').press('Enter')

  await expect(card(page).getByRole('heading')).toBeFocused({ timeout: 30_000 })
  await expect(openQuestion(page)).toHaveCount(1, { timeout: 60_000 })
  await isIn(page, 'asking')
  await expect(openQuestion(page)).toContainText('KNA1')
  await expect(page.locator('[data-nothing-counts]')).toBeVisible()
  await shot(page, 'asks')
  await inBothThemes(page)
  await expectNoSidewaysScroll(page, 'a draft')
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'a draft on a phone')
  await shot(page, 'phone')
  // 200 %: half as many pixels of the page on the same screen
  await page.setViewportSize({ width: 720, height: 450 })
  await expectNoSidewaysScroll(page, 'a draft at 200 %')
  await page.setViewportSize(WIDE)

  await openQuestion(page).getByRole('button', { name: 'KNA1', exact: true }).press('Enter')
  await expect(page.getByRole('heading', { name: words('asks.asked') })).toBeFocused()
  await isIn(page, 'done')
  await shot(page, 'done')
  await inBothThemes(page)
  const runId = (await platformClient(page.request).call('companyMap.draftRuns.list', { params: { orgId: org.id }, query: {} })).runs[0]!.id
  const run = await readRun(page, org, runId)
  expect([run.usd, run.asked.model, run.openDrafts]).toEqual([0, 0, run.drafts])
  // nothing of it counts
  for (const entry of await entries(page, org)) expect([entry.id, entry.state, entry.counts]).toEqual([entry.id, 'draft', false])

  // the first group, entry after entry, without going back to the list
  const [first] = run.groups
  await page.locator('[data-group-decide]').first().click()
  await expect(page.locator('[data-of-draft]')).toBeVisible()
  for (let left = first!.entries.length; left > 0; left--) {
    await page.locator('[data-decide="approve"]').first().click()
    await expect.poll(async () => (await readRun(page, org, runId)).groups[0]!.entries.filter(({ isOpen }) => isOpen).length, { timeout: 30_000 }).toBe(left - 1)
  }
  await expect(page.locator('[data-map-empty]')).toHaveText(words('only.empty'))
  await page.locator('[data-to-draft]').click()
  await expect(page.locator('[data-group]').first()).toContainText(words('group.done'))
  await shot(page, 'decided')

  // the same once more brings nothing new
  await begin(page, org)
  await isIn(page, 'done')
  await expect(page.locator('[data-run-groups]')).toContainText(words('groups.nothingNew'))
  await page.locator('[data-to-drafts]').click()
  await expect(page.locator('[data-runs] [data-run]')).toHaveCount(2)
})

const ACCOUNTS = { table: 'sys_co.accounts', title: 'Customer', meaning: 'One company that buys from us.', area: 'Sales' }
const WORDS = [
  call('write_tables', { source: 'CRM', tables: [ACCOUNTS, { table: 'sys_co.deals', title: 'Deal', meaning: 'One chance to sell something.', area: 'Sales' }] }),
  call('note', { text: 'Nobody says in the data when a deal counts as won.', source: 'CRM', table: 'sys_co.deals' }),
  call('finish', {}), call('finish', {}),
]
/** Says one turn after the other. What it is asked beyond that is the end. */
const inTurn = (turns: readonly ReturnType<typeof call>[], more: object = {}) => (body: unknown) =>
  ({ ...(turns[(body as { messages: { role: string }[] }).messages.filter(({ role }) => role === 'assistant').length] ?? call('finish', {})), ...more })

test('with a model: its words, what it costs, what it could not find out, and nothing of what it makes up', async ({ page, org, scriptedModel }) => {
  await useModel(org, await scriptedModel(inTurn([
    call('write_tables', { source: 'CRM', tables: [{ table: 'sys_co.unicorns', title: 'Unicorn', meaning: 'x' }, { ...ACCOUNTS, meaning: 'We have 4711 of them in sys_co.unicorns.' }] }), call('approve', { kind: 'object', id: 'account' }), ...WORDS,
  ])))
  await begin(page, org, { model: true })
  await expect(openQuestion(page)).toHaveCount(1, { timeout: 60_000 })
  await page.locator('[data-answer="unknown"]').click()
  await isIn(page, 'done')
  await expect(page.locator('main')).toContainText('Nobody says in the data when a deal counts as won.')
  await expect(page.locator('main')).not.toContainText(/unicorn|4711/i)
  await expect(group(page, 'Sales')).toContainText('Deal')
  for (const entry of await entries(page, org)) expect([entry.id, entry.state]).toEqual([entry.id, 'draft'])
  await shot(page, 'with-a-model')
})

test('the sign-in ends while somebody chooses: after the next one everything is as they left it, and after the start it is gone', async ({ page, org, scriptedModel, consoleGuard }) => {
  consoleGuard.allow(/status of 401/)
  await useModel(org, await scriptedModel(inTurn([])))
  await page.goto(pathOf(org, '/new'))
  const [first, second] = [page.locator('[data-draft-source]').first(), page.locator('[data-draft-source]').last()]
  const area = page.getByLabel(words('form.otherArea'))
  await second.uncheck()
  await area.fill('Sales')
  await area.press('Enter')
  await area.fill('Serv')
  await page.context().clearCookies()
  await page.locator('[data-begin-draft]').click()
  await expect(page.locator('input[type="email"]')).toBeVisible({ timeout: 20_000 })
  await signInAs(page, org.owner.email, pathOf(org, '/new'))
  await expect(second).not.toBeChecked({ timeout: 30_000 })
  await expect(first).toBeChecked()
  await expect(page.locator('[data-draft-area="Sales"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(area).toHaveValue('Serv')
  await page.locator('[data-begin-draft]').click()
  await isIn(page, 'done')
  const { runs } = await platformClient(page.request).call('companyMap.draftRuns.list', { params: { orgId: org.id }, query: {} })
  expect(runs.map(({ sources, areas }) => [sources.length, areas])).toEqual([[1, ['Sales']]])
  await page.goto(pathOf(org, '/new'))
  await expect(second).toBeChecked()
  await expect(area).toHaveValue('')
})

test('stopped in the middle it keeps what it wrote, and two tabs show the same', async ({ page, org, scriptedModel, context }) => {
  await useModel(org, await scriptedModel(inTurn(WORDS, { delayMs: 3_000 })))
  const runId = await begin(page, org, { model: true })
  await expect.poll(async () => (await readRun(page, org, runId)).drafts, { timeout: 60_000 }).toBeGreaterThan(0)
  const [other, third] = [await context.newPage(), await context.newPage()]
  await Promise.all([other.goto(pathOf(org)), third.goto(pathOf(org, '/new'))])
  await expect(other.locator(`[data-draft-run="${runId}"]`)).toBeVisible({ timeout: 30_000 })
  // another draft cannot take the same sources
  await expect(third.locator('[data-draft-source]').first()).toBeDisabled()
  await expect(third.locator('main')).toContainText(words('form.isTaken'))
  await page.locator('[data-stop-draft]').click()
  await isIn(page, 'stopped')
  await expect(page.locator('[data-stop-draft]')).toHaveCount(0)
  await expect(page.locator('[data-run-why]')).toHaveText(words('why.stopped'))
  await isIn(other, 'stopped')
  await Promise.all([other.close(), third.close()])
  expect((await entries(page, org)).length).toBe((await readRun(page, org, runId)).drafts)
  await inBothThemes(page)
})

test('a line that breaks, and somebody who was faster: one sentence each, and it happens once', async ({ page, org, consoleGuard, addMember, browser }) => {
  consoleGuard.allow(/status of (409|500)|ERR_INTERNET_DISCONNECTED|ERR_FAILED|Failed to (fetch|load)/)
  await addMember(org, 'editor@acme.test', 'editor')
  // the answer to the start is lost: the draft works all the same, and the page finds it
  let isLost = true
  await page.route('**/company-map/draft-runs', async (route) => {
    if (route.request().method() !== 'POST' || !isLost) return route.fallback()
    isLost = false
    await route.fetch()
    await route.abort('failed')
  })
  await page.goto(pathOf(org, '/new'))
  await page.locator('[data-begin-draft]').click()
  await expect(openQuestion(page)).toHaveCount(1, { timeout: 60_000 })
  expect((await platformClient(page.request).call('companyMap.draftRuns.list', { params: { orgId: org.id }, query: {} })).runs.length).toBe(1)
  const runId = runOf(page)

  await as(browser, 'editor@acme.test', async (editor) => {
    await editor.goto(pathOf(org, `/run/${runId}`))
    await expect(openQuestion(editor)).toHaveCount(1, { timeout: 30_000 })
    await openQuestion(editor).getByRole('button', { name: 'CUST_ALL', exact: true }).click()
    await expect(openQuestion(editor)).toHaveCount(0)
    await isIn(editor, 'done')
    // an editor looks, and decides nothing
    await expect(editor.locator('[data-group-decide]').first()).toContainText(/Look at/)
  })
  // the owner still sees the question for some seconds
  if (await openQuestion(page).count() > 0) await openQuestion(page).getByRole('button', { name: 'KNA1', exact: true }).click().catch(() => {})
  await expect(page.locator('[data-answered-question="2"]')).toBeVisible({ timeout: 30_000 })
  await isIn(page, 'done')
})

test('whoever may not ask one of its sources, a viewer and another organisation find nothing of it', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of (403|404)/)
  for (const [email, role] of [['viewer@acme.test', 'viewer'], ['editor@acme.test', 'editor']] as const) await addMember(org, email, role)
  const runId = await begin(page, org)
  await expect(openQuestion(page)).toHaveCount(1, { timeout: 60_000 })
  await change(page.request, org, systems!.erp, { audience: { of: 'people', people: [org.owner.userId] } })
  await as(browser, 'editor@acme.test', async (editor) => {
    await editor.goto(pathOf(org))
    await expect(editor.locator('[data-new-draft]')).toBeVisible({ timeout: 30_000 })
    await expect(editor.locator('[data-run], [data-draft-run]')).toHaveCount(0)
    await editor.goto(pathOf(org, `/run/${runId}`))
    await expect(editor.locator('main')).toContainText(words('refused.gone'))
    await expect(editor.locator('main')).not.toContainText(/ERP|KNA1/)
    await editor.goto(pathOf(org, '/new'))
    await expect(editor.locator('[data-draft-source]')).toHaveCount(1)
  })
  await as(browser, 'viewer@acme.test', async (viewer) => {
    await viewer.goto(pathOf(org))
    await expect(viewer.locator('[data-may-not-draft]')).toBeVisible({ timeout: 30_000 })
    await expect(viewer.locator('[data-run], [data-draft-run], [data-new-draft]')).toHaveCount(0)
    await inBothThemes(viewer)
  })
  await as(browser, 'owner@globex.test', async (stranger) => {
    const answer = await stranger.request.get(`/api/v1/orgs/${org.id}/company-map/draft-runs/${runId}`)
    expect(answer.status()).toBe(404)
    await stranger.goto(pathOf(org, `/run/${runId}`))
    await expect(stranger.locator('[data-draft-run]')).toHaveCount(0)
  })
})

test('@speed a draft of 1,000 entries is there within a second, and so is the page with all drafts', async ({ page, org }) => {
  const runId = await begin(page, org)
  await expect(openQuestion(page)).toHaveCount(1, { timeout: 60_000 })
  await page.locator('[data-answer="unknown"]').click()
  await isIn(page, 'done')
  const all = Array.from({ length: 1_000 }, (_, n) => ({ kind: 'word' as const, content: { id: `word-${n}`, title: n === 7 ? LONG : `Word ${n}`, description: `What we mean by it, number ${n}.`, source: { kind: 'person', ref: `Olivia ${n}` } } }))
  for (let at = 0; at < all.length; at += 250) await sendDrafts(page, org, all.slice(at, at + 250))
  await fillDraft(systems!.crm)
  const times: Record<'run' | 'start', number[]> = { run: [], start: [] }
  const counts = await budgetCounts(page)
  for (let n = 0; n < (counts ? 20 : 3); n += 1) {
    for (const [kind, rest] of [['run', `/run/${runId}`], ['start', '']] as const) {
      await page.goto(pathOf(org, rest))
      times[kind].push(await page.evaluate(async (selector) => {
        while (!document.querySelector(selector)) await new Promise(requestAnimationFrame)
        return Math.round(performance.now())
      }, kind === 'run' ? '[data-group]' : '[data-runs] [data-run]'))
    }
  }
  const p95 = { run: percentile(times.run, 0.95), start: percentile(times.start, 0.95) }
  console.log(`[company map] a draft of 1,000 entries, p95 in ms: ${JSON.stringify(p95)}`)
  await page.goto(pathOf(org, `/run/${runId}`))
  await expect(page.locator('main')).toContainText(LONG)
  for (const width of [1280, 390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `a long draft at ${width}`)
  }
  await shot(page, 'long', false)
  if (!counts) return
  expect(p95.run).toBeLessThan(1_000)
  expect(p95.start).toBeLessThan(1_000)
})
