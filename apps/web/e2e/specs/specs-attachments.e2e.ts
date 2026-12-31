/**
 * SPC-17's images and attachments on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - AC1, AC8, AC2: an Editor pastes a screenshot into requirements.md; the image reaches the Owner, who is editing the
 *   same document in another browser, within 1 s of it appearing for the Editor, and a Viewer's browser loads it. The
 *   stored Markdown holds `![](/api/v1/orgs/<org>/attachments/<id>)`; a pasted HTML `img` with a base64 PNG is
 *   uploaded the same way, so the stored Markdown never holds `data:`.
 * - AC16: Markdown with an attachment URL of another organisation and of another project shows a placeholder ("from
 *   another project", or "no longer available" for a person who cannot read that project), and the browser never
 *   requests either URL; an image of another organisation in pasted HTML is left out of the paste.
 * - AC4, AC5: a Commenter replies to a thread with two images; a Viewer sees both thumbnails. An Editor attaches a
 *   `.log` file to a work item, which is listed on its page and downloads with the same bytes.
 * - AC11, AC14: past the storage quota Insert image shows "Your organisation's storage has too little space left"; with `cloud.uploads`
 *   off for the organisation "Uploads are paused for now", and the image already there still shows. With storage
 *   unreachable from the browser the placeholder says "Upload failed" with Retry and the Owner sees nothing; once it is
 *   reachable, Retry inserts the image once.
 * - C15: axe finds nothing serious with a placeholder, the comment composer's Attach and the item's Attachments; Insert
 *   image, Retry and Remove work with the keyboard.
 *
 * The files are made here: PNGs of a few pixels, and a log of plain text. Firefox and WebKit are not run in the
 * development container; the suite has no browser-specific code.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import type { Page } from '@playwright/test'
import { isPlatformApiError, type SpecCommentThread } from '@nexgile/platform-client'
import { savedAt } from '../support/downloads.ts'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { expectDocumentAction, focusDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { clientOf, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, editorSpec, openDocument, pasteHtml, seedDocument, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'

const REQUIREMENTS = ['# Requirements Document', '', '## Introduction', '', 'People switch the app to dark mode.', '', '## Requirements', '', 'Screenshots go here.', ''].join('\n')

/** Polls often enough to measure AC1's 1 s. */
const soon = (timeout = 30_000) => ({ timeout, intervals: [20] })
const ATTACHMENT_LINK = /!\[[^\]]*\]\(\/api\/v1\/orgs\/[0-9a-f-]{36}\/attachments\/([0-9a-f-]{36})\)/g

// ---- files ----

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const b of bytes) crc = CRC_TABLE[(crc ^ b) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4)
  head.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([head, body, crc])
}

/** A real PNG of one colour (RGB), small enough to upload in a blink. */
function png(width: number, height: number, rgb: [number, number, number]): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3)
  const pixels = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

// ---- the page ----

/** A paste of an image file into the editor, as the browser sends a screenshot from the clipboard. */
async function pasteImage(page: Page, name: string, bytes: Buffer): Promise<void> {
  await page.evaluate(({ name, base64 }) => {
    const target = document.querySelector('[data-spec-editor-content]')!
    const data = new DataTransfer()
    data.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], name, { type: 'image/png' }))
    // Firefox's ClipboardEvent drops the clipboardData it is given: set it on the event (as pasteHtml does)
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    if (event.clipboardData !== data) Object.defineProperty(event, 'clipboardData', { value: data })
    target.dispatchEvent(event)
  }, { name, base64: bytes.toString('base64') })
}

/** Insert image in the document toolbar, with the files picked in the browser's file chooser. */
async function insertImage(page: Page, files: Array<{ name: string; buffer: Buffer }>): Promise<void> {
  const chooser = page.waitForEvent('filechooser')
  await runDocumentAction(page, 'attachments.insert-image')
  await (await chooser).setFiles(files.map(f => ({ name: f.name, mimeType: 'image/png', buffer: f.buffer })))
}

const images = (page: Page) => editorContent(page).locator('[data-spec-image]')
const shownImages = (page: Page) => editorContent(page).locator('[data-spec-image="image"] img')
const placeholders = (page: Page) => page.locator('[data-image-upload]')

/** Whether every image the editor draws has loaded (a decoded picture, not a broken one). */
async function allLoaded(page: Page): Promise<boolean> {
  return shownImages(page).evaluateAll(list => list.length > 0 && list.every(i => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0))
}

/**
 * What the create route answers the Editor for a small image on the document right now (201, or the error's status).
 * An upload made this way is never sent: it stays `uploading` and is swept after a day, and never enters the document.
 */
async function createAnswer(team: SpecsTeam, documentId: string, target: EditorSpec): Promise<number> {
  try {
    await clientOf(team, team.people[EDITOR]!).call('specs.attachments.create', {
      params: { orgId: team.orgId, projectId: target.project.id },
      body: { targetType: 'document', targetId: documentId, name: 'probe.png', contentType: 'image/png', sizeBytes: 16, sha256: '0'.repeat(64) },
    }, { idempotencyKey: crypto.randomUUID() })
    return 201
  } catch (error) {
    if (isPlatformApiError(error)) return error.status
    throw error
  }
}

const linkedIds = (markdown: string) => [...markdown.matchAll(ATTACHMENT_LINK)].map(m => m[1]!)

async function setUp(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1], key = 'AT'): Promise<{ target: EditorSpec; documentId: string }> {
  const target = await editorSpec(team, roles, key)
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  return { target, documentId }
}

// ---- AC1, AC8, AC2 ----

test('AC1, AC8: an Editor pastes a screenshot; the Owner editing the same document sees it within 1 s, a Viewer loads it, and the stored Markdown holds its URL, never data:', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  const owner = team.owner.page
  await openDocument(editor, team, target, 'requirements')
  await openDocument(owner, team, target, 'requirements')
  await openDocument(viewer, team, target, 'requirements')

  // The Editor pastes a screenshot after "Screenshots go here."
  await caretAtEndOf(editor, 'Screenshots go here.')
  await pasteImage(editor, 'screenshot.png', png(64, 40, [30, 120, 200]))
  // only the Editor sees the placeholder; nothing is written until the image is ready
  await expect(placeholders(editor)).toHaveCount(1)
  await expect(placeholders(owner)).toHaveCount(0)
  await expect.poll(() => images(editor).count(), soon()).toBe(1)
  const insertedAt = Date.now()
  await expect(placeholders(editor)).toHaveCount(0)

  // The Owner, editing the same document, has it within 1 s
  await expect.poll(() => images(owner).count(), soon(10_000)).toBe(1)
  const seenAfter = Date.now() - insertedAt
  expect(seenAfter, `the Owner had the image ${seenAfter} ms after the Editor`).toBeLessThan(1_000)
  // drawn in each browser, the Viewer's too (AC2: a Viewer of the project can open it)
  for (const page of [editor, owner, viewer]) await expect.poll(() => allLoaded(page), { timeout: 15_000 }).toBe(true)

  // Stored: one link to an attachment of this organisation, no bytes
  const stored = await untilStored(team, documentId, md => linkedIds(md).length === 1, 'one image link')
  expect(stored).toContain(`](/api/v1/orgs/${team.orgId}/attachments/`)
  expect(stored).not.toContain('data:')
  const [first] = linkedIds(stored)
  const info = await clientOf(team, team.people[VIEWER]!).call('specs.attachments.info', { params: { orgId: team.orgId, attachmentId: first! } })
  expect([info.status, info.contentType, info.width, info.height]).toEqual(['ready', 'image/png', 64, 40])

  // #1121: the Editor writes what the picture shows, with the keyboard; the others hear it, and only who may edit writes it
  const describe = images(editor).locator('[data-image-describe-open]')
  const field = images(editor).locator('[data-image-words]')
  await expect(images(viewer).locator('[data-image-describe-open]')).toBeHidden()
  await describe.press('Enter')
  await expect(field).toBeFocused()
  await field.fill('The sign-in page [draft] 🔐')
  await field.press('Enter')
  const words = 'The sign-in page (draft) 🔐'
  await expect(describe).toHaveText(en('specs.editor.attachments.described', { words }))
  await expect(describe).toBeFocused()
  for (const page of [editor, owner, viewer]) await expect(shownImages(page)).toHaveAttribute('alt', words)
  await untilStored(team, documentId, md => md.includes(`![${words}](/api/v1/orgs/`), 'the words of the image')
  await describe.press('Enter')
  await field.fill('Not kept')
  await field.press('Escape')
  await expect(describe).toHaveText(en('specs.editor.attachments.described', { words }))
  await expect(shownImages(editor)).toHaveAttribute('alt', words)

  // AC8: HTML with a base64 image (a word processor's copy) is uploaded, and only its URL is stored
  const inline = png(8, 8, [200, 40, 40]).toString('base64')
  await caretAtEndOf(editor, 'People switch the app to dark mode.')
  await pasteHtml(editor, `<p>Pasted figure</p><img src="data:image/png;base64,${inline}" alt="figure">`, 'Pasted figure')
  await expect.poll(() => images(editor).count(), soon()).toBe(2)
  const both = await untilStored(team, documentId, md => linkedIds(md).length === 2 && md.includes('Pasted figure'), 'the pasted figure and its image')
  expect(both).not.toContain('data:')
  expect(both).not.toContain(inline.slice(0, 24))
  await expect.poll(() => allLoaded(viewer), { timeout: 15_000 }).toBe(true)
  await expect(shownImages(viewer)).toHaveCount(2)
})

// ---- AC16 ----

test('AC16: an attachment URL of another organisation or project shows a placeholder, and the browser never requests it', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' })
  // an image of another project of the organisation, pasted there by the Owner (a member of both projects)
  const other = await editorSpec(team, {}, 'OT')
  await seedDocument(team, other.documents.requirements!, REQUIREMENTS)
  const owner = team.owner.page
  await openDocument(owner, team, other, 'requirements')
  await caretAtEndOf(owner, 'Screenshots go here.')
  await pasteImage(owner, 'other.png', png(20, 20, [250, 120, 0]))
  const [otherId] = linkedIds(await untilStored(team, other.documents.requirements!, md => linkedIds(md).length === 1, 'the other project\'s image'))
  const otherProject = `/api/v1/orgs/${team.orgId}/attachments/${otherId}`
  const foreign = `/api/v1/orgs/${crypto.randomUUID()}/attachments/${crypto.randomUUID()}`
  const pasted = `/api/v1/orgs/${crypto.randomUUID()}/attachments/${crypto.randomUUID()}`
  await seedDocument(team, documentId, `${REQUIREMENTS}\n![foreign](${foreign})\n\n![other project](${otherProject})\n`)

  const asked: string[] = []
  const record = (page: Page) => page.on('request', request => asked.push(new URL(request.url()).pathname))
  const editor = team.people[EDITOR]!.page
  // the Editor's check of the other project's image is a 404, which the browser logs
  team.people[EDITOR]!.consoleGuard.allow(new RegExp(`/attachments/${otherId}/info$`))
  record(owner)
  record(editor)
  // The Owner may read both projects: both images are "from another project"
  await openDocument(owner, team, target, 'requirements')
  await expect(editorContent(owner).locator('[data-spec-image="blocked"]')).toHaveCount(2)
  await expect(editorContent(owner).locator('[data-spec-image="blocked"]').first()).toContainText(en('specs.editor.attachments.blocked'))
  await expect(shownImages(owner)).toHaveCount(0)
  // The Editor is not a member of the other project: that one is not readable at all
  await openDocument(editor, team, target, 'requirements')
  await expect(editorContent(editor).locator('[data-spec-image="blocked"]')).toHaveCount(1)
  await expect(editorContent(editor).locator('[data-spec-image="gone"]')).toHaveCount(1)
  await expect(shownImages(editor)).toHaveCount(0)
  // a pasted image of another organisation is left out of the paste (a spec's text takes no pasted images)
  await caretAtEndOf(editor, 'Screenshots go here.')
  await pasteHtml(editor, `<p>Seen elsewhere <img src="${pasted}" alt="pasted"></p>`, 'Seen elsewhere')
  await expect(editorContent(owner)).toContainText('Seen elsewhere')
  await expect(images(editor)).toHaveCount(2)
  await expect(images(owner)).toHaveCount(2)
  await holds(() => asked.filter(p => p === foreign || p === otherProject || p === pasted), [], 1_500, 'requests for the images')
  expect(asked.filter(p => /\/attachments\/[0-9a-f-]{36}$/.test(p))).toEqual([])
})

// ---- AC4, AC5 ----

test('AC4, AC5: a Commenter replies with two images and a Viewer sees both thumbnails; an Editor attaches a log to a work item, listed and downloaded with the same bytes', async ({ browser, browserName, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: COMMENTER, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [COMMENTER]: 'commenter', [VIEWER]: 'viewer', [EDITOR]: 'editor' })
  const thread: SpecCommentThread = await clientOf(team, team.people[EDITOR]!).call('specs.comments.createThread', {
    params: { orgId: team.orgId, documentId },
    body: { anchor: { type: 'quote', quote: { exact: 'Screenshots go here.', prefix: '', suffix: '' } }, body: 'Can we see the toggle?' },
  })

  // The Commenter replies with two images picked with Attach
  const commenter = team.people[COMMENTER]!.page
  await openDocument(commenter, team, target, 'requirements', `?thread=${thread.id}`)
  const view = commenter.locator(`[data-comment-thread-view="${thread.id}"]`)
  await expect(view).toBeVisible()
  await view.locator('[data-comment-attach-input]').setInputFiles([
    { name: 'light.png', mimeType: 'image/png', buffer: png(40, 30, [240, 240, 240]) },
    { name: 'dark.png', mimeType: 'image/png', buffer: png(40, 30, [20, 20, 20]) },
  ])
  await expect(view.locator('[data-comment-attach-file]')).toHaveCount(2)
  await expectNoSeriousViolations(commenter)
  const reply = view.locator('[data-comment-input]').last()
  await reply.click()
  await reply.pressSequentially('Light and dark, side by side.')
  await reply.press('Control+Enter')
  await expect(view.locator('[data-comment-id]')).toHaveCount(2)
  await expect(view.locator('[data-comment-attachments] img')).toHaveCount(2, { timeout: 30_000 })

  // The Viewer opens the thread: both thumbnails, loaded
  const viewer = team.people[VIEWER]!.page
  await openDocument(viewer, team, target, 'requirements', `?thread=${thread.id}`)
  const thumbnails = viewer.locator(`[data-comment-thread-view="${thread.id}"] [data-comment-attachments] img`)
  await expect(thumbnails).toHaveCount(2)
  await expect(thumbnails.nth(0)).toHaveAttribute('alt', 'light.png')
  await expect(thumbnails.nth(1)).toHaveAttribute('alt', 'dark.png')
  await expect.poll(() => thumbnails.evaluateAll(list => list.every(i => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth === 40)), { timeout: 15_000 }).toBe(true)
  // a click opens the image in the page; it does not save the file
  await viewer.getByRole('button', { name: 'Open light.png' }).click()
  await expect(viewer.getByRole('dialog', { name: 'light.png' }).locator('[data-comment-image]')).toBeVisible()
  await viewer.keyboard.press('Escape')
  await expect(viewer.getByRole('dialog', { name: 'light.png' })).toHaveCount(0)
  await expect(viewer.locator(`[data-comment-thread-view="${thread.id}"] [data-comment-attach]`)).toHaveCount(0)

  // AC5: the Editor attaches a log to a work item from its page
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'Dark mode toggle flickers' } })
  const editor = team.people[EDITOR]!.page
  await editor.goto(specsPaths.item(team.orgSlug, target.project.key, item.key))
  await expect(editor.locator('[data-work-item]')).toHaveAttribute('data-work-item', item.key)
  const log = Buffer.from(Array.from({ length: 200 }, (_, i) => `2026-12-03T10:00:${String(i % 60).padStart(2, '0')}Z INFO toggle flicker frame=${i}`).join('\n') + '\n')
  const section = editor.locator('[data-item-attachments]')
  await editor.locator('[data-item-attach-input]').setInputFiles({ name: 'flicker.log', mimeType: 'text/plain', buffer: log })
  const row = section.locator('[data-item-attachment]')
  await expect(row).toHaveCount(1, { timeout: 30_000 })
  await expect(row.locator('[data-item-attachment-link]')).toHaveText('flicker.log')
  await expectNoSeriousViolations(editor)

  // listed for the item, and the download is the same bytes
  const listed = await clientOf(team, team.people[VIEWER]!).call('specs.attachments.listForItem', { params: { orgId: team.orgId, key: item.key } })
  expect(listed.items.map(a => [a.name, a.status, a.sizeBytes])).toEqual([['flicker.log', 'ready', log.length]])
  if (browserName === 'webkit') {
    // Playwright's WebKit shows a text/plain file in the tab even when it is sent as an attachment (Safari saves it):
    // there, the response the link opened carries the same check, its Content-Disposition and its bytes
    const opened = editor.waitForResponse(r => r.request().isNavigationRequest() && r.request().frame() === editor.mainFrame() && r.status() === 200)
    await row.locator('[data-item-attachment-link]').click()
    const file = await opened
    expect(file.headers()['content-disposition']).toMatch(/^attachment;/)
    expect(sha256(await file.body())).toBe(sha256(log))
    return
  }
  const download = editor.waitForEvent('download')
  await row.locator('[data-item-attachment-link]').click()
  const saved = await savedAt(await download)
  expect(sha256(readFileSync(saved))).toBe(sha256(log))

  // #1865: a deleted file does not come back, so Delete asks first; Esc and Cancel keep it, and the keyboard stays where it was
  const remove = row.locator('[data-item-attachment-delete]')
  const ask = row.getByRole('group', { name: 'Delete flicker.log? This cannot be undone.' })
  await remove.press('Enter')
  await expect(ask.locator('[data-item-attachment-keep]')).toBeFocused()
  await expectNoSeriousViolations(editor)
  await editor.keyboard.press('Escape')
  await expect(ask).toHaveCount(0)
  await expect(remove).toBeFocused()
  await remove.press('Enter')
  await ask.locator('[data-item-attachment-keep]').press('Enter')
  await expect(remove).toBeFocused()
  await expect(row).toHaveCount(1)
  await remove.press('Enter')
  await ask.locator('[data-item-attachment-delete-confirm]').click()
  await expect(row).toHaveCount(0)
  expect((await clientOf(team).call('specs.attachments.listForItem', { params: { orgId: team.orgId, key: item.key } })).items).toEqual([])
})

// ---- AC11, AC14, C15 ----

test('AC11, AC14: storage full and uploads paused say so; storage unreachable shows Upload failed with Retry, the Owner sees nothing, and Retry inserts the image once', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await setUp(team, { [EDITOR]: 'editor' })
  const editor = team.people[EDITOR]!.page
  const owner = team.owner.page
  // the refusals and the unreachable storage, as the browser logs them
  team.people[EDITOR]!.consoleGuard.allow(/\/spec-projects\/[0-9a-f-]+\/attachments$/)
  team.people[EDITOR]!.consoleGuard.allow(/ERR_CONNECTION_REFUSED/)
  // Firefox writes the refused PUT to the object store (another origin) as a cross-origin request that did not succeed
  const storageOrigin = new URL(stack.objectStorage).origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  team.people[EDITOR]!.consoleGuard.allow(new RegExp(`^\\[JavaScript Error: "Cross-Origin Request Blocked: The Same Origin Policy disallows reading the remote resource at ${storageOrigin}/\\S+\\. \\(Reason: CORS request did not succeed\\)`))
  await openDocument(editor, team, target, 'requirements')
  await openDocument(owner, team, target, 'requirements')

  // an image that is already there
  await caretAtEndOf(editor, 'Screenshots go here.')
  await insertImage(editor, [{ name: 'before.png', buffer: png(16, 16, [10, 200, 10]) }])
  await expect.poll(() => images(owner).count(), soon()).toBe(1)
  await untilStored(team, documentId, md => linkedIds(md).length === 1, 'the first image')

  // AC11: past the quota. The limits are read through a short cache: wait until the create route answers 402
  const plan = (...override: string[]) => platformScript(['scripts/plans.ts', 'assign', '--org', team.orgSlug, '--plan', 'default', ...override, '--operator', 'e2e@example.test'])
  const answers = (status: number) => expect.poll(() => createAnswer(team, documentId, target), { timeout: 60_000, intervals: [500, 1_000, 2_000] }).toBe(status)
  await plan('--override', 'storage.bytes.max=1')
  try {
    await answers(402)
    await insertImage(editor, [{ name: 'full.png', buffer: png(16, 16, [200, 200, 10]) }])
    const full = placeholders(editor)
    await expect(full).toHaveAttribute('data-reason', 'quotaExceeded', { timeout: 15_000 })
    await expect(full).toContainText(en('specs.editor.attachments.quotaExceeded'))
    await expect(full.locator('[data-image-upload-retry]')).toHaveCount(0)
    await full.locator('[data-image-upload-remove]').click()
    await expect(placeholders(editor)).toHaveCount(0)
  } finally {
    await plan()
  }
  await answers(201)

  // AC11: cloud.uploads off for this organisation
  await setFlag('cloud.uploads', '--deny-org', team.orgSlug)
  try {
    await answers(403)
    await insertImage(editor, [{ name: 'paused.png', buffer: png(16, 16, [10, 10, 200]) }])
    const paused = placeholders(editor)
    await expect(paused).toHaveAttribute('data-reason', 'uploadsPaused', { timeout: 15_000 })
    await expect(paused).toContainText(en('specs.editor.attachments.uploadsPaused'))
    await paused.locator('[data-image-upload-remove]').click()
    // the image already there still shows, for both, also after a reload
    await editor.reload()
    await expect(editor.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => allLoaded(editor), { timeout: 15_000 }).toBe(true)
    await expect.poll(() => allLoaded(owner), { timeout: 15_000 }).toBe(true)
  } finally {
    await setFlag('cloud.uploads', '--remove-deny-org', team.orgSlug)
  }
  await answers(201)
  expect(linkedIds(await storedMarkdown(team, documentId))).toHaveLength(1)

  // AC14: storage unreachable from the browser during the upload
  const storage = `${new URL(stack.objectStorage).origin}/**`
  await editor.route(storage, route => (route.request().method() === 'PUT' ? route.abort('connectionrefused') : route.continue()))
  await caretAtEndOf(editor, 'Screenshots go here.')
  await insertImage(editor, [{ name: 'offline.png', buffer: png(24, 24, [120, 0, 120]) }])
  const failed = placeholders(editor)
  await expect(failed).toHaveAttribute('data-reason', 'uploadFailed', { timeout: 30_000 })
  await expect(failed).toHaveCount(1)
  await expect(failed).toContainText(en('specs.editor.attachments.uploadFailed'))
  await expect(failed.locator('[data-image-upload-retry]')).toBeVisible()
  await expectNoSeriousViolations(editor)
  // nothing inserted; the Owner sees nothing
  await holds(async () => [await images(editor).count(), await images(owner).count(), await placeholders(owner).count()], [1, 1, 0], 1_000, 'the images and placeholders')
  expect(linkedIds(await storedMarkdown(team, documentId))).toHaveLength(1)

  // reachable again: Retry, from the keyboard, inserts it once
  await editor.unroute(storage)
  await failed.locator('[data-image-upload-retry]').focus()
  await editor.keyboard.press('Enter')
  await expect.poll(() => images(owner).count(), soon()).toBe(2)
  await expect(placeholders(editor)).toHaveCount(0)
  const stored = await untilStored(team, documentId, md => linkedIds(md).length === 2, 'the retried image')
  await holds(async () => [await images(editor).count(), await images(owner).count()], [2, 2], 1_000, 'the images after Retry')
  const ids = linkedIds(stored)
  expect(new Set(ids).size).toBe(2)
  await expect.poll(() => allLoaded(owner), { timeout: 15_000 }).toBe(true)

  // Insert image from the keyboard: the action above the document is reachable and opens the chooser
  await editorContent(editor).focus()
  await expectDocumentAction(editor, 'attachments.insert-image', en('specs.editor.attachments.insertImage'))
  // Playwright turns on catching the chooser without waiting for the browser, so the wait starts before the focus
  // round trips: an Enter sent at once could open a chooser nobody catches, which headless Chromium closes unseen
  const chooser = editor.waitForEvent('filechooser', { timeout: 15_000 })
  await focusDocumentAction(editor, 'attachments.insert-image')
  await editor.keyboard.press('Enter')
  expect((await chooser).isMultiple()).toBe(true)
})
