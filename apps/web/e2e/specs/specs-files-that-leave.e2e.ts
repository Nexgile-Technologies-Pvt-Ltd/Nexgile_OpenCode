/**
 * QAL (#1865): the files that people take out of Specs, once they are saved on their computer.
 *
 * - A table opens in columns in the Excel of the person who saves it: semicolons and `4,5` for a German browser, semicolons and `4.5` for a
 *   Swiss one, commas for an English one. It is the same table three times.
 * - A file says what it is about: the spec, which document of it, the version's own name; also for a spec whose name has no Latin letter,
 *   which the app can only call `spec` in its address.
 * - A file that waits, is refused or breaks off is said on the page, and nothing half is saved; the next try saves it.
 */
import { readFileSync } from 'node:fs'
import type { Browser, Page } from '@playwright/test'
import { csvRows } from '@nexgile/file-readers/csv'
import { runDocumentAction } from './support/document-actions.ts'
import { saved } from './support/document-files.ts'
import { pressTool } from './support/own-bar.ts'
import { specDownload } from './support/spec-download.ts'
import { clientOf, createProject, createSpec, expect, openShown, openSpec, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ODD = 'Größe, Maß; „Straße“ "zwei" عربة 🧾'

/** The same person in a browser of another language. */
async function browserIn(browser: Browser, locale: string, page: Page): Promise<Page> {
  return (await browser.newContext({ locale, storageState: await page.context().storageState() })).newPage()
}

/** The table as an Excel of that region reads it: it takes `separator` and no other. */
const tableWith = (separator: ',' | ';', file: string) => [...csvRows(`sep=${separator}\n${file.replace(/^\uFEFF/, '')}`)!]

test('a table is saved as the spreadsheet of this person opens it, in columns', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Kasse', key: 'KAS' })
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.workItems.create', { params: at, body: { title: ODD } })
  await client.call('specs.workItems.create', { params: at, body: { title: '=1+1' } })
  await client.call('specs.changeRequests.create', { params: at, body: { title: ODD, askedBy: 'Zarquon', why: 'Line one\nline two', effortDays: 4.5, cost: { amount: 1200.5, currency: 'EUR' } } })
  const base = specsPaths.project(team.orgSlug, project.key)

  const tables: Record<string, { items: string; requests: string }> = {}
  for (const locale of ['en-GB', 'de-DE', 'de-CH']) {
    const page = await browserIn(browser, locale, team.owner.page)
    await openShown(page, team, `${base}/items`, page.locator('.work-title').first())
    const items = await saved(page, () => pressTool(page, '[data-export-csv]'))
    expect(items.name).toMatch(/^KAS-work-items-\d{4}-\d\d-\d\d\.csv$/)
    await openShown(page, team, `${base}/changes`, page.getByText('CR-1').first())
    const requests = await saved(page, () => pressTool(page, '[data-change-export]'))
    expect(requests.name).toBe('KAS-change-requests.csv')
    tables[locale] = { items: readFileSync(items.path, 'utf8'), requests: readFileSync(requests.path, 'utf8') }
    await page.context().close()
  }
  const [english, german, swiss] = [tables['en-GB']!, tables['de-DE']!, tables['de-CH']!]
  for (const { items, requests } of [english, german, swiss]) expect([items.startsWith('\uFEFF'), requests.startsWith('\uFEFF')]).toEqual([true, true])
  const items = tableWith(',', english.items)
  expect(items.map((row) => row[1])).toEqual(expect.arrayContaining(['Title', ODD, "'=1+1"]))
  expect([tableWith(';', german.items), tableWith(';', swiss.items)]).toEqual([items, items])
  // the days and the money: a number in each of the three
  const money = (rows: string[][]) => {
    const [head, row] = [rows[0]!, rows[1]!]
    expect(row[head.indexOf('Title')]).toBe(ODD)
    return row.filter((cell) => /^\d+[.,]\d+$/.test(cell))
  }
  expect([money(tableWith(',', english.requests)), money(tableWith(';', german.requests)), money(tableWith(';', swiss.requests))]).toEqual([['4.5', '1200.5'], ['4,5', '1200,5'], ['4.5', '1200.5']])
})

test('a file says what it is about, in every script; one that waits, is refused or breaks off is said on the page', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Kasse', key: 'KAS' })
  const spec = await createSpec(team, project.id, { name: '登录 السلة', type: 'feature' })
  expect(spec.slug).toBe('spec')
  const requirements = spec.documents.find((d) => d.kind === 'requirements')!.id
  await clientOf(team).call('specs.versions.create', { params: { orgId: team.orgId, documentId: requirements }, body: { name: 'Größe/v1 "final"' } })
  const page = team.owner.page
  await openSpec(page, team, project.key, spec.slug, 'requirements')

  const markdown = () => saved(page, () => runDocumentAction(page, 'repo.download'))
  expect((await markdown()).name).toBe('登录-السلة-requirements.md')
  expect((await saved(page, async () => (await specDownload(page)).click())).name).toBe('登录-السلة.zip')
  await page.keyboard.press('Escape')

  // one that takes its time: the page says that it is made, once
  const files: string[] = []
  page.on('download', (file) => files.push(file.suggestedFilename()))
  const address = `**/documents/${requirements}/markdown?**`
  const said = page.locator('[data-action-failure]')
  let answer: () => void = () => undefined
  await page.route(address, async (route) => { await new Promise<void>((go) => (answer = go)); await route.continue() })
  await runDocumentAction(page, 'repo.download')
  await expect(page.locator('[data-action-waits]')).toBeVisible()
  answer()
  await expect.poll(() => files).toEqual(['登录-السلة-requirements.md'])
  await expect(page.locator('[data-action-waits]')).toHaveCount(0)
  await page.unroute(address)

  // refused, and a connection that is lost: said on the page, and no file
  consoleGuard.allow(/status of 503|ERR_FAILED|ERR_CONNECTION/)
  await page.route(address, (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'x', requestId: crypto.randomUUID() } } }))
  await runDocumentAction(page, 'repo.download')
  await expect(said).toBeVisible({ timeout: 15_000 })
  const refused = await said.innerText()
  await page.unroute(address)
  await page.route(address, (route) => route.abort('connectionreset'))
  await runDocumentAction(page, 'repo.download')
  await expect(said).not.toHaveText(refused, { timeout: 15_000 })
  await expect(said).toBeVisible()
  for (const words of [refused, await said.innerText()]) expect(words).not.toMatch(/fetch|x$|undefined|specs\./i)
  await page.unroute(address)
  expect(files).toHaveLength(1)
  expect((await markdown()).name).toBe('登录-السلة-requirements.md')
  await expect(said).toHaveCount(0)

  // the version with its own name, from the history
  await runDocumentEntry(page, 'history')
  await page.locator('[data-history-panel] [data-history-open]').first().click()
  const version = await saved(page, () => page.locator('[data-version-download]').click())
  expect(version.name).toMatch(/^登录-السلة-requirements-grosse-v1-final-\d{4}-\d\d-\d\d-\d{4}\.md$/)
  expect(readFileSync(version.path, 'utf8')).toBe(await versionText(team, requirements))
})

/** An entry of the page's menu that is no action of the document. */
async function runDocumentEntry(page: Page, id: string): Promise<void> {
  await page.locator('[data-page-bar-menu]').click()
  await page.locator(`[data-bar-entry="${id}"]`).click()
}

async function versionText(team: SpecsTeam, documentId: string): Promise<string> {
  const client = clientOf(team)
  const { items } = await client.call('specs.versions.list', { params: { orgId: team.orgId, documentId }, query: { named: 'true' } })
  return (await client.call('specs.versions.get', { params: { orgId: team.orgId, versionId: items[0]!.id } })).markdown
}
