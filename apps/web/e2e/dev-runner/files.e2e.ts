/**
 * WEB-09 (#409): a chat's files in the browser, on the development runner (the shared app in each
 * browser, the headless server, the web app's development server; see ./playwright.config.ts).
 * Runs after WEB-01's smoke test, in its workspace.
 *
 * The files are made by the chat itself, so they show in Session files as an agent's files do: the
 * fake model writes `notes.md` and `src/app.ts`, and its shell copies the binary fixtures the test
 * put in the workspace first (a PNG, an SVG with scripts, a 2 MB PDF, a 20 MB PDF, a Word document,
 * a zip, a 10 MB file and a file named like an HTML `img` tag).
 *
 * 1. Thumbnails: Session files draws the PNG and the SVG from the runner's PNG (`data:image/png`),
 *    an image attached in the composer draws, and no request uses `thumbnail://`.
 * 2. Open: the zip downloads under its own name with the runner file's bytes (SHA-256); the PNG,
 *    the SVG, the 2 MB PDF and the Word document open in their previews, the Markdown and the
 *    TypeScript file in the app's editor.
 * 3. Too large: the 20 MB PDF shows "Too large to preview" with its size, the limit and a disabled
 *    Download with its reason; no runner request reads it (WebSocket log); axe at 1280 and 390 px.
 * 4. Show in folder: the path with Copy path and Download; Download is the same download.
 * 5. Active content: the SVG's scripts never run (the test fails on any dialog), and the file named
 *    `<img src=x onerror=alert(3)>.txt` is listed and downloaded with that name shown as text.
 * 6. A read cut off (the test closes the runner socket as the 10 MB file is asked for): nothing is
 *    saved, the notice offers Retry, and Retry downloads the whole file (SHA-256).
 * 7. An HTML page with `style.css`, `app.js` and `brand.png` next to it opens styled, with its logo
 *    and its script's effect, on the frames origin; its `../secret.js` and `.env` are listed as not
 *    loaded and never asked of the runner (WebSocket log); axe on that line at 1280 and 390 px.
 * 8. Exports download; Save as PDF is left out on a runner that does not print.
 * 9. Open in browser on a creation opens one new tab (`/__dev/runner/creation`) with no opener,
 *    showing that creation with its version picker; Export there downloads the Markdown with the
 *    creation's text; axe on the tab at 1280 and 390 px.
 * 10. A deck in the editorial style draws its slides with the style's kit faces (`@font-face` rules
 *     in the slide's SVG), read from `<frames origin>/kit/fonts/`; no request names `kit:`.
 * 11. A creation's Markdown export from the browser has the bytes of the desktop's export of the same
 *     version (the same pipeline writing into a folder, SHA-256), and its XLSX the same workbook (every
 *     part, less the build times it carries); the XLSX half runs where uv is installed.
 * 12. Edit project MCP (Settings > MCP servers) opens the folder's `mcp.json` in the app's editor.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'
import { DESIGN_STYLES } from '@nexgile/shared/artifacts/design-styles'
import { lastUserText, offeredToolName, startFakeLlmServer, systemPromptText, toolResultTexts, type FakeLlmServer, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server'
import { sendPrompt, transcriptMessage } from '../../../electron/e2e/support/setup'
import { connect, DEV_RUNNER, describeViolations, FAKE_LLM_PORT, FRAME_PAGE, openWorkspace, REPLY, serverToken, seriousViolations, sha256, watch, workspaceRoot, type Watch } from './support'

const MB = 1_000_000
/** The read limit for the runner's 16 MiB messages (70%, `maxAttachmentBytes`), as the app writes it. */
const LIMIT_TEXT = '11.7 MB'
const FILES_PROMPT = 'WEB09_FILES make the files'
const FILES_REPLY = 'The WEB09 files are ready.'
const NOTES_TEXT = 'WEB09 notes: what the agent wrote'
const APP_TEXT = 'export const web09Greeting'
const ODD_NAME = '<img src=x onerror=alert(3)>.txt'

/** A 1×1 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')
/** An SVG whose scripts would open dialogs if they ever ran. */
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" onload="alert(2)">
<script>alert(1)</script>
<rect width="64" height="64" fill="#2f7d6d"/><circle cx="32" cy="32" r="16" fill="#f4c542"/>
</svg>
`

/** A one-page PDF saying `title`, padded with an unused stream to about `padBytes` more. */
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

const OFFICE_FIXTURES = fileURLToPath(new URL('../../../../packages/server-core/src/services/__fixtures__/office/', import.meta.url))
const ZIP = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 31 + 7) & 0xff))
const BUNDLE = Buffer.from(Array.from({ length: 10 * MB }, (_, i) => (i * 131 + 3) & 0xff))

const SITE_SCRIPT_TEXT = 'WEB09 script ran'
const SITE_TITLE_COLOR = 'rgb(10, 120, 200)'
/** A page with its own files next to it, and two references a preview must not follow. */
const SITE_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>WEB09 site</title>
<link rel="stylesheet" href="style.css">
<script src="app.js" defer></script>
<script src="../secret.js"></script>
<link rel="stylesheet" href=".env">
</head><body><h1 id="title">WEB09 site</h1><img id="logo" src="brand.png" alt="Logo" width="32" height="32"><p id="out">waiting</p></body></html>
`

/** The fixtures the chat copies in, by name. */
const FIXTURES: Record<string, Buffer> = {
  'site/style.css': Buffer.from(`h1 { color: ${SITE_TITLE_COLOR}; }\n`),
  'site/app.js': Buffer.from(`document.getElementById('out').textContent = '${SITE_SCRIPT_TEXT}'\n`),
  'site/brand.png': PNG,
  'site/.env': Buffer.from('WEB09_NOT_FOR_THE_PREVIEW=1\n'),
  'secret.js': Buffer.from("window.web09Secret = 'read'\n"),
  'logo.png': PNG,
  'shapes.svg': Buffer.from(SVG),
  'sample.pdf': makePdf('WEB09 sample', 2 * MB),
  'big.pdf': makePdf('WEB09 big', 20 * MB),
  'report.zip': ZIP,
  'bundle.bin': BUNDLE,
  [ODD_NAME]: Buffer.from('hi'),
}

/** Where the test puts the fixtures, in the workspace (the chat's shell copies them from there). */
const stagingFolder = () => join(workspaceRoot(), 'web09-fixtures').replace(/\\/g, '/')

function stageFixtures(): void {
  const folder = stagingFolder()
  mkdirSync(folder, { recursive: true })
  for (const [name, bytes] of Object.entries(FIXTURES)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), bytes)
  }
  copyFileSync(join(OFFICE_FIXTURES, 'report.docx'), join(folder, 'report.docx'))
}

/** The chat's working directory (its session folder), from the system prompt the app sent. */
function workingDirectoryOf(body: unknown): string | undefined {
  return /<working_directory>([^<]+)<\/working_directory>/.exec(systemPromptText(body))?.[1]
}

/** The fake model's turn for `FILES_PROMPT`: writes and one copy into its own folder. */
function filesTurn(body: unknown): FakeTurn | undefined {
  if (!lastUserText(body).includes('WEB09_FILES')) return undefined
  const write = offeredToolName(body, /(^|_)write$/i)
  const shell = offeredToolName(body, /(^|_)bash$/i)
  const folder = workingDirectoryOf(body)
  if (!write || !shell || !folder) return undefined
  const calls = [
    { name: write, arguments: { path: `${folder}/notes.md`, content: `# Notes\n\n${NOTES_TEXT}.\n` } },
    { name: write, arguments: { path: `${folder}/src/app.ts`, content: `${APP_TEXT} = 'hello'\n` } },
    { name: shell, arguments: { command: `cp -r "${stagingFolder()}"/* "${folder}/" && ls "${folder}"` } },
    // Written, not copied: a page the turn wrote gets a Preview button under the turn
    { name: write, arguments: { path: `${folder}/site/index.html`, content: SITE_HTML } },
  ]
  const step = toolResultTexts(body).length
  if (step < calls.length) return { toolCalls: [calls[step]!] }
  return { content: FILES_REPLY }
}

let llm: FakeLlmServer
/** The chat the first test makes; the others open it. */
let chatRoute: string | null = null
let chatFolder: string | null = null

test.beforeAll(async () => {
  llm = await startFakeLlmServer({ reply: REPLY, port: FAKE_LLM_PORT, respond: body => filesTurn(body) })
})

test.afterAll(async () => {
  await llm?.close()
})

test.describe.configure({ mode: 'serial' })

const toasts = (page: Page) => page.locator('[data-sonner-toast]')

/** Fails the test on any dialog: a script in a file must never run. */
function noDialogs(page: Page): string[] {
  const dialogs: string[] = []
  page.on('dialog', dialog => {
    dialogs.push(`${dialog.type()}: ${dialog.message()}`)
    void dialog.dismiss().catch(() => {})
  })
  return dialogs
}

/** Every request URL the page and its frames made. */
function requestLog(page: Page): string[] {
  const urls: string[] = []
  page.on('request', request => urls.push(request.url()))
  return urls
}

/** The text frames the page sent to the runner. */
function runnerFramesSent(page: Page): string[] {
  const frames: string[] = []
  page.on('websocket', socket => {
    if (new URL(socket.url()).pathname !== DEV_RUNNER) return
    socket.on('framesent', frame => { if (typeof frame.payload === 'string') frames.push(frame.payload) })
  })
  return frames
}

function expectNoErrors(seen: Watch, expected: RegExp[] = []): void {
  expect(seen.pageErrors, 'uncaught errors').toEqual([])
  expect(seen.consoleErrors.filter(text => !expected.some(pattern => pattern.test(text))), 'console errors').toEqual([])
}

/** The Session info card with its Session Files list, opened when it is not on screen. */
async function sessionFiles(page: Page): Promise<Locator> {
  // Open, not closing: a card fading out after Escape is still on screen for a moment
  const panel = page.locator('[role="dialog"][data-state="open"]').filter({ hasText: 'Session Files' })
  // The card may still be closing from the last click: ask again until it is open
  await expect(async () => {
    if (!(await panel.isVisible())) await page.getByRole('button', { name: 'Session info' }).click()
    await expect(panel).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 30_000 })
  return panel
}

const fileRow = (panel: Locator, name: string) => panel.getByRole('button', { name, exact: true })

/**
 * Clicks a file's row in Session Files (in `folder` when given, opened first). The card closes on
 * its own when the focus moves out of it (the composer takes it back after a turn, more slowly in
 * Firefox and WebKit), so a click the card closed under is tried again on the card opened anew.
 */
async function clickFile(page: Page, name: string, options: { button?: 'right'; folder?: string } = {}): Promise<void> {
  await withCardText(page, expect(async () => {
    const panel = await sessionFiles(page)
    if (options.folder && !(await fileRow(panel, name).isVisible())) await fileRow(panel, options.folder).click({ timeout: 5_000 })
    await fileRow(panel, name).click({ button: options.button, timeout: 5_000 })
  }, `the row of ${name}`).toPass({ timeout: 60_000 }))
}

/** A failure of `check` says what Session Files showed then (its list, or "Loading..."). */
async function withCardText(page: Page, check: Promise<void>): Promise<void> {
  try {
    await check
  } catch (error) {
    const shown = await page.locator('[role="dialog"]').filter({ hasText: 'Session Files' }).first().textContent({ timeout: 2_000 }).catch(() => 'no Session Files card')
    if (error instanceof Error) error.message += `\nSession Files showed: ${shown}`
    throw error
  }
}

/** Closes what is open (an overlay, the card) with Escape until the composer is reachable again. */
async function closeOverlays(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    if ((await page.getByRole('dialog').count()) === 0) return
    await page.keyboard.press('Escape')
  }
}

/** Opens the chat the first test made, with Bypass permissions as it was made. */
async function openChat(page: Page): Promise<void> {
  expect(chatRoute, 'the first test made the chat').toBeTruthy()
  await openWorkspace(page, llm, chatRoute!)
  await expect(transcriptMessage(page, FILES_REPLY)).toBeVisible({ timeout: 60_000 })
}

test('the chat makes its files; Session files and the composer draw thumbnails without thumbnail://', async ({ page }) => {
  test.setTimeout(240_000)
  const seen = watch(page, 'web-09')
  const dialogs = noDialogs(page)
  const requests = requestLog(page)
  await openWorkspace(page, llm)
  // In the workspace, which the first open makes when this file runs on its own (--no-deps)
  stageFixtures()
  await page.getByRole('button', { name: /^New\b/ }).first().click()
  await page.getByRole('button', { name: /^Permissions:/ }).click()
  await page.getByRole('option', { name: /^Bypass permissions(?![a-z])/ }).click()
  await sendPrompt(page, FILES_PROMPT)
  await expect(transcriptMessage(page, FILES_REPLY)).toBeVisible({ timeout: 120_000 })
  chatRoute = new URL(page.url()).searchParams.get('route')
  const sessionId = /session\/([^/]+)$/.exec(chatRoute ?? '')?.[1]
  expect(sessionId, 'the chat\'s route names its session').toBeTruthy()
  chatFolder = join(workspaceRoot(), 'sessions', sessionId!)
  expect(sha256(readFileSync(join(chatFolder, 'report.zip')))).toBe(sha256(ZIP))

  // Each check on a card that is open now (it closes on its own when the focus moves, see clickFile)
  for (const name of ['logo.png', 'shapes.svg']) {
    await withCardText(page, expect(async () => {
      const picture = fileRow(await sessionFiles(page), name).locator('img')
      await expect(picture).toHaveAttribute('src', /^data:image\/png;base64,/, { timeout: 5_000 })
      expect(await picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), 'it decodes').toBe(true)
    }, `${name}'s thumbnail`).toPass({ timeout: 30_000 }))
  }
  await expect(async () => {
    const panel = await sessionFiles(page)
    // A file that is no picture keeps its icon
    await expect(fileRow(panel, 'notes.md')).toBeVisible({ timeout: 2_000 })
    await expect(fileRow(panel, 'notes.md').locator('img')).toHaveCount(0, { timeout: 2_000 })
    await expect(fileRow(panel, ODD_NAME), 'the odd name is listed as text').toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await closeOverlays(page)

  // An image attached in the composer draws from its own bytes
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Attach Files' }).click()
  await (await chooser).setFiles([{ name: 'attached.png', mimeType: 'image/png', buffer: PNG }])
  const attached = page.getByTestId('composer-image-attachment').locator('img')
  await expect(attached).toHaveAttribute('src', /^data:image\/png;base64,/)
  await expect.poll(() => attached.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)

  expect(requests.filter(url => url.startsWith('thumbnail:')), 'requests to thumbnail://').toEqual([])
  expect(dialogs).toEqual([])
  expectNoErrors(seen)
})

test('Open: the zip downloads with its bytes; pictures, PDF, Word, Markdown and TypeScript open in the app', async ({ page }) => {
  test.setTimeout(180_000)
  const seen = watch(page, 'web-09')
  const dialogs = noDialogs(page)
  await openChat(page)

  // The zip: a download under its own name, with the runner file's bytes, and nothing else opens
  const download = page.waitForEvent('download')
  await clickFile(page, 'report.zip')
  const zip = await download
  expect(zip.suggestedFilename()).toBe('report.zip')
  expect(sha256(readFileSync((await zip.path())!))).toBe(sha256(readFileSync(join(chatFolder!, 'report.zip'))))
  await closeOverlays(page)

  // The PNG and the SVG in the image preview: drawn in an <img>, never as a document
  for (const name of ['logo.png', 'shapes.svg']) {
    await clickFile(page, name)
    const shown = page.locator('[role="dialog"] img[src^="data:image/"]').last()
    await expect(shown, `${name} in the preview`).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => shown.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
    await closeOverlays(page)
  }

  // The 2 MB PDF, drawn by PDF.js with its worker
  await clickFile(page, 'sample.pdf')
  await expect(page.locator('.react-pdf__Page canvas').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Too large to preview')).toHaveCount(0)
  await closeOverlays(page)

  // The Word document, in the Office preview (WEB-13's frame)
  await clickFile(page, 'report.docx')
  const office = page.getByTestId('deliverable-office-frame')
  await expect(office).toBeVisible({ timeout: 30_000 })
  await expect((await (await office.elementHandle())!.contentFrame())!.getByRole('heading', { name: 'Quarterly report' })).toBeVisible({ timeout: 30_000 })
  await closeOverlays(page)

  // Markdown and TypeScript open in the app's editor with their text
  for (const [name, text] of [['notes.md', NOTES_TEXT], ['app.ts', APP_TEXT]] as const) {
    await clickFile(page, name, { folder: name === 'app.ts' ? 'src' : undefined })
    // Before any Escape: the file opens beside the chat, and Escape there would close it again
    await expect(page.getByText(text).first(), `${name} in the editor`).toBeVisible({ timeout: 30_000 })
    await closeOverlays(page)
  }

  expect(dialogs).toEqual([])
  expectNoErrors(seen)
})

test('too large: the 20 MB PDF says so with its size and the limit, and is never read', async ({ page }) => {
  test.setTimeout(180_000)
  const seen = watch(page, 'web-09')
  const sent = runnerFramesSent(page)
  await openChat(page)
  await clickFile(page, 'big.pdf')
  const state = page.getByText('Too large to preview')
  await expect(state).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(`This file is 20.0 MB. Files up to ${LIMIT_TEXT} open in the browser for now.`)).toBeVisible()
  const button = page.getByTestId('file-too-large-download')
  await expect(button).toBeDisabled()
  await expect(page.getByText(`Files over ${LIMIT_TEXT} cannot be downloaded from the browser yet.`)).toBeVisible()
  // Its reason is the button's description
  const describedBy = await button.getAttribute('aria-describedby')
  expect(describedBy).toBeTruthy()
  // Asked its size, never its bytes
  const bigPath = join(chatFolder!, 'big.pdf').replace(/\\/g, '/')
  expect(sent.some(frame => frame.includes('file:stat') && frame.includes(bigPath)), 'a file:stat for big.pdf').toBe(true)
  expect(sent.filter(frame => /file:read(Binary|DataUrl)?"/.test(frame) && frame.includes(bigPath)), 'reads of big.pdf').toEqual([])

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(state).toBeVisible()
    const violations = await seriousViolations(page, '[data-testid="file-too-large"]')
    expect(describeViolations(violations), `axe at ${width} px`).toBe('')
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  expectNoErrors(seen)
})

test('Show in folder: the path with Copy path and Download; an odd name stays text and downloads', async ({ page, context, browserName }) => {
  test.setTimeout(180_000)
  const seen = watch(page, 'web-09')
  const dialogs = noDialogs(page)
  await openChat(page)

  for (const name of ['report.zip', ODD_NAME]) {
    await clickFile(page, name, { button: 'right' })
    await page.getByRole('menuitem', { name: 'Show path', exact: true }).click()
    const path = join(chatFolder!, name).replace(/\\/g, '/')
    const notice = toasts(page).filter({ hasText: 'This file is in the cloud workspace.' }).filter({ hasText: path })
    await expect(notice, `the notice for ${name}`).toBeVisible()
    await expect(notice.getByRole('button', { name: 'Copy path' })).toBeVisible()
    if (browserName === 'chromium') {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await notice.getByRole('button', { name: 'Copy path' }).click()
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(path)
      // The notice stays open after Copy path, so Download is still there
      await expect(notice).toHaveAttribute('data-removed', 'false')
    }
    const download = page.waitForEvent('download')
    await notice.getByRole('button', { name: 'Download' }).click()
    const file = await download
      // Browsers may replace characters a file system refuses; the name is never markup
    if (name === ODD_NAME) expect(file.suggestedFilename()).toMatch(/onerror=alert\(3\).*\.txt$/)
    else expect(file.suggestedFilename()).toBe(name)
    expect(sha256(readFileSync((await file.path())!))).toBe(sha256(readFileSync(join(chatFolder!, name))))
    // Download closes the notice
    await expect(notice).toHaveCount(0)
    await closeOverlays(page)
  }
  // The odd name was drawn as text everywhere: no element was made from it
  expect(await page.locator('img[src="x"]').count()).toBe(0)
  expect(dialogs).toEqual([])
  expectNoErrors(seen, [/Could not copy the path/])
})

test('a read cut off saves nothing and offers Retry; Retry downloads the whole file', async ({ page }) => {
  test.setTimeout(240_000)
  const seen = watch(page, 'web-09')
  let armed = false
  let cut = false
  /** Runner connections, and the answers each got: the app's reconnection after the cut is the second. */
  const answered: number[] = []
  await page.routeWebSocket(url => url.pathname === DEV_RUNNER, socket => {
    const server = socket.connectToServer()
    const index = answered.push(0) - 1
    socket.onMessage(message => {
      if (armed && !cut && typeof message === 'string' && message.includes('file:readBinary') && message.includes('bundle.bin')) {
        cut = true
        socket.close({ code: 4000, reason: 'cut by the test' })
        return
      }
      server.send(message)
    })
    server.onMessage(message => { answered[index]! += 1; socket.send(message) })
  })
  const downloads: string[] = []
  page.on('download', file => downloads.push(file.suggestedFilename()))
  await openChat(page)
  armed = true
  await clickFile(page, 'bundle.bin')
  const notice = toasts(page).filter({ hasText: 'Could not download bundle.bin.' })
  await expect(notice).toBeVisible({ timeout: 60_000 })
  expect(cut).toBe(true)
  expect(downloads, 'nothing saved from a read cut off').toEqual([])
  // The app reconnects by itself (a new runner connection that answers); Retry reads the whole file again
  await expect.poll(() => answered.length > 1 && answered.at(-1)! > 0, { message: 'the app reconnected', timeout: 60_000 }).toBe(true)
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 60_000 })
  const download = page.waitForEvent('download', { timeout: 90_000 })
  await notice.getByRole('button', { name: 'Retry' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('bundle.bin')
  expect(sha256(readFileSync((await file.path())!))).toBe(sha256(BUNDLE))
  expect(downloads).toEqual(['bundle.bin'])
  // The cut connection is the test's doing: what the page logs about it is expected
  expectNoErrors(seen, [/WebSocket|connection|Connection lost|disconnect|closed|Not connected/i])
})

test('an HTML page opens with its folder\'s style, logo and script; ../secret.js and .env are listed and never read', async ({ page }) => {
  test.setTimeout(180_000)
  const seen = watch(page, 'web-09')
  const dialogs = noDialogs(page)
  const sent = runnerFramesSent(page)
  await openChat(page)
  // The chat's Preview button for the page the turn wrote (from Session files, a page opens to edit)
  await page.getByTestId('html-preview-buttons').getByRole('button', { name: 'Preview index.html' }).click()
  const frameElement = page.getByTestId('deliverable-frame')
  await expect(frameElement).toBeVisible({ timeout: 30_000 })
  const frame = (await (await frameElement.elementHandle())!.contentFrame())!
  // Drawn on the frames origin, not the app's
  expect(new URL(frame.url()).origin).not.toBe(new URL(page.url()).origin)
  await expect(frame.locator('#out')).toHaveText(SITE_SCRIPT_TEXT, { timeout: 30_000 })
  expect(await frame.locator('#title').evaluate(element => getComputedStyle(element).color)).toBe(SITE_TITLE_COLOR)
  await expect.poll(() => frame.locator('#logo').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
  expect(await frame.evaluate(() => (window as unknown as { web09Secret?: string }).web09Secret ?? null)).toBeNull()

  const note = page.getByTestId('html-preview-skipped')
  await expect(note).toContainText('2 files of this page were not loaded')
  await note.locator('summary').click()
  await expect(note).toContainText("../secret.js: Outside the page's folder")
  await expect(note).toContainText('.env: Hidden file')

  // The page's own files were asked of the runner; nothing outside its folder and nothing hidden was
  const site = join(chatFolder!, 'site').replace(/\\/g, '/')
  const fileRequests = sent.filter(frame => /"file:(stat|read\w*)"/.test(frame))
  for (const name of ['style.css', 'app.js', 'brand.png']) {
    expect(fileRequests.some(frame => frame.includes(`${site}/${name}`)), `a request for ${name}`).toBe(true)
  }
  expect(fileRequests.filter(frame => frame.includes('secret.js') || frame.includes(`${site}/.env`)), 'requests outside the folder or hidden').toEqual([])

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(note).toBeVisible()
    const violations = await seriousViolations(page, '[data-testid="html-preview-skipped"]')
    expect(describeViolations(violations), `axe at ${width} px`).toBe('')
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  expect(dialogs).toEqual([])
  expectNoErrors(seen)
})

test('exports download; Save as PDF is left out on a runner that does not print', async ({ page }) => {
  test.setTimeout(120_000)
  const seen = watch(page, 'web-09')
  await openChat(page)
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: 'Export as Markdown…' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Export as HTML…' })).toBeVisible()
  // The development server has no sealed pages to print on (RUN-15 is the cloud runner's)
  await expect(menu.getByRole('menuitem', { name: 'Export as PDF…' })).toHaveCount(0)
  const download = page.waitForEvent('download')
  await menu.getByRole('menuitem', { name: 'Export as Markdown…' }).click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/\.md$/)
  expect(readFileSync((await file.path())!, 'utf8')).toContain(FILES_REPLY)
  expectNoErrors(seen)
})

const PLAN_TEXT = 'Ship the creation tab before the docs.'

test('Open in browser opens the creation in a tab of its own with no opener; Export there downloads', async ({ page, context }) => {
  test.setTimeout(180_000)
  const seen = watch(page, 'web-09')
  await openWorkspace(page, llm)
  const id = await page.evaluate(async text => {
    const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string | null>; createArtifact(ws: string, input: unknown): Promise<{ id: string }> } }).electronAPI
    const ws = (await api.getWindowWorkspace())!
    const created = await api.createArtifact(ws, { type: 'doc', name: 'WEB09 plan', description: 'A WEB-09 test creation.', icon: 'doc', content: `# WEB09 plan\n\n${text}\n` })
    return created.id
  }, PLAN_TEXT)
  await page.evaluate(route => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
  }, `artifacts/${id}`)
  await expect(page.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id)

  const opened = context.waitForEvent('page')
  await page.getByTestId('artifact-open-in-browser').first().click()
  const tab = await opened
  const tabSeen = watch(tab, 'web-09 creation')
  await tab.waitForLoadState()
  const address = new URL(tab.url())
  expect(address.pathname).toBe(`${DEV_RUNNER}/creation`)
  expect(address.searchParams.get('artifactWindow')).toBe(id)
  expect(await tab.evaluate(() => window.opener)).toBeNull()
  expect(context.pages()).toHaveLength(2)
  // A tab with no opener starts with its own session storage, so it asks for the development token
  await connect(tab, serverToken())
  await expect(tab.getByTestId('artifact-browser-window')).toBeVisible({ timeout: 60_000 })
  await expect(tab.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id, { timeout: 60_000 })
  // The browser view's toolbar: its version picker, Comment, Edit and Export
  await expect(tab.getByRole('combobox', { name: /^Version shown/ })).toHaveValue(/1/)
  await expect(tab.getByRole('combobox', { name: /^Version shown/ }).locator('option:checked')).toHaveText(/^Version 1\b/)
  await expect(tab.getByText(PLAN_TEXT).first()).toBeVisible({ timeout: 30_000 })

  await tab.getByRole('button', { name: 'Export', exact: true }).click()
  const download = tab.waitForEvent('download')
  await tab.getByRole('menuitem', { name: /^Markdown \(\.md\)/ }).click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/\.md$/)
  expect(readFileSync((await file.path())!, 'utf8')).toContain(PLAN_TEXT)

  // The download's notice goes on its own; axe reads the tab without it
  await expect(tab.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
  for (const width of [1280, 390]) {
    await tab.setViewportSize({ width, height: 800 })
    await expect(tab.getByTestId('artifact-browser-window')).toBeVisible()
    // Nothing of the toolbar is covered: the version picker and More are both inside the page
    const more = await tab.getByTestId('artifact-browser-more').boundingBox()
    const picker = await tab.getByRole('combobox', { name: /^Version shown/ }).boundingBox()
    expect(more!.x + more!.width, `More inside the page at ${width} px`).toBeLessThanOrEqual(width)
    expect(picker!.width, `the version picker at ${width} px`).toBeGreaterThan(40)
    if (process.env.WEB09_SHOTS) await tab.screenshot({ path: join(process.env.WEB09_SHOTS, `creation-tab-${width}.png`) })
    const violations = await seriousViolations(tab, '[data-testid="artifact-browser-window"]')
    expect(describeViolations(violations), `axe at ${width} px`).toBe('')
  }
  await tab.close()
  expectNoErrors(tabSeen)
  expectNoErrors(seen)
})

const FRAMES_ORIGIN = new URL(FRAME_PAGE).origin

test('a deck draws with its style\'s kit faces, read from <frames origin>/kit/fonts/, never kit:', async ({ page }) => {
  test.setTimeout(120_000)
  const seen = watch(page, 'web-09')
  const requests = requestLog(page)
  await openWorkspace(page, llm)
  const style = DESIGN_STYLES.find(s => s.id === 'editorial')!
  const deck = { title: 'WEB09 deck', theme: style.id, slides: [{ id: 'title', layout: 'title', title: 'Kit faces in the browser', subtitle: 'Read from the frames origin' }, { id: 'points', title: 'Two points', bullets: ['One', 'Two'] }] }
  const id = await page.evaluate(async content => {
    const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string | null>; createArtifact(ws: string, input: unknown): Promise<{ id: string }> } }).electronAPI
    const ws = (await api.getWindowWorkspace())!
    return (await api.createArtifact(ws, { type: 'slides', name: 'WEB09 deck', description: 'A WEB-09 kit fonts test.', icon: 'slides', content })).id
  }, JSON.stringify(deck))
  await page.evaluate(route => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
  }, `artifacts/${id}`)
  const viewer = page.getByTestId('slides-viewer')
  await expect(viewer).toHaveAttribute('data-slide-count', '2', { timeout: 30_000 })
  // The slide is an <img> of its SVG, which carries the faces as @font-face rules once they are read
  const stageSvg = () => viewer.evaluate(element => {
    const imgs = [...element.querySelectorAll('img')].filter(img => img.getBoundingClientRect().width > 0)
    const src = imgs.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]?.getAttribute('src') ?? ''
    if (src.startsWith('data:image/svg+xml;base64,')) return atob(src.slice('data:image/svg+xml;base64,'.length))
    return src.startsWith('data:image/svg+xml') ? decodeURIComponent(src.slice(src.indexOf(',') + 1)) : src
  })
  await expect.poll(async () => {
    const svg = await stageSvg()
    return [style.fonts.display, style.fonts.text].every(family => svg.includes(`@font-face{font-family:"${family}"`))
  }, { timeout: 30_000 }).toBe(true)
  expect(await stageSvg()).toMatch(new RegExp(`font-family:(?:&quot;|'|")${style.fonts.display}`))
  const fontRequests = requests.filter(url => url.includes('/kit/fonts/'))
  console.log(`[web-09] kit font requests: ${fontRequests.map(url => url.replace(FRAMES_ORIGIN, '<frames>')).join(', ')}`)
  expect(fontRequests.length).toBeGreaterThanOrEqual(2)
  expect(fontRequests.filter(url => !url.startsWith(`${FRAMES_ORIGIN}/kit/fonts/`))).toEqual([])
  expect(requests.filter(url => url.startsWith('kit:'))).toEqual([])
  if (process.env.WEB09_SHOTS) await page.screenshot({ path: join(process.env.WEB09_SHOTS, 'deck-kit-faces.png') })
  expectNoErrors(seen)
})

const BUDGET = JSON.stringify({ sheets: [{ name: 'Budget', cells: { A1: { v: 'Item' }, B1: { v: 'Cost' }, A2: { v: 'Gutters' }, B2: { v: 1200, fmt: 'currency' }, A3: { v: 'Total' }, B3: { f: 'SUM(B2:B2)', fmt: 'currency' } } }] })
/** The spreadsheet tool runs with uv (`xlsx_tool.py`'s own dependencies), as on the desktop and the cloud runner */
const HAS_UV = spawnSync('uv', ['--version']).status === 0

/** A workbook's parts; the two times `docProps/core.xml` gives (made, changed) are each build's own */
function workbookParts(bytes: Uint8Array): Record<string, string> {
  const parts: Record<string, string> = {}
  for (const [name, data] of Object.entries(unzipSync(bytes))) {
    const text = Buffer.from(data).toString(name.endsWith('.xml') || name.endsWith('.rels') ? 'utf8' : 'base64')
    parts[name] = name === 'docProps/core.xml' ? text.replace(/(<dcterms:(created|modified)[^>]*>)[^<]*/g, '$1') : text
  }
  return parts
}

test('Export of a creation: the Markdown and the XLSX are the bytes the desktop\'s export writes', async ({ page }) => {
  test.setTimeout(180_000)
  const seen = watch(page, 'web-09')
  await openWorkspace(page, llm)
  // The desktop's export writes into a folder with the same pipeline (server-core `exportArtifact`)
  const folder = mkdtempSync(join(tmpdir(), 'web09-exports-'))
  const made = await page.evaluate(async ({ plan, budget }) => {
    const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string | null>; createArtifact(ws: string, input: unknown): Promise<{ id: string }> } }).electronAPI
    const ws = (await api.getWindowWorkspace())!
    const doc = await api.createArtifact(ws, { type: 'doc', name: 'WEB09 export plan', description: 'A WEB-09 export test.', icon: 'doc', content: plan })
    const sheet = await api.createArtifact(ws, { type: 'sheet', name: 'WEB09 budget', description: 'A WEB-09 export test.', icon: 'table', content: budget })
    return { doc: doc.id, sheet: sheet.id }
  }, { plan: `# WEB09 export plan\n\n${PLAN_TEXT}\n\n- one\n- two ✓\n`, budget: BUDGET })

  const exports = [
    { id: made.doc, format: 'md', item: /^Markdown \(\.md\)/ },
    ...(HAS_UV ? [{ id: made.sheet, format: 'xlsx', item: /^Excel workbook \(\.xlsx\)/ }] : []),
  ]
  for (const { id, format, item } of exports) {
    await page.evaluate(route => {
      globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
    }, `artifacts/${id}`)
    await expect(page.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id)
    await page.getByTestId('artifact-export-menu').first().click()
    const download = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: item }).click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(new RegExp(`\\.${format}$`))
    const browser = readFileSync((await file.path())!)
    const written = await page.evaluate(async ({ id, format, folder }) => {
      const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string | null>; exportArtifact(ws: string, request: unknown): Promise<{ files: Array<{ path?: string }> }> } }).electronAPI
      const ws = (await api.getWindowWorkspace())!
      return (await api.exportArtifact(ws, { id, format, destination: 'folder', folder })).files[0]!.path!
    }, { id, format, folder })
    const desktop = readFileSync(written)
    console.log(`[web-09] ${format}: browser ${browser.length} bytes sha256 ${sha256(browser)}, folder export ${desktop.length} bytes sha256 ${sha256(desktop)}`)
    if (format === 'md') {
      expect(sha256(browser)).toBe(sha256(desktop))
    } else {
      // A workbook carries the time it was built (core.xml and each part's zip time): every part but those times is the same
      expect(workbookParts(browser)).toEqual(workbookParts(desktop))
      expect(Object.keys(workbookParts(browser))).toContain('xl/worksheets/sheet1.xml')
    }
    await page.keyboard.press('Escape')
  }
  expectNoErrors(seen)
})

test('Edit project MCP opens the folder\'s mcp.json in the app\'s editor', async ({ page }) => {
  test.setTimeout(120_000)
  const seen = watch(page, 'web-09')
  const sent = runnerFramesSent(page)
  await openWorkspace(page, llm, 'settings/mcp')
  // Shown in the browser now (it was left out until WEB-09): the runner opens the file, the app's editor shows it.
  // In the Settings dialog: WebKit can show the settings page underneath with its own button too
  await page.getByRole('dialog', { name: 'Settings' }).getByTestId('mcp-edit-project').click()
  // The editor opens behind Settings, as on the desktop: close Settings to see it
  await expect(page.getByText('mcp.json', { exact: true }).first()).toBeVisible({ timeout: 30_000 })
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0)
  await expect(page.getByText('"mcpServers": {}').first()).toBeVisible({ timeout: 30_000 })
  if (process.env.WEB09_SHOTS) await page.screenshot({ path: join(process.env.WEB09_SHOTS, 'mcp-json-editor.png') })
  expect(sent.some(frame => frame.includes('"mcpConfig:openFile"')), 'mcpConfig:openFile asked of the runner').toBe(true)
  expectNoErrors(seen)
})
