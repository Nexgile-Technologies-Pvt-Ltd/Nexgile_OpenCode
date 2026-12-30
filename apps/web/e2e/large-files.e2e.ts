/**
 * WEB-14 (#400): files over one WebSocket message travel through object storage, on the local stack's S3-compatible
 * server and a runner container, from a cloud workspace page (WEB-05).
 *
 * 1. Library uploads: a 90 MB file shows each phase (checking, uploading, adding) and lands in the runner with the
 *    same SHA-256; its transfer is `claimed` and its object is gone. Cancel at about half of the upload leaves no file
 *    under `.nexgile/uploads/`, a `failed` transfer and no `ready` object. A 200 MB file lands the same way, and a
 *    481 MB pick is refused with the Library's words before any request.
 * 2. (Chromium) The notice held in each phase (the CPU slowed for checking, the PUT held for uploading, the runner's
 *    `file:importTransfer` held for adding): axe at 1280 and 390 px, and a screenshot of each.
 * 3. Failures the person sees: a fifth upload in flight (four held by the platform API) shows the wait the platform
 *    gave; storage not available (the create answered 503 by `page.route`) shows Retry and the request id; a PUT
 *    refused with 403 starts again with a new create once, then says it failed. The web app cancels each given-up
 *    transfer, so none holds a place and nothing is left under `.nexgile/uploads/`. axe on each notice at 1280 and
 *    390 px.
 * 4. (Chromium) Downloading a 300 MB file the chat's agent made saves a file with the runner file's SHA-256 while the
 *    page's JavaScript heap grows by less than 50 MB (`Performance.getMetrics`); a 40 MB PDF in the chat's folder opens
 *    in the in-app preview.
 * 5. `@nightly`, with a real model: a CSV of 1.2 million rows added to the Library (over the message limit, so through
 *    storage) is read by the agent in a chat, and the sorted copy it writes downloads from storage (its Session Files
 *    menu, Show path, then Download: a click opens a text file in the editor) with the runner file's SHA-256 and the
 *    expected rows. (The composer's own attachments keep the desktop's limit, WEB-09, and are refused above it.)
 *
 * The runner's files are read with `docker exec` on the workspace's container (label `nexgile.workspace`), so every
 * test needs runner containers (`NEEDS_RUNNER_CONTAINERS`). Large files are made in a temporary folder and deleted.
 */
import type { CDPSession, Locator, Page } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { createHash, randomFillSync } from 'node:crypto'
import { closeSync, createReadStream, mkdtempSync, openSync, rmSync, statSync, truncateSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { holds } from './support/waits.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const MB = 1_000_000
const MiB = 1024 * 1024
const RPC = /\/api\/v1\/orgs\/[^/]+\/workspaces\/[^/]+\/rpc(\?|$)/
/** The object store's signed URLs: the browser's PUT of an upload, its GET of a download or a preview. */
const toStorage = (url: URL) => url.origin === new URL(stack.objectStorage).origin

// ---- files on this machine ------------------------------------------------------------------------------------------

let scratch = ''
test.beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'web14-e2e-'))
})
test.afterAll(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true })
})

/** A file of `bytes` random bytes in the scratch folder, with its SHA-256. */
function randomFile(name: string, bytes: number): { path: string; sha256: string } {
  const path = join(scratch, name)
  const hash = createHash('sha256')
  const fd = openSync(path, 'w')
  const chunk = Buffer.alloc(8 * MiB)
  try {
    for (let done = 0; done < bytes; ) {
      const n = Math.min(chunk.byteLength, bytes - done)
      randomFillSync(chunk, 0, n)
      writeSync(fd, chunk, 0, n)
      hash.update(chunk.subarray(0, n))
      done += n
    }
  } finally {
    closeSync(fd)
  }
  return { path, sha256: hash.digest('hex') }
}

async function sha256OfFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

// ---- the runner's side ----------------------------------------------------------------------------------------------

function containerOf(workspaceId: string): string {
  const r = spawnSync('docker', ['ps', '-q', '--filter', `label=nexgile.workspace=${workspaceId}`], { encoding: 'utf8' })
  const id = r.stdout.trim().split('\n')[0]
  if (!id) throw new Error(`no runner container for workspace ${workspaceId}`)
  return id
}

/** A shell script in the workspace's runner container, as the runner's user; its output. */
function inRunner(workspaceId: string, script: string, input?: Buffer): string {
  const r = spawnSync('docker', ['exec', ...(input ? ['-i'] : []), containerOf(workspaceId), 'sh', '-c', script], { input, encoding: 'utf8', maxBuffer: 16 * MiB, timeout: 120_000 })
  if (r.status !== 0) throw new Error(`docker exec answered ${r.status}: ${r.stderr.slice(0, 300)}`)
  return r.stdout.trim()
}

/** The large files this file makes in a runner, wherever they land (uploads, the Library's copies, a chat's folder). */
const LARGE_NAMES = ['dataset-*mb.bin', 'phases-60mb.bin', 'build-300mb.bin', 'manual-40mb.pdf', 'orders.csv', 'orders-sorted.csv']

/** The workspaces this test made, whose large files go before the workspace does. */
let made: string[] = []

/** `createReadyWorkspace`, remembering the workspace for the clean-up. */
async function readyWorkspace(...args: Parameters<typeof createReadyWorkspace>): ReturnType<typeof createReadyWorkspace> {
  const ready = await createReadyWorkspace(...args)
  made.push(ready.workspace.id)
  return ready
}

/**
 * Leaves the page and deletes the test's workspaces. A deleted workspace keeps its volume for the retention time,
 * so the large files this file makes (about 1 GB a browser) are removed from the runner first.
 */
async function cleanUp(page: Page, org: TestOrg): Promise<void> {
  // Nothing made (a test skipped in its body): the page is left alone, as a load cut off by a navigation is logged too
  if (made.length === 0) return deleteWorkspaces(org)
  // The page goes first: a workspace deleted under it ends its connection, which the page logs
  await page.goto('about:blank').catch(() => {})
  for (const id of made.splice(0)) {
    try {
      inRunner(id, `find /data \\( -path "*/.nexgile/uploads" ${LARGE_NAMES.map(n => `-o -name "${n}"`).join(' ')} \\) -prune -exec rm -rf {} + 2>/dev/null; true`)
    } catch {
      // The runner already stopped: its volume goes with the workspace's retention
    }
  }
  await deleteWorkspaces(org)
}

/** Every file under a `.nexgile/uploads/` folder of the runner's volume: `<sha256>  <path>`, sorted. */
function runnerUploads(workspaceId: string): string[] {
  const out = inRunner(workspaceId, 'find /data -path "*/.nexgile/uploads/*" -type f -exec sha256sum {} + 2>/dev/null | sort || true')
  return out ? out.split('\n') : []
}

/** Every copy of a file of this name that the workspace keeps, wherever it is, as `sha256  path` lines. */
function runnerCopies(workspaceId: string, name: string): string[] {
  const out = inRunner(workspaceId, `find /data -name '${name}' -type f -exec sha256sum {} + 2>/dev/null | sort || true`)
  return out ? out.split('\n') : []
}

// ---- the page -------------------------------------------------------------------------------------------------------

const toasts = (page: Page) => page.locator('[data-sonner-toast]')
const toastOf = (page: Page, text: string | RegExp) => toasts(page).filter({ hasText: text })

async function openLibrary(page: Page): Promise<{ panel: Locator; addFiles: Locator }> {
  const button = page.getByTestId('project-library-button')
  await expect(button).toBeVisible({ timeout: 30_000 })
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  const panel = page.getByTestId('library-panel')
  return { panel, addFiles: panel.getByRole('button', { name: /^Add files/ }) }
}

/** Picks `paths` in the chooser that clicking `trigger` opens. */
async function pick(page: Page, trigger: Locator, paths: string[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser')
  await trigger.click()
  await (await chooser).setFiles(paths)
}

interface CreateSeen {
  status: number
  transferId?: string
  objectId?: string
}

/** The answers to the page's `POST …/file-transfers` (creates), and its cancels, from now on. */
function recordTransfers(page: Page): { creates: CreateSeen[]; cancels: string[]; puts: number } {
  const seen = { creates: [] as CreateSeen[], cancels: [] as string[], puts: 0 }
  page.on('request', (request) => {
    if (request.method() === 'PUT' && toStorage(new URL(request.url()))) seen.puts++
  })
  page.on('response', async (response) => {
    const req = response.request()
    const path = new URL(response.url()).pathname
    if (req.method() !== 'POST') return
    if (/\/file-transfers$/.test(path)) {
      const body = (await response.json().catch(() => null)) as { transfer?: { id?: string }; objectId?: string } | null
      seen.creates.push({ status: response.status(), transferId: body?.transfer?.id, objectId: body?.objectId })
    } else if (/\/file-transfers\/[^/]+\/cancel$/.test(path)) {
      seen.cancels.push(path.split('/').at(-2)!)
    }
  })
  return seen
}

async function transferState(org: TestOrg, workspaceId: string, transferId: string): Promise<string> {
  return asOwner(org, async c => (await c.call('fileTransfers.get', { params: { orgId: org.id, workspaceId, transferId } })).state)
}

/** The object's state, or `gone` once the platform no longer has it. */
async function objectState(org: TestOrg, objectId: string): Promise<string> {
  return asOwner(org, async c => {
    try {
      return (await c.call('objects.get', { params: { orgId: org.id, objectId } })).state
    } catch (error) {
      if ((error as { status?: number }).status === 404) return 'gone'
      throw error
    }
  })
}

/** A new chat of the project, with Bypass permissions where the app offers it; its folder in the runner. */
async function newChat(page: Page, workspaceId: string): Promise<string> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  const permissions = page.getByRole('button', { name: /^Permissions:/ })
  if (await permissions.isVisible().catch(() => false)) {
    await permissions.click()
    await page.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  }
  let sessionId = ''
  await expect.poll(() => (sessionId = /session\/([\w.-]+)/.exec(decodeURIComponent(page.url()))?.[1] ?? ''), { message: 'the chat\'s address names its session' }).not.toBe('')
  // Session Files lists the chat's own folder, which is not always its working directory
  let folder = ''
  await expect.poll(() => (folder = inRunner(workspaceId, `find /data -type d -name '${sessionId}' 2>/dev/null | head -1`)), { timeout: 30_000 }).not.toBe('')
  return folder
}

/**
 * Sends `text` in the open chat, says Yes to any tool approval, and waits until `done`: a turn showing that text (never
 * a word of the prompt, which the transcript shows too), or a check of its own.
 */
async function sendAndWait(page: Page, text: string, done: string | (() => Promise<boolean>), timeout: number): Promise<void> {
  await page.locator('[contenteditable="true"]').first().click()
  await page.keyboard.type(text)
  await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
  const yes = page.getByRole('button', { name: 'Yes', exact: true })
  await expect(async () => {
    if (await yes.isVisible()) await yes.click()
    if (typeof done === 'string') await expect(page.locator('p:not([contenteditable="true"] p)', { hasText: done }).first()).toBeVisible({ timeout: 2_000 })
    else expect(await done(), 'the agent\'s work is done').toBe(true)
  }).toPass({ timeout, intervals: [2_000] })
}

/** Clicks a file in the chat's Session Files card (opened again when it closed on its own). */
async function clickSessionFile(page: Page, name: string): Promise<void> {
  const card = page.locator('[role="dialog"][data-state="open"]').filter({ hasText: 'Session Files' })
  await expect(async () => {
    if (!(await card.isVisible())) await page.getByRole('button', { name: 'Session info' }).click()
    await card.getByRole('button', { name, exact: true }).click({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
}

/**
 * Downloads a Session File the way the web offers it for any file: its menu's "Show path", then the notice's Download. (A
 * click on a text file opens the editor, which says when a file is too large to open there.)
 */
async function downloadSessionFile(page: Page, name: string): Promise<void> {
  const card = page.locator('[role="dialog"][data-state="open"]').filter({ hasText: 'Session Files' })
  const notice = toastOf(page, en('web.files.showInFolder'))
  await expect(async () => {
    if (!(await card.isVisible())) await page.getByRole('button', { name: 'Session info' }).click()
    await card.getByRole('button', { name, exact: true }).click({ button: 'right', timeout: 5_000 })
    await page.getByRole('menuitem', { name: 'Show path', exact: true }).click({ timeout: 5_000 })
    await expect(notice).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  // The path is what the notice is for (#1123)
  await expectNoticesWhole(page)
  await notice.getByRole('button', { name: en('web.files.download'), exact: true }).click()
}

/** A SHA-256 comparison, in the report and the run's output (the issue's closing comment pastes them). */
function noteSha256(file: string, from: string, to: string, fromHash: string, toHash: string): void {
  const description = `${file}: ${from} ${fromHash}, ${to} ${toHash}${fromHash === toHash ? ' (same)' : ' (DIFFERENT)'}`
  test.info().annotations.push({ type: 'sha256', description })
  console.log(`[web-14] sha256 ${description}`)
}

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

/**
 * axe on the notices at 390 and at 1280 px (back to 1280 after), with a screenshot of each. Only the notices: with the
 * Library open at 390 px the project chat's scrolling list has no keyboard access (`scrollable-region-focusable`), a
 * finding of the workspace page's own, reported on WEB-05 (#473).
 */
async function axeAtBothWidths(page: Page, what: string): Promise<void> {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    // A notice whose text just changed is redrawn with a short fade that axe can read halfway (contrast 1.8 for a
    // moment): the scan is read again until it is clean, so only a lasting violation fails
    await expect(async () => {
      await expectNoSeriousViolations(page, { include: '[data-sonner-toaster]' })
      await expectNoticesWhole(page)
    }).toPass({ timeout: 10_000, intervals: [500, 1_000] })
    await shot(page, `${what}-${width}`)
  }
}

/**
 * The web host's notices show all their words: no title or description is cut off (an upload's wait and a storage
 * failure's reference were, at 356 px). The app's own toasts, such as the Library's refusal, keep one line.
 */
async function expectNoticesWhole(page: Page): Promise<void> {
  const cut = await page.locator('[data-sonner-toast].web-host-notice').evaluateAll(notices => notices.flatMap(notice =>
    [...notice.querySelectorAll('[data-title], [data-description]')]
      .filter(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
      .map(el => el.textContent ?? '')))
  expect(cut, 'notice text cut off').toEqual([])
}

/** Every text the notices showed from now on, in order (a phase can pass between two reads of the test). */
async function recordNoticeTexts(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const w = window as unknown as { __noticeTexts: string[] }
    w.__noticeTexts = []
    const seen = new Set<string>()
    const read = () => document.querySelectorAll('[data-sonner-toast]').forEach((toast) => {
      const text = toast.textContent ?? ''
      if (!seen.has(text)) {
        seen.add(text)
        w.__noticeTexts.push(text)
      }
    })
    new MutationObserver(read).observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  return () => page.evaluate(() => (window as unknown as { __noticeTexts: string[] }).__noticeTexts)
}

// ---- the tests ------------------------------------------------------------------------------------------------------

test.describe('large files through object storage (WEB-14)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await cleanUp(page, org)
  })

  test('Library: a 90 MB file shows each phase and lands with its SHA-256; Cancel half way leaves nothing; 200 MB lands; 481 MB is refused', async ({ page, org, fakeGithub, fakeModel, browserName }) => {
    test.setTimeout(600_000)
    const { workspace } = await readyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const transfers = recordTransfers(page)
    const { panel, addFiles } = await openLibrary(page)

    // 90 MB: each phase in the notice, then the Library lists it and the runner's copy has the same SHA-256
    const f90 = randomFile('dataset-90mb.bin', 90 * MB)
    const noticeTexts = await recordNoticeTexts(page)
    await pick(page, addFiles, [f90.path])
    await expect(panel.getByText('dataset-90mb.bin', { exact: true })).toBeVisible({ timeout: 180_000 })
    const texts = (await noticeTexts()).filter(t => t.includes('dataset-90mb.bin'))
    expect(texts.some(t => /Checking the file… \d+%/.test(t)), `checking shown: ${texts.join(' | ')}`).toBe(true)
    expect(texts.some(t => /Uploading… \d+%/.test(t)), 'uploading shown').toBe(true)
    expect(texts.some(t => t.includes(en('web.files.upload.importing'))), 'adding shown').toBe(true)
    const percents = texts.map(t => Number(/Uploading… (\d+)%/.exec(t)?.[1] ?? NaN)).filter(n => !Number.isNaN(n))
    expect(percents, 'the upload percentage only goes up').toEqual([...percents].sort((a, b) => a - b))
    // The Library's copy is the only one: the upload it was made from is gone again
    const landed = runnerCopies(workspace.id, 'dataset-90mb.bin')
    expect(landed, 'one copy in the workspace').toHaveLength(1)
    expect(landed[0], 'it is the Library\'s').not.toContain('/.nexgile/uploads/')
    noteSha256('dataset-90mb.bin', 'picked', 'runner', f90.sha256, landed[0]!.split(/\s+/)[0]!)
    expect(landed[0]!.split(/\s+/)[0], 'the runner\'s copy has the source\'s SHA-256').toBe(f90.sha256)
    const first = transfers.creates.find(c => c.transferId)!
    expect(first, 'the upload was created').toBeTruthy()
    await expect.poll(() => transferState(org, workspace.id, first.transferId!), { timeout: 30_000 }).toBe('claimed')
    await expect.poll(() => objectState(org, first.objectId!), { timeout: 60_000 }).toMatch(/^(deleting|deleted|gone)$/)

    // Cancel half way through the upload: the PUT is held until the notice says Uploading, then Cancel
    const before = runnerUploads(workspace.id)
    const fCancel = randomFile('cancel-me-90mb.bin', 90 * MB)
    let release: () => void = () => {}
    const held = new Promise<void>(r => (release = r))
    let cdp: CDPSession | null = null
    if (browserName === 'chromium') {
      // Chromium: the upload really runs, throttled to about 20 MB/s, and Cancel goes at 40 to 70%
      cdp = await page.context().newCDPSession(page)
      await cdp.send('Network.enable')
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 20 * MB })
    } else {
      // Firefox and WebKit have no upload throttle: the PUT waits here, so Cancel goes while it is in flight
      await page.route(toStorage, async (route) => {
        if (route.request().method() !== 'PUT') return route.continue()
        await held
        await route.abort().catch(() => {})
      })
    }
    const createsBefore = transfers.creates.length
    await pick(page, addFiles, [fCancel.path])
    const cancelNotice = toastOf(page, 'cancel-me-90mb.bin')
    if (browserName === 'chromium') {
      await expect(async () => {
        const text = (await cancelNotice.textContent()) ?? ''
        const percent = Number(/Uploading… (\d+)%/.exec(text)?.[1] ?? -1)
        expect(percent, `the notice said: ${text}`).toBeGreaterThanOrEqual(40)
        expect(percent).toBeLessThanOrEqual(70)
      }).toPass({ timeout: 60_000, intervals: [50] })
    } else {
      await expect(cancelNotice.filter({ hasText: /Uploading… \d+%/ })).toBeVisible({ timeout: 60_000 })
    }
    // A notice about something else can come on top meanwhile, such as "A new member joined". Under the pointer the stack lies open, for a person too
    if (cdp) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 5 * MB })
    await expect(async () => {
      await cancelNotice.hover({ force: true, timeout: 1_000 })
      await cancelNotice.getByRole('button', { name: en('web.files.upload.cancel') }).click({ timeout: 1_000 })
    }).toPass({ timeout: 10_000 })
    await expect(toastOf(page, en('web.files.upload.cancelled', { name: 'cancel-me-90mb.bin' }))).toBeVisible({ timeout: 30_000 })
    release()
    if (cdp) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    else await page.unrouteAll({ behavior: 'ignoreErrors' })
    const cancelled = transfers.creates.slice(createsBefore).find(c => c.transferId)!
    expect(cancelled, 'the cancelled upload was created').toBeTruthy()
    await expect.poll(() => transfers.cancels.includes(cancelled.transferId!), { timeout: 15_000 }).toBe(true)
    expect(await transferState(org, workspace.id, cancelled.transferId!)).toBe('failed')
    await expect.poll(() => objectState(org, cancelled.objectId!), { timeout: 30_000 }).toMatch(/^(deleting|deleted|gone)$/)
    expect(runnerUploads(workspace.id), 'nothing new under .nexgile/uploads/').toEqual(before)
    await expect(panel.getByText('cancel-me-90mb.bin', { exact: true })).toHaveCount(0)

    // 200 MB lands the same way
    const f200 = randomFile('dataset-200mb.bin', 200 * MB)
    await pick(page, addFiles, [f200.path])
    await expect(panel.getByText('dataset-200mb.bin', { exact: true })).toBeVisible({ timeout: 240_000 })
    const landed200 = runnerCopies(workspace.id, 'dataset-200mb.bin')
    noteSha256('dataset-200mb.bin', 'picked', 'runner', f200.sha256, landed200[0]?.split(/\s+/)[0] ?? 'none')
    expect(landed200.map(line => line.split(/\s+/)[0])).toEqual([f200.sha256])

    // 481 MB: the Library's own words, and no create, no PUT
    const big = join(scratch, 'too-big-481mb.bin')
    writeFileSync(big, '')
    truncateSync(big, 481 * MiB)
    expect(statSync(big).size).toBe(481 * MiB)
    const createsThen = transfers.creates.length
    const putsThen = transfers.puts
    await pick(page, addFiles, [big])
    await expect(toastOf(page, 'too-big-481mb.bin is larger than 480 MB, the most one file can be.')).toBeVisible()
    await holds(() => transfers.creates.length, createsThen, 1_000, 'the creates after the refused pick')
    expect(transfers.puts, 'no PUT for the refused pick').toBe(putsThen)
    await axeAtBothWidths(page, 'library-too-big')
  })

  test('the upload notice held in each phase: axe at 1280 and 390 px', async ({ page, org, fakeGithub, fakeModel, browserName }) => {
    test.skip(browserName !== 'chromium', 'checking is slowed through Chromium\'s DevTools protocol (CPU throttling)')
    test.setTimeout(420_000)
    // The runner's import waits here while `importHold` is set: the notice stays on "Adding it to the workspace…"
    let importHold: Promise<void> | null = null
    await page.routeWebSocket(RPC, (ws) => {
      const server = ws.connectToServer()
      ws.onMessage(async (message) => {
        if (importHold && typeof message === 'string' && message.includes('"file:importTransfer"')) await importHold
        server.send(message)
      })
      server.onMessage(message => ws.send(message))
    })
    const { workspace } = await readyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const { panel, addFiles } = await openLibrary(page)
    const file = randomFile('phases-60mb.bin', 60 * MB)
    const notice = toastOf(page, 'phases-60mb.bin')
    const cdp = await page.context().newCDPSession(page)

    let releasePut: () => void = () => {}
    const putHeld = new Promise<void>(r => (releasePut = r))
    await page.route(toStorage, async (route) => {
      if (route.request().method() === 'PUT') await putHeld
      await route.continue()
    })
    let releaseImport: () => void = () => {}
    importHold = new Promise<void>(r => (releaseImport = r))

    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 40 })
    await pick(page, addFiles, [file.path])
    const checking = await notice.filter({ hasText: /Checking the file… \d+%/ }).waitFor({ timeout: 30_000 }).then(() => true, () => false)
    if (checking) {
      await shot(page, 'upload-checking-1280')
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
      // axe needs the CPU: the checking text may move on while it runs, the notice is the same element
      await axeAtBothWidths(page, 'upload-checking')
    }
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    test.info().annotations.push({ type: 'checking', description: checking ? 'held with the CPU slowed 40 times' : 'passed before the first read' })

    await expect(notice.filter({ hasText: /Uploading… \d+%/ })).toBeVisible({ timeout: 60_000 })
    await expect(notice.getByRole('button', { name: en('web.files.upload.cancel') })).toBeVisible()
    await axeAtBothWidths(page, 'upload-uploading')
    releasePut()

    await expect(notice.filter({ hasText: en('web.files.upload.importing') })).toBeVisible({ timeout: 60_000 })
    await axeAtBothWidths(page, 'upload-importing')
    releaseImport()
    importHold = null
    await expect(panel.getByText('phases-60mb.bin', { exact: true })).toBeVisible({ timeout: 120_000 })
    expect(runnerCopies(workspace.id, 'phases-60mb.bin').map(line => line.split(/\s+/)[0])).toEqual([file.sha256])
  })

  test('failures: busy with the wait, storage not available with Retry and the reference, a refused PUT tried once more; none holds a place', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    test.setTimeout(420_000)
    // The browser reports the answers the test makes (429, 503, 403) as resource errors of its own
    consoleGuard.allow(/Failed to load resource: the server responded with a status of (429|503|403)/)
    const { workspace } = await readyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const transfers = recordTransfers(page)
    const { addFiles } = await openLibrary(page)
    const before = runnerUploads(workspace.id)
    const file = randomFile('notice-check-20mb.bin', 20 * MB)
    const name = 'notice-check-20mb.bin'

    // Busy: four uploads of this person already in flight (made through the platform, never sent)
    const held = await asOwner(org, async c => {
      const ids: string[] = []
      for (let i = 0; i < 4; i++) {
        const made = await c.call('fileTransfers.create', { params: { orgId: org.id, workspaceId: workspace.id }, body: { fileName: `held-${i}.bin`, contentType: 'application/octet-stream', sizeBytes: 1000, sha256: 'a'.repeat(64) } }, { idempotencyKey: crypto.randomUUID() })
        ids.push(made.transfer.id)
      }
      return ids
    })
    await pick(page, addFiles, [file.path])
    const busy = toastOf(page, /^Too many uploads at once\. Try notice-check-20mb\.bin again in \d+ seconds?\./)
    await expect(busy).toBeVisible({ timeout: 30_000 })
    await expect(busy.getByRole('button', { name: en('web.files.retry') })).toBeVisible()
    await axeAtBothWidths(page, 'upload-busy')
    // The four given up through the platform free their places at once
    await asOwner(org, async c => {
      for (const transferId of held) expect((await c.call('fileTransfers.cancel', { params: { orgId: org.id, workspaceId: workspace.id, transferId } })).state).toBe('failed')
    })
    // Closing the notice leaves the file out
    await busy.getByRole('button', { name: 'Close toast' }).click()
    await expect(busy).toHaveCount(0)

    // Storage not available: the create answers 503 with a request id
    await page.route(/\/file-transfers$/, route => route.request().method() === 'POST'
      ? route.fulfill({ status: 503, contentType: 'application/json', headers: { 'x-request-id': 'req_e2e_storage_down' }, body: JSON.stringify({ error: { code: 'unavailable', message: 'Object storage is not available.', requestId: 'req_e2e_storage_down' } }) })
      : route.continue())
    await pick(page, addFiles, [file.path])
    const down = toastOf(page, en('web.files.upload.storageUnavailable', { name }))
    await expect(down).toBeVisible({ timeout: 60_000 })
    await expect(down).toContainText(en('web.files.upload.reference', { id: 'req_e2e_storage_down' }))
    await expect(down.getByRole('button', { name: en('web.files.retry') })).toBeVisible()
    await axeAtBothWidths(page, 'upload-storage-unavailable')
    await page.unroute(/\/file-transfers$/)

    // A PUT refused with 403 (an expired link): one new create, then the failure
    await page.route(toStorage, route => route.request().method() === 'PUT' ? route.fulfill({ status: 403, body: '' }) : route.continue())
    const createsThen = transfers.creates.length
    // Retry on the storage notice uploads the file again (a new create, a new key)
    await down.getByRole('button', { name: en('web.files.retry') }).click()
    const failed = toastOf(page, en('web.files.upload.failed', { name }))
    await expect(failed).toBeVisible({ timeout: 60_000 })
    await axeAtBothWidths(page, 'upload-failed')
    await page.unroute(toStorage)
    const made = transfers.creates.slice(createsThen).filter(c => c.transferId)
    expect(made, 'the refused PUT started again with a new create, once').toHaveLength(2)
    expect(new Set(made.map(c => c.transferId)).size).toBe(2)
    // Both given-up transfers were cancelled, so none holds a place: four new ones go through
    await expect.poll(() => made.every(c => transfers.cancels.includes(c.transferId!)), { timeout: 15_000 }).toBe(true)
    for (const c of made) expect(await transferState(org, workspace.id, c.transferId!)).toBe('failed')
    await asOwner(org, async c => {
      for (let i = 0; i < 4; i++) {
        const made = await c.call('fileTransfers.create', { params: { orgId: org.id, workspaceId: workspace.id }, body: { fileName: `after-${i}.bin`, contentType: 'application/octet-stream', sizeBytes: 1000, sha256: 'b'.repeat(64) } }, { idempotencyKey: crypto.randomUUID() })
        await c.call('fileTransfers.cancel', { params: { orgId: org.id, workspaceId: workspace.id, transferId: made.transfer.id } })
      }
    })
    expect(runnerUploads(workspace.id), 'no failure left a file under .nexgile/uploads/').toEqual(before)
  })

  test('the agent\'s 300 MB file downloads with its SHA-256 and a small heap; a 40 MB PDF opens in the preview', async ({ page, org, fakeGithub, scriptedModel, browserName }) => {
    test.skip(browserName !== 'chromium', 'the heap is read through Chromium\'s DevTools protocol (Performance.getMetrics)')
    test.setTimeout(600_000)
    let folder = ''
    const model = await scriptedModel((body: unknown): FakeTurn | undefined => {
      if (!lastUserText(body).includes('WEB14_FILES')) return undefined
      const shell = offeredToolName(body, /(^|_)bash$/i)
      if (!shell || !folder) return { content: 'No shell or folder.' }
      const steps = [{ name: shell, arguments: { command: `head -c ${300 * MB} /dev/urandom > "${folder}/build-300mb.bin" && ls -l "${folder}"` } }]
      const step = toolResultTexts(body).length
      return step < steps.length ? { toolCalls: [steps[step]!] } : { content: 'The WEB14 files are ready.' }
    })
    const { workspace } = await readyWorkspace(page, org, { fakeGithub, model })
    folder = await newChat(page, workspace.id)
    await sendAndWait(page, 'WEB14_FILES make the files', 'The WEB14 files are ready.', 180_000)
    const expected = inRunner(workspace.id, `sha256sum "${folder}/build-300mb.bin" | cut -d' ' -f1`)
    expect(expected, 'the agent wrote build-300mb.bin in the chat\'s folder').toMatch(/^[0-9a-f]{64}$/)
    // The PDF is put in the chat's folder by the test, as a file the agent kept there
    inRunner(workspace.id, `cat > "${folder}/manual-40mb.pdf"`, makePdf('WEB14 manual', 40 * MB))

    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const heap = async () => {
      await cdp.send('HeapProfiler.collectGarbage').catch(() => {})
      const { metrics } = await cdp.send('Performance.getMetrics')
      return metrics.find(m => m.name === 'JSHeapUsedSize')!.value
    }
    const heapBefore = await heap()
    const download = page.waitForEvent('download', { timeout: 240_000 })
    await clickSessionFile(page, 'build-300mb.bin')
    // A file the app cannot show downloads at once; one it could show says it is too large, with Download
    const tooLarge = page.getByTestId('file-too-large-download')
    const preparing = toastOf(page, en('web.files.download.preparing'))
    await expect(preparing.or(tooLarge)).toBeVisible({ timeout: 30_000 })
    if (await tooLarge.isVisible()) await tooLarge.click()
    await expect(preparing).toBeVisible({ timeout: 30_000 })
    await shot(page, 'download-preparing')
    const saved = await download
    const path = join(scratch, 'saved-300mb.bin')
    await saved.saveAs(path)
    const heapAfter = await heap()
    expect(saved.suggestedFilename()).toBe('build-300mb.bin')
    expect(statSync(path).size).toBe(300 * MB)
    const savedSha = await sha256OfFile(path)
    noteSha256('build-300mb.bin', 'runner', 'saved', expected, savedSha)
    expect(savedSha, 'the saved file has the runner file\'s SHA-256').toBe(expected)
    const grewMb = (heapAfter - heapBefore) / MB
    const heapNote = `JSHeapUsedSize ${Math.round(heapBefore / MB)} MB → ${Math.round(heapAfter / MB)} MB (${grewMb.toFixed(1)} MB)`
    test.info().annotations.push({ type: 'heap', description: heapNote })
    console.log(`[web-14] heap during the 300 MB download: ${heapNote}`)
    expect(grewMb, 'the page\'s heap grows by less than 50 MB').toBeLessThan(50)

    await page.keyboard.press('Escape')
    await clickSessionFile(page, 'manual-40mb.pdf')
    await expect(page.locator('.react-pdf__Page canvas').first()).toBeVisible({ timeout: 120_000 })
    await shot(page, 'pdf-40mb-preview')
  })
})

test.describe('with a real model @nightly', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  // Before any fixture opens a page (the `realModel` fixture would skip too, but after the sign-in has started loading)
  test.skip(!process.env.NEXGILE_E2E_MODEL_API_KEY, 'a real model needs NEXGILE_E2E_MODEL_API_KEY (the nightly run, apps/web/e2e/README.md)')
  test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough for the real model')

  test.afterEach(async ({ page, org }) => {
    await cleanUp(page, org)
  })

  test('the agent sorts a 1.2 million-row CSV added over the message limit; its sorted copy downloads with the runner\'s SHA-256', async ({ page, org, fakeGithub, realModel }) => {
    test.setTimeout(900_000)
    const { workspace } = await readyWorkspace(page, org, { fakeGithub, model: realModel })

    // The orders: every id once, five regions, amounts from a fixed seed
    const regions = ['central', 'east', 'north', 'south', 'west']
    let seed = 400
    const next = () => ((seed = (seed * 1103515245 + 12345) >>> 0), seed)
    const rows: Array<[number, string, number]> = []
    for (let i = 0; i < 1_200_000; i++) rows.push([1 + ((i * 7919) % 1_200_000), regions[next() % 5]!, 100 + (next() % 99_900)])
    const csv = `order_id,region,amount_cents\n${rows.map(r => r.join(',')).join('\n')}\n`
    const csvPath = join(scratch, 'orders.csv')
    writeFileSync(csvPath, csv)
    expect(statSync(csvPath).size).toBeGreaterThan(16 * MiB)

    // Added to the Library: over one message, so it goes through storage; the agent reads the Library's copy
    const { panel, addFiles } = await openLibrary(page)
    await pick(page, addFiles, [csvPath])
    await expect(panel.getByText('orders.csv', { exact: true })).toBeVisible({ timeout: 180_000 })
    const copy = inRunner(workspace.id, 'find /data/config -name orders.csv -type f -not -path "*/.nexgile/uploads/*" 2>/dev/null | head -1')
    expect(copy, 'the Library keeps a copy of orders.csv').toMatch(/orders\.csv$/)
    const csvSha = createHash('sha256').update(csv).digest('hex')
    const copySha = inRunner(workspace.id, `sha256sum "${copy}" | cut -d' ' -f1`)
    noteSha256('orders.csv', 'picked', 'Library copy', csvSha, copySha)
    expect(copySha).toBe(csvSha)
    const folder = await newChat(page, workspace.id)
    // Done when the sorted copy has every byte (the same rows, so the same size) and stays so
    const size = () => Number(inRunner(workspace.id, `stat -c %s "${folder}/orders-sorted.csv" 2>/dev/null || echo 0`))
    await sendAndWait(page, [
      `The Library file ${copy} has over a million rows: never print it, write and run a script instead (python3 or awk).`,
      `Write orders-sorted.csv in this folder: ${folder}. It has the same header line, then every data row unchanged,`,
      'sorted by region alphabetically and then by order_id as a number, ascending, ending with a newline.',
      'Then tell me how many data rows it has.',
    ].join(' '), async () => size() === Buffer.byteLength(csv), 600_000)
    await holds(size, Buffer.byteLength(csv), 2_000, 'the size of orders-sorted.csv')
    expect(realModel.proxy.responses.every(r => r.status === 200)).toBe(true)

    const expected = inRunner(workspace.id, `sha256sum "${folder}/orders-sorted.csv" | cut -d' ' -f1`)
    expect(expected, 'the agent wrote orders-sorted.csv in the chat\'s folder').toMatch(/^[0-9a-f]{64}$/)
    const download = page.waitForEvent('download', { timeout: 240_000 })
    await downloadSessionFile(page, 'orders-sorted.csv')
    const saved = await download
    expect(toStorage(new URL(saved.url())), 'the download came from object storage, not over the WebSocket').toBe(true)
    const path = join(scratch, 'orders-sorted.csv')
    await saved.saveAs(path)
    const savedSha = await sha256OfFile(path)
    noteSha256('orders-sorted.csv', 'runner', 'saved', expected, savedSha)
    expect(savedSha).toBe(expected)
    const sorted = [...rows].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[0] - b[0]))
    const want = `order_id,region,amount_cents\n${sorted.map(r => r.join(',')).join('\n')}\n`
    expect(await sha256OfFile(path), 'every row, sorted as asked').toBe(createHash('sha256').update(want).digest('hex'))
  })
})

/** A one-page PDF saying `title`, padded with an unused stream to about `padBytes` more (as WEB-09's files test). */
function makePdf(title: string, padBytes = 0): Buffer {
  const stream = (body: string) => `<< /Length ${Buffer.byteLength(body)} >>\nstream\n${body}\nendstream`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    stream(`BT /F1 18 Tf 20 100 Td (${title}) Tj ET`),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  if (padBytes > 0) objects.push(stream('%'.repeat(padBytes)))
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out))
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(out)
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}
