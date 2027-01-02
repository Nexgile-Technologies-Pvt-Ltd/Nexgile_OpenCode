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
import { isDevelopmentVersion } from '../support/perf.ts'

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
  // what the start of the app left behind is taken away by the browser as soon as it needs the place
  await own.send('HeapProfiler.enable')
  await own.send('HeapProfiler.collectGarbage')
  return async () => ({
    whole: Number(/^RssAnon:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1]) / 1024,
    heap: (await own.send('Performance.getMetrics')).metrics.find((m) => m.name === 'JSHeapUsedSize')!.value / MB,
  })
}
const p95 = (numbers: readonly number[]) => numbers.toSorted((a, b) => a - b)[Math.ceil(numbers.length * 0.95) - 1]!

// before the 400 MB, which the server goes on reading when their test is over
test('Knowledge with 1,000 files, and the list with those that were just added, are there within a second', async ({ page, browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'the budget is measured in Chromium')
  test.skip(await isDevelopmentVersion(page), 'measured with the built app: run it against `cloud:dev --web=dist`')
  test.setTimeout(600_000)
  const team = await specsTeam(browser, [])
  const shop = await knowledgeShop(team)
  await page.setViewportSize(DESK)
  await openShown(page, team, shop.path, homeOf(page))
  const folder = await shop.folder('Old handbook')
  // one that needs somebody, so that the list stands when its page is opened again
  await page.locator('[data-knowledge-file-input]').setInputFiles([md('Rule 0001.md'), { name: 'Broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 and then nothing') }])
  await expect.poll(async () => (await shop.files()).map((f) => f.status).sort(), { timeout: 60_000 }).toEqual(['failed', 'ready'])
  const file = (await shop.files()).find((f) => f.status === 'ready')!
  // 998 more, as copies of the first one with other words; they count as compared, so that the server is at rest
  const copies = `with more as (select gen_random_uuid() as id, i from generate_series(2, 999) i), kept as (
      insert into knowledge_files select (jsonb_populate_record(null::knowledge_files, to_jsonb(f) || jsonb_build_object('id', more.id, 'name', 'Rule ' || lpad(i::text, 4, '0') || '.md', 'folder_id', '${folder}', 'compared_version', 1000))).*
      from knowledge_files f cross join more where f.id = '${file.id}')
    insert into knowledge_versions select (jsonb_populate_record(null::knowledge_versions, to_jsonb(v) || jsonb_build_object('file_id', more.id, 'object_id', null, 'sha256', repeat(md5(i::text), 2)))).*
    from knowledge_versions v cross join more where v.file_id = '${file.id}'`
  await platformScript(['-e', `const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 }); await sql.unsafe(${JSON.stringify(copies)}); await sql.close()`])
  expect((await clientOf(team).call('specs.knowledge.project.folders.list', { params: shop.params })).folders[0]!.fileCount).toBe(998)
  await watchOpening(page)
  // what was ready when the page was opened is no reason to ask for its lists a second time
  const trees: string[] = []
  page.on('request', (request) => void (/\/tree\?/.test(request.url()) && trees.push(request.url())))
  for (const [name, address] of [['Knowledge', shop.path], ['What was added', `${shop.path}?show=adding`]] as const) {
    const opened = []
    for (let i = 0; i < PASSES; i++) opened.push(await openedIn(page, address))
    expect.soft(trees.splice(0), `${name}: the tree is read once for each opening`).toHaveLength(PASSES)
    console.log(`[eas-4] ${openingLine(name, opened)}`)
    console.log(`[eas-4] ${name}: p95 of the largest part ${p95(opened.map((o) => o.largest))} ms, of all words ${p95(opened.map((o) => o.whole))} ms`)
    expect.soft(p95(opened.map((o) => o.largest)), name).toBeLessThan(1_000)
  }
  // it shows as many as one question brings, and says that there are more
  await expect(page.locator('[data-knowledge-adding-list]')).toHaveAttribute('data-knowledge-adding-list', '500')
})

test('100 files with 400 MB are all there, and the page needs less than 300 MB for it', async ({ page, browser, browserName, specsTeam }, info) => {
  test.skip(browserName !== 'chromium' || process.platform !== 'linux', 'the memory of the page is read from Chromium and the system')
  test.skip(await isDevelopmentVersion(page), 'measured with the built app: run it against `cloud:dev --web=dist`')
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
