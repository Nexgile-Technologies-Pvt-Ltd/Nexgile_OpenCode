/**
 * EAS-4 (#2278), the measurements: 400 MB in 100 files need less than 300 MB of memory in the page, and Knowledge with 1,000 files, and the
 * list of what was added with all of them, show their content within a second. The printed lines begin with `[eas-4]`.
 *
 * Against the built app (`cloud:dev --web=dist`); in development every part of the app is a file of its own.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { platformScript } from '../support/admin.ts'
import { DESK, homeOf, knowledgeShop, md } from './support/knowledge-shop.ts'
import { openedIn, openingLine, watchOpening } from './support/page-opens.ts'
import { clientOf, expect, openShown, test } from './support/specs-fixtures.ts'
import { largePdf } from './support/large-pdf.ts'
import { onDevelopmentServer } from '../support/perf.ts'

const MB = 1024 * 1024
const PASSES = 20

/** Private memory of the renderer that has the page, in MB: what stands in JavaScript and what stands beside it, such as the bytes of files. */
async function memoryOf(browser: Browser, page: Page): Promise<() => Promise<{ whole: number; heap: number }>> {
  const all = await browser.newBrowserCDPSession()
  const own = await page.context().newCDPSession(page)
  await own.send('Performance.enable')
  const pages = async () => ((await all.send('SystemInfo.getProcessInfo')) as { processInfo: Array<{ type: string; id: number; cpuTime: number }> }).processInfo.filter((p) => p.type === 'renderer')
  // the one that works while this page does
  const before = new Map((await pages()).map((p) => [p.id, p.cpuTime]))
  await page.evaluate(() => {
    const end = performance.now() + 400
    while (performance.now() < end);
  })
  const pid = (await pages()).toSorted((a, b) => b.cpuTime - (before.get(b.id) ?? 0) - (a.cpuTime - (before.get(a.id) ?? 0)))[0]!.id
  return async () => ({
    whole: Number(/^RssAnon:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1]) / 1024,
    heap: (await own.send('Performance.getMetrics')).metrics.find((m) => m.name === 'JSHeapUsedSize')!.value / MB,
  })
}
const p95 = (numbers: readonly number[]) => numbers.toSorted((a, b) => a - b)[Math.ceil(numbers.length * 0.95) - 1]!

test('100 files with 400 MB are all there, and the page needs less than 300 MB for it', async ({ page, browser, browserName, specsTeam }, info) => {
  test.skip(browserName !== 'chromium' || process.platform !== 'linux', 'the memory of the page is read from Chromium and the system')
  test.skip(await onDevelopmentServer(page), 'measured with the built app: run it against `cloud:dev --web=dist`')
  test.setTimeout(900_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  const top = info.outputPath('Scans')
  const names: string[] = []
  for (let i = 0; i < 100; i++) {
    const folder = `${(i % 7) + 1} Chapter`
    mkdirSync(join(top, folder), { recursive: true })
    writeFileSync(join(top, folder, `scan ${i + 1}.pdf`), largePdf(`Page ${i + 1} of the contract.`, randomBytes(4 * MB - 1_000)))
    names.push(`scan ${i + 1}.pdf`)
  }
  await page.setViewportSize(DESK)
  await openShown(page, team, shop.path, homeOf(page))
  const memory = await memoryOf(browser, page)
  const before = await memory()
  const most = { ...before }
  const began = Date.now()
  await page.locator('[data-knowledge-folder-input]').setInputFiles(top)
  const keepOpen = page.locator('[data-knowledge-adding-keep-open]')
  await expect(keepOpen).toBeVisible({ timeout: 60_000 })
  await expect.poll(async () => {
    const now = await memory()
    most.whole = Math.max(most.whole, now.whole)
    most.heap = Math.max(most.heap, now.heap)
    return keepOpen.count()
  }, { timeout: 600_000, intervals: [100] }).toBe(0)
  console.log(`[eas-4] 400 MB in 100 files sent in ${Math.round((Date.now() - began) / 1000)} s; memory of the page ${before.whole.toFixed(0)} MB before, at most ${most.whole.toFixed(0)} MB; of it JavaScript ${before.heap.toFixed(0)} MB, at most ${most.heap.toFixed(0)} MB`)
  expect(most.whole).toBeLessThan(300)
  const files = await shop.files()
  expect(files.map((f) => f.name).sort()).toEqual(names.sort())
  expect(files.reduce((sum, f) => sum + f.sizeBytes, 0)).toBeGreaterThan(399 * MB)
})

test('Knowledge with 1,000 files, and the list with those that were just added, are there within a second', async ({ page, browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'the budget is measured in Chromium')
  test.skip(await onDevelopmentServer(page), 'measured with the built app: run it against `cloud:dev --web=dist`')
  test.setTimeout(600_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await page.setViewportSize(DESK)
  await openShown(page, team, shop.path, homeOf(page))
  const folder = await shop.folder('Old handbook')
  await page.locator('[data-knowledge-file-input]').setInputFiles([md('Rule 0001.md')])
  await expect.poll(async () => (await shop.files())[0]?.status, { timeout: 60_000 }).toBe('ready')
  const [file] = await shop.files()
  // 999 more as copies of the first one's row
  platformScript(['-e', [
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    `await sql.unsafe(${JSON.stringify(`insert into knowledge_files select (jsonb_populate_record(null::knowledge_files, to_jsonb(f) || jsonb_build_object('id', gen_random_uuid(), 'name', 'Rule ' || lpad(i::text, 4, '0') || '.md', 'folder_id', '${folder}'))).* from knowledge_files f cross join generate_series(2, 1000) i where f.id = '${file!.id}'`)})`,
    'await sql.close()',
  ].join('\n')])
  expect((await clientOf(team).call('specs.knowledge.project.folders.list', { params: shop.params })).folders[0]!.fileCount).toBe(999)
  await watchOpening(page)
  for (const [name, address] of [['Knowledge', shop.path], ['What was added', `${shop.path}?show=adding`]] as const) {
    const opened = []
    for (let i = 0; i < PASSES; i++) opened.push(await openedIn(page, address))
    console.log(`[eas-4] ${openingLine(name, opened)}`)
    console.log(`[eas-4] ${name}: p95 of the largest part ${p95(opened.map((o) => o.largest))} ms, of all words ${p95(opened.map((o) => o.whole))} ms`)
    expect.soft(p95(opened.map((o) => o.largest)), name).toBeLessThan(1_000)
  }
  await expect(page.locator('[data-knowledge-adding-list]')).toHaveAttribute('data-knowledge-adding-list', '500')
})
