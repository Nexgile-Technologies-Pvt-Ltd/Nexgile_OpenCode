/**
 * EDT-3's prototypes and videos in a spec document, on the local stack (a fresh organisation per test, SPC-16's
 * `specsTeam`):
 *
 * - AC1, isolation: an Editor inserts checkout.html with **Insert prototype or video**; it is stored as
 *   `[checkout.html](/api/v1/orgs/<org>/attachments/<id>){embed}` and drawn in a frame of the frames origin. The page's
 *   own scripts try the app: `document.cookie`, `localStorage`, `parent.document.cookie` and `top.document` throw
 *   `SecurityError`, `fetch('/api/v1/me')` and `fetch('<app>/api/v1/me')` are refused by the frame's policy (and no
 *   such request leaves the frame); the note under it names `fetch()`.
 * - Interact: before **Interact** a click where the Pay button is reaches the shield, not the page; after it, a click
 *   pays and typing reaches the page's input; **Stop interacting** gives the pointer back. **Full screen** shows it on
 *   the whole screen. The handle resizes it with the mouse and the keyboard (160 to 2,000 pixels).
 * - Video: a 20 MB MP4 (VP9) uploads past the 10 MB of an image, plays from object storage (a ranged read), and plays
 *   for a Viewer too.
 * - Viewer: sees and uses the prototype (Interact, Pay) but has no Replace. The Editor's Replace refuses a picture and
 *   points the block at another prototype (its label follows the file's name), which the Viewer's page then shows.
 *   Suggesting (an Editor's, and a Commenter's, whose editor takes typing as drafts) hides Insert prototype or video
 *   and Replace, and a dropped prototype is refused with "Pictures, prototypes and videos are added in Editing mode."
 * - An embed of another organisation is "from elsewhere" and nothing is requested; axe finds nothing serious.
 *
 * The video: `ffmpeg` (when it is on the PATH) encodes 20 MB of VP9 at test time; otherwise the 3-second VP9 clip of
 * `fixtures/clip-vp9.mp4` (42 KB) is padded to 20 MB with an MP4 `free` box. Playwright's Chromium has no H.264, so
 * VP9 in MP4. Firefox and WebKit are not run in the development container.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Frame, Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { originOf, stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { expectDocumentAction, expectNoDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { clientOf, expect, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, editorSpec, openDocument, seedDocument, untilStored, type EditorSpec } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const COMMENTER = 'member@acme.test'

const APP = originOf(stack.web)
const MiB = 1024 * 1024

const REQUIREMENTS = ['# Requirements Document', '', '## Introduction', '', 'The checkout flow.', '', '## Prototype', '', 'Prototypes go here.', ''].join('\n')

/** The checkout prototype: a Pay button and an input, and the probes of WEB-13's escape page against the app. */
const CHECKOUT = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Checkout</title>
<style>body { margin: 0; padding: 16px; font: 16px/1.5 system-ui, sans-serif; } button { font-size: 18px; padding: 8px 24px; }</style>
<script>
  var results = { refused: [] };
  function publish() { document.documentElement.dataset.results = JSON.stringify(results); }
  function probe(name, run) {
    try { results[name] = 'allowed: ' + String(run()).slice(0, 60); } catch (error) { results[name] = error && error.name ? error.name : String(error); }
    publish();
  }
  document.addEventListener('securitypolicyviolation', function (event) { results.refused.push(event.effectiveDirective + ' ' + event.blockedURI); publish(); });
</script>
</head>
<body>
<h1>Checkout</h1>
<button id="pay" type="button">Pay</button>
<p id="state">Not paid</p>
<label>Name on card <input id="name"></label>
<script>
  document.getElementById('pay').addEventListener('click', function () { document.getElementById('state').textContent = 'Paid'; });
  probe('cookie', function () { return document.cookie; });
  probe('localStorage', function () { return window.localStorage.length; });
  probe('parentCookie', function () { return parent.document.cookie; });
  probe('topDocument', function () { return top.document.title; });
  var pending = 2;
  function fetched(name, outcome) { results[name] = outcome; publish(); if (--pending === 0) { results.done = true; publish(); } }
  fetch('${APP}/api/v1/me', { credentials: 'include' }).then(function (r) { fetched('fetchApp', 'answered ' + r.status); }, function (e) { fetched('fetchApp', e.name); });
  fetch('/api/v1/me').then(function (r) { fetched('fetchRelative', 'answered ' + r.status); }, function (e) { fetched('fetchRelative', e.name); });
</script>
</body>
</html>
`

/**
 * What the frame's policy and sandbox make the browser log; the probes cause them on purpose. Firefox words a refusal
 * by the policy "Content-Security-Policy: The page's settings blocked…", Chromium and WebKit "Content Security Policy"
 * (#825).
 */
const PROBE_ERRORS = /Content[- ]Security[- ]Policy|Refused to connect|Failed to fetch|SecurityError|Blocked a frame|sandboxed|frames\/frame\.html|access control checks/i

const EMBED_LINK = /\[([^\]]*)\]\(\/api\/v1\/orgs\/([0-9a-f-]{36})\/attachments\/([0-9a-f-]{36})\)\{embed\}/g
/** The attachment ids of the embed lines of the Markdown, of the organisation `orgId` only. */
const embedIds = (markdown: string, orgId?: string) => [...markdown.matchAll(EMBED_LINK)].filter(m => !orgId || m[2] === orgId).map(m => m[3]!)

// ---- files ----

/** An MP4 made `size` bytes long with a top-level `free` box after its boxes (players skip it). */
function padMp4(bytes: Buffer, size: number): Buffer {
  if (bytes.length >= size) return bytes
  const pad = size - bytes.length
  const head = Buffer.alloc(8)
  head.writeUInt32BE(pad, 0)
  head.write('free', 4, 'ascii')
  return Buffer.concat([bytes, head, Buffer.alloc(pad - 8)])
}

/** A 20 MB MP4 of VP9: encoded by ffmpeg when it is there, else the committed clip padded (see the file's comment). */
function twentyMegabyteVideo(): { buffer: Buffer; encoded: boolean } {
  const size = 20 * MiB
  const probe = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' })
  if (probe.status === 0) {
    const dir = mkdtempSync(join(tmpdir(), 'edt3-video-'))
    try {
      const out = join(dir, 'demo.mp4')
      const made = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24,noise=alls=40:allf=t', '-t', '44', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '4M', '-minrate', '4M', '-maxrate', '4M', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-f', 'mp4', out], { encoding: 'utf8', timeout: 120_000 })
      if (made.status === 0) return { buffer: padMp4(readFileSync(out), size), encoded: true }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  return { buffer: padMp4(readFileSync(fileURLToPath(new URL('./fixtures/clip-vp9.mp4', import.meta.url))), size), encoded: false }
}

// ---- the page ----

const embeds = (page: Page) => editorContent(page).locator('[data-spec-embed]')
const embed = (page: Page, state: string) => editorContent(page).locator(`[data-spec-embed="${state}"]`)

/** Insert prototype or video in the document toolbar, with `file` picked in the file chooser. */
async function insertEmbed(page: Page, file: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  const chooser = page.waitForEvent('filechooser')
  await runDocumentAction(page, 'attachments.insert-embed')
  await (await chooser).setFiles(file)
}

/** The prototype's frame (on the frames origin), once its page has loaded. */
async function prototypeFrame(page: Page): Promise<Frame> {
  const element = await embed(page, 'prototype').locator('iframe[data-embed-frame]').elementHandle({ timeout: 30_000 })
  await expect.poll(async () => (await element!.contentFrame())?.url() ?? '', { timeout: 15_000 }).toContain('/frame.html')
  const frame = (await element!.contentFrame())!
  await expect(frame.locator('#pay')).toBeVisible({ timeout: 15_000 })
  return frame
}

/** The middle of `locator` in the page's coordinates, scrolled into view first. */
async function middleOf(locator: Locator): Promise<{ x: number; y: number }> {
  // Chromium draws nothing in a frame of another origin that is out of view, and Playwright scrolls to an element only
  // after it was drawn twice: the frame comes into view first
  const frame = await (await locator.elementHandle())!.ownerFrame()
  if (frame?.parentFrame()) await (await frame.frameElement()).scrollIntoViewIfNeeded()
  await locator.scrollIntoViewIfNeeded()
  const box = (await locator.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** A click of the page's own pointer where `locator` (in the frame) is: what lies on top there gets it. */
async function clickWhere(page: Page, locator: Locator): Promise<void> {
  const at = await middleOf(locator)
  await page.mouse.click(at.x, at.y)
}

/** Drops a file of `text/html` named `name` on the document's first paragraph, as a file dragged in from the desktop. */
async function dropFile(page: Page, name: string, html: string): Promise<void> {
  await page.evaluate(([fileName, body]) => {
    // a paragraph of the text, not the line under the title that says who looks after the page
    const target = [...document.querySelectorAll('[data-spec-editor-content] p')].find(one => !one.closest('[contenteditable="false"]'))!
    const box = target.getBoundingClientRect()
    const data = new DataTransfer()
    data.items.add(new File([body!], fileName!, { type: 'text/html' }))
    const at = { clientX: box.left + 5, clientY: box.top + 5, bubbles: true, cancelable: true, dataTransfer: data }
    target.dispatchEvent(new DragEvent('dragenter', at))
    target.dispatchEvent(new DragEvent('dragover', at))
    target.dispatchEvent(new DragEvent('drop', at))
  }, [name, html] as const)
}

const stageHeight = (page: Page, state: string) => embed(page, state).locator('[data-embed-stage]').evaluate(el => Math.round(el.getBoundingClientRect().height))

async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1], key: string, markdown = REQUIREMENTS): Promise<{ target: EditorSpec; documentId: string }> {
  const target = await editorSpec(team, roles, key)
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, markdown)
  return { target, documentId }
}

// ---- AC1: isolation, Interact, full screen, resize ----

test('AC1: checkout.html is inserted and drawn on the frames origin; its scripts reach neither the app\'s cookies nor its API; Interact, full screen and resize work', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' }, 'EM')
  const person = team.people[EDITOR]!
  const editor = person.page
  person.consoleGuard.allow(PROBE_ERRORS)
  const fromFrames: string[] = []
  editor.on('request', (request) => {
    if (request.frame() !== editor.mainFrame()) fromFrames.push(request.url())
  })
  await openDocument(editor, team, target, 'requirements')
  await caretAtEndOf(editor, 'Prototypes go here.')
  await insertEmbed(editor, { name: 'checkout.html', mimeType: 'text/html', buffer: Buffer.from(CHECKOUT) })

  // stored as its own line, after the paragraph the caret was in
  const stored = await untilStored(team, documentId, md => embedIds(md, team.orgId).length === 1, 'one embed line')
  const [id] = embedIds(stored, team.orgId)
  expect(stored).toContain(`Prototypes go here.\n\n[checkout.html](/api/v1/orgs/${team.orgId}/attachments/${id}){embed}\n`)
  await expect(embed(editor, 'prototype')).toHaveCount(1, { timeout: 30_000 })
  await expect(embed(editor, 'prototype').locator('[data-embed-label]')).toHaveText('checkout.html')

  // the frame is the frames origin's, sandboxed without the app's origin
  const iframe = embed(editor, 'prototype').locator('iframe[data-embed-frame]')
  expect(originOf((await iframe.getAttribute('src'))!)).toBe(originOf(stack.frames))
  const sandbox = (await iframe.getAttribute('sandbox'))!.split(/\s+/)
  expect(sandbox).toContain('allow-scripts')
  expect(sandbox).not.toContain('allow-same-origin')
  expect(sandbox).not.toContain('allow-top-navigation')
  const frame = await prototypeFrame(editor)

  // the probes: no cookie, no storage, nothing of the app's window, both fetches refused by the frame's policy
  const root = frame.locator('html')
  await expect(root).toHaveAttribute('data-results', /"done":true/, { timeout: 15_000 })
  const resultsNow = async () => JSON.parse((await root.getAttribute('data-results'))!) as Record<string, unknown> & { refused: string[] }
  await expect.poll(async () => (await resultsNow()).refused).toEqual(expect.arrayContaining([`connect-src ${APP}/api/v1/me`]))
  const results = await resultsNow()
  console.log(`[edt-3] the prototype's probes: ${JSON.stringify(results)}`)
  expect(results.cookie).toBe('SecurityError')
  expect(results.localStorage).toBe('SecurityError')
  expect(results.parentCookie).toBe('SecurityError')
  expect(results.topDocument).toBe('SecurityError')
  expect(results.fetchApp).toBe('TypeError')
  expect(results.fetchRelative).toBe('TypeError')
  expect(results.refused.some(r => r.startsWith('connect-src ') && r.endsWith('/api/v1/me') && !r.includes(APP))).toBe(true)
  // and no request for the API left the frame
  expect(fromFrames.filter(u => u.includes('/api/'))).toEqual([])
  // what it tries to reach is named under it
  await expect(embed(editor, 'prototype').locator('[data-embed-reaches]')).toContainText('fetch()')

  // Interact: before it, a click where Pay is lands on the shield; after it, the click pays and typing reaches the page
  await clickWhere(editor, frame.locator('#pay'))
  await holds(() => frame.locator('#state').textContent(), 'Not paid', 800, 'the prototype before Interact')
  // that click selected the block
  await expect(embed(editor, 'prototype')).toHaveClass(/ProseMirror-selectednode/)
  const interact = embed(editor, 'prototype').locator('[data-embed-interact]')
  await expect(interact).toHaveText(en('specs.editor.embeds.interact'))
  await interact.click()
  await expect(interact).toHaveAttribute('aria-pressed', 'true')
  await expect(interact).toHaveText(en('specs.editor.embeds.stopInteracting'))
  await expect(embed(editor, 'prototype').locator('[data-embed-shield]')).toBeHidden()
  await clickWhere(editor, frame.locator('#pay'))
  await expect(frame.locator('#state')).toHaveText('Paid')
  await clickWhere(editor, frame.locator('#name'))
  await editor.keyboard.type('Ada Lovelace')
  await expect(frame.locator('#name')).toHaveValue('Ada Lovelace')
  // the document's text was not touched by the typing
  expect(await editorContent(editor).textContent()).not.toContain('Ada Lovelace')
  // a click outside the block gives the pointer back
  await editorContent(editor).getByText('The checkout flow.').click()
  await expect(interact).toHaveAttribute('aria-pressed', 'false')
  await expect(embed(editor, 'prototype').locator('[data-embed-shield]')).toBeVisible()
  // Escape on its buttons does too
  await interact.click()
  await expect(interact).toHaveAttribute('aria-pressed', 'true')
  await interact.focus()
  await editor.keyboard.press('Escape')
  await expect(interact).toHaveAttribute('aria-pressed', 'false')

  // Full screen: the stage fills the screen, ready to use; Escape leaves it
  await embed(editor, 'prototype').locator('[data-embed-fullscreen]').click()
  await expect.poll(() => editor.evaluate(() => document.fullscreenElement?.hasAttribute('data-embed-stage') ?? false)).toBe(true)
  await expect(embed(editor, 'prototype')).toHaveAttribute('data-fullscreen', '')
  await expect(interact).toHaveAttribute('aria-pressed', 'true')
  await editor.evaluate(() => document.exitFullscreen())
  await expect.poll(() => editor.evaluate(() => document.fullscreenElement === null)).toBe(true)
  await expect(embed(editor, 'prototype')).not.toHaveAttribute('data-fullscreen', '')

  // resize: 480 by default; the handle's arrows step 40, Home and End go to the bounds, a drag follows the pointer
  const handle = embed(editor, 'prototype').locator('[data-embed-resize]')
  expect(await stageHeight(editor, 'prototype')).toBe(480)
  await expect(handle).toHaveAttribute('role', 'separator')
  await expect(handle).toHaveAttribute('aria-label', en('specs.editor.embeds.resize'))
  await handle.focus()
  await editor.keyboard.press('ArrowDown')
  await expect.poll(() => stageHeight(editor, 'prototype')).toBe(520)
  await expect(handle).toHaveAttribute('aria-valuenow', '520')
  await editor.keyboard.press('ArrowUp')
  await editor.keyboard.press('ArrowUp')
  await expect.poll(() => stageHeight(editor, 'prototype')).toBe(440)
  await editor.keyboard.press('Home')
  await expect.poll(() => stageHeight(editor, 'prototype')).toBe(160)
  await editor.keyboard.press('ArrowUp')
  await expect.poll(() => stageHeight(editor, 'prototype')).toBe(160)
  await editor.keyboard.press('End')
  await expect.poll(() => stageHeight(editor, 'prototype')).toBe(2000)
  // the drag goes up from 2,000, so the pointer stays inside the window: the block ends near the window's bottom, and
  // headless Firefox reports a captured pointer's move past that edge at screen y 0, which reads as the smallest height
  // (#825)
  await handle.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const grip = await middleOf(handle)
  expect(grip.y).toBeGreaterThan(200)
  await editor.mouse.move(grip.x, grip.y)
  await editor.mouse.down()
  await editor.mouse.move(grip.x, grip.y - 150, { steps: 5 })
  await editor.mouse.up()
  await expect.poll(() => stageHeight(editor, 'prototype')).toBe(1850)
  // the height is the person's own: the document did not change
  await holds(async () => embedIds(await untilStored(team, documentId, () => true, 'the document')).length, 1, 500, 'one embed')
  // (the embed line's ids left out: a random id may hold the digits 1850)
  expect((await untilStored(team, documentId, () => true, 'the document')).replace(EMBED_LINK, '[embed]')).not.toMatch(/height|1850/)
  await expectNoSeriousViolations(editor)
})

// ---- the video ----

test('a 20 MB MP4 uploads past an image\'s 10 MB and plays from object storage, for the Editor and a Viewer; the Viewer has no Replace', async ({ browser, browserName, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' }, 'VD')
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const video = twentyMegabyteVideo()
  console.log(`[edt-3] video: ${video.buffer.length} bytes, ${video.encoded ? 'encoded by ffmpeg' : 'the committed clip, padded'}`)
  expect(video.buffer.length).toBeGreaterThanOrEqual(20 * MiB)
  const media: Array<{ url: string; status: number; type: string }> = []
  editor.on('response', (response) => {
    const type = response.request().resourceType()
    if (type === 'media' || type === 'other') media.push({ url: response.url(), status: response.status(), type })
  })

  await openDocument(editor, team, target, 'requirements')
  await caretAtEndOf(editor, 'Prototypes go here.')
  await insertEmbed(editor, { name: 'demo.mp4', mimeType: 'video/mp4', buffer: video.buffer })
  // the placeholder says how far the upload is, then the video takes its place
  await expect(editor.locator('[data-embed-upload]')).toHaveCount(1)
  await expect(embed(editor, 'video')).toHaveCount(1, { timeout: 120_000 })
  await expect(editor.locator('[data-embed-upload]')).toHaveCount(0)
  const stored = await untilStored(team, documentId, md => embedIds(md, team.orgId).length === 1, 'the video\'s line')
  const [id] = embedIds(stored, team.orgId)
  expect(stored).toContain(`[demo.mp4](/api/v1/orgs/${team.orgId}/attachments/${id}){embed}`)
  const info = await clientOf(team, team.people[VIEWER]!).call('specs.attachments.info', { params: { orgId: team.orgId, attachmentId: id! } })
  expect([info.status, info.contentType, info.sizeBytes]).toEqual(['ready', 'video/mp4', video.buffer.length])

  const plays = async (page: Page) => {
    const player = embed(page, 'video').locator('video[data-embed-video]')
    await expect(player).toHaveAttribute('controls', '')
    // in view, as a person sees it before pressing play: WebKit holds a muted video a script plays while it is partly
    // out of the window (its time stays at 0), and the Viewer's page opens with the player below the fold (#826)
    await player.evaluate((v: HTMLVideoElement) => v.scrollIntoView({ block: 'center' }))
    await player.evaluate(async (v: HTMLVideoElement) => {
      v.muted = true
      await v.play()
    })
    await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(1)
    return player.evaluate((v: HTMLVideoElement) => ({ ready: v.readyState, width: v.videoWidth, height: v.videoHeight, duration: Math.round(v.duration), error: v.error?.code ?? null }))
  }
  const editorSaw = await plays(editor)
  console.log(`[edt-3] the Editor's player: ${JSON.stringify(editorSaw)}`)
  expect(editorSaw.error).toBeNull()
  expect(editorSaw.ready).toBeGreaterThanOrEqual(3)
  expect(editorSaw.width).toBeGreaterThan(0)
  expect(editorSaw.duration).toBeGreaterThanOrEqual(3)
  // the bytes come from object storage: the player's address is the attachment's, which sends it there
  expect(await embed(editor, 'video').locator('video[data-embed-video]').evaluate((v: HTMLVideoElement) => new URL(v.currentSrc).pathname)).toBe(info.url)
  const fromStorage = media.filter(m => originOf(m.url) === originOf(stack.objectStorage))
  console.log(`[edt-3] the player's reads from object storage (${browserName}): ${JSON.stringify(fromStorage.map(m => `${m.type} ${m.status}`))}`)
  expect(fromStorage.length).toBeGreaterThan(0)
  // a range at a time: Chromium and Firefox show the player's ranged reads (206). WebKit's player reads through its
  // media stack, which Playwright reports as one read of type "other" with a 200 (#826): there, object storage is asked
  // for a range directly
  if (browserName !== 'webkit') expect(fromStorage.some(m => m.type === 'media' && m.status === 206)).toBe(true)
  const sent = await editor.request.get(new URL(info.url, stack.web).href, { maxRedirects: 0 })
  expect(sent.status()).toBe(302)
  const storage = sent.headers().location!
  expect(originOf(storage)).toBe(originOf(stack.objectStorage))
  const ranged = await editor.request.get(storage, { headers: { Range: 'bytes=0-1023' } })
  expect([ranged.status(), ranged.headers()['content-range'], (await ranged.body()).length]).toEqual([206, `bytes 0-1023/${video.buffer.length}`, 1024])

  // full screen shows the player itself
  await embed(editor, 'video').locator('[data-embed-fullscreen]').click()
  await expect.poll(() => editor.evaluate(() => document.fullscreenElement?.tagName ?? '')).toBe('VIDEO')
  await editor.evaluate(() => document.exitFullscreen())
  // its handle: 360 by default
  expect(await stageHeight(editor, 'video')).toBe(360)
  await embed(editor, 'video').locator('[data-embed-resize]').focus()
  await editor.keyboard.press('Shift+ArrowDown')
  await expect.poll(() => stageHeight(editor, 'video')).toBe(520)

  // a Viewer: the same video plays; no Replace; no Insert prototype or video
  await openDocument(viewer, team, target, 'requirements')
  await expect(embed(viewer, 'video')).toHaveCount(1, { timeout: 30_000 })
  const viewerSaw = await plays(viewer)
  expect([viewerSaw.error, viewerSaw.ready >= 3]).toEqual([null, true])
  await expect(embed(viewer, 'video').locator('[data-embed-replace]')).toBeHidden()
  await expect(embed(editor, 'video').locator('[data-embed-replace]')).toBeVisible()
  await expectNoDocumentAction(viewer, 'attachments.insert-embed')
  await expectNoSeriousViolations(viewer)
  // whoever comes to the player with the keyboard sees where they are: the stage cuts off what reaches out of it, so the line is its own
  await viewer.keyboard.press('Tab')
  await embed(viewer, 'video').locator('video[data-embed-video]').focus()
  await expect(embed(viewer, 'video').locator('[data-embed-stage]')).toHaveCSS('outline-style', 'solid')
})

// ---- a Viewer, Suggesting, elsewhere ----

test('a Viewer uses the prototype but cannot replace it; Suggesting (an Editor\'s and a Commenter\'s) hides Insert and Replace and refuses a dropped prototype; an embed of another organisation is never requested', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: COMMENTER, orgRole: 'editor' }])
  // the document starts with an embed of another organisation's attachment
  const foreign = `/api/v1/orgs/${crypto.randomUUID()}/attachments/${crypto.randomUUID()}`
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer', [COMMENTER]: 'commenter' }, 'VW', `${REQUIREMENTS}\n[elsewhere.html](${foreign}){embed}\n`)
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  for (const email of [EDITOR, VIEWER, COMMENTER]) team.people[email]!.consoleGuard.allow(PROBE_ERRORS)

  await openDocument(editor, team, target, 'requirements')
  await expect(embed(editor, 'blocked')).toHaveCount(1)
  await caretAtEndOf(editor, 'Prototypes go here.')
  await insertEmbed(editor, { name: 'checkout.html', mimeType: 'text/html', buffer: Buffer.from(CHECKOUT) })
  const stored = await untilStored(team, documentId, md => embedIds(md, team.orgId).length === 1, 'the prototype\'s line')
  expect(stored).toContain(`[elsewhere.html](${foreign}){embed}`)

  const asked: string[] = []
  viewer.on('request', request => asked.push(new URL(request.url()).pathname))
  await openDocument(viewer, team, target, 'requirements')
  await expect(embeds(viewer)).toHaveCount(2, { timeout: 30_000 })
  await expect(embed(viewer, 'blocked')).toContainText(en('specs.editor.embeds.blocked'))
  await expect(embed(viewer, 'blocked').locator('[role="img"]')).toHaveAttribute('aria-label', `elsewhere.html: ${en('specs.editor.embeds.blocked')}`)
  // the Viewer interacts with the prototype
  const frame = await prototypeFrame(viewer)
  await embed(viewer, 'prototype').locator('[data-embed-interact]').click()
  await clickWhere(viewer, frame.locator('#pay'))
  await expect(frame.locator('#state')).toHaveText('Paid')
  // but has no Replace, and no Insert prototype or video
  await expect(embed(viewer, 'prototype').locator('[data-embed-replace]')).toBeHidden()
  await expectNoDocumentAction(viewer, 'attachments.insert-embed')
  await holds(() => asked.filter(p => p.startsWith(foreign)), [], 1_000, 'requests for the other organisation\'s embed')
  await expectNoSeriousViolations(viewer)

  // the Editor replaces it: a picture is refused with what a document takes; another prototype takes its place, and
  // the label (the old file's name) follows the new file's; the Viewer's page follows
  const [firstId] = embedIds(stored, team.orgId)
  const replace = embed(editor, 'prototype').locator('[data-embed-replace]')
  let chooser = editor.waitForEvent('filechooser')
  await replace.click()
  await (await chooser).setFiles({ name: 'shot.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) })
  await expect(embed(editor, 'prototype').locator('[data-embed-status][data-failed]')).toHaveText(en('specs.editor.embeds.typeNotAllowed'))
  chooser = editor.waitForEvent('filechooser')
  await replace.click()
  await (await chooser).setFiles({ name: 'checkout-v2.html', mimeType: 'text/html', buffer: Buffer.from(CHECKOUT.replace('<h1>Checkout</h1>', '<h1>Checkout, second try</h1>')) })
  await expect(embed(editor, 'prototype').locator('[data-embed-label]')).toHaveText('checkout-v2.html', { timeout: 30_000 })
  const replaced = await untilStored(team, documentId, md => embedIds(md, team.orgId).length === 1 && embedIds(md, team.orgId)[0] !== firstId, 'the new prototype')
  expect(replaced).toContain(`[checkout-v2.html](/api/v1/orgs/${team.orgId}/attachments/${embedIds(replaced, team.orgId)[0]}){embed}`)
  expect(replaced).toContain(`[elsewhere.html](${foreign}){embed}`)
  await expect(embed(viewer, 'prototype').locator('[data-embed-label]')).toHaveText('checkout-v2.html', { timeout: 15_000 })
  const second = await prototypeFrame(viewer)
  await expect(second.locator('h1')).toHaveText('Checkout, second try')

  // a Commenter opens in Suggesting, where the editor takes typing (as drafts sent to the server): the prototype
  // works, but there is no Replace and no Insert prototype or video, and a dropped prototype is refused as any drop is
  // in their Suggesting (SPC-04), with nothing uploaded
  const commenter = team.people[COMMENTER]!.page
  const posted: string[] = []
  commenter.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.includes('/attachments')) posted.push(request.url())
  })
  await openDocument(commenter, team, target, 'requirements')
  await expect(commenter.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await expect(editorContent(commenter)).toHaveAttribute('contenteditable', 'true')
  const theirs = await prototypeFrame(commenter)
  await expect(theirs.locator('h1')).toHaveText('Checkout, second try')
  await expect(embed(commenter, 'prototype').locator('[data-embed-replace]')).toBeHidden()
  await expectNoDocumentAction(commenter, 'attachments.insert-embed')
  await dropFile(commenter, 'third.html', CHECKOUT)
  await expect(commenter.locator('[data-edit-refused="specs.suggestions.refused.drop"]')).toContainText(en('specs.suggestions.refused.drop'))
  await expect(commenter.locator('[data-embed-upload]')).toHaveCount(0)
  await holds(() => posted, [], 1_000, 'uploads from the Commenter\'s page')

  // the Editor, in Suggesting: no Insert prototype or video, no Replace; a dropped prototype is refused
  await editor.reload()
  await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(embed(editor, 'prototype').locator('[data-embed-replace]')).toBeVisible()
  await expectDocumentAction(editor, 'attachments.insert-embed')
  await editor.keyboard.press('Control+Alt+KeyS')
  await expect(editor.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await expect(embed(editor, 'prototype').locator('[data-embed-replace]')).toBeHidden()
  await expectNoDocumentAction(editor, 'attachments.insert-embed')
  const before = await untilStored(team, documentId, () => true, 'the document')
  // far down the document, where its top is out of sight, the reason is still in sight
  await editor.locator('[data-frame-scroll]').evaluate((text) => { text.scrollTop = text.scrollHeight })
  expect(await editor.locator('[data-frame-scroll]').evaluate((text) => text.scrollTop)).toBeGreaterThan(0)
  await dropFile(editor, 'second.html', CHECKOUT)
  await expect(editor.locator('[data-edit-refused="specs.editor.embeds.editingOnly"]')).toContainText(en('specs.editor.embeds.editingOnly'))
  await expect(editor.locator('[data-edit-refused="specs.editor.embeds.editingOnly"]')).toBeInViewport()
  await expect(editor.locator('[data-embed-upload]')).toHaveCount(0)
  await holds(async () => embedIds(await untilStored(team, documentId, () => true, 'the document')).length, embedIds(before).length, 1_500, 'the embeds of the document')
  expect(embedIds(before)).toHaveLength(2)
})
