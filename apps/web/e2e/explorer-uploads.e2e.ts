/**
 * SHW-8 (#2346): files from the person's computer into a folder of the workspace, from the Explorer, with real workspace containers
 * (docs/cloud/files-in-the-browser.md#adding-files-to-a-folder).
 *
 * - With the button and by dropping them: the folder, the name when it is taken, an empty file, every byte the same.
 * - A large one goes in parts: Pause and Go on, a line that breaks, a page that is closed half way, a second tab. Only what is missing goes again.
 * - What can be known before the first byte is said then: the organisation's limit and the room on the disk. A viewer adds nothing.
 */
import type { BrowserContext, Locator, Page, Request } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { createHash, randomFillSync } from 'node:crypto'
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { containerOf } from './support/killed-runner.ts'
import { putFiles } from './support/put-files.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const MiB = 1024 * 1024
const PART = /\/api\/v1\/orgs\/[^/]+\/objects\/[^/]+\/parts\/\d+/
const add = (key: string, values?: Record<string, string | number>) => en(`workbench.explorer.add.${key}`, values)

let scratch = ''
test.beforeAll(() => { scratch = mkdtempSync(join(tmpdir(), 'shw8-e2e-')) })
test.afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** A file of random bytes on this machine, with its SHA-256. */
function made(name: string, bytes: number): { path: string; sha256: string } {
  const path = join(scratch, name)
  const hash = createHash('sha256')
  const fd = openSync(path, 'w')
  const chunk = Buffer.alloc(8 * MiB)
  for (let done = 0; done < bytes; done += chunk.byteLength) {
    const piece = chunk.subarray(0, Math.min(chunk.byteLength, bytes - done))
    randomFillSync(piece)
    writeSync(fd, piece)
    hash.update(piece)
  }
  closeSync(fd)
  return { path, sha256: hash.digest('hex') }
}

function inRunner(workspaceId: string, script: string): string {
  const ran = spawnSync('docker', ['exec', '-u', '10001', containerOf(workspaceId), 'sh', '-c', script], { encoding: 'utf8', timeout: 120_000 })
  if (ran.status !== 0) throw new Error(`docker exec answered ${ran.status}: ${ran.stderr.slice(0, 300)}`)
  return ran.stdout.trim()
}
const shaIn = (workspaceId: string, path: string) => inRunner(workspaceId, `sha256sum '${path}'`).split(/\s+/)[0]
/** Nothing half written stays, wherever it was written. */
const leftovers = (workspaceId: string) => inRunner(workspaceId, `find /data -name '.import-*' 2>/dev/null; find /data -path '*/.nexgile/uploads/*' -type f 2>/dev/null; true`)

const explorer = (page: Page) => page.getByTestId('explorer-view')
const row = (page: Page, name: string) => explorer(page).getByRole('treeitem', { name: new RegExp(`^${name.replace(/[.()]/g, '\\$&')}`) })
const card = (page: Page, name: string): Locator => page.getByTestId('file-upload').filter({ hasText: name })
const press = (page: Page, key: string, name: string) => card(page, name).getByRole('button', { name: add(`${key}Named`, { name }) }).click()

async function openExplorer(page: Page): Promise<void> {
  await page.keyboard.press('Control+Shift+E')
  await expect(explorer(page).getByRole('tree')).toBeVisible({ timeout: 45_000 })
  await expect(explorer(page).getByRole('button', { name: /^Add files to/ })).toBeVisible()
}
/** Chooses files for the folder, as a person does: the folder first, then the button. */
async function addTo(page: Page, folder: string, paths: string[]): Promise<void> {
  await row(page, folder).focus()
  const chooser = page.waitForEvent('filechooser')
  await explorer(page).getByRole('button', { name: add('filesTo', { folder }), exact: true }).click()
  await (await chooser).setFiles(paths)
}
/** The numbers of the parts that the page sends from now on. */
function partsOf(page: Page): number[] {
  const sent: number[] = []
  page.on('request', (request) => { if (request.method() === 'PUT' && PART.test(request.url())) sent.push(Number(/parts\/(\d+)/.exec(request.url())![1])) })
  return sent
}
/** Lets only so many parts through, so that an upload stands still half way however slow a check beside it is. */
async function gateParts(context: BrowserContext): Promise<{ let(parts: number): void; offline(is: boolean): Promise<void> }> {
  let open = 0
  let isCut = false
  const gone = new WeakSet<Request>()
  context.on('requestfailed', (request) => gone.add(request))
  await context.route(PART, async (route) => {
    while (open === 0 && !isCut) {
      await new Promise((done) => setTimeout(done, 50))
      if (gone.has(route.request())) return
    }
    if (isCut) return route.abort('internetdisconnected').catch(() => {})
    open -= 1
    await route.continue().catch(() => {})
  })
  return {
    let: (parts) => { open = parts },
    // Without a line, a page in Playwright's WebKit cannot read a file of the computer either, which Safari can: there the parts alone do not get through
    async offline(is) {
      if (context.browser()?.browserType().name() === 'webkit') isCut = is
      else await context.setOffline(is)
    },
  }
}
const arrived = async (page: Page, name: string): Promise<number> => Number(/· part (\d+) of/.exec((await card(page, name).textContent()) ?? '')?.[1] ?? 0) - 1

test.use({ actionTimeout: 30_000 })

test.describe('files into a folder of the workspace (SHW-8)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(async ({ page }) => {
    test.setTimeout(420_000)
    await page.setViewportSize({ width: 1440, height: 900 })
  })
  test.afterEach(({ org }) => deleteWorkspaces(org))

  async function begin(page: Page, org: TestOrg, given: Parameters<typeof createReadyWorkspace>[2]) {
    const { workspace } = await createReadyWorkspace(page, org, given, { files: { 'README.md': '# Shop\n' } })
    const folder = putFiles(workspace.id, 'media', { 'notes.txt': Buffer.from('was here before\n') })
    await openExplorer(page)
    return { workspace, folder }
  }

  test('small and large ones, by the button and dropped: every byte the same, nothing overwritten, nothing left behind', async ({ page, org, fakeGithub, fakeModel, consoleGuard }, testInfo) => {
    const { workspace, folder } = await begin(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard })
    await expect(page.getByTestId('file-room')).toContainText(add('most', { limit: '1 GB' }))
    await expect(page.getByTestId('file-room')).toContainText(/\d GB free/)

    writeFileSync(join(scratch, 'notes.txt'), 'another one\n')
    writeFileSync(join(scratch, 'empty.csv'), '')
    const large = made('walkthrough.mp4', 41 * MiB)
    const sent = partsOf(page)
    await addTo(page, 'media', [join(scratch, 'notes.txt'), join(scratch, 'empty.csv'), large.path])
    // what is done stays there for a few seconds, and the large one may take longer
    await expect(card(page, 'notes.txt')).toContainText(add('addedAs', { name: 'notes (2).txt' }))
    await expect(row(page, 'walkthrough.mp4')).toBeVisible({ timeout: 90_000 })
    expect(inRunner(workspace.id, `cat '${folder}/notes.txt' '${folder}/notes (2).txt'; wc -c < '${folder}/empty.csv'`)).toBe('was here before\nanother one\n0')
    expect(shaIn(workspace.id, `${folder}/walkthrough.mp4`)).toBe(large.sha256)
    expect(sent.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6])
    // The agent and the terminal of the workspace may change it
    expect(inRunner(workspace.id, `echo x >> '${folder}/walkthrough.mp4' && echo ok`)).toBe('ok')

    // Dropped on a folder of the tree: it says where they go
    const dropped = await page.evaluateHandle(() => {
      const data = new DataTransfer()
      data.items.add(new File(['dropped\n'], 'dropped ☕ 計画.txt'))
      return data
    })
    await row(page, 'media').dispatchEvent('dragenter', { dataTransfer: dropped })
    await row(page, 'media').dispatchEvent('dragover', { dataTransfer: dropped })
    await expect(explorer(page)).toContainText(add('dropTo', { folder: 'media' }))
    await page.screenshot({ path: testInfo.outputPath('drop.png') })
    await row(page, 'media').dispatchEvent('drop', { dataTransfer: dropped })
    await expect(row(page, 'dropped ☕ 計画.txt')).toBeVisible({ timeout: 30_000 })
    expect(inRunner(workspace.id, `cat '${folder}/dropped ☕ 計画.txt'`)).toBe('dropped')
    await expect(page.getByTestId('file-uploads')).toHaveCount(0, { timeout: 30_000 })
    expect(leftovers(workspace.id)).toBe('')

    // The settings that agents follow take no files, and that folder is the first of the tree: what is added there goes into the folder around it
    const around = folder.split('/').at(-2)!
    putFiles(workspace.id, '.nexgile/steering', { 'shop.md': Buffer.from('# Shop\n') })
    await row(page, '.nexgile').focus({ timeout: 60_000 })
    await expect(explorer(page).getByRole('button', { name: add('filesTo', { folder: around }), exact: true })).toBeVisible()
    const chooser = page.waitForEvent('filechooser')
    await explorer(page).getByRole('button', { name: add('filesTo', { folder: around }), exact: true }).click()
    await (await chooser).setFiles([join(scratch, 'empty.csv')])
    await expect(row(page, 'empty.csv')).toHaveCount(2, { timeout: 30_000 })
    expect(inRunner(workspace.id, `ls '${folder}/../empty.csv' && ls -A '${folder}/../.nexgile'`)).toMatch(/empty\.csv\nsteering$/)
  })

  test('a large one is paused, loses its line, and goes on after the page was closed; another tab shows it; only what is missing goes again', async ({ page, context, browserName, org, fakeGithub, fakeModel, consoleGuard }, testInfo) => {
    consoleGuard.allow(/ERR_INTERNET_DISCONNECTED|ERR_FAILED|WebSocket connection|Failed to load resource/)
    const { workspace, folder } = await begin(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard })
    const large = made('film.bin', 160 * MiB)
    const gate = await gateParts(context)
    gate.let(4)
    const sent = partsOf(page)
    await addTo(page, 'media', [large.path])
    await expect.poll(() => arrived(page, 'film.bin'), { timeout: 60_000 }).toBe(4)
    await expect(page.getByTestId('file-upload-limits')).toContainText(add('closeAnyTime'))
    await expectNoSeriousViolations(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectNoSeriousViolations(page)
    await page.emulateMedia({ colorScheme: 'light' })
    await page.screenshot({ path: testInfo.outputPath('sending.png') })

    await press(page, 'pause', 'film.bin')
    await expect(card(page, 'film.bin')).toContainText(add('paused'))
    const held = sent.length
    gate.let(100)
    // Whatever might still go would have gone by the time that a whole other file is there
    const other = made('meanwhile.bin', 12 * MiB)
    await addTo(page, 'media', [other.path])
    await expect(row(page, 'meanwhile.bin')).toBeVisible({ timeout: 60_000 })
    expect(sent.length - held, 'only the other file went').toBe(2)
    await expect(card(page, 'film.bin')).toContainText(add('paused'))
    expect(await arrived(page, 'film.bin')).toBe(4)
    gate.let(3)
    await press(page, 'goOn', 'film.bin')
    await expect.poll(() => arrived(page, 'film.bin')).toBe(7)

    // The line breaks: it says so, comes back by itself, and names what went a second time
    await gate.offline(true)
    gate.let(100)
    await expect(card(page, 'film.bin')).toContainText(add('lineGone'), { timeout: 30_000 })
    gate.let(3)
    await gate.offline(false)
    await expect(card(page, 'film.bin')).toContainText(/The line was gone for \d+ seconds?\./, { timeout: 60_000 })
    await expect.poll(() => arrived(page, 'film.bin'), { timeout: 60_000 }).toBe(10)

    // Closed half way. The next page goes on by itself, with a second tab beside it
    await page.goto('about:blank')
    const before = sent.length
    gate.let(100)
    const [second] = await Promise.all([context.newPage(), page.goto(`/o/${org.slug}/agents/w/${workspace.id}`)])
    const sentThere = partsOf(second!)
    await openExplorer(page)
    await expect(card(page, 'film.bin')).toBeVisible({ timeout: 60_000 })
    await second!.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
    await openExplorer(second!)
    // A new page shows the folder closed
    for (const shown of [page, second!]) await row(shown, 'media').click()
    if (browserName === 'webkit') {
      // Playwright's WebKit refuses to keep a file in the database of a page: the page says that it has none, and goes on with the same file where it was
      await expect(card(page, 'film.bin')).toContainText(add('needsFile'), { timeout: 60_000 })
      const chooser = page.waitForEvent('filechooser')
      await press(page, 'choose', 'film.bin')
      await (await chooser).setFiles(large.path)
    }
    await expect(row(page, 'film.bin')).toBeVisible({ timeout: 120_000 })
    await expect(row(second!, 'film.bin')).toBeVisible({ timeout: 60_000 })
    expect(shaIn(workspace.id, `${folder}/film.bin`)).toBe(large.sha256)
    const later = [...sent.slice(before), ...sentThere]
    expect(new Set(later).size, 'no part goes twice, whichever tab sends').toBe(later.length)
    expect(later.length).toBe(20 - 10)
    expect(inRunner(workspace.id, `ls '${folder}'`).split('\n').sort()).toEqual(['film.bin', 'meanwhile.bin', 'notes.txt'])
    expect(leftovers(workspace.id)).toBe('')
    // Neither the file nor how far it was stays in the browser
    await expect.poll(() => page.evaluate(async () => {
      const opening = indexedDB.open('nexgile-uploads')
      await new Promise((done) => { opening.onsuccess = done })
      const counts = ['uploads', 'files'].map((name) => new Promise<number>((done) => {
        const count = opening.result.transaction(name).objectStore(name).count()
        count.onsuccess = () => done(count.result)
      }))
      return Promise.all(counts)
    })).toEqual([0, 0])
  })

  test("the organisation's limit is chosen in the settings and said before the first byte; two who change it at once; taken off the list, nothing of a file stays", async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    consoleGuard.allow(/status of 409/)
    const { workspace, folder } = await begin(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard })
    const settings = await page.context().newPage()
    await settings.goto(`/o/${org.slug}/settings/workspaces`)
    const panel = settings.getByRole('region', { name: en('web.settings.workspaces.fileLimit.title') })
    const limit = panel.getByLabel(en('web.settings.workspaces.fileLimit.label'))
    await limit.selectOption({ label: '25 MB' })
    // Somebody else was faster
    await asOwner(org, (c) => c.call('orgs.fileLimit.set', { params: { orgId: org.id }, body: { mb: 50, was: null } }))
    await panel.getByRole('button', { name: en('web.settings.workspaces.fileLimit.save') }).click()
    await expect(panel).toContainText(en('web.settings.workspaces.fileLimit.changedElsewhere'))
    await expect(limit).toHaveValue('50')
    await limit.selectOption({ label: '25 MB' })
    await panel.getByRole('button', { name: en('web.settings.workspaces.fileLimit.save') }).click()
    await expect(panel).toContainText(en('web.settings.workspaces.fileLimit.saved'))
    await expectNoSeriousViolations(settings, { include: '[aria-labelledby="settings-workspaces-file-limit"]' })
    await settings.close()

    const sent = partsOf(page)
    const over = made('over.bin', 25 * MiB + 1)
    const exact = made('exact.bin', 25 * MiB)
    await addTo(page, 'media', [over.path, exact.path])
    await expect(card(page, 'over.bin').getByRole('alert')).toHaveText(en('web.files.upload.tooLargeForOrg', { name: 'over.bin', limit: '25 MB' }))
    await expect(card(page, 'over.bin').getByRole('button')).toHaveCount(1)
    await expect(row(page, 'exact.bin')).toBeVisible({ timeout: 90_000 })
    expect(shaIn(workspace.id, `${folder}/exact.bin`)).toBe(exact.sha256)
    expect(sent.length).toBe(4)
    await press(page, 'remove', 'over.bin')
    await expect(card(page, 'over.bin')).toHaveCount(0)

    // Taken off half way
    await page.route(PART, async (route) => {
      await new Promise((done) => setTimeout(done, 500))
      await route.continue().catch(() => {})
    })
    const gone = made('gone.bin', 24 * MiB)
    const cancelled = page.waitForResponse((response) => /\/file-transfers\/[^/]+\/cancel$/.test(new URL(response.url()).pathname))
    await addTo(page, 'media', [gone.path])
    await expect(card(page, 'gone.bin')).toHaveAttribute('data-step', 'sending')
    await press(page, 'remove', 'gone.bin')
    expect((await cancelled).status()).toBe(200)
    await expect(card(page, 'gone.bin')).toHaveCount(0)
    expect(inRunner(workspace.id, `ls '${folder}'`).split('\n').sort()).toEqual(['exact.bin', 'notes.txt'])
    expect(leftovers(workspace.id)).toBe('')
  })
})
