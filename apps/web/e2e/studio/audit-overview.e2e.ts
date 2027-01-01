/**
 * SEE-6: what stands above the audit log (docs/agents/audit-overview.md), behind the switch `studio.gaps.org`, on the local stack. Six weeks of work are played into
 * the log of a fresh organisation (`apps/platform-api/src/audit/overview/__tests__/play.ts`), with unusual things in the last one.
 */
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { savedAt } from '../support/downloads.ts'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs as signIn, test, type TestOrg } from '../support/fixtures.ts'
import { pressUntilFocused } from '../support/keys.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { sideways } from '../support/sideways.ts'
import { stack } from '../support/stack.ts'
import { leaveStudio, openStudio, setGaps } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch and writes into the log by hand, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'org', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'org', false)
  await leaveStudio(page, org)
})

const auditPage = (org: TestOrg, search = '') => `/o/${org.slug}/settings/audit${search}`
const overview = (page: Page) => page.locator('[data-audit-overview]')
const number = (page: Page, name: string) => page.locator(`[data-audit-number="${name}"] [data-number]`)
const rows = (page: Page) => page.locator('[data-settings-table="audit"] tbody tr')
const look = (page: Page, kind: string) => page.locator(`[data-audit-look="${kind}"]`)
/** Seven lines stand there at first. */
async function everyLine(page: Page): Promise<void> {
  await expect(page.locator('[data-audit-looks][data-ready]')).toBeVisible()
  const all = page.locator('[data-look-all][aria-expanded="false"]')
  if (await all.isVisible()) await all.click()
}
const dialog = (page: Page) => page.getByRole('dialog')
const lastWeek = () => ({ from: new Date(new Date().setHours(0, 0, 0, 0) - 6 * 86_400_000).toISOString(), to: new Date(new Date().setHours(24, 0, 0, 0)).toISOString() })

interface Played { lee: string; approver: string; traveller: string; events: number }
const play = async (org: TestOrg, people = 27, ofAWeek = 700): Promise<Played> =>
  JSON.parse((await platformScript(['src/audit/overview/__tests__/play.ts', org.id, String(people), String(ofAWeek)])).trim().split('\n').at(-1)!) as Played

async function open(page: Page, org: TestOrg, search = ''): Promise<void> {
  await page.goto(auditPage(org, search))
  await expect(overview(page)).toHaveAttribute('data-audit-overview', 'ready')
}
/** Every page of the list with these filters. */
async function listed(email: string, org: TestOrg, query: Record<string, string>): Promise<number> {
  const { request } = await signedInRequestContext(email)
  try {
    const client = platformClient(request)
    let [count, cursor] = [0, undefined as string | undefined]
    do {
      const page = await client.call('audit.list', { params: { orgId: org.id }, query: { ...lastWeek(), ...query, limit: 100, ...(cursor && { cursor }) } as never })
      count += page.items.length
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return count
  } finally {
    await request.dispose()
  }
}
const numeral = (text: string | null) => Number((text ?? '').replaceAll(/[^\d.-]/g, ''))

test('look at the week, press "refused", find the person, mark it as seen, save the PDF', async ({ page, org }) => {
  test.setTimeout(120_000)
  await play(org)
  await open(page, org)
  await page.locator('[data-audit-time]').selectOption('7')
  await expect(page).toHaveURL(/\?days=7$/)
  await expect(overview(page)).toHaveAttribute('data-audit-overview', 'ready')
  // the numbers are those of the list
  expect(numeral(await number(page, 'events').textContent())).toBe(await listed(org.owner.email, org, {}))
  const denied = page.locator('[data-audit-part="outcome denied"]')
  const refused = numeral(await denied.textContent())
  expect(refused).toBe(await listed(org.owner.email, org, { outcome: 'denied' }))
  expect(refused).toBeGreaterThanOrEqual(34)

  await denied.click()
  await expect(page).toHaveURL(/outcome=denied/)
  await expect(page.locator('[data-audit-chosen]')).toHaveAttribute('data-audit-chosen', 'outcome')
  await expect(number(page, 'events')).toHaveText(String(refused))
  await expect(rows(page).first()).toContainText('Refused')
  await expect(page.locator('[data-audit-outcome-filter]')).toHaveValue('denied')
  await page.goBack()
  await expect(page.locator('[data-audit-chosen]')).toHaveCount(0)

  // who it was
  const line = look(page, 'refusals')
  await expect(line).toHaveCount(1)
  await expect(line).toContainText('34 refusals of Lee Sample on')
  await expect(line.locator('[data-look-why]')).toContainText('usually')
  await line.locator('[data-look-show]').click()
  await expect(page.locator('[data-audit-chosen]')).toHaveAttribute('data-audit-chosen', 'outcome actor')
  await expect(number(page, 'events')).toHaveText('34')
  await expect(rows(page).first()).toContainText('Lee Sample')
  await page.goBack()
  await expect(page).toHaveURL(/\?days=7$/)

  await line.locator('[data-look-see]').click()
  await dialog(page).locator('[data-look-save]').click()
  await expect(dialog(page)).toContainText('Write a word about what you found out.')
  await expect(dialog(page).locator('[data-look-note]')).toBeFocused()
  await dialog(page).locator('[data-look-note]').fill('Asked them: a script with an old address. <b>Repaired</b>')
  await dialog(page).locator('[data-look-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(line.locator('[data-look-seen]')).toContainText('Asked them: a script with an old address. <b>Repaired</b>')
  await page.reload()
  await everyLine(page)
  await expect(look(page, 'refusals').locator('[data-look-seen]')).toBeVisible()

  const saving = page.waitForEvent('download')
  await page.locator('[data-audit-pdf]').click()
  const file = await saving
  expect(file.suggestedFilename()).toMatch(/^audit-overview-.+\.pdf$/)
  expect((await readFile(await savedAt(file))).subarray(0, 5).toString()).toBe('%PDF-')
  await expect(page.locator('[data-audit-pdf-said]')).not.toBeEmpty()
  await page.locator('[data-seal-list]').click()
  await expect(page.getByRole('group', { name: 'Audit events' })).toBeFocused()
  // what was done here stands in the log, and reading does not
  expect([await listed(org.owner.email, org, { action: 'audit.look_seen' }), await listed(org.owner.email, org, { action: 'audit.overview_saved' }), await listed(org.owner.email, org, { action: 'audit.*' })]).toEqual([1, 1, 3])
})

test('the seven things that are worth a look stand there with why, each part of a chart is a filter, and the seal is checked on demand', async ({ page, org }) => {
  test.setTimeout(120_000)
  await play(org, 8, 300)
  await open(page, org, '?days=7')
  await everyLine(page)
  for (const [kind, what, why] of [
    ['refusals', /^34 refusals of Lee Sample on /, /^usually /], ['country', /^Deniz Dahl was here from Portugal$/, /^for the first time, before from Germany$/], ['token', /^Token “old-export” was used$/, /^first time after 7 months$/],
    ['rights', /^Carla Castro may now approve and release$/, /^a right was widened by Ben Brückner$/], ['export', /^.+ took data out as a file on /, /^none in the 4 weeks before$/], ['night', /^1 change by Emre Engel in the night of /, /^seldom or never before$/],
    ['sending', /^The sending to your log system has stopped: Token “log system”$/, /^since /],
  ] as const) {
    // whoever runs this at night stands there too
    const line = look(page, kind).filter({ has: page.locator('td').getByText(what) }).first()
    await expect(line).toBeVisible()
    await expect(line.locator('[data-look-why]')).toHaveText(why)
  }
  // a day, a kind and what it was done to: the numbers and the list follow, and pressing once more takes it back
  const day = page.locator('[data-audit-chart="times"] [data-audit-part]').nth(3)
  const ofTheDay = Number(await day.getAttribute('data-events'))
  await day.click()
  await expect(number(page, 'events')).toHaveText(String(ofTheDay))
  await expect(page.locator('[data-audit-time]')).toHaveValue('own')
  await page.goBack()
  await expect(page).toHaveURL(/\?days=7$/)
  await expect(page.locator('[data-audit-time]')).toHaveValue('7')
  await expect(number(page, 'events')).not.toHaveText(String(ofTheDay))
  for (const chart of ['kinds', 'targets']) {
    const second = page.locator(`[data-audit-chart="${chart}"] li`).nth(1)
    const of = Number(await second.getAttribute('data-part-events'))
    const part = page.locator(`[data-audit-part="${await second.getByRole('button').getAttribute('data-audit-part')}"]`)
    const all = await number(page, 'events').textContent()
    await part.click()
    await expect(part).toHaveAttribute('aria-pressed', 'true')
    await expect(number(page, 'events')).toHaveText(String(of))
    await expect(part).toBeFocused()
    await part.click()
    await expect(number(page, 'events')).toHaveText(all!)
  }
  await expect(page).toHaveURL(/\?days=7$/)

  await expect(page.locator('[data-audit-seal]')).toHaveAttribute('data-audit-seal', 'unknown')
  await page.locator('[data-seal-prove]').click()
  await expect(page.locator('[data-audit-seal="whole"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-audit-seal]')).toContainText('Nobody has changed or taken out a line.')
  await expect(page.locator('[data-audit-seal]')).toContainText('asked for by')
})

test('who may read the log sees it, nobody else does; and with the switch off the page is the list alone', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/40[34]/)
  await play(org, 3, 60)
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const paths = ['overview', 'overview/file', 'look', 'seal'].map((one) => `/api/v1/orgs/${org.id}/audit-events/${one}?${one === 'seal' ? '' : new URLSearchParams(lastWeek())}`)
  for (const [email, status] of [['admin@acme.test', 200], ['editor@acme.test', 403], ['viewer@acme.test', 403], ['owner@globex.test', 404]] as const) {
    const { request } = await signedInRequestContext(email)
    for (const path of paths) expect([email, path.split('?')[0], (await request.get(path)).status()]).toEqual([email, path.split('?')[0], status])
    for (const [method, path, body] of [['POST', 'look/seen', { id: 'refusals:x:1', note: 'x' }], ['DELETE', 'look/seen', { id: 'refusals:x:1' }], ['POST', 'seal/proof', undefined]] as const) {
      if (status === 200) continue
      const answer = await request.fetch(`/api/v1/orgs/${org.id}/audit-events/${path}`, { method, headers: { origin: stack.web }, ...(body && { data: body }) })
      expect([email, path, answer.status()]).toEqual([email, path, expect.any(Number)])
      expect(answer.status()).toBeGreaterThanOrEqual(400)
    }
    await request.dispose()
  }
  const other = await (await browser.newContext()).newPage()
  await signIn(other, 'editor@acme.test')
  await other.goto(auditPage(org))
  await expect(other.locator('[data-audit-overview]')).toHaveCount(0)
  await expect(other.locator('[data-settings-table="audit"]')).toHaveCount(0)
  await other.context().close()

  await open(page, org, '?days=7&outcome=denied')
  await setGaps(page.request, org, 'org', false)
  await expect(async () => {
    await page.goto(auditPage(org, '?days=7&outcome=denied'))
    await expect(page.locator('[data-settings-table="audit"] tbody tr').first()).toBeVisible()
    await expect(page.locator('[data-audit-overview]')).toHaveCount(0)
  }).toPass({ timeout: 40_000 })
  await expect(page.locator('[data-audit-kind]')).toHaveCount(0)
  await expect(page.locator('[data-audit-pdf]')).toHaveCount(0)
  await expect(page.locator('[data-audit-outcome-filter]')).toHaveValue('')
})

test('two Owners mark the same line: the second one is told who was first, their words stay, and what is seen can be taken back', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.setTimeout(120_000)
  consoleGuard.allow(/409/)
  await play(org, 3, 60)
  await addMember(org, 'admin@acme.test', 'admin')
  const second = await (await browser.newContext()).newPage()
  await signIn(second, 'admin@acme.test')
  for (const one of [page, second]) {
    await open(one, org, '?days=7')
    await look(one, 'refusals').locator('[data-look-see]').click()
    await dialog(one).locator('[data-look-note]').fill(one === page ? 'Olivia asked them' : 'Adam asked them too')
  }
  await dialog(page).locator('[data-look-save]').click()
  await expect(look(page, 'refusals').locator('[data-look-seen]')).toContainText('Olivia asked them')
  await dialog(second).locator('[data-look-save]').click()
  await expect(dialog(second)).toContainText('was faster and has seen it already')
  await expect(dialog(second).locator('[data-look-note]')).toHaveValue('Adam asked them too')
  await second.keyboard.press('Escape')
  await expect(look(second, 'refusals').locator('[data-look-seen]')).toContainText('Olivia asked them')
  await look(second, 'refusals').locator('[data-look-unsee]').click()
  await expect(look(second, 'refusals').locator('[data-look-see]')).toBeVisible()
  await second.context().close()
})

test('counting that takes long or fails: the list is there first, one sentence says it, and Retry goes on', async ({ page, org, consoleGuard }) => {
  test.setTimeout(120_000)
  consoleGuard.allow(/500|Failed to load|ERR_/)
  await play(org, 3, 60)
  let how: 'slow' | 'broken' | 'gone' | 'right' = 'slow'
  const parts = /\/audit-events\/(overview|look|seal)(\?|$)/
  await page.route(parts, async (route) => {
    if (how === 'broken') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'Something went wrong.', requestId: 'req_1' } }) })
    if (how === 'gone') return route.abort('connectionreset')
    if (how === 'slow') await new Promise((done) => setTimeout(done, 5000))
    return route.continue()
  })
  await page.goto(auditPage(org, '?days=7'))
  await expect(rows(page).first()).toBeVisible()
  await expect(overview(page)).toHaveAttribute('data-audit-overview', 'reading')
  await expect(overview(page)).toContainText('Counting')
  await expect(overview(page)).toHaveAttribute('data-audit-overview', 'ready', { timeout: 15_000 })
  for (const next of ['broken', 'gone'] as const) {
    how = next
    await page.reload()
    await expect(rows(page).first()).toBeVisible()
    const again = overview(page).getByRole('button', { name: 'Retry' })
    await expect(again).toHaveCount(3)
    how = 'right'
    for (let left = 3; left > 0; left--) {
      await again.first().click()
      await expect(again).toHaveCount(left - 1)
    }
    await expect(overview(page)).toHaveAttribute('data-audit-overview', 'ready')
  }
  // what was typed is still there when saving fails
  await page.route(/look\/seen$/, (route) => (how === 'right' ? route.fallback() : route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'No.', requestId: 'req_2' } }) })))
  how = 'broken'
  await look(page, 'refusals').locator('[data-look-see]').click()
  await dialog(page).locator('[data-look-note]').fill('Not lost')
  await dialog(page).locator('[data-look-save]').click()
  await expect(dialog(page)).toContainText('Your note is still here')
  how = 'right'
  await page.reload()
  await look(page, 'refusals').locator('[data-look-see]').click()
  await expect(dialog(page).locator('[data-look-note]')).toHaveValue('Not lost')
  await dialog(page).locator('[data-look-save]').click()
  await expect(look(page, 'refusals').locator('[data-look-seen]')).toContainText('Not lost')
})

test('phone, zoom, light and dark: nothing goes sideways and axe finds nothing serious; the whole way with the keyboard', async ({ page, org }) => {
  test.setTimeout(180_000)
  await play(org, 8, 300)
  await open(page, org, '?days=7')
  for (const [width, height] of [[1440, 900], [1280, 800], [720, 450], [390, 844], [320, 640]] as const) {
    await page.setViewportSize({ width, height })
    await expect(overview(page)).toHaveAttribute('data-audit-overview', 'ready')
    expect([width, await sideways(page)]).toEqual([width, []])
    const small = await overview(page).locator('button, select').evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().height < 24 && getComputedStyle(one).display !== 'none').map((one) => one.outerHTML.slice(0, 120)))
    expect([width, small]).toEqual([width, []])
  }
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await expectNoSeriousViolations(page)
    }
  }
  // a phone has no room for thirty days: the newest one is there first
  await open(page, org)
  const days = overview(page).getByRole('group', { name: 'By day' })
  await expect(days.getByRole('button')).toHaveCount(30)
  expect(await days.evaluate(({ scrollLeft, clientWidth, scrollWidth }) => [scrollWidth > clientWidth, scrollWidth - clientWidth - scrollLeft < 2])).toEqual([true, true])
  await open(page, org, '?days=7')
  await page.setViewportSize({ width: 1440, height: 900 })
  // refused, by the keyboard alone
  await page.locator('[data-audit-time]').focus()
  await pressUntilFocused(page.locator('[data-audit-part="outcome denied"]'), 'Tab', 6)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/outcome=denied/)
  await pressUntilFocused(page.locator('[data-audit-chart="times"] button[tabindex="0"]'), 'Tab', 6)
  await page.keyboard.press('Home')
  await expect(page.locator('[data-audit-chart="times"] button').first()).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('[data-audit-chart="times"] button').nth(1)).toBeFocused()
  const see = look(page, 'refusals').locator('[data-look-see]')
  await pressUntilFocused(see, 'Tab', 60)
  await page.keyboard.press('Enter')
  await expect(dialog(page).locator('[data-look-note]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(see).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type('Seen with the keyboard')
  await pressUntilFocused(dialog(page).locator('[data-look-save]'), 'Tab', 4)
  await page.keyboard.press('Enter')
  await expect(look(page, 'refusals').locator('[data-look-seen]')).toContainText('Seen with the keyboard')
})

test('@speed nothing yet, names of any kind, and 1,000 events within a second', async ({ page, org }) => {
  test.setTimeout(180_000)
  await open(page, org)
  // an organisation of today: what was done to make it, and nothing to compare with
  await expect(page.locator('[data-audit-before="no"]')).toBeVisible()
  await expect(page.locator('[data-audit-look-none]')).toBeVisible()
  await open(page, org, '?days=7&action=billing')
  await expect(page.locator('[data-audit-overview-empty]')).toBeVisible()
  await play(org, 8, 1000)
  const name = `${'Zoë Ünal 😀 مريم <b>x</b> '.repeat(9)}`.slice(0, 200).trim()
  await platformScript(['-e', `const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 }); await sql\`update users set display_name = \${${JSON.stringify(name)}} where display_name = 'Lee Sample' and id in (select user_id from memberships where org_id = \${${JSON.stringify(org.id)}})\`; await sql.end()`])
  await open(page, org, '?days=7')
  await expect(look(page, 'refusals')).toContainText(name)
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 })
    expect([width, await sideways(page)]).toEqual([width, []])
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  const times: number[] = []
  // of 21 the 95th percentile is the second slowest, so that one hiccup of the machine says nothing
  for (let n = 0; n < 21; n++) {
    const began = Date.now()
    await page.goto(auditPage(org, '?days=7'))
    await expect(rows(page).first()).toBeVisible()
    await expect(overview(page)).toHaveAttribute('data-audit-overview', 'ready')
    times.push(Date.now() - began)
  }
  const p95 = percentile(times, 0.95)
  test.info().annotations.push({ type: 'p95', description: `${p95} ms` })
  console.log(`[SEE-6] the page with ${await number(page, 'events').textContent()} events, p95 ${p95} ms, the median ${percentile(times, 0.5)} ms`)
  // like the other numbers of time: only where nothing else runs beside it
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1000)
})
