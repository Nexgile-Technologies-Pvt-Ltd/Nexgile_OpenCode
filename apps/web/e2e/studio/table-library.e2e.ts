/**
 * The library of decision tables (FLW-4, #2065, docs/agents/decision-tables.md) on the local stack, behind its switch:
 *
 * - From a DMN file into a project, tried, put into the library, approved by somebody else, used in a second project; then a newer version, with
 *   what it changes there, taken in one step. Taken out of the library, both projects go on with their copies.
 * - A project that has changed its copy: in another place both hold, in the same place a person says what holds.
 * - Two people who write the next version at the same moment; a copy that is behind; a table that is not saved.
 * - Refused with a reason, who answers for it, a viewer, another organisation, a phone and 320 px, axe in both themes, the keyboard alone.
 * - 1,000 tables are there within a second (`@speed`). Without the switch, nothing of it shows.
 *
 * With LIBRARY_PICTURES=<folder> it writes pictures of the pages.
 */
import { join } from 'node:path'
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'
import type { StudioDecisionTable, StudioProject } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from '../support/fixtures.ts'
import { closeMessages } from '../support/notices.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { colleagueSaves, filesOf } from './support/code.ts'
import { loseAnswers } from './support/lost-answers.ts'
import { example, makeProject, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { checked, tablesPath } from './support/tables.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})

// ── what the tests use ───────────────────────────────────────────────────────

/** How bad a delay is, as another program wrote it. */
const DMN = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" name="Delays" namespace="https://acme.test/delays"><decision id="delay-worth" name="What a delay costs us"><decisionTable hitPolicy="COLLECT" aggregation="SUM">
<input label="Days late"><inputExpression typeRef="number"><text>days</text></inputExpression></input><input label="Orders that wait"><inputExpression typeRef="number"><text>orders</text></inputExpression></input><output name="points" label="Points" typeRef="number"/>
<rule><inputEntry><text>&gt;= 3</text></inputEntry><inputEntry><text>-</text></inputEntry><outputEntry><text>10</text></outputEntry></rule>
<rule><inputEntry><text>&gt;= 10</text></inputEntry><inputEntry><text>-</text></inputEntry><outputEntry><text>30</text></outputEntry></rule>
<rule><inputEntry><text>-</text></inputEntry><inputEntry><text>&gt;= 5</text></inputEntry><outputEntry><text>20</text></outputEntry></rule></decisionTable></decision></definitions>`

/** Who is a key account: the table of the target picture. */
const KEY = 'ontology/rules/key-account.yaml'
const keyAccount = (...edits: Array<[from: string, to: string]>): TextFile => ({ path: KEY, content: edits.reduce((text, [from, to]) => { if (!text.includes(from)) throw new Error(`it does not say "${from}"`); return text.replace(from, to) }, `id: key-account
title: Who is a key account
description: Letters, discounts and delays go by it.
input:
  type: object
  properties:
    revenue: { type: string, format: decimal, currency: EUR, title: Revenue in a year, minimum: "0.00" }
    orders: { type: integer, title: Orders in a year, minimum: 0 }
    years: { type: integer, title: Years with us, minimum: 0 }
  required: [revenue, orders, years]
output:
  type: object
  properties:
    key_account: { type: boolean, title: Key account }
  required: [key_account]
table:
  fits: first
  rows:
    - id: large
      when: { revenue: { at_least: "100000.00" } }
      then: { key_account: true }
    - id: often
      when: { orders: { at_least: 50 } }
      then: { key_account: true }
    - id: long
      when: { years: { at_least: 10 }, revenue: { at_least: "20000.00" } }
      then: { key_account: true }
  otherwise: { key_account: false }
state: draft
source: { kind: person, ref: Cora Lindholm }
owner: role:head-of-sales
valid: { from: 2028-01-01, until: null }
`) })
const LARGE_80: [string, string] = ['at_least: "100000.00"', 'at_least: "80000.00"']
const LARGE_90: [string, string] = ['at_least: "100000.00"', 'at_least: "90000.00"']
const OFTEN_40: [string, string] = ['at_least: 50', 'at_least: 40']

// ── people and pages ─────────────────────────────────────────────────────────

const shot = (page: Page, name: string) => page.screenshot({ path: process.env.LIBRARY_PICTURES ? join(process.env.LIBRARY_PICTURES, `${name}.png`) : test.info().outputPath(`${name}.png`) })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function as<T>(browser: Browser, email: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email)
    return await use(page)
  } finally {
    await context.close()
  }
}
const words = (key: string, values: Record<string, string> = {}): string => Object.entries(values).reduce((said, [name, value]) => said.replaceAll(`{{${name}}}`, value), en(key as Parameters<typeof en>[0]))
type AddMember = (org: TestOrg, email: string, role: 'admin' | 'editor' | 'viewer') => Promise<unknown>
async function member(org: TestOrg, addMember: AddMember, role: 'admin' | 'editor' | 'viewer'): Promise<string> {
  const email = `${role}-${org.slug}@acme.test`
  await addMember(org, email, role)
  return email
}

const libraryPath = (org: StudioOrg, rest = '') => `/o/${org.slug}/studio/decision-tables${rest}`
const ready = (page: Page, id: string) => expect(page.locator(`[data-library-table="${id}"][data-ready]`)).toBeVisible()
async function openInLibrary(page: Page, org: StudioOrg, id: string, query = ''): Promise<void> {
  await page.goto(libraryPath(org, `/${id}${query}`))
  await ready(page, id)
}
async function openTable(page: Page, org: StudioOrg, project: { id: string }, rule = 'key-account'): Promise<void> {
  await page.goto(tablesPath(org, project, { rule }))
  await checked(page)
}
const panel = (page: Page) => page.locator('[data-from-library]')
const dialog = (page: Page, name: 'take-table' | 'put-table' | 'choose-table' | 'refuse-table' | 'table-owner') => page.locator(`[data-settings-dialog="${name}"]`)
const fileOf = async (page: Page, org: StudioOrg, project: { id: string }, path = KEY) => (await filesOf(page, org, project)).files.get(path)

const put = (request: APIRequestContext, org: StudioOrg, project: StudioProject, rule = 'key-account', base = 1): Promise<StudioDecisionTable> =>
  platformClient(request).call('studio.decisionTables.create', { params: { orgId: org.id }, body: { projectId: project.id, rule, base, note: '' } })
/** By an admin who did not write it. */
const approve = (browser: Browser, email: string, org: StudioOrg, tableId: string, version: number) => as(browser, email, (page) => platformClient(page.request).call('studio.decisionTables.decide', { params: { orgId: org.id, tableId, version }, body: { decision: 'approve' } }))
async function take(request: APIRequestContext, org: StudioOrg, project: { id: string }, tableId: string, version: number): Promise<void> {
  const [client, params] = [platformClient(request), { orgId: org.id, projectId: project.id }]
  const { version: base } = await client.call('studio.decisionTables.ofProject', { params })
  await client.call('studio.decisionTables.take', { params, body: { tableId, version, base } })
}
/** The next version, written in the project that it comes from. */
async function next(page: Page, browser: Browser, email: string, org: StudioOrg, from: { id: string }, tableId: string, version: number, ...edits: Array<[string, string]>): Promise<void> {
  const { version: base, files } = await filesOf(page, org, from)
  await colleagueSaves(page, org, from, base, [{ path: KEY, content: edits.reduce((text, [was, is]) => { if (!text.includes(was)) throw new Error(`it does not say "${was}"`); return text.replace(was, is) }, files.get(KEY)!) }])
  await platformClient(page.request).call('studio.decisionTables.write', { params: { orgId: org.id, tableId }, body: { projectId: from.id, rule: 'key-account', base: base + 1, from: version - 1, note: '' } })
  await approve(browser, email, org, tableId, version)
}
/** In the library and approved, with the project that it comes from and one that has it too. */
async function world(page: Page, browser: Browser, org: TestOrg, addMember: AddMember) {
  const second = await member(org, addMember, 'admin')
  const from = await makeProject(page.request, org, 'Letters to customers', [...example('delays'), keyAccount()])
  const other = await makeProject(page.request, org, 'Late deliveries', example('delays'))
  const { table: { id } } = await put(page.request, org, from)
  await approve(browser, second, org, id, 1)
  await take(page.request, org, other, id, 1)
  return { second, from, other, id }
}

async function tabTo(page: Page, target: Locator, max = 80, key = 'Tab'): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) return
    await page.keyboard.press(key)
  }
  throw new Error(`${max} presses of ${key} did not reach ${target}; the focus is on ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 160))}`)
}
const expectFocusKept = (page: Page) => expect.poll(() => page.evaluate(() => document.activeElement?.tagName), { message: 'where the focus is' }).not.toBe('BODY')

// ── the tests ────────────────────────────────────────────────────────────────

test('a table from a DMN file goes into the library and into a second project, and a newer version of it too', async ({ page, org, addMember, browser }) => {
  test.slow()
  // one about another test of the same person lay over "Put into the library"
  await closeMessages(page)
  const second = await member(org, addMember, 'admin')
  await page.setViewportSize({ width: 1440, height: 1000 })
  const [first, other] = [await makeProject(page.request, org, 'Late deliveries', example('delays')), await makeProject(page.request, org, 'Letters to customers', example('delays'))]
  await page.goto(`/o/${org.slug}/studio`)
  await page.locator('[data-studio-table-library-link]').click()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.tableLibrary.title') })).toBeFocused()
  await expect(page.locator('[data-library-none]')).toBeVisible()
  await shot(page, 'none')
  await expectAccessible(page)

  // out of a file of another program, tried with twelve days late
  await page.goto(tablesPath(org, first))
  await expect(page.locator('[data-choose-from-library]')).toHaveCount(0)
  await page.locator('[data-open-dmn]').click()
  await page.locator('[data-settings-dialog="dmn"] [data-dmn-file]').setInputFiles({ name: 'delays.dmn', mimeType: 'application/xml', buffer: Buffer.from(DMN) })
  await page.locator('[data-settings-dialog="dmn"] [data-dmn-table] button').click()
  await checked(page)
  await expect(panel(page), 'a table that no version has yet').toHaveCount(0)
  const fields = page.locator('[data-value-field]')
  await fields.nth(0).fill('12')
  await fields.nth(1).fill('6')
  await expect(page.locator('[data-try-together]')).toHaveAttribute('data-try-together', '3')
  await expect(page.locator('[data-try-together]')).toContainText('60')
  await page.locator('[data-save-table]').click()
  await expect(page.locator('[data-table-saved]')).toBeVisible()
  await expect(panel(page)).toHaveAttribute('data-from-library', 'none')
  const rule = new URL(page.url()).searchParams.get('rule')!
  await shot(page, 'not-in-the-library')

  // into the library: it waits for somebody else
  await page.locator('[data-library-put]').click()
  await expect(dialog(page, 'put-table')).toBeVisible()
  await page.locator('[data-put-note]').fill('For all who write to customers about a delay')
  await expectAccessible(page)
  await page.locator('[data-put-table]').click()
  await expect(page.locator('[data-library-said]')).toHaveText(words('studio.tableLibrary.panel.wasPut', { version: '1' }))
  await expect(panel(page)).toHaveAttribute('data-from-library', 'copy')
  await expectFocusKept(page)
  await page.locator('[data-to-library]').click()
  await expect(page.locator('[data-library-table][data-ready]')).toBeVisible()
  await expect(page.locator('[data-library-decide="own_work"]')).toBeVisible()
  await expect(page.locator('[data-library-approve]')).toHaveCount(0)
  const id = /decision-tables\/([0-9a-f-]{36})$/.exec(page.url())![1]!
  await page.goto(tablesPath(org, other))
  await expect(page.locator('[data-tables][data-ready]')).toBeVisible()
  await expect(page.locator('[data-choose-from-library]'), 'nobody has approved it yet').toHaveCount(0)

  await as(browser, second, async (theirs) => {
    await theirs.goto(`/o/${org.slug}/studio`)
    await expect(theirs.locator('[data-tables-wait="1"]')).toBeVisible()
    await theirs.locator('[data-tables-wait] a').click()
    await theirs.locator(`[data-library-entry="${rule}"] a`).click()
    await ready(theirs, id)
    await expect(theirs.locator('[data-library-row]')).toHaveCount(3)
    await expect(theirs.locator('[data-library-at="1"]')).toContainText('For all who write to customers about a delay')
    await expectAccessible(theirs)
    await theirs.locator('[data-library-approve]').click()
    await expect(theirs.locator('[data-library-said]')).toHaveText(words('studio.tableLibrary.decide.wasApproved', { version: '1' }))
    await expectFocusKept(theirs)
  })

  // the second project takes it, and decides the same
  await page.reload()
  await page.locator('[data-choose-from-library]').click()
  await expect(dialog(page, 'choose-table').locator('[data-choose-table]')).toHaveCount(1)
  await expectAccessible(page)
  await page.locator(`[data-choose-table="${rule}"] button`).click()
  await expect(dialog(page, 'take-table').locator('[data-table-effect]')).toBeVisible()
  await expect(dialog(page, 'take-table').locator('[data-library-row]')).toHaveCount(3)
  await shot(page, 'take-first')
  await expectAccessible(page)
  await page.locator('[data-take-version="1"]').click()
  await checked(page)
  await expect(page).toHaveURL(new RegExp(`rule=${rule}`))
  await expect(page.locator('[data-library-newest]')).toBeVisible()
  await fields.nth(0).fill('12')
  await fields.nth(1).fill('6')
  await expect(page.locator('[data-try-together]')).toContainText('60')

  // a newer version: one row is different
  const path = `ontology/rules/${rule}.yaml`
  const { version: base, files } = await filesOf(page, org, first)
  expect(files.get(path)).toContain('points: "30"')
  await colleagueSaves(page, org, first, base, [{ path, content: files.get(path)!.replace('points: "30"', 'points: "40"') }])
  await openTable(page, org, first, rule)
  await expect(page.locator('[data-library-changed]')).toBeVisible()
  await page.locator('[data-library-put]').click()
  await page.locator('[data-put-table]').click()
  await expect(page.locator('[data-library-said]')).toHaveText(words('studio.tableLibrary.panel.wasPut', { version: '2' }))
  await as(browser, second, async (theirs) => {
    await openInLibrary(theirs, org, id)
    await expect(theirs.locator('[data-library-part="news"] [data-library-difference-words]')).toHaveText(words('studio.tableLibrary.difference.rowsChanged_one', { number: '1' }))
    await shot(theirs, 'waits')
    await theirs.locator('[data-library-approve]').click()
    await expect(theirs.locator('[data-library-said]')).toBeVisible()
    await expect(theirs.locator('[data-library-older="1"]')).toBeVisible()
  })
  await page.goto(tablesPath(org, other))
  await expect(page.locator('[data-table-newer="2"]')).toBeVisible()
  await openTable(page, org, other, rule)
  await expect(page.locator('[data-library-newer="2"][data-ready]')).toHaveText(`${words('studio.tableLibrary.panel.newer', { version: '2' })} ${words('studio.tableLibrary.difference.rowsChanged_one', { number: '1' })}`)
  await expect(page.locator('[data-library-projects="2"]')).toBeVisible()
  expect(await fileOf(page, org, other, path), 'nothing changed by itself').toContain('points: "30"')
  await panel(page).scrollIntoViewIfNeeded()
  await shot(page, 'newer')
  await expectAccessible(page)
  await page.locator('[data-library-difference]').click()
  await expect(dialog(page, 'take-table').locator('[data-library-different]')).toHaveCount(1)
  await expect(dialog(page, 'take-table')).toContainText('40')
  await shot(page, 'difference')
  await expectAccessible(page)
  await dialog(page, 'take-table').getByRole('button', { name: en('common.cancel') }).click()
  await expect(page.locator('[data-library-difference]')).toBeFocused()
  await page.locator('[data-library-take="2"]').click()
  await expect(page.locator('[data-library-said]')).toHaveText(words('studio.tableLibrary.panel.taken', { version: '2' }))
  await expect(page.locator('[data-library-newest]')).toBeVisible()
  await expectFocusKept(page)
  await expect(page.locator('[data-table-editor]')).toContainText('40')
  const taken = await fileOf(page, org, other, path)
  expect(taken).toContain('points: "40"')
  expect(taken).toContain('version: 2')

  // out of the library: both go on with what they have
  await openInLibrary(page, org, id)
  await page.locator('[data-library-delete]').click()
  const confirm = page.locator('[data-settings-dialog="delete-table"]')
  await expect(confirm).toContainText(words('studio.tableLibrary.remove.used_other', { number: '2' }))
  await confirm.getByRole('button', { name: en('studio.tableLibrary.remove.button') }).click()
  await expect(page.locator('[data-library-none]')).toBeVisible()
  await openTable(page, org, other, rule)
  await expect(panel(page)).toHaveAttribute('data-from-library', 'gone')
  await expect(panel(page)).toContainText(words('studio.tableLibrary.panel.gone', { version: '2' }))
  await fields.nth(0).fill('12')
  await fields.nth(1).fill('6')
  await expect(page.locator('[data-try-together]')).toContainText('70')
  // and it can go in again
  await page.locator('[data-library-put]').click()
  await page.locator('[data-put-table]').click()
  await expect(panel(page)).toHaveAttribute('data-from-library', 'copy')
})

test('a project that has changed its copy: in another place both hold, in the same place a person says what holds', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 409/)
  const { second, from, other, id } = await world(page, browser, org, addMember)
  // the project says something else about the orders, and the library about the revenue
  await colleagueSaves(page, org, other, (await filesOf(page, org, other)).version, [{ path: KEY, content: (await fileOf(page, org, other))!.replace(...OFTEN_40) }])
  await next(page, browser, second, org, from, id, 2, LARGE_80)
  await openTable(page, org, other)
  await expect(page.locator('[data-library-changed]')).toBeVisible()
  await page.locator('[data-library-difference]').click()
  await expect(page.locator('[data-effect-own="joined"]')).toBeVisible()
  await page.locator('[data-take-version="2"]').click()
  await expect(page.locator('[data-library-said]')).toBeVisible()
  const joined = await fileOf(page, org, other)
  for (const said of ['at_least: 40', 'at_least: "80000.00"', 'version: 2']) expect(joined).toContain(said)

  // now both speak of the revenue: nothing is chosen for the person
  await colleagueSaves(page, org, other, (await filesOf(page, org, other)).version, [{ path: KEY, content: joined!.replace('"80000.00"', '"70000.00"') }])
  await next(page, browser, second, org, from, id, 3, ['at_least: "80000.00"', 'at_least: "90000.00"'])
  await openTable(page, org, other)
  await expect(page.locator('[data-library-newer="3"][data-ready]')).toBeVisible()
  await page.locator('[data-library-take="3"]').click()
  await expect(page.locator('[data-effect-own="conflict"]')).toBeVisible()
  await shot(page, 'conflict')
  await expectAccessible(page)
  await page.locator('[data-take-version="3"]').click()
  await expect(page.locator('[data-effect-missing]')).toBeVisible()
  await page.locator('[data-effect-holds="keep"]').check()
  await page.locator('[data-take-version="3"]').click()
  await expect(dialog(page, 'take-table')).toHaveCount(0)
  await expect(page.locator('[data-library-changed]')).toBeVisible()
  const kept = await fileOf(page, org, other)
  for (const said of ['at_least: 40', 'at_least: "70000.00"', 'version: 3']) expect(kept).toContain(said)

  // and the other way round
  await next(page, browser, second, org, from, id, 4, ['at_least: "90000.00"', 'at_least: "60000.00"'])
  await openTable(page, org, other)
  await page.locator('[data-library-difference]').click()
  await page.locator('[data-effect-holds="replace"]').check()
  await page.locator('[data-take-version="4"]').click()
  await expect(page.locator('[data-library-newest]')).toBeVisible()
  const replaced = await fileOf(page, org, other)
  for (const said of ['at_least: 50', 'at_least: "60000.00"', 'version: 4']) expect(replaced).toContain(said)

  // what the page knew is old: somebody took a row out here a moment ago
  await next(page, browser, second, org, from, id, 5, ['at_least: "60000.00"', 'at_least: "50000.00"'])
  await openTable(page, org, other)
  await expect(page.locator('[data-library-newer="5"][data-ready]')).toBeVisible()
  await colleagueSaves(page, org, other, (await filesOf(page, org, other)).version, [{ path: KEY, content: replaced!.replace('"60000.00"', '"65000.00"') }])
  await page.locator('[data-library-take="5"]').click()
  await expect(page.locator('[data-effect-own="conflict"]')).toBeVisible()
  expect(await fileOf(page, org, other)).toContain('"65000.00"')
})

test('two people write the next version at the same moment, and a copy that is behind writes over nothing', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 409/)
  const { second, from, other, id } = await world(page, browser, org, addMember)
  await colleagueSaves(page, org, from, (await filesOf(page, org, from)).version, [{ path: KEY, content: (await fileOf(page, org, from))!.replace(...LARGE_80) }])
  await colleagueSaves(page, org, other, (await filesOf(page, org, other)).version, [{ path: KEY, content: (await fileOf(page, org, other))!.replace(...LARGE_90) }])
  await as(browser, second, async (theirs) => {
    await openTable(page, org, from)
    await openTable(theirs, org, other)
    for (const each of [page, theirs]) await each.locator('[data-library-put]').click()
    await Promise.all([page, theirs].map((each) => each.locator('[data-put-table]').click()))
    // one of them is version 2; the other one is told, and has lost nothing
    const refused = [page, theirs].map((each) => each.locator('[data-library-refused="studio.tableLibrary.refused.newerTable"]'))
    const done = [page, theirs].map((each) => each.locator('[data-library-said]'))
    await expect.poll(async () => [await refused[0]!.count() + await refused[1]!.count(), await done[0]!.count() + await done[1]!.count()], { timeout: 15_000 }).toEqual([1, 1])
    const { versions } = await platformClient(page.request).call('studio.decisionTables.get', { params: { orgId: org.id, tableId: id } })
    expect(versions.map(({ version }) => version)).toEqual([2, 1])
  })
  // whoever wrote version 2, the project that is behind has to take it first
  const { versions } = await platformClient(page.request).call('studio.decisionTables.get', { params: { orgId: org.id, tableId: id } })
  const isOwners = versions[0]!.writtenBy?.name === versions[1]!.writtenBy?.name
  if (isOwners) await approve(browser, second, org, id, 2)
  else await platformClient(page.request).call('studio.decisionTables.decide', { params: { orgId: org.id, tableId: id, version: 2 }, body: { decision: 'approve' } })
  const behind = isOwners ? other : from
  await openTable(page, org, behind)
  await expect(page.locator('[data-library-newer="2"]')).toBeVisible()
  await expect(page.locator('[data-library-put]'), 'the newer version comes first').toHaveCount(0)
})

test('what is not saved cannot go in, a refusal says why, and somebody answers for it', async ({ page, org, addMember, browser }) => {
  test.slow()
  const { second, from, id } = await world(page, browser, org, addMember)
  await colleagueSaves(page, org, from, (await filesOf(page, org, from)).version, [{ path: KEY, content: (await fileOf(page, org, from))!.replace(...LARGE_80) }])
  await openTable(page, org, from)
  await expect(page.locator('[data-library-put]')).toBeEnabled()
  await page.locator('[data-table-tool="add-row"]').first().click()
  await expect(page.locator('[data-library-put]')).toBeDisabled()
  await expect(page.locator('[data-library-unsaved]')).toBeVisible()
  await page.locator('[data-table-tool="undo"]').click()
  await page.locator('[data-library-put]').click()
  await page.locator('[data-put-table]').click()
  await expect(page.locator('[data-library-waiting="2"]')).toBeVisible()

  await as(browser, second, async (theirs) => {
    await openInLibrary(theirs, org, id)
    await theirs.locator('[data-library-refuse]').click()
    await dialog(theirs, 'refuse-table').getByRole('button', { name: en('studio.tableLibrary.refuse.button') }).click()
    await expect(theirs.locator('[data-words-missing]')).toBeVisible()
    await theirs.locator('[data-release-words="table-reason"]').fill('Finance has not agreed.\nAsk them first.')
    await dialog(theirs, 'refuse-table').getByRole('button', { name: en('studio.tableLibrary.refuse.button') }).click()
    await expect(theirs.locator('[data-library-said]')).toHaveText(words('studio.tableLibrary.decide.wasRefused', { version: '2' }))
  })
  await openInLibrary(page, org, id, '?version=2')
  await expect(page.locator('[data-library-reason]')).toHaveText('Finance has not agreed. Ask them first.')
  await expect(page.locator('[data-library-other-version]')).toHaveText(words('studio.skills.version.notNewest', { version: '1' }))

  // who answers for it: a role
  await page.locator('[data-library-owner]').click()
  await dialog(page, 'table-owner').getByLabel(en('studio.registry.owner.role'), { exact: true }).check()
  await page.locator('[data-owner-role]').fill('head-of-sales')
  await expectAccessible(page)
  await page.locator('[data-owner-save]').click()
  await expect(page.locator('[data-library-about]')).toContainText(words('studio.tableLibrary.owner.role', { role: 'head-of-sales' }))
  await expect(page.locator('[data-library-entry="key-account"]')).toContainText('head-of-sales')
})

test('answers get lost: a version that the project has by then is taken, once, from the library and in the project', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/ERR_FAILED/)
  const { second, from, other, id } = await world(page, browser, org, addMember)
  const versionNow = async () => (await filesOf(page, org, other)).version
  const before = await versionNow()
  await next(page, browser, second, org, from, id, 2, OFTEN_40)
  await openInLibrary(page, org, id)
  const line = await loseAnswers(page, /\/decision-tables\/take$/)
  await page.locator(`[data-library-look="${other.id}"]`).click()
  await page.locator('[data-take-version="2"]').click()
  await expect(page.locator('[data-library-said]')).toHaveText(words('studio.tableLibrary.uses.taken', { version: '2', project: 'Late deliveries' }))
  await expect(dialog(page, 'take-table')).toHaveCount(0)
  // the browser asks twice more by itself, with the same key
  expect([line.lost(), await versionNow()]).toEqual([3, before + 1])

  await next(page, browser, second, org, from, id, 3, LARGE_80)
  await openTable(page, org, other)
  await page.locator('[data-library-take="3"]').click()
  await expect(page.locator('[data-library-said]')).toHaveText(words('studio.tableLibrary.panel.taken', { version: '3' }))
  await expect(page.locator('[data-library-newest]')).toBeVisible()
  expect([line.lost(), await versionNow()]).toEqual([6, before + 2])
})

test('from the library, somebody takes the newer version into a project; a viewer changes nothing, and another organisation finds nothing', async ({ page, org, addMember, browser }) => {
  test.slow()
  const viewer = await member(org, addMember, 'viewer')
  const { second, from, other, id } = await world(page, browser, org, addMember)
  await next(page, browser, second, org, from, id, 2, OFTEN_40)
  await as(browser, viewer, async (theirs) => {
    await openInLibrary(theirs, org, id)
    for (const name of ['approve', 'refuse', 'owner', 'delete']) await expect(theirs.locator(`button[data-library-${name}]`)).toHaveCount(0)
    await theirs.locator(`[data-library-look="${other.id}"]`).click()
    await expect(dialog(theirs, 'take-table').locator('[data-library-different]')).toHaveCount(1)
    await expect(theirs.locator('[data-take-version]')).toHaveCount(0)
    await expectAccessible(theirs)
    await openTable(theirs, org, other)
    await expect(theirs.locator('[data-library-difference]')).toBeVisible()
    for (const name of ['take', 'put']) await expect(theirs.locator(`[data-library-${name}]`)).toHaveCount(0)
    const answer = await theirs.request.post(`/api/v1/orgs/${org.id}/studio/projects/${other.id}/decision-tables/take`, { data: { tableId: id, version: 2, base: 2 } })
    expect(answer.status()).toBe(403)
  })
  await as(browser, 'owner@globex.test', async (theirs) => {
    expect((await theirs.request.get(`/api/v1/orgs/${org.id}/studio/decision-tables/${id}`)).status()).toBe(404)
  })
  await openInLibrary(page, org, id)
  await expect(page.locator('[data-library-uses] > li').first(), 'who is behind stands first').toHaveAttribute('data-library-use', other.id)
  await page.locator(`[data-library-look="${other.id}"]`).click()
  await page.locator('[data-take-version="2"]').click()
  await expect(page.locator('[data-library-said]')).toHaveText(words('studio.tableLibrary.uses.taken', { version: '2', project: 'Late deliveries' }))
  await expect(page.locator('[data-library-look]')).toHaveCount(0)
  await shot(page, 'library')
  expect(await fileOf(page, org, other)).toContain('version: 2')
})

test('a phone and 320 px have room for it, and the keyboard alone is enough', async ({ page, org, addMember, browser }) => {
  test.slow()
  const { second, from, other, id } = await world(page, browser, org, addMember)
  await next(page, browser, second, org, from, id, 2, OFTEN_40)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(libraryPath(org))
    await expect(page.locator('[data-table-library][data-ready]')).toBeVisible()
    await expect(page.locator('[data-library-table]'), 'only the list').toHaveCount(0)
    await expectNoSidewaysScroll(page, `the list at ${width}`)
    await page.locator('[data-library-entry] a').click()
    await ready(page, id)
    await expect(page.getByRole('heading', { level: 2, name: 'Who is a key account' })).toBeFocused()
    await expect(page.locator('[data-library-entry]')).toHaveCount(0)
    await expectNoSidewaysScroll(page, `a table at ${width}`)
    await shot(page, `phone-${width}`)
    await page.locator('[data-library-back]').click()
    await expect(page.locator('[data-library-entry]')).toHaveCount(1)
    await openTable(page, org, other)
    await page.locator('[data-library-difference]').click()
    await expect(dialog(page, 'take-table').locator('[data-library-different]')).toHaveCount(1)
    await expectNoSidewaysScroll(page, `the difference at ${width}`)
    await expectAccessible(page)
    await page.keyboard.press('Escape')
  }

  await page.setViewportSize({ width: 1280, height: 900 })
  await openTable(page, org, other)
  await tabTo(page, page.locator('[data-library-difference]'), 200)
  await page.keyboard.press('Enter')
  await expect(dialog(page, 'take-table')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-library-difference]')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-library-take="2"]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-library-said]')).toBeVisible()
  await expectFocusKept(page)
  await tabTo(page, page.locator('[data-to-library]'), 200)
  await page.keyboard.press('Enter')
  await ready(page, id)
  await expectFocusKept(page)
})

test('slow answers, answers that fail and a sign-in that ends: the page says so, and it goes on afterwards', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (401|500)/)
  const { second, from, other, id } = await world(page, browser, org, addMember)
  await next(page, browser, second, org, from, id, 2, OFTEN_40)
  let answer: 'slow' | 'fails' | 'real' = 'real'
  await page.route(/\/api\/v1\/orgs\/[^/]+\/studio\/(projects\/[0-9a-f-]{36}\/)?decision-tables(\/.*)?(\?.*)?$/, async (route) => {
    if (answer === 'fails') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'no', requestId: 'r' } }) })
    if (answer === 'slow') await new Promise((done) => setTimeout(done, 5_000))
    return route.continue()
  })
  const again = page.getByRole('button', { name: en('common.retry') })
  for (const [path, is, waits] of [
    [libraryPath(org), '[data-table-library][data-ready]', 'studio.tableLibrary.loading'], [libraryPath(org, `/${id}`), `[data-library-table="${id}"][data-ready]`, 'studio.tableLibrary.loadingOne'],
    [tablesPath(org, other, { rule: 'key-account' }), '[data-from-library="copy"]', 'studio.tableLibrary.panel.reading'],
  ] as const) {
    answer = 'slow'
    await page.goto(path)
    await expect(page.getByText(en(waits)).first()).toBeVisible()
    await expect(page.locator(is)).toBeVisible({ timeout: 20_000 })
    answer = 'fails'
    await page.reload()
    await expect(again.first()).toBeVisible({ timeout: 30_000 })
    await expectAccessible(page)
    answer = 'real'
    await again.first().click()
    await expect(page.locator(is)).toBeVisible()
  }
  // only what the newer version would change cannot be read: it says so in its place, and one press brings it
  const EFFECT = /\/decision-tables\/[^/]+\/effect$/
  await page.route(EFFECT, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'no', requestId: 'r' } } }))
  await page.reload()
  await expect(panel(page).locator('[data-studio-problem]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-library-newer="2"][data-ready]')).toHaveCount(0)
  await page.unroute(EFFECT)
  await panel(page).getByRole('button', { name: en('common.retry') }).click()
  await expect(page.locator('[data-library-newer="2"][data-ready]')).toBeVisible()
  await expect(panel(page).locator('[data-studio-problem]')).toHaveCount(0)

  // the difference, and a press that fails: what was chosen is there, and the second press works
  answer = 'fails'
  await page.locator('[data-library-difference]').click()
  await expect(dialog(page, 'take-table').getByRole('button', { name: en('common.retry') })).toBeVisible({ timeout: 30_000 })
  answer = 'real'
  await dialog(page, 'take-table').getByRole('button', { name: en('common.retry') }).click()
  await expect(dialog(page, 'take-table').locator('[data-library-different]')).toHaveCount(1)
  answer = 'fails'
  await page.locator('[data-take-version="2"]').click()
  await expect(dialog(page, 'take-table').getByRole('alert')).toBeVisible({ timeout: 30_000 })
  answer = 'slow'
  // pressed twice while it works: it happens once
  await page.locator('[data-take-version="2"]').dblclick()
  await expect(page.locator('[data-take-version="2"]')).toBeDisabled()
  await expect(page.locator('[data-library-newest]')).toBeVisible({ timeout: 40_000 })
  answer = 'real'
  expect((await filesOf(page, org, other)).version, 'taken once').toBe(3)

  // the sign-in ends while somebody writes what the table is for: the words are there again
  await openTable(page, org, from, 'delay-points')
  await page.locator('[data-library-put]').click()
  await page.locator('[data-put-note]').fill('Written before the sign-in ended.')
  await signInEnds(page, page.locator('[data-put-table]'))
  await signInAs(page, org.owner.email, tablesPath(org, from, { rule: 'delay-points' }), { fresh: true })
  await checked(page)
  await page.locator('[data-library-put]').click()
  await expect(page.locator('[data-put-note]')).toHaveValue('Written before the sign-in ended.')
  await page.locator('[data-put-table]').click()
  await expect(page.locator('[data-library-said]')).toBeVisible()
})

test('long and strange names are shown as they were typed, and two tabs and the way back show the same', async ({ page, org, addMember, browser }) => {
  test.slow()
  const second = await member(org, addMember, 'admin')
  const NAMES = [`Größe & Übermaß 🚚 <b>fett</b> ${'lang '.repeat(35)}`.trim().slice(0, 200), 'من هو العميل المهم', 'Wer\u200bist wichtig']
  const strange = (at: number): TextFile => ({ path: `ontology/rules/strange-${at}.yaml`, content: keyAccount(['id: key-account', `id: strange-${at}`], ['title: Who is a key account', `title: ${JSON.stringify(NAMES[at])}`]).content })
  const from = await makeProject(page.request, org, 'Strange names', [...example('delays'), ...NAMES.map((_, at) => strange(at))])
  const ids: string[] = []
  for (const at of NAMES.keys()) ids.push((await put(page.request, org, from, `strange-${at}`, at + 1)).table.id)
  await approve(browser, second, org, ids[0]!, 1)
  for (const width of [1440, 1024, 700, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(libraryPath(org))
    await expect(page.locator('[data-library-entry]')).toHaveCount(3)
    await expect(page.locator('[data-library-entry="strange-0"] a')).toHaveText(NAMES[0]!)
    await expect(page.locator('[data-library-entry="strange-1"] a')).toHaveText(NAMES[1]!)
    await expect(page.locator('[data-library-entry="strange-2"] a'), 'a sign that nobody sees is written out').toContainText('U+200B')
    await expectNoSidewaysScroll(page, `strange names at ${width}`)
    await openInLibrary(page, org, ids[0]!)
    await expect(page.getByRole('heading', { level: 2, name: NAMES[0]! })).toBeVisible()
    await expectNoSidewaysScroll(page, `a long name at ${width}`)
    await openTable(page, org, from, 'strange-0')
    await expect(panel(page)).toContainText('<b>fett</b>')
    await expectNoSidewaysScroll(page, `the panel at ${width}`)
    await panel(page).scrollIntoViewIfNeeded()
    await shot(page, `strange-${width}`)
  }

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(libraryPath(org))
  await page.locator('[data-library-entry="strange-1"] a').click()
  await ready(page, ids[1]!)
  await page.locator('[data-library-entry="strange-0"] a').click()
  await ready(page, ids[0]!)
  await page.goBack()
  await ready(page, ids[1]!)
  await page.goForward()
  await ready(page, ids[0]!)
  // the filter and the search are in the address
  await page.locator('[data-tables-waiting]').click()
  await expect(page.locator('[data-library-entry]')).toHaveCount(2)
  await page.reload()
  await expect(page.locator('[data-library-entry]')).toHaveCount(2)
  // another tab of an admin decides, and this one follows without a reload
  await openInLibrary(page, org, ids[1]!)
  await approve(browser, second, org, ids[1]!, 1)
  await expect(page.locator('[data-library-decide="decided"]')).toBeVisible({ timeout: 45_000 })
})

test('@speed a thousand tables: open within a second, and found by words', async ({ page, org }, testInfo) => {
  test.slow()
  // ten projects with a hundred tables each, so that they go in side by side
  await Promise.all(Array.from({ length: 10 }, async (_, tens) => {
    const names = Array.from({ length: 100 }, (__, at) => tens * 100 + at)
    const project = await makeProject(page.request, org, `Rules ${tens}`, [...example('delays'), ...names.map((at): TextFile => ({ path: `ontology/rules/table-${at}.yaml`, content: keyAccount().content.replace('id: key-account', `id: table-${at}`).replace('title: Who is a key account', `title: Table number ${at}`) }))])
    for (const [base, at] of names.entries()) await put(page.request, org, project, `table-${at}`, base + 1)
  }))
  const took: number[] = []
  for (let time = 0; time < 12; time++) {
    await page.goto(`/o/${org.slug}/studio`)
    const link = page.locator('[data-studio-table-library-link]')
    await link.waitFor()
    took.push(await link.evaluate((element: HTMLElement) => new Promise<number>((done) => {
      const start = performance.now()
      const look = () => (document.querySelectorAll('[data-table-library][data-ready] [data-library-entry]').length === 100 ? done(performance.now() - start) : requestAnimationFrame(look))
      element.click()
      look()
    })))
  }
  const p95 = percentile(took, 0.95)
  console.log(`1,000 tables: from the press to the list p95 ${p95} ms, half of them ${percentile(took, 0.5)} ms`)
  testInfo.annotations.push({ type: 'measured', description: `open with 1,000 tables p95 ${p95} ms` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await page.getByRole('searchbox', { name: en('studio.tableLibrary.find') }).fill('number 777')
  await expect(page.locator('[data-library-entry]')).toHaveCount(1)
  await expect(page.locator('[data-tables-found="1"]')).toBeVisible()
  await shot(page, 'many')
  await expectAccessible(page)
})

test('without the switch nothing of it shows', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Late deliveries', [...example('delays'), keyAccount()])
  await put(page.request, org, project)
  await setGaps(page.request, org, 'flw', false)
  await page.goto(`/o/${org.slug}/studio`)
  await expect(page.locator('[data-studio-home][data-ready]')).toBeVisible()
  await expect(page.locator('[data-studio-table-library-link]')).toHaveCount(0)
  await expect(page.locator('[data-tables-wait]')).toHaveCount(0)
  await page.goto(libraryPath(org))
  await expect(page.locator('[data-table-library]')).toHaveCount(0)
  await page.goto(tablesPath(org, project))
  await expect(page.locator('[data-table="key-account"]')).toBeVisible()
  await expect(page.locator('[data-table-copy]')).toHaveCount(0)
  await openTable(page, org, project)
  await expect(panel(page)).toHaveCount(0)
  expect((await page.request.get(`/api/v1/orgs/${org.id}/studio/decision-tables`)).status()).toBe(403)
})
