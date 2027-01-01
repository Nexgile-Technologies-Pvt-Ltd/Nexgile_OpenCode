/**
 * WEB-02: what the desktop-only client methods do in a browser, on the development runner (the
 * shared app in Chromium, the headless server, the web app's development server; see
 * ./playwright.config.ts). Runs after WEB-01's smoke test, in its workspace.
 *
 * 1. Settings walk: every page of the settings navigator, one after the other, with no console
 *    error, no uncaught error and no client call open longer than 5 s; Extensions, Editor,
 *    Browser, Office add-ins, Account and Output are not listed; Enterprise is (WEB-17: the
 *    organisation's values) and opens in the walk; `?route=settings/office` lands on Settings > App
 *    with the toast.
 * 2. A chat's attachment: the composer's file chooser, a 1 MB text file's chip, and after sending,
 *    the same bytes on the runner (SHA-256); a 20 MB file is refused and nothing is written.
 * 3. Workstream files: "Add files…" in New workstream and in the Library upload each file to the
 *    workspace's `.nexgile/uploads/<uuid>/` (SHA-256) and the Library lists them; a 20 MB file shows
 *    `web.host.fileTooLarge` and nothing is written (axe with that toast on screen).
 * 4. Deleting a chat asks in the app's own dialog (never `window.confirm`); Cancel keeps it.
 * 5. A web link in a chat opens one new tab with no opener; a `javascript:` link opens nothing and
 *    says it was blocked.
 * 6. "Export as Markdown…" (the desktop's `saveTextFile`) is a browser download, same name, same
 *    bytes, and its toast offers no "Show in File Manager"; "Export as PDF…" is not offered.
 * 7. Notifications (a stubbed `Notification` constructor that records calls, permission granted):
 *    a chat that finishes in a hidden tab shows one with the chat's title; clicking it opens the chat.
 * 8. Settings > App's notification switch: off until the browser is asked, asked from the click and
 *    never on load; the blocked and the unsupported note (axe in both).
 * 9. Settings > Shortcuts lists the shortcuts with no edit controls (axe).
 * 10. The app menu has no Quit, zoom, window or developer tools items; the sidebar has no What's
 *     New, Output or Send feedback.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { savedAt } from '../support/downloads.ts'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server'
import { sendPrompt, transcriptMessage } from '../../../electron/e2e/support/setup'
import {
  describeViolations,
  FAKE_LLM_PORT,
  filesUnder,
  openWorkspace,
  REPLY,
  seriousViolations,
  serverConfigDir,
  sha256,
  watch,
  workspaceRoot,
  type Watch,
} from './support'
import { holds, steady } from '../support/waits.ts'

const LINKS_REPLY = 'Read [the docs page](https://example.com/docs) or [a bad one](javascript:alert(1)) now.'
const SLOW_REPLY = 'Finished the slow task'
/** The reply, and so the title, of the chat the delete test makes and deletes */
const DELETE_REPLY = 'A chat to delete'
const HIDDEN_PAGES = ['Extensions', 'Editor', 'Browser', 'Office add-ins', 'Account', 'Output']
/** Where `file:uploadToWorkspace` writes, inside the workspace root (`files-upload.ts`). */
const UPLOADS = join('.nexgile', 'uploads')
const MB = 1024 * 1024

let llm: FakeLlmServer

test.beforeAll(async () => {
  llm = await startFakeLlmServer({
    reply: REPLY,
    port: FAKE_LLM_PORT,
    respond: body => {
      const text = lastUserText(body)
      if (text.includes('LINKS')) return { content: LINKS_REPLY }
      if (text.includes('DELETEME')) return { content: DELETE_REPLY }
      // Long enough for the test to hide the tab before the chat finishes
      if (text.includes('SLOW')) return { content: SLOW_REPLY, delayMs: 4_000 }
      return undefined
    },
  })
})

test.afterAll(async () => {
  await llm?.close()
})

test.describe.configure({ mode: 'serial' })

/** The client calls still waiting for an answer (`apps/web/src/host/call-counter.ts`, development builds). */
async function pendingCalls(page: Page): Promise<Array<{ channel: string; ageMs: number }>> {
  return page.evaluate(() => (window as unknown as { __nexgileWebPendingCalls?: () => Array<{ channel: string; ageMs: number }> }).__nexgileWebPendingCalls?.() ?? [])
}

function expectNoErrors(seen: Watch, expected: RegExp[] = []): void {
  expect(seen.pageErrors, 'uncaught errors').toEqual([])
  expect(seen.consoleErrors.filter(text => !expected.some(pattern => pattern.test(text))), 'console errors').toEqual([])
}

const toasts = (page: Page) => page.locator('[data-sonner-toast]')
const sessionIdOf = (page: Page) => /session\/([^/]+)$/.exec(new URL(page.url()).searchParams.get('route') ?? '')?.[1] ?? null

/** A new chat in the suite's workspace (the sidebar's New). */
async function newChat(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^New\b/ }).first().click()
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible()
}

/** Picks `files` in the browser's chooser that clicking `trigger` opens. */
async function chooseFiles(page: Page, trigger: () => Promise<void>, files: Array<{ name: string; mimeType: string; buffer: Buffer }>): Promise<void> {
  const chooser = page.waitForEvent('filechooser')
  await trigger()
  await (await chooser).setFiles(files)
}

/** A stub of the browser's `Notification` that records what the page does with it. */
async function stubNotifications(context: BrowserContext, permission: 'granted' | 'denied' | 'default' | 'none'): Promise<void> {
  await context.addInitScript(start => {
    const w = window as unknown as Record<string, unknown> & { __notifications: unknown[]; __permissionRequests: number }
    w.__notifications = []
    w.__permissionRequests = 0
    if (start === 'none') {
      delete (window as { Notification?: unknown }).Notification
      return
    }
    class RecordingNotification {
      static permission = start
      static requestPermission() {
        w.__permissionRequests += 1
        RecordingNotification.permission = 'granted'
        return Promise.resolve('granted')
      }
      onclick: (() => void) | null = null
      constructor(readonly title: string, readonly options: { body?: string; tag?: string }) {
        w.__notifications.push(this)
      }
      close() {}
    }
    w.Notification = RecordingNotification
    // The tab's visibility, set by the test (Playwright's page is always visible)
    let hidden = false
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    document.hasFocus = () => !hidden
    w.__setHidden = (value: boolean) => {
      hidden = value
      window.dispatchEvent(new Event(value ? 'blur' : 'focus'))
      document.dispatchEvent(new Event('visibilitychange'))
    }
  }, permission)
}

test('settings walk: every page opens cleanly, the cloud hides six, a hidden page address lands on App', async ({ page }) => {
  test.setTimeout(300_000)
  const seen = watch(page, 'web-02')
  await openWorkspace(page, llm, 'settings/app')
  const nav = page.getByRole('navigation', { name: 'Settings' })
  await expect(nav).toBeVisible()
  const names = (await nav.getByRole('button').allTextContents()).map(name => name.trim()).filter(Boolean)
  console.log(`[web-02] settings navigator (${names.length}): ${names.join(', ')}`)
  expect(names.length).toBeGreaterThan(10)
  for (const hidden of HIDDEN_PAGES) expect(names, `${hidden} is not listed`).not.toContain(hidden)
  expect(names).toContain('Shortcuts')
  // WEB-17: Settings > Enterprise shows the organisation's values in the cloud
  expect(names).toContain('Enterprise')

  const slow: string[] = []
  for (const name of names) {
    await nav.getByRole('button', { name, exact: true }).click()
    await expect(nav.getByRole('button', { name, exact: true })).toHaveAttribute('aria-current', 'page')
    // The page's calls settle, or after 6 s the ones older than 5 s are named
    await expect.poll(async () => (await pendingCalls(page)).length, { timeout: 6_000 }).toBe(0).catch(() => {})
    for (const call of await pendingCalls(page)) if (call.ageMs > 5_000) slow.push(`${name}: ${call.channel} (${call.ageMs} ms)`)
  }
  // Every call settled once the pages are done loading
  await expect.poll(async () => (await pendingCalls(page)).filter(call => call.ageMs > 5_000)).toEqual([])
  expect(slow, 'client calls open longer than 5 s').toEqual([])
  expectNoErrors(seen)
  console.log(`[web-02] hidden methods called during the walk: ${seen.hostLines.length === 0 ? 'none' : seen.hostLines.map(line => line.split(' is not')[0]).join(', ')}`)

  // A hidden page's address shows Settings > App, with the notice
  await page.goto(`/__dev/runner?ws=web-smoke&route=${encodeURIComponent('settings/office')}`)
  await expect(toasts(page).filter({ hasText: 'That settings page is only in the desktop app.' })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('navigation', { name: 'Settings' }).locator('[aria-current="page"]')).toHaveText('App')
  await expect.poll(() => new URL(page.url()).searchParams.get('route')).toBe('settings/app')
  expectNoErrors(seen)
})

test('a chat attachment reaches the runner with the same bytes; a 20 MB one is refused', async ({ page }) => {
  test.setTimeout(180_000)
  const seen = watch(page, 'web-02')
  await openWorkspace(page, llm)
  const root = workspaceRoot()

  await newChat(page)
  const content = Buffer.alloc(MB, 'one megabyte of text\n')
  await chooseFiles(page, () => page.getByRole('button', { name: 'Attach Files' }).click(), [{ name: 'one-mb.txt', mimeType: 'text/plain', buffer: content }])
  await expect(page.getByText('one-mb.txt', { exact: true })).toBeVisible()
  await sendPrompt(page, 'here is a file')
  await expect(transcriptMessage(page, REPLY)).toBeVisible({ timeout: 90_000 })
  const sessionId = sessionIdOf(page)
  expect(sessionId).toBeTruthy()
  // The composer sends the file's contents (`file:storeAttachment`), stored with the chat
  const attachments = join(root, 'sessions', sessionId!, 'attachments')
  await expect.poll(() => filesUnder(attachments).find(name => name.endsWith('_one-mb.txt'))).toBeTruthy()
  const stored = filesUnder(attachments).find(name => name.endsWith('_one-mb.txt'))!
  expect(sha256(readFileSync(join(attachments, stored)))).toBe(sha256(content))

  await newChat(page)
  await chooseFiles(page, () => page.getByRole('button', { name: 'Attach Files' }).click(), [{ name: 'twenty-mb.txt', mimeType: 'text/plain', buffer: Buffer.alloc(20 * MB, 'x') }])
  await expect(toasts(page).filter({ hasText: /twenty-mb\.txt.* is too large to send/ })).toBeVisible()
  await expect(page.getByText('twenty-mb.txt', { exact: true })).toHaveCount(0)
  expect(filesUnder(root).filter(name => name.includes('twenty-mb'))).toEqual([])
  expectNoErrors(seen)
})

test('workstream files are uploaded to the workspace and listed; a 20 MB file is refused', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const seen = watch(page, 'web-02')
  await openWorkspace(page, llm)
  const uploads = join(workspaceRoot(), UPLOADS)
  // The browsers run one after another on one server: each makes its own workstream, and looks
  // only at the uploads made after it started
  const run = `${testInfo.project.name.replace(/-app$/, '')} ${testInfo.retry}`
  const folder = join(serverConfigDir(), `e2e-workstream-${run.replace(' ', '-')}`)
  mkdirSync(folder, { recursive: true })
  const earlier = new Set(filesUnder(uploads))
  const added = () => filesUnder(uploads).filter(name => !earlier.has(name))

  // New workstream > Add files…
  await page.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await page.getByRole('button', { name: 'New workstream' }).click()
  await page.getByRole('button', { name: /Use an existing folder/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('Workstream name').fill(`Library files ${run}`)
  await dialog.getByLabel('Folder').fill(folder)
  const brief = Buffer.alloc(MB, 'the brief\n')
  await chooseFiles(page, () => dialog.getByRole('button', { name: 'Add files…' }).click(), [{ name: 'brief.txt', mimeType: 'text/plain', buffer: brief }])
  await expect(dialog.getByText('brief.txt').first()).toBeVisible()
  const briefUpload = added().find(name => name.endsWith('/brief.txt'))
  expect(briefUpload, 'brief.txt is in .nexgile/uploads/<uuid>/').toMatch(/^[0-9a-f-]{36}\/brief\.txt$/)
  expect(sha256(readFileSync(join(uploads, briefUpload!)))).toBe(sha256(brief))
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect.poll(() => new URL(page.url()).searchParams.get('route')).toBe(`projects/project/library-files-${run.replace(' ', '-')}`)

  // The Library lists it; its own Add files… uploads the same way
  // The header's Library button toggles the panel (a new workstream may open with it shown)
  const libraryButton = page.getByTestId('project-library-button')
  await expect(libraryButton).toBeVisible()
  if ((await libraryButton.getAttribute('aria-pressed')) !== 'true') await libraryButton.click()
  await expect(libraryButton).toHaveAttribute('aria-pressed', 'true')
  const library = page.getByTestId('library-panel')
  const addFiles = library.getByRole('button', { name: /^Add files/ })
  await expect(library.getByText('brief.txt', { exact: true })).toBeVisible()
  await chooseFiles(page, () => addFiles.click(), [{ name: 'second.md', mimeType: 'text/markdown', buffer: Buffer.from('# Second\n') }])
  await expect(toasts(page).filter({ hasText: 'Added 1 file' })).toBeVisible()
  await expect(library.getByText('second.md', { exact: true })).toBeVisible()
  // The Library's copies are the only ones: each upload is gone once it was copied
  await expect.poll(added).toEqual([])
  // Add folder… asks for a folder of the workspace, since the browser uploads files only
  writeFileSync(join(folder, 'notes.txt'), 'kept with the workstream\n')
  await library.getByRole('button', { name: /^Add folder/ }).click()
  const folders = page.getByRole('dialog').filter({ hasText: 'Choose a folder of this workspace' })
  await folders.getByPlaceholder('Enter path...').fill(folder)
  await folders.getByRole('button', { name: 'Go', exact: true }).click()
  await folders.getByRole('button', { name: 'Select' }).click()
  await expect(library.getByText(folder.split('/').at(-1)!, { exact: true })).toBeVisible()

  // Over the limit: refused before anything is sent, with the limit named
  const before = filesUnder(uploads)
  await chooseFiles(page, () => addFiles.click(), [{ name: 'big.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(20 * MB, 1) }])
  const tooLarge = toasts(page).filter({ hasText: /big\.bin is larger than [\d.]+ MB, the largest file that can be uploaded here\. It was not added\./ })
  await expect(tooLarge).toBeVisible()
  expect(filesUnder(uploads)).toEqual(before)
  const violations = await seriousViolations(page)
  expect(describeViolations(violations), 'axe with the file-too-large toast').toBe('')
  expectNoErrors(seen)
})

test('deleting a chat asks in the app\'s own dialog, and Cancel keeps it', async ({ page }) => {
  const seen = watch(page, 'web-02')
  const nativeDialogs: string[] = []
  page.on('dialog', async dialog => {
    nativeDialogs.push(`${dialog.type()}: ${dialog.message()}`)
    await dialog.dismiss()
  })
  await openWorkspace(page, llm)
  // A chat of its own, titled after the fake model's reply
  await newChat(page)
  await sendPrompt(page, 'DELETEME please')
  await expect(transcriptMessage(page, DELETE_REPLY)).toBeVisible({ timeout: 90_000 })
  // Its row in the sidebar's Recents and in the chats list
  const row = page.getByRole('button', { name: `Actions for ${DELETE_REPLY}` })
  await expect(row.first()).toBeVisible()
  // Recents and the chats list each draw it: the count once it stops growing
  const rows = await steady(() => row.count(), 500, { what: 'the number of rows of the chat' })

  await row.first().click()
  await page.getByRole('menuitem', { name: /^Delete/ }).click()
  const confirm = page.getByRole('dialog').filter({ hasText: 'Delete Conversation' })
  await expect(confirm).toBeVisible()
  await expect(confirm).toContainText(DELETE_REPLY)
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirm).toBeHidden()
  await holds(() => row.count(), rows, 500, 'the number of rows after Cancel')

  await row.first().click()
  await page.getByRole('menuitem', { name: /^Delete/ }).click()
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(row).toHaveCount(0)
  expect(nativeDialogs, 'no window.confirm').toEqual([])
  expectNoErrors(seen)
})

test('a chat of the list opens when it is let go: whoever has hit the wrong row goes off it, and several are chosen with Ctrl', async ({ page }) => {
  const seen = watch(page, 'web-02')
  await openWorkspace(page, llm)
  const ids: string[] = []
  for (const words of ['The first one', 'The second one']) {
    await newChat(page)
    await sendPrompt(page, words)
    await expect(transcriptMessage(page, REPLY)).toBeVisible({ timeout: 90_000 })
    await expect.poll(() => sessionIdOf(page)).not.toBe(ids[0] ?? null)
    ids.push(sessionIdOf(page)!)
  }
  // in a narrow window the list has the page for itself
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Back to list' }).click()
  const row = (id: string) => page.locator(`[data-session-id="${id}"] button.entity-row-btn`).first()
  // the list has come all the way
  await row(ids[0]!).hover()
  const { x, y, width, height } = (await row(ids[0]!).boundingBox())!
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width / 2, y + height + 250, { steps: 3 })
  await page.mouse.up()
  await holds(() => sessionIdOf(page), ids[1], 500, 'the chat that is open')
  await row(ids[0]!).click()
  await expect.poll(() => sessionIdOf(page)).toBe(ids[0]!)
  // this one and another are chosen together, and not the words between them
  await page.getByRole('button', { name: 'Back to list' }).click()
  await row(ids[1]!).click({ modifiers: ['ControlOrMeta'] })
  for (const id of ids) await expect(row(id)).toHaveClass(/(^| )bg-fill-selected/)
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('')
  expectNoErrors(seen)
})

test('a web link opens one tab with no opener; a javascript: link is blocked', async ({ page, context }) => {
  const seen = watch(page, 'web-02')
  await context.route('https://example.com/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Docs</title><h1>Docs</h1>' }))
  await openWorkspace(page, llm)
  await newChat(page)
  await sendPrompt(page, 'show me LINKS')
  const docs = page.locator('a', { hasText: 'the docs page' })
  await expect(docs).toBeVisible({ timeout: 90_000 })

  const opened = context.waitForEvent('page')
  await docs.click()
  const tab = await opened
  await tab.waitForLoadState()
  expect(tab.url()).toBe('https://example.com/docs')
  expect(await tab.evaluate(() => window.opener === null), 'window.opener is null').toBe(true)
  await tab.close()
  expect(context.pages()).toHaveLength(1)

  let more = 0
  context.on('page', () => { more += 1 })
  await page.locator('a', { hasText: 'a bad one' }).click()
  await expect(toasts(page).filter({ hasText: 'URL blocked (javascript:)' })).toBeVisible()
  await holds(() => more, 0, 1_000, 'the pages a javascript: link opened')
  // The app logs the refused link (as on the desktop)
  expectNoErrors(seen, [/^Failed to open URL: Error: URL blocked \(javascript:\)/])
})

test('"Export as Markdown…" is a browser download with the same name and bytes', async ({ page }) => {
  const seen = watch(page, 'web-02')
  await openWorkspace(page, llm)
  await page.evaluate(() => {
    const w = window as unknown as { electronAPI: { saveTextFile(options: unknown): Promise<unknown> }; __saved: unknown[] }
    const save = w.electronAPI.saveTextFile.bind(w.electronAPI)
    w.__saved = []
    w.electronAPI.saveTextFile = options => {
      w.__saved.push(options)
      return save(options)
    }
  })
  await page.getByRole('button', { name: `Actions for ${REPLY}` }).first().click()
  // PDF export prints on a cloud runner (WEB-09, RUN-15); the development server does not print: not offered
  await expect(page.getByRole('menuitem', { name: /^Export as HTML/ })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /^Export as PDF/ })).toHaveCount(0)
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: /^Export as Markdown/ }).click()
  const file = await download
  const [saved] = await page.evaluate(() => (window as unknown as { __saved: Array<{ defaultFileName: string; content: string }> }).__saved)
  expect(saved, 'the page called saveTextFile').toBeTruthy()
  expect(file.suggestedFilename()).toBe(saved!.defaultFileName)
  expect(readFileSync(await savedAt(file), 'utf8')).toBe(saved!.content)
  // A download is not on the runner: no "Show in File Manager"
  const exported = toasts(page).filter({ hasText: 'Chat exported' })
  await expect(exported).toBeVisible()
  await expect(exported.getByRole('button', { name: /Show in/ })).toHaveCount(0)
  expectNoErrors(seen)
})

test('a chat that finishes in a hidden tab shows one notification with its title; clicking it opens the chat', async ({ context }) => {
  test.setTimeout(180_000)
  await context.grantPermissions(['notifications'])
  await stubNotifications(context, 'granted')
  const page = await context.newPage()
  const seen = watch(page, 'web-02')
  await openWorkspace(page, llm)
  expect(await page.evaluate(() => (window as unknown as { __permissionRequests: number }).__permissionRequests), 'no permission request on load').toBe(0)

  await newChat(page)
  await sendPrompt(page, 'a SLOW task')
  await expect.poll(() => sessionIdOf(page)).toBeTruthy()
  const sessionId = sessionIdOf(page)!
  await page.evaluate(() => (window as unknown as { __setHidden(hidden: boolean): void }).__setHidden(true))
  await page.waitForFunction(() => (window as unknown as { __notifications: unknown[] }).__notifications.length > 0, null, { timeout: 90_000 })
  // One notification, and no second one
  await holds(() => page.evaluate(() => (window as unknown as { __notifications: unknown[] }).__notifications.length), 1, 1_000, 'the number of notifications')
  const shown = await page.evaluate(() => (window as unknown as { __notifications: Array<{ title: string; options: { body?: string; tag?: string } }> }).__notifications.map(n => ({ title: n.title, ...n.options })))
  expect(shown).toHaveLength(1)
  expect(shown[0]!.tag).toBe(sessionId)
  const title = /^Finished: (.+)$/.exec(shown[0]!.title)?.[1]
  expect(title, `"${shown[0]!.title}" names the chat`).toBeTruthy()
  await expect(page.getByRole('button', { name: `Actions for ${title}` }).first()).toBeVisible()

  // Elsewhere in the app, then the notification's click
  await page.evaluate(() => (window as unknown as { __setHidden(hidden: boolean): void }).__setHidden(false))
  await page.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await expect.poll(() => new URL(page.url()).searchParams.get('route')).toBe('projects')
  await page.evaluate(() => (window as unknown as { __notifications: Array<{ onclick: (() => void) | null }> }).__notifications[0]!.onclick?.())
  await expect.poll(() => sessionIdOf(page)).toBe(sessionId)
  expectNoErrors(seen)
})

for (const state of ['default', 'denied', 'none'] as const) {
  test(`Settings > App's notification switch where the browser's permission is ${state === 'none' ? 'unsupported' : state}`, async ({ context }) => {
    await stubNotifications(context, state)
    const page = await context.newPage()
    const seen = watch(page, 'web-02')
    await openWorkspace(page, llm, 'settings/app')
    // At this width the settings address opens the Settings pop-up and the view underneath goes back,
    // so for a moment the page underneath has its own copy of the settings page (WebKit on CI saw
    // both): read the pop-up's
    const settings = page.getByRole('dialog', { name: 'Settings' })
    const toggle = settings.getByRole('switch', { name: 'Desktop notifications' })
    await expect(toggle).toBeVisible()
    const note = settings.getByTestId('notification-state-note')
    expect(await page.evaluate(() => (window as unknown as { __permissionRequests: number }).__permissionRequests), 'no permission request on load').toBe(0)
    if (state === 'default') {
      // Not asked yet: off, and turning it on asks from the click
      await expect(toggle).not.toBeChecked()
      await expect(note).toHaveCount(0)
      await toggle.click()
      await expect(toggle).toBeChecked()
      expect(await page.evaluate(() => (window as unknown as { __permissionRequests: number }).__permissionRequests)).toBe(1)
      await expect(note).toHaveCount(0)
    } else {
      await expect(note).toHaveText(state === 'denied'
        ? 'Notifications are blocked for this site. Allow them in your browser\'s site settings to get them here.'
        : 'This browser does not show notifications for Nexgile. You will still get them in the app and by email.')
      const violations = await seriousViolations(page)
      expect(describeViolations(violations), `axe on Settings > App (${state})`).toBe('')
    }
    expectNoErrors(seen)
  })
}

test('Settings > Shortcuts lists the shortcuts with no edit controls', async ({ page }) => {
  const seen = watch(page, 'web-02')
  await openWorkspace(page, llm, 'settings/shortcuts')
  // The pop-up's copy: for a moment the page underneath has its own (as Settings > App above; WebKit
  // on CI saw both)
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await expect(settings.getByText('Shortcuts can only be changed in the desktop app.')).toBeVisible()
  const rows = settings.locator('[data-testid^="shortcut-"]')
  await expect(rows.first()).toBeVisible()
  expect(await rows.count()).toBeGreaterThan(10)
  await expect(rows.getByRole('button')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Reset all|Open keybindings file|Edit keybindings/i })).toHaveCount(0)
  const violations = await seriousViolations(page)
  expect(describeViolations(violations), 'axe on Settings > Shortcuts').toBe('')
  expectNoErrors(seen)
})

test('the app menu and the sidebar offer nothing the browser cannot do', async ({ page }) => {
  const seen = watch(page, 'web-02')
  await openWorkspace(page, llm)
  const menuButton = page.getByRole('button', { name: 'Nexgile Code menu' })
  const closeMenus = async () => {
    for (let i = 0; i < 4 && (await page.getByRole('menu').count()) > 0; i++) await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
  }
  await menuButton.click()
  const top = page.getByRole('menu').first()
  await expect(top).toBeVisible()
  const items = (await top.getByRole('menuitem').allTextContents()).map(text => text.trim())
  const submenus = (await top.locator('[role="menuitem"][aria-haspopup="menu"]').allTextContents()).map(text => text.trim())
  // Each submenu from a freshly opened menu (moving between open submenus trips the menu's pointer grace)
  for (const name of submenus) {
    await closeMenus()
    await menuButton.click()
    const trigger = page.getByRole('menu').first().locator('[role="menuitem"][aria-haspopup="menu"]').filter({ hasText: name })
    await trigger.hover()
    await expect(trigger).toHaveAttribute('data-state', 'open')
    const sub = page.getByRole('menu').last()
    items.push(...(await sub.getByRole('menuitem').allTextContents()).map(text => `${name} > ${text.trim()}`))
  }
  console.log(`[web-02] app menu: ${items.join(' | ')}`)
  const desktopOnly = /Quit|Zoom In|Zoom Out|Reset Zoom|Toggle DevTools|Minimize|Maximize|Check for Updates|Open Logs Folder|Export Logs|Reset/
  expect(items.filter(item => desktopOnly.test(item))).toEqual([])
  await closeMenus()

  await page.getByRole('button', { name: 'More', exact: true }).first().click()
  const more = (await page.getByRole('menuitem').allTextContents()).map(text => text.trim())
  expect(more.filter(item => /What's New|Output|feedback/i.test(item))).toEqual([])
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: /Send feedback/i })).toHaveCount(0)
  expectNoErrors(seen)
})
