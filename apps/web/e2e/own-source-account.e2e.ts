/**
 * CTL-7 (#2387): **Sources with your own account** at Account, Connected apps, in the browser. What the runner of a workspace says of its sources is
 * written into the stack's database, so the page is seen with nothing, with one and with 1,000 of them; signing in goes to the made-up ticket desk for real.
 * `own-source-sign-ins.e2e.ts` has the way through a workspace.
 */
import type { Page } from '@playwright/test'
import { sourceAddress, type Workspace } from '@nexgile/platform-client'
import type { SourceWay } from '@nexgile/platform-client/internal'
import { deskKey } from '../../../infra/dev/fake-oauth-mcp/tickets.ts'
import { literal, systemSql } from './specs/support/agents.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type FakeGithubHelpers, type TestOrg } from './support/fixtures.ts'
import { gotoReady } from './support/load.ts'
import { freshOwner } from './support/notifications.ts'
import { budgetCounts } from './support/perf.ts'
import { runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { grant } from './support/sources.ts'
import { DESK_API, DESK_MCP, DESK_PAGE, openAs, saysWho, signInThere, turnOwnSignInsOn } from './support/ticket-desk.ts'
import { asOwner, createSettledWorkspace, deleteWorkspaces } from './support/workspace.ts'

const PAGE = '/account/connected-apps'
const words = (key: string, values?: Record<string, string | number>) => en(`web.ownSignIns.${key}`, values)
const card = (page: Page) => page.locator('[data-own-sources]')
const rows = (page: Page) => page.locator('[data-own-source]')
const button = (page: Page) => rows(page).locator('[data-own-sign-in-button]')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const open = (page: Page, query = '') => gotoReady(page, `${PAGE}${query}`, () => expect(page.locator('[data-own-sources="ready"]')).toBeVisible())

interface Place { kind: 'mcp' | 'api'; address: string; name: string; way: SourceWay; test?: string }
const DESK: Place = { kind: 'mcp', address: DESK_MCP, name: 'Ticket desk', way: { by: 'oauth' } }
const KEYED: Place = { kind: 'api', address: DESK_API, name: 'Tickets', way: { by: 'headers', names: ['X-Tickets-Key'] }, test: '/me' }
/** Nobody calls it here. */
const KEPT_WAY = { by: 'key', place: { at: 'headers', names: ['X-Key'] } }

/** A workspace that sleeps: its runner, which knows nothing of the sources of the test, does not take them away again. */
async function quietWorkspace(org: TestOrg, fakeGithub: FakeGithubHelpers): Promise<Workspace> {
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const workspace = await createSettledWorkspace(org, { name: 'Press', repositoryIds: repositories.map(({ id }) => id) })
  if (!runnerContainers()) return workspace
  await asOwner(org, async (c) => {
    const params = { orgId: org.id, workspaceId: workspace.id }
    await c.call('workspaces.stop', { params })
    await expect.poll(async () => (await c.call('workspaces.get', { params })).workspace.state, { timeout: 60_000 }).toBe('stopped')
  })
  return workspace
}

/** What the runner of a workspace says of its sources: one place for each. */
async function say(org: TestOrg, workspaceId: string, places: readonly Place[]): Promise<void> {
  const list = places.map((one, i) => ({ ...one, slug: `source-${i}`, address: sourceAddress(one.kind, one.address, () => true), way: { way: one.way, ...(one.test ? { test: one.test } : {}), shown: one.way.by === 'oauth' ? { by: 'page', host: new URL(one.address).host } : { by: 'key', parts: ['key'] } } }))
  await systemSql([
    `insert into person_source_places (org_id, workspace_id, slug, kind, address, name, way)
       select ${literal(org.id)}, ${literal(workspaceId)}, slug, kind, address, name, way from jsonb_to_recordset(${literal(JSON.stringify(list))}::jsonb) as x(slug text, kind text, address text, name text, way jsonb)
       on conflict (org_id, workspace_id, slug) do update set kind = excluded.kind, address = excluded.address, name = excluded.name, way = excluded.way`,
  ])
}

/** … and what an administrator chooses for them. Resolves to their ids. */
async function choose(org: TestOrg, workspaceId: string, places: readonly Place[], mode: 'own' | 'both' = 'own'): Promise<string[]> {
  await say(org, workspaceId, places)
  return asOwner(org, async (c) => {
    const ids: string[] = []
    for (const i of places.keys()) {
      const { source } = await c.call('personSources.choose', { params: { orgId: org.id, workspaceId, slug: `source-${i}` }, body: { mode, unattended: false, version: null } })
      ids.push(source.source!.id)
    }
    return ids
  })
}

// the list has the sources of every organisation of a person: with the shared owner, also those of the tests beside this one
test.use({ orgOwner: freshOwner('own-source') })
test.beforeEach(({ requestGuard }) => requestGuard.allow(DESK_PAGE))
test.afterEach(async ({ org }) => {
  await turnOwnSignInsOn(org, false)
  await deleteWorkspaces(org)
})

test('nothing yet, then one source: signed in with the keyboard, reloaded, told in the other tab, and signed out', async ({ page, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of 400/)
  test.setTimeout(180_000)
  await turnOwnSignInsOn(org)
  await open(page)
  await expect(card(page)).toContainText(words('empty'))
  await expect(card(page)).toContainText(words('emptyHint'))
  await expect(card(page).getByRole('searchbox')).toHaveCount(0)
  await expectNoSeriousViolations(page)

  const workspace = await quietWorkspace(org, fakeGithub)
  const NAME = `Süß 🏭 <b>שלום</b> ${'ab '.repeat(58)}`.trim()
  await choose(org, workspace.id, [{ ...KEYED, name: NAME }], 'both')
  await open(page)
  await expect(rows(page).getByRole('heading')).toHaveText(NAME)
  await expect(rows(page)).toContainText(words('withoutYours'))
  const other = await page.context().newPage()
  await open(other)

  // the whole way with the keyboard; a wrong key keeps what was typed
  await button(page).focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  const field = dialog.locator('[data-own-source-key]')
  await expect(field).toBeFocused()
  await expect(field).toHaveAttribute('type', 'password')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(button(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await field.fill('made-up-and-wrong')
  await page.keyboard.press('Enter')
  // the same words are read out once from a place of their own
  await expect(dialog.getByText(words('problem.keyRefused')).and(page.locator(':not([data-fault-said])'))).toBeVisible({ timeout: 30_000 })
  await expect(field).toHaveValue('made-up-and-wrong')
  await expect(field).toBeFocused()
  await expectNoSeriousViolations(page, { include: 'dialog[open]' })
  await field.fill(deskKey('olivia'))
  // twice, as fast as it goes: it happens once
  await Promise.all([page.keyboard.press('Enter'), page.keyboard.press('Enter')])
  await expect(dialog).toHaveCount(0, { timeout: 30_000 })
  await expect(rows(page)).toHaveAttribute('data-state', 'signed_in')
  await expect(rows(other)).toHaveAttribute('data-state', 'signed_in', { timeout: 15_000 })
  await expect(page.locator('body')).not.toContainText(deskKey('olivia'))

  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `account-${colorScheme}`)
  }
  // 640 pixels: a window of 1280 with a browser zoom of 200 %
  for (const width of [1440, 640, 390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    expect([width, await sideways(page)]).toEqual([width, 0])
    const box = (await button(page).boundingBox())!
    expect([width, box.x >= 0 && box.x + box.width <= width, box.height >= 24]).toEqual([width, true, true])
    if (width === 390) await expectNoSeriousViolations(page)
    await shot(page, `account-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.reload()
  await expect(rows(page)).toHaveAttribute('data-state', 'signed_in', { timeout: 30_000 })
  await button(page).click()
  await expect(rows(page)).toHaveAttribute('data-state', 'none', { timeout: 30_000 })
  await expect(rows(other)).toHaveAttribute('data-state', 'none', { timeout: 15_000 })
})

test('the link of a chat leads to the one source; the window signs in; a refusal, a server that fails and one that is slow are told', async ({ page, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  test.setTimeout(180_000)
  await turnOwnSignInsOn(org)
  const workspace = await quietWorkspace(org, fakeGithub)
  const [desk] = await choose(org, workspace.id, [DESK, KEYED])
  await open(page, `?source=${desk}`)
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page)).toContainText('Ticket desk')
  await expect(button(page)).toBeFocused()

  // the platform fails, and is slow: what the page says, and that one can try again
  const begin = `**/api/v1/me/source-sign-ins/${org.id}/${desk}`
  await page.route(begin, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'no', requestId: 'made-up' } }) }) : route.fallback()))
  await button(page).click()
  await expect(rows(page).getByRole('alert')).toBeVisible({ timeout: 15_000 })
  await expect(button(page)).toBeEnabled()
  await page.unroute(begin)

  // the window opens at once, waits for the platform with words, and a second press does nothing
  let answers = () => {}
  let asked = 0
  const answered = new Promise<void>((done) => { answers = done })
  await page.route(begin, async (route) => {
    asked += route.request().method() === 'POST' ? 1 : 0
    await answered
    await route.fallback()
  })
  const opens = page.waitForEvent('popup')
  await button(page).click()
  const slow = await opens
  await expect(button(page)).toBeDisabled()
  await expect(button(page)).toHaveText(words('opening'))
  await button(page).click({ force: true })
  answers()
  await saysWho(slow, null)
  await page.unroute(begin)
  expect(asked).toBe(1)

  await expect(rows(page).locator('[data-own-sign-in-ended="denied"]')).toHaveText(words('done.denied'), { timeout: 30_000 })
  await signInThere(page, () => button(page).click(), 'mia@tickets.test')
  await expect(rows(page)).toHaveAttribute('data-state', 'signed_in', { timeout: 30_000 })
  await expect(rows(page).locator('bdi')).toHaveText('mia@tickets.test')
  await expect(rows(page).locator('[data-own-sign-in-ended="ok"]')).toHaveText(words('done.ok'))

  // the page after the sign-in, for whoever comes back in a tab of its own
  await page.goto(`/oauth/done?kind=person-source&result=ok&source=${desk}`)
  await expect(page.getByText(words('done.ok'))).toBeVisible({ timeout: 30_000 })

  await open(page, `?source=${desk}`)
  await page.locator('[data-own-sources-all]').click()
  await expect(rows(page)).toHaveCount(2)
  await page.goBack()
  await expect(rows(page)).toHaveCount(1)

  // one that is not theirs, or not there any more
  await open(page, '?source=019b0000-0000-7000-8000-000000000001')
  await expect(card(page)).toContainText(words('notThisOne'))

  // the list fails: Try again brings it
  const list = (url: URL) => url.pathname === '/api/v1/me/source-sign-ins'
  await page.route(list, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'no', requestId: 'made-up' } }) }))
  await page.goto(PAGE)
  const again = card(page).getByRole('button', { name: en('cloud.common.retry') })
  await expect(again).toBeVisible({ timeout: 30_000 })
  await page.unroute(list)
  // and while it is slow the page says that it loads
  let comes = () => {}
  const came = new Promise<void>((done) => { comes = done })
  await page.route(list, async (route) => { await came; await route.fallback() })
  await again.click()
  await expect(card(page).getByRole('status')).toHaveText(en('web.shell.loading'))
  await expect(rows(page)).toHaveCount(0)
  comes()
  await expect(rows(page)).toHaveCount(2)
})

test('two people of one organisation see their own sign-in, and somebody of another one sees nothing of it', async ({ page, browser, org, addMember, fakeGithub }) => {
  test.setTimeout(180_000)
  await turnOwnSignInsOn(org)
  const workspace = await quietWorkspace(org, fakeGithub)
  const [desk] = await choose(org, workspace.id, [DESK])
  await grant(org, workspace, await addMember(org, 'admin@acme.test', 'admin'), 'editor')
  const adam = await openAs(() => browser.newContext(), 'admin@acme.test', PAGE)
  const grace = await openAs(() => browser.newContext(), 'owner@globex.test', PAGE)
  try {
    await open(page)
    await signInThere(page, () => button(page).click(), 'olivia@tickets.test')
    await expect(rows(page)).toHaveAttribute('data-state', 'signed_in', { timeout: 30_000 })
    await adam.page.reload()
    await expect(rows(adam.page)).toHaveAttribute('data-state', 'none', { timeout: 30_000 })
    await expect(adam.page.locator('main')).not.toContainText('olivia@tickets.test')
    // the address of Olivia's window in the browser of somebody else signs nobody in
    const opens = page.waitForEvent('popup')
    await button(page).click()
    await expect(rows(page)).toHaveAttribute('data-state', 'none', { timeout: 30_000 })
    void opens.catch(() => undefined)
    const began = page.waitForEvent('popup')
    await button(page).click()
    const window = await began
    await window.waitForURL((url) => url.pathname === '/tickets/login/authorize')
    const theirs = await adam.context.newPage()
    await theirs.goto(window.url())
    await saysWho(theirs, 'mia@tickets.test')
    await theirs.waitForURL((url) => url.pathname === '/oauth/done')
    expect(new URL(theirs.url()).searchParams.get('result')).toBe('wrong_account')
    await window.close()
    for (const [method, path] of [['GET', `/api/v1/orgs/${org.id}/person-sources`], ['GET', `/api/v1/orgs/${org.id}/person-sources/${desk}/people`], ['POST', `/api/v1/me/source-sign-ins/${org.id}/${desk}`]] as const) {
      const answer = await grace.page.evaluate(async ([m, p]) => {
        const { csrfToken } = await (await fetch('/api/v1/me')).json() as { csrfToken?: string }
        return (await fetch(p, { method: m, headers: { 'content-type': 'application/json', ...(csrfToken ? { 'x-csrf-token': csrfToken } : {}) }, ...(m === 'POST' ? { body: '{}' } : {}) })).status
      }, [method, path] as const)
      expect([method, path, answer]).toEqual([method, path, 404])
    }
  } finally {
    await adam.context.close()
    await grace.context.close()
  }
})

test('@speed 1,000 sources: there in under a second (p95), searched, and turned over', async ({ page, org, fakeGithub }) => {
  test.setTimeout(240_000)
  await turnOwnSignInsOn(org)
  const workspace = await quietWorkspace(org, fakeGithub)
  await systemSql([
    `insert into person_source_places (org_id, workspace_id, slug, kind, address, name, way) select ${literal(org.id)}, ${literal(workspace.id)}, 'source-' || i, 'api', 'https://api-' || i || '.example.test', 'Service ' || lpad(i::text, 4, '0'), ${literal(JSON.stringify({ way: KEYED.way, shown: { by: 'key', parts: ['key'] } }))}::jsonb from generate_series(1, 1000) i`,
    `insert into person_sources (org_id, id, kind, address, name, mode, way, set_at) select org_id, gen_random_uuid(), kind, address, name, 'own', ${literal(JSON.stringify(KEPT_WAY))}::jsonb, now() from person_source_places where org_id = ${literal(org.id)}`,
  ])
  await open(page)
  const times: number[] = []
  for (let run = 0; run < 20; run++) {
    // to another page and back, as a person comes to it: from the press to the first row
    await page.getByRole('tab', { name: en('web.account.tabs.apiTokens') }).click()
    await expect(card(page)).toHaveCount(0)
    times.push(await page.getByRole('tab', { name: en('web.account.tabs.connectedApps') }).evaluate(async (tab: HTMLElement) => {
      const start = performance.now()
      tab.click()
      while (!document.querySelector('[data-own-source]')) await new Promise(requestAnimationFrame)
      return performance.now() - start
    }))
  }
  times.sort((a, b) => a - b)
  const p95 = Math.round(times[Math.ceil(0.95 * times.length) - 1]!)
  test.info().annotations.push({ type: 'p95 of 1,000 sources', description: `${p95} ms (p50 ${Math.round(times[9]!)} ms)` })
  console.log(`1,000 sources: p50 ${Math.round(times[9]!)} ms, p95 ${p95} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  const seen = await rows(page).count()
  await page.locator('[data-long-list-more]').click()
  await expect.poll(() => rows(page).count()).toBeGreaterThan(seen)
  await card(page).getByRole('searchbox').fill('Service 0987')
  await expect(rows(page)).toHaveCount(1)
  await card(page).getByRole('searchbox').fill('nobody has this')
  await expect(card(page)).toContainText(en('web.settings.table.noMatch'))
  await expectNoSeriousViolations(page)
})
