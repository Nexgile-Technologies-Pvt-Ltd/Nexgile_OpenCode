/**
 * The map as files, on the page (USE-9, docs/cloud/company-map-as-code.md), on the local stack. The service behind it is tested in platform-api (company-map/files/__tests__).
 *
 * - Somebody downloads the files, changes one in an editor, and brings them in: it is one draft, and the map answers as before until somebody else approves it. The same files again change nothing.
 * - Two mistakes in a folder of 12 files: each one with its file and line, nothing came in, and the repaired folder comes in. By keyboard, on a phone, in both themes.
 * - Somebody wrote in the map in between, the line that breaks, another entry looked at in the middle.
 * - 1,000 entries; a viewer; a map without the switch.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { noMapTours, setCompanyMap } from './support/company-map-ask.ts'
import { approveAll, asPerson, decide, openEntry, readEntry, sendDrafts } from './support/company-map.ts'
import { inBothThemes, shot, WIDE } from './support/databases-page.ts'
import { savedAt } from './support/downloads'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { layoutProblems } from './support/layout.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const EDITOR = 'editor@acme.test'
const PHONE = { width: 390, height: 844 }
const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.files.${key}`, values)
const pathOf = (org: TestOrg, rest = 'drafts/files') => `/o/${org.slug}/map/${rest}`
const word = (id: string, title: string, description: string) => ({ kind: 'word' as const, content: { id, title, description, source: { kind: 'person', ref: 'Olivia', place: id } } })
const SENTENCE = 'What the shop takes in a day.'
const TAKINGS = word('takings', 'Takings', SENTENCE)

/** Two words that the editor wrote, and the owner approved. */
const approved = async (page: Page, browser: Browser, org: TestOrg) => {
  await asPerson(browser, org, EDITOR, async (own) => { await sendDrafts(own, org, [TAKINGS, word('rush', 'Rush', 'The week before a holiday.')]) })
  await signInAs(page, org.owner.email, '/account')
  await approveAll(page, org, ['word/takings', 'word/rush'])
}
type Files = Record<string, string>
const zipOf = (files: Files, name = 'company-map.zip') => ({ name, mimeType: 'application/zip', buffer: Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])))) })
/** The button of the page, and what came into the folder of the downloads. */
async function download(page: Page, org: TestOrg): Promise<Files> {
  await page.goto(pathOf(org, 'drafts'))
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-map-files-get]').click()])
  expect(file.suggestedFilename()).toMatch(/^[a-z0-9-]+-company-map\.zip$/)
  return Object.fromEntries(Object.entries(unzipSync(readFileSync(await savedAt(file)))).map(([path, bytes]) => [path, strFromU8(bytes)]))
}
const fileOf = (files: Files, id: string) => Object.keys(files).find((path) => path.endsWith(`/${id}.yaml`))!
const choose = (page: Page, what: 'zip' | 'folder', files: Parameters<ReturnType<Page['locator']>['setInputFiles']>[0]) => page.locator(`[data-files-input="${what}"]`).setInputFiles(files)
const compared = (page: Page) => page.locator('[data-files-compared]')
const line = (page: Page, key: string) => page.locator(`[data-files-entry="${key}"]`)
/** A word of 100 letters has to be broken somewhere. */
const problems = async (page: Page) => (await layoutProblems(page)).filter(({ kind, text }) => !(kind === 'broken word' && text.includes('UmsatzUmsatz')))
const take = (page: Page) => page.locator('[data-files-take]')

test.beforeEach(async ({ page, org, addMember }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  await page.setViewportSize(WIDE)
  await setCompanyMap(page, org, true)
  await addMember(org, EDITOR, 'editor')
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await setCompanyMap(page, org, false)
})

test('the files go out, one is changed in an editor, and it comes in as a draft that somebody else approves', async ({ page, browser, org }) => {
  await approved(page, browser, org)
  await signInAs(page, EDITOR, '/account')
  await noMapTours(page, org)
  await page.goto(pathOf(org, 'drafts'))
  await expect(page.locator('[data-map-files]')).toBeVisible()
  await shot(page, 'files-card')
  const files = await download(page, org)
  const takings = fileOf(files, 'takings')
  expect([files[takings]!.includes(SENTENCE), Object.keys(files).some((path) => path.endsWith('company-map.yaml'))]).toEqual([true, true])
  files[takings] = files[takings]!.replace(SENTENCE, 'What the shop takes in a day, without tax.')

  await page.locator('[data-map-files-in]').click()
  await expect(page.getByRole('heading', { name: words('in') })).toBeVisible()
  await shot(page, 'files-choose')
  await choose(page, 'zip', zipOf(files))
  await expect(compared(page)).toHaveAttribute('data-files-compared', '1')
  await expect(compared(page).getByRole('heading', { level: 3 })).toBeFocused()
  await expect(line(page, 'word/takings')).toContainText('without tax')
  await expect(page.locator('[data-files-note="same"]')).toBeVisible()
  await shot(page, 'files-compared')
  await inBothThemes(page)

  // the entry is looked at, and what was compared is there afterwards
  await line(page, 'word/takings').getByRole('link').click()
  await expect(page.locator('[data-entry-card]')).toContainText(SENTENCE)
  await page.goBack()
  await expect(compared(page)).toHaveAttribute('data-files-compared', '1')
  await take(page).press('Enter')
  await expect(page.getByRole('heading', { name: words('done.title') })).toBeFocused()
  await shot(page, 'files-done')
  await inBothThemes(page)
  expect(await readEntry(page, org, 'word/takings')).toMatchObject({ state: 'draft', content: { description: 'What the shop takes in a day, without tax.' }, counts: true })
  // what counts is still the old sentence: that is what goes out
  expect((await download(page, org))[takings]).toContain(SENTENCE)

  await asPerson(browser, org, org.owner.email, async (own) => {
    await openEntry(own, org, 'word/takings')
    await decide(own, 'approve').first().click()
    await expect.poll(async () => (await download(own, org))[takings]!.includes('without tax'), { timeout: 20_000 }).toBe(true)
  })

  // the same files once more change nothing
  await page.goto(pathOf(org))
  await choose(page, 'zip', zipOf(files))
  await expect(page.getByRole('heading', { name: words('nothing') })).toBeVisible()
  await expect(take(page)).toHaveCount(0)
})

test('two mistakes in a folder: each one with its file and line, nothing comes in, and the repaired folder comes in', async ({ page, browser, org }) => {
  await approved(page, browser, org)
  await page.goto(pathOf(org, 'drafts'))
  const files = await download(page, org)
  const takings = files[fileOf(files, 'takings')]!
  const folder = mkdtempSync(join(tmpdir(), 'map-'))
  const write = (path: string, text: string) => { mkdirSync(dirname(join(folder, path)), { recursive: true }); writeFileSync(join(folder, path), text) }
  try {
    for (const [path, text] of Object.entries(files)) write(path, text)
    write('README.md', '# The map of our shop\n')
    const at = dirname(fileOf(files, 'takings'))
    for (let one = 0; one < 10; one++) write(`${at}/part-${one}.yaml`, takings.replaceAll('takings', `part-${one}`).replace('title: Takings', `title: Part ${one} ${'Umsatz'.repeat(one * 2)}`))
    write(`${at}/part-3.yaml`, `${takings.replaceAll('takings', 'part-3')}stands_for: { number: nothing }\n`)
    write(`${at}/part-7.yaml`, 'title: "No end\n')
    await page.goto(pathOf(org))
    await choose(page, 'folder', folder)
    await expect(compared(page)).toHaveAttribute('data-files-mistakes', '2')
    await expect(page.locator('[data-files-mistake$="part-3.yaml"]')).toContainText(/line \d+/)
    await expect(page.locator('[data-files-mistake$="part-7.yaml"]')).toContainText(/line \d+/)
    await expect(take(page)).toHaveCount(0)
    await shot(page, 'files-mistakes')
    await inBothThemes(page)
    await page.setViewportSize(PHONE)
    await expectNoSidewaysScroll(page, 'the mistakes on a phone')
    expect(await problems(page)).toEqual([])
    await shot(page, 'files-mistakes-phone')
    await page.setViewportSize(WIDE)

    write(`${at}/part-3.yaml`, takings.replaceAll('takings', 'part-3'))
    write(`${at}/part-7.yaml`, takings.replaceAll('takings', 'part-7'))
    await page.locator('[data-files-another]').press('Enter')
    await expect(page.locator('[data-files-drop]')).toBeVisible()
    await choose(page, 'folder', folder)
    await expect(compared(page)).toHaveAttribute('data-files-compared', '10')
    await page.setViewportSize(PHONE)
    await expectNoSidewaysScroll(page, 'what would change, on a phone')
    expect(await problems(page)).toEqual([])
    await shot(page, 'files-phone')
    await page.setViewportSize(WIDE)
    await take(page).click()
    await page.locator('[data-files-look]').click()
    await expect(page.locator('[data-map-row^="word/part-"]')).toHaveCount(10)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('somebody wrote in the map in between, and the line breaks', async ({ page, browser, org, consoleGuard }) => {
  consoleGuard.allow(/409|Failed to load resource|ERR_/)
  await approved(page, browser, org)
  const files = await download(page, org)
  const takings = fileOf(files, 'takings')
  files[takings] = files[takings]!.replace(SENTENCE, 'Without tax.')
  await page.goto(pathOf(org))
  await page.route('**/company-map/files/compare', (route) => route.abort())
  await choose(page, 'zip', zipOf(files))
  const retry = page.getByRole('button', { name: en('common.retry'), exact: true })
  await expect(retry).toBeVisible({ timeout: 30_000 })
  await shot(page, 'files-broken-line')
  await page.unroute('**/company-map/files/compare')
  await retry.click()
  await expect(compared(page)).toHaveAttribute('data-files-compared', '1')

  await asPerson(browser, org, EDITOR, async (own) => {
    const { revision, content } = await readEntry(own, org, 'word/takings')
    await platformClient(own.request).call('companyMap.change', { params: { orgId: org.id, kind: 'word', entryId: 'takings' }, body: { revision, content: { ...content, description: 'With tax.' } } })
  })
  await take(page).click()
  await expect(page.getByText(words('isNew'))).toBeVisible()
  await expect(compared(page).getByRole('heading', { level: 3 })).toBeFocused()
  await expect(line(page, 'word/takings')).toContainText(words('says.beside'))
  await shot(page, 'files-changed-meanwhile')
  await take(page).click()
  await expect(page.getByRole('heading', { name: words('done.title') })).toBeVisible()
  const entry = await readEntry(page, org, 'word/takings')
  expect([entry.content.description, entry.proposals?.length]).toEqual(['With tax.', 1])
})

test('who may not write takes the files and brings none in, and without the switch there is nothing of it', async ({ page, browser, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await approved(page, browser, org)
  await asPerson(browser, org, 'viewer@acme.test', async (own) => {
    expect(Object.keys(await download(own, org)).some((path) => path.endsWith('/takings.yaml'))).toBe(true)
    await expect(own.locator('[data-map-files-in]')).toHaveCount(0)
    await own.goto(pathOf(org))
    await expect(own.getByText(words('notAllowed'))).toBeVisible()
    await expect(own.locator('[data-files-input]')).toHaveCount(0)
  })
  await setCompanyMap(page, org, false)
  await page.goto(pathOf(org))
  await expect(page.locator('[data-bring-files]')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await setCompanyMap(page, org, true)
})

test('@speed 1,000 entries are compared and come in', async ({ page, browser, org }) => {
  await approved(page, browser, org)
  const files = await download(page, org)
  const takings = fileOf(files, 'takings')
  for (let one = 0; one < 1_000; one++) files[`${dirname(takings)}/part-${one}.yaml`] = files[takings]!.replaceAll('takings', `part-${one}`).replace('title: Takings', `title: Part ${one}`)
  await page.goto(pathOf(org))
  await expect(page.locator('[data-files-drop]')).toBeVisible()
  const start = performance.now()
  await choose(page, 'zip', zipOf(files))
  await expect(compared(page)).toHaveAttribute('data-files-compared', '1000', { timeout: 60_000 })
  const comparing = performance.now() - start
  await expect(page.locator('[data-files-entry]')).toHaveCount(30)
  await page.locator('[data-files-more]').click()
  await expect(page.locator('[data-files-entry]')).toHaveCount(60)
  const began = performance.now()
  await take(page).click()
  await expect(page.getByRole('heading', { name: words('done.title') })).toBeVisible({ timeout: 60_000 })
  const taking = performance.now() - began
  console.log(`1,000 entries: compared in ${Math.round(comparing)} ms, brought in within ${Math.round(taking)} ms`)
  if (await budgetCounts(page)) expect([comparing < 10_000, taking < 20_000]).toEqual([true, true])
})
