/**
 * SAG-02's Knowledge pages on the local stack (a fresh organisation per test, SPC-16's `specsTeam`), with the files
 * converted by the stack's platform-api (PLT-17's storage check, then SAG-02's ingest job):
 *
 * - The project's Knowledge tab: upload the 3 MB DOCX fixture and write a Markdown note, see both Ready; search a
 *   phrase of the DOCX's second section and get its heading path and snippet first; open the DOCX's versions and
 *   follow the download link (a 302 to the stored copy); upload a Markdown file with an AWS key shape and see it
 *   Refused with the rule and line and no secret on the page; delete the note. Axe on the empty list with the upload
 *   area, and on the list with the Refused row.
 * - A Viewer of the project searches and sees the files, without Choose files or Delete.
 * - The organisation's settings page `knowledge`: the owner writes an organisation note, which the project's search
 *   finds too.
 * - KB-1: a PNG screenshot through the picker becomes Ready; its owner describes it (Escape closes the form, more than
 *   2,000 characters is refused before any request, an empty text takes the description away), search finds it by
 *   the description; an image over 20 MB and an SVG are refused before any request; a Viewer reads the description
 *   with no Describe. Axe with the form open and on the row, at 320 px too.
 * - KB-1.3: inline previews of the 80-page handbook PDF (page 1, then Next to page 2), the PNG (drawn from its bytes),
 *   a Markdown file (as elements; its raw HTML as text) and an HTML file in WEB-13's isolated frame on the frames origin:
 *   an opaque origin that cannot read a cookie or reach the page, whose scripts, handlers, forms and links do nothing.
 *   A refused preview says why (turned off, too large) with the download, a failed one offers Try again; a Viewer
 *   previews too. Axe with every preview open.
 * - DRD-1: a PDF without a letter becomes Ready with "No text was found", in words, for a Viewer too; its details open and close
 *   with the keyboard; a PDF with text says nothing. Axe with the details open, at 320 px too.
 * - DRD-2: Word files with open changes, comments and struck-through text say so with their number; search shows both
 *   texts of a change, marked, and a page header.
 * - DRD-3: a workbook names its hidden sheets, rows and columns; search shows a row under its headings, and a hidden
 *   sheet's name.
 * - DRD-6: search finds a workbook by the name of a named range and shows the formula, once for its column, with the
 *   headings of what it works with.
 * - SRC-1: a script pushes three documents with an API token and their addresses; the page shows each with its source,
 *   the date of its last change there and Open the original, which opens by keyboard in a new tab without a referrer;
 *   one that is gone after a full run says so and is still read and found; an upload under its name is refused with the
 *   reason; a Viewer sees the same without the note for people who change files. Axe on the list, at 320 px too.
 * - DRD-4: an exported Confluence page says what was left out of it; search shows a table row under its headings, and
 *   never the hidden text.
 * - DRD-7: a presentation names its hidden slide; search finds a decision in the speaker notes and names the slide.
 * - DRD-10: an old text file names the encoding it was read in; search shows its accents, and a row of a CSV file under
 *   its headings.
 *
 * - A list longer than its page keeps a file that was just added, though its name stands on a later page, and names above
 *   the list what became of it when it cannot be searched.
 *
 * Each run prints `[sag-02]` lines with what it measured (for the issue's closing comment).
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { holds } from '../support/waits.ts'
import { stack } from '../support/stack.ts'
import { pdfFile, type PdfPage } from '../../../platform-api/src/knowledge/__tests__/pdf-file.ts'
import { addProjectMember, apiTokenOf, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test } from './support/specs-fixtures.ts'

const FIXTURES = join(import.meta.dirname, '../../../platform-api/src/knowledge/__tests__/fixtures')
/** An AWS access key shape, joined at run time so no scanner sees one in the source (as SAG-02's tests do). */
const AWS_KEY = ['AKIA', 'Z7QW3RTY', 'UIOP4ASD'].join('')
const VIEWER = 'viewer@acme.test'
/** A file is Ready within this on the local stack (SAG-02's acceptance: 60 s). */
const READY_MS = 60_000

const knowledgePath = (orgSlug: string, key: string) => `${specsPaths.project(orgSlug, key)}/knowledge`
const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]', { hasText: name }) })

async function readyWithin(page: Page, name: string, status: 'ready' | 'refused' = 'ready'): Promise<number> {
  const started = Date.now()
  await expect(row(page, name)).toHaveAttribute('data-knowledge-file-status', status, { timeout: READY_MS })
  return Date.now() - started
}

async function search(page: Page, words: string) {
  await page.locator('[data-knowledge-search]').fill(words)
  await page.locator('[data-knowledge-search-submit]').click()
  await expect(page.locator('[data-knowledge-hits], [data-knowledge-no-hits]')).toBeVisible()
}

test('a DOCX and a note become Ready and searchable; versions download; a secret is Refused; a Viewer only reads', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Knowledge demo', key: 'KN' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')

  await page.goto(knowledgePath(team.orgSlug, project.key))
  await expect(page.locator('[data-project-tab="knowledge"]')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('[data-knowledge-empty]')).toBeVisible()
  await expect(page.locator('[data-knowledge-choose]')).toBeVisible()
  await expectNoSeriousViolations(page)

  // The DOCX through the picker: Processing, then Ready
  await page.locator('[data-knowledge-file-input]').setInputFiles(join(FIXTURES, 'requirements-3mb.docx'))
  await expect(page.locator('[data-knowledge-announcement]')).toContainText(/uploaded|Uploading/)
  const docxMs = await readyWithin(page, 'requirements-3mb.docx')

  // A note
  await page.locator('[data-knowledge-note-toggle]').click()
  await page.locator('[data-knowledge-note-name]').fill('decisions.md')
  await page.locator('[data-knowledge-note-text]').fill('# Decisions\n\n## Retention\n\nWe keep invoices for the turquoise ledger period.\n')
  await page.locator('[data-knowledge-note-save]').click()
  const noteMs = await readyWithin(page, 'decisions.md')
  console.log(`[sag-02] e2e: the 3 MB DOCX was Ready ${docxMs} ms after the upload, the note ${noteMs} ms after saving`)

  // A phrase of the DOCX's second section comes back first, with its heading path
  await search(page, 'magnetic lantern policy')
  const first = page.locator('[data-knowledge-hit]').first()
  await expect(first).toContainText('requirements-3mb.docx')
  await expect(first.locator('[data-knowledge-hit-path]')).toContainText('Link expiry')
  await expect(first.locator('[data-knowledge-hit-snippet]')).toContainText(/magnetic lantern policy/i)

  // A file is found by its name too, though no passage of it has the words
  await search(page, 'requirements-3')
  await expect(page.locator('[data-knowledge-named-file]')).toHaveText(['requirements-3mb.docx'])
  await search(page, 'magnetic lantern policy')
  await expect(page.locator('[data-knowledge-named]')).toHaveCount(0)

  // Its versions, and the download link: a 302 to a 5-minute link of the stored copy
  const docx = row(page, 'requirements-3mb.docx')
  await docx.locator('[data-knowledge-versions-toggle]').click()
  const link = docx.locator('[data-knowledge-download="1"]')
  await expect(link).toBeVisible()
  const download = await page.context().request.get(new URL((await link.getAttribute('href'))!, page.url()).toString(), { maxRedirects: 0 })
  expect(download.status()).toBe(302)
  expect(download.headers().location).toBeTruthy()

  // A file with a secret shape is Refused with the rule and line; the value is nowhere on the page
  await page.locator('[data-knowledge-file-input]').setInputFiles({ name: 'has-secret.md', mimeType: 'text/markdown', buffer: Buffer.from(`# Credentials\n\nThe deploy notes.\n\nvalue: ${AWS_KEY}\n`) })
  await readyWithin(page, 'has-secret.md', 'refused')
  await expect(row(page, 'has-secret.md').locator('[data-knowledge-reason]')).toContainText('line 5')
  await expect(row(page, 'has-secret.md').locator('[data-knowledge-reason]')).toContainText('an AWS access key')
  expect(await page.content()).not.toContain(AWS_KEY)
  await expectNoSeriousViolations(page)

  // Delete asks once more inline, then the note is gone
  const note = row(page, 'decisions.md')
  await note.locator('[data-knowledge-delete]').click()
  await note.locator('[data-knowledge-delete-confirm]').click()
  await expect(row(page, 'decisions.md')).toHaveCount(0)
  await expect(page.locator('[data-knowledge-announcement]')).toContainText('decisions.md was deleted.')

  // A Viewer of the project: searches and reads, cannot add or delete
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(knowledgePath(team.orgSlug, project.key))
  await expect(row(viewer, 'requirements-3mb.docx')).toBeVisible()
  await expect(viewer.locator('[data-knowledge-choose]')).toHaveCount(0)
  await expect(viewer.locator('[data-knowledge-delete]')).toHaveCount(0)
  await search(viewer, 'magnetic lantern policy')
  await expect(viewer.locator('[data-knowledge-hit]').first()).toContainText('requirements-3mb.docx')
})

test('a file added to a list of more than one page stays in it, and is named above it when it failed', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Long list', key: 'LL' })
  // a page of two files stands for one of fifty
  await page.route(/\/spec-projects\/[^/]+\/knowledge\?/, (route) => route.continue({ url: route.request().url().replace(/limit=50\b/, 'limit=2') }))
  await openShown(page, team, knowledgePath(team.orgSlug, project.key), page.locator('[data-knowledge-panel]'))
  const text = (name: string) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(`# ${name}\n\nThe till of Graz.\n`) })
  await page.locator('[data-knowledge-file-input]').setInputFiles([text('a.md'), text('b.md'), text('c.md'), text('d.md')])
  await readyWithin(page, 'd.md')
  await expect(page.locator('[data-knowledge-added-without-text]')).toHaveCount(0)
  await reloadShown(page, team, page.locator('[data-knowledge-panel]'))
  await expect(row(page, 'b.md')).toBeVisible()
  await expect(row(page, 'd.md')).toHaveCount(0)

  await page.locator('[data-knowledge-file-input]').setInputFiles({ name: 'z no PDF.pdf', mimeType: 'application/pdf', buffer: Buffer.from('no PDF') })
  await expect(row(page, 'z no PDF.pdf')).toHaveAttribute('data-knowledge-file-status', 'failed', { timeout: READY_MS })
  const added = page.locator('[data-knowledge-added-without-text="1"]')
  await expect(added).toContainText('1 file that you just added cannot be searched as it is:')
  await added.getByRole('button', { name: 'See why: z no PDF.pdf' }).click()
  await expect(row(page, 'z no PDF.pdf')).toBeFocused()
  await expectNoSeriousViolations(page)

  // somebody else's change reads the list again, and the file stays
  await clientOf(team).call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'aa.md', markdown: 'The till of Linz.' } } as never)
  await expect(row(page, 'aa.md')).toBeVisible()
  await expect(row(page, 'z no PDF.pdf')).toBeVisible()
})

test("the organisation's Knowledge settings page: the owner's note is found from a project's search", async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Org knowledge', key: 'OK' })
  await page.goto(`/o/${encodeURIComponent(team.orgSlug)}/settings/knowledge`)
  await expect(page.locator('[data-knowledge-panel="org"]')).toBeVisible()
  await expect(page.locator('[data-knowledge-search]')).toHaveCount(0)
  await page.locator('[data-knowledge-note-toggle]').click()
  await page.locator('[data-knowledge-note-name]').fill('glossary.md')
  await page.locator('[data-knowledge-note-text]').fill('# Glossary\n\nA turquoise ledger is the yearly archive.\n')
  await page.locator('[data-knowledge-note-save]').click()
  await readyWithin(page, 'glossary.md')
  await expectNoSeriousViolations(page)

  await page.goto(knowledgePath(team.orgSlug, project.key))
  await search(page, 'turquoise ledger')
  const hit = page.locator('[data-knowledge-hit]').first()
  await expect(hit).toContainText('glossary.md')
  await expect(hit).toContainText('Organisation file')
})

test('KB-1: a PNG screenshot is Ready, its description is written, found by search and read by a Viewer; big images and SVG are refused', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Image knowledge', key: 'IMG' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await page.goto(knowledgePath(team.orgSlug, project.key))
  await expect(page.locator('[data-knowledge-empty]')).toBeVisible()

  // Refused before any request: an image over 20 MB, and an SVG
  let uploads = 0
  let patches = 0
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/knowledge')) uploads += 1
    if (r.method() === 'PATCH' && r.url().includes('/knowledge/')) patches += 1
  })
  await page.locator('[data-knowledge-file-input]').setInputFiles({ name: 'huge.png', mimeType: 'image/png', buffer: Buffer.alloc(20 * 1024 * 1024 + 1, 1) })
  await expect(page.getByRole('alert').filter({ hasText: 'huge.png is larger than the 20 MB an image may be.' })).toBeVisible()
  await page.locator('[data-knowledge-file-input]').setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') })
  await expect(page.getByRole('alert').filter({ hasText: 'logo.svg is not a type knowledge files can be' })).toBeVisible()
  expect(uploads).toBe(0)

  // The screenshot through the picker, with an empty file that is named and holds nothing up: Ready, with no description yet
  await page.locator('[data-knowledge-file-input]').setInputFiles([
    { name: 'empty.md', mimeType: 'text/markdown', buffer: Buffer.alloc(0) },
    { name: 'checkout-screen.png', mimeType: 'image/png', buffer: readFileSync(join(FIXTURES, 'checkout-screen.png')) },
  ])
  await expect(page.locator('[data-knowledge-left-out]')).toContainText('empty.md is empty.')
  const pngMs = await readyWithin(page, 'checkout-screen.png')
  const png = row(page, 'checkout-screen.png')
  await expect(png.locator('[data-knowledge-description-none]')).toBeVisible()

  // Describe: Escape closes the form; over 2,000 characters is refused before any request; then it is saved
  await png.locator('[data-knowledge-describe]').click()
  await expect(png.locator('[data-knowledge-describe-text]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(png.locator('[data-knowledge-describe-form]')).toHaveCount(0)
  await png.locator('[data-knowledge-describe]').click()
  await png.locator('[data-knowledge-describe-text]').fill('x'.repeat(2001))
  await expect(png.locator('[data-knowledge-describe-error]')).toHaveText('A description can be at most 2,000 characters.')
  await expect(png.locator('[data-knowledge-describe-save]')).toBeDisabled()
  await expectNoSeriousViolations(page)
  const description = 'The checkout screen: the card number field, and the green Pay now button 🛒 under the total.'
  await png.locator('[data-knowledge-describe-text]').fill(description)
  const patched = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes('/knowledge/'))
  await png.locator('[data-knowledge-describe-save]').dblclick()
  expect((await patched).status()).toBe(200)
  await expect(page.locator('[data-knowledge-announcement]')).toContainText('The description of checkout-screen.png was saved.')
  await expect(png.locator('[data-knowledge-description]')).toContainText(description)
  expect(patches).toBe(1) // the double click saved once
  await readyWithin(page, 'checkout-screen.png')
  await expectNoSeriousViolations(page)

  // Search finds it by its description
  await search(page, 'green Pay now button')
  await expect(page.locator('[data-knowledge-hit]').first()).toContainText('checkout-screen.png')

  // A Viewer reads the description, with no Describe; at 320 px the row still fits
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(knowledgePath(team.orgSlug, project.key))
  const seen = row(viewer, 'checkout-screen.png')
  await expect(seen.locator('[data-knowledge-description]')).toContainText('green Pay now button')
  await expect(seen.locator('[data-knowledge-describe]')).toHaveCount(0)
  await viewer.setViewportSize({ width: 320, height: 800 })
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true)
  await expectNoSeriousViolations(viewer)

  // An empty description takes it away
  await png.locator('[data-knowledge-describe]').click()
  await png.locator('[data-knowledge-describe-text]').fill('   ')
  await png.locator('[data-knowledge-describe-save]').click()
  await expect(page.locator('[data-knowledge-announcement]')).toContainText('The description of checkout-screen.png was taken away.')
  await expect(png.locator('[data-knowledge-description-none]')).toBeVisible()
  console.log(`[kb-1] e2e: the PNG screenshot was Ready ${pngMs} ms after the upload`)
})

/** KB-1.3: an HTML file that tries everything a page may: scripts, a handler, a form, a link out of the frame. */
const HOSTILE_HTML = [
  '<!doctype html><html><head><title>Glossary</title></head><body>',
  '<h1>Glossary of terms</h1><p>A <b>session</b> ends after fifteen minutes.</p>',
  '<script>document.title = "ran"; try { parent.postMessage({ kb13: document.cookie }, "*") } catch (e) {} try { top.location = "https://example.test/stolen" } catch (e) {}</script>',
  '<img src="missing.png" alt="" onerror="document.title = \'handler ran\'">',
  '<form action="https://example.test/collect" method="post"><input name="q" value="x"><button id="send">Send</button></form>',
  '<a id="out" href="https://example.test/away" target="_top">Leave</a>',
  '</body></html>',
].join('')

test('KB-1.3: previews of a PDF, an image, Markdown and HTML; the HTML frame is isolated; refusals say why; a Viewer previews too', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  // the HTML's own script, handler and image are refused inside its frame, as they should be (Firefox words the policy
  // "Content-Security-Policy: The page's settings blocked…", Chromium and WebKit "Content Security Policy": #825)
  const refusedInFrame = /Content[- ]Security[- ]Policy|Refused to execute|Blocked script execution|sandboxed|missing\.png|net::ERR_|Blocked form submission|Unsafe attempt to initiate navigation/i
  consoleGuard.allow(refusedInFrame)
  // the refusals this test answers in place of the API
  // (matched on the address: each earlier preview must still load, or its own check fails)
  consoleGuard.allow(/\/knowledge\/[^/]+\/versions\/1\/preview$/)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  team.people[VIEWER]!.consoleGuard.allow(refusedInFrame)
  const project = await createProject(team, { name: 'Previews', key: 'PRV' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await page.goto(knowledgePath(team.orgSlug, project.key))
  await expect(page.locator('[data-knowledge-empty]')).toBeVisible()
  const notes = `# Meeting notes\n\n## Decisions\n\nWe keep **sign-in links** for fifteen minutes.\n\n<script>window.__kb13 = 1</script>\n\n![tracker](https://example.test/pixel.png)\n`
  await page.locator('[data-knowledge-file-input]').setInputFiles([
    { name: 'handbook-80-pages.pdf', mimeType: 'application/pdf', buffer: readFileSync(join(FIXTURES, 'handbook-80-pages.pdf')) },
    { name: 'checkout-screen.png', mimeType: 'image/png', buffer: readFileSync(join(FIXTURES, 'checkout-screen.png')) },
    { name: 'meeting-notes.md', mimeType: 'text/markdown', buffer: Buffer.from(notes) },
    { name: 'glossary.html', mimeType: 'text/html', buffer: Buffer.from(HOSTILE_HTML) },
  ])
  for (const name of ['handbook-80-pages.pdf', 'checkout-screen.png', 'meeting-notes.md', 'glossary.html']) await readyWithin(page, name)
  const messages: unknown[] = []
  await page.exposeFunction('__kb13Message', (data: unknown) => messages.push(data))
  await page.evaluate(() => addEventListener('message', (e) => (window as unknown as { __kb13Message(d: unknown): void }).__kb13Message(e.data)))
  const appUrl = page.url()
  const titleBefore = await page.title()

  // the PDF: one page at a time, its words in the text layer
  const pdfRow = row(page, 'handbook-80-pages.pdf')
  const pdfStarted = Date.now()
  await pdfRow.locator('[data-knowledge-preview-toggle]').click()
  await expect(pdfRow.locator('[data-knowledge-preview-toggle]')).toHaveAttribute('aria-expanded', 'true')
  const pdf = pdfRow.locator('[data-pdf-preview]')
  await expect(pdf).toHaveAttribute('data-pdf-pages', '80', { timeout: 30_000 })
  await expect(pdf.locator('.react-pdf__Page__textContent')).toContainText('Section 1: Session handbook scope', { timeout: 30_000 })
  const pdfMs = Date.now() - pdfStarted
  await expect(pdf.locator('[data-pdf-page-label]')).toHaveText('Page 1 of 80')
  await pdf.screenshot({ path: test.info().outputPath('kb-1.3-pdf.png') })
  await expect(pdf.locator('[data-pdf-previous]')).toBeDisabled()
  await pdf.locator('[data-pdf-next]').click()
  await expect(pdf.locator('[data-pdf-page-label]')).toHaveText('Page 2 of 80')
  await expect(pdf.locator('.react-pdf__Page__textContent')).toContainText('Section 2:', { timeout: 30_000 })
  // no link layer: a PDF's links never become the app's
  await expect(pdf.locator('.annotationLayer, .react-pdf__Page__annotations')).toHaveCount(0)
  // a keyboard reaches the page's box and scrolls a page taller than it
  const scroller = pdf.locator('[data-pdf-scroll]')
  await scroller.focus()
  await expect(scroller).toBeFocused()
  await page.keyboard.press('PageDown')
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)

  // the image, drawn from its bytes
  const pngRow = row(page, 'checkout-screen.png')
  await pngRow.locator('[data-knowledge-preview-toggle]').click()
  const img = pngRow.locator('img[data-knowledge-preview-image]')
  await expect(img).toBeVisible()
  await expect(img).toHaveAttribute('src', /^blob:/)
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1440)

  // Markdown, as elements: its script and its image are text, nothing loads
  let pixel = 0
  page.on('request', (r) => { if (r.url().includes('example.test')) pixel += 1 })
  const mdRow = row(page, 'meeting-notes.md')
  await mdRow.locator('[data-knowledge-preview-toggle]').click()
  const md = mdRow.locator('[data-knowledge-preview-markdown]')
  await expect(md.getByRole('heading', { name: 'Meeting notes' })).toBeVisible()
  await expect(md.locator('strong')).toHaveText('sign-in links')
  await expect(md).toContainText('<script>window.__kb13 = 1</script>')
  await expect(md.locator('img, script')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __kb13?: number }).__kb13)).toBeUndefined()

  // HTML in the isolated frame, on the frames origin
  const htmlRow = row(page, 'glossary.html')
  await htmlRow.locator('[data-knowledge-preview-toggle]').click()
  const frameEl = htmlRow.locator('iframe[data-knowledge-preview-frame]')
  await expect(frameEl).toHaveAttribute('src', /^http:\/\/127\.0\.0\.1:5181\/frame\.html#/)
  const sandbox = await frameEl.getAttribute('sandbox')
  expect(sandbox?.split(/\s+/)).toEqual(['allow-scripts'])
  await expect(page.frameLocator('iframe[data-knowledge-preview-frame]').getByRole('heading', { name: 'Glossary of terms' })).toBeVisible({ timeout: 20_000 })
  const frame = (await frameEl.elementHandle())!.contentFrame()
  const inside = (await frame)!
  // its document has an opaque origin: no cookie to read, no way into the page; its scripts and handler never ran
  const seen = await inside.evaluate(() => {
    const attempt = (f: () => unknown) => { try { return String(f()) } catch (e) { return `refused: ${(e as Error).name}` } }
    return { origin: self.origin, cookie: attempt(() => document.cookie), parentCookie: attempt(() => parent.document.cookie), title: document.title }
  })
  expect(seen.origin).toBe('null')
  expect(seen.cookie).toBe('refused: SecurityError')
  expect(seen.parentCookie).toBe('refused: SecurityError')
  expect(seen.title).toBe('Glossary')
  // the app's session cookie exists, and is not the frame's
  const cookies = await page.context().cookies()
  expect(cookies.some((c) => c.domain.includes('localhost'))).toBe(true)
  // its form does not submit and its link does not move the page
  await page.frameLocator('iframe[data-knowledge-preview-frame]').locator('#send').click()
  await page.frameLocator('iframe[data-knowledge-preview-frame]').locator('#out').click()
  await holds(async () => page.url(), appUrl, 1_500, 'the page address after the frame\'s form and link')
  expect(await page.title()).toBe(titleBefore)
  expect(messages.filter((m) => typeof m === 'object' && m !== null && 'kb13' in m)).toEqual([])
  expect(pixel).toBe(0)
  await expectNoSeriousViolations(page)
  for (const [name, at] of [['image', pngRow], ['markdown', mdRow], ['html', htmlRow]] as const) {
    await at.screenshot({ path: test.info().outputPath(`kb-1.3-${name}.png`) })
  }

  // Hide preview closes it
  await mdRow.locator('[data-knowledge-preview-toggle]').click()
  await expect(mdRow.locator('[data-knowledge-preview]')).toHaveCount(0)

  // refusals: previews off, too large, and a failure that passes on Try again (the answers stubbed in the browser, in
  // the API's error envelope, which the platform client checks)
  const answers = [
    { status: 403, body: { error: { code: 'feature_disabled', message: 'off', requestId: 'req_kb13_off', details: { flag: 'specs.knowledge_previews' } } } },
    { status: 413, body: { error: { code: 'payload_too_large', message: 'too large', requestId: 'req_kb13_large', details: { maxBytes: 20 * 1024 * 1024 } } } },
    { status: 500, body: { error: { code: 'internal', message: 'boom', requestId: 'req_kb13_boom' } } },
  ]
  await page.route('**/versions/*/preview', async (route) => {
    const next = answers.shift()
    if (!next) return route.continue()
    await route.fulfill({ status: next.status, contentType: 'application/json', body: JSON.stringify(next.body) })
  })
  const problem = mdRow.locator('[data-knowledge-preview-problem]')
  await mdRow.locator('[data-knowledge-preview-toggle]').click()
  await expect(problem).toHaveAttribute('data-knowledge-preview-problem', 'disabled')
  await expect(problem).toContainText('Previews are turned off for now. Download the file to open it.')
  await expect(problem.locator('[data-knowledge-preview-download]')).toHaveAttribute('href', /\/versions\/1\/download$/)
  await mdRow.locator('[data-knowledge-preview-toggle]').click()
  await mdRow.locator('[data-knowledge-preview-toggle]').click()
  await expect(problem).toHaveAttribute('data-knowledge-preview-problem', 'too_large')
  await expect(problem).toContainText('This file is too large to preview. Download it to open it.')
  await mdRow.locator('[data-knowledge-preview-toggle]').click()
  await mdRow.locator('[data-knowledge-preview-toggle]').click()
  await expect(problem).toHaveAttribute('data-knowledge-preview-problem', 'failed')
  await expect(problem.getByRole('alert')).toHaveText('The preview could not be loaded.')
  await expectNoSeriousViolations(page)
  await problem.locator('[data-knowledge-preview-retry]').click()
  await expect(md.getByRole('heading', { name: 'Meeting notes' })).toBeVisible()
  await page.unroute('**/versions/*/preview')

  // a new version while the preview is open: it goes while the file is converted, then shows the new version's text
  await page.locator('[data-knowledge-file-input]').setInputFiles({ name: 'meeting-notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Meeting notes, revised\n\nSign-in links last ten minutes now.\n') })
  await expect(mdRow.locator('[data-knowledge-meta]')).toContainText('version 2', { timeout: READY_MS })
  await readyWithin(page, 'meeting-notes.md')
  await expect(md.getByRole('heading', { name: 'Meeting notes, revised' })).toBeVisible({ timeout: 20_000 })
  await expect(md).not.toContainText('fifteen minutes')

  // a Viewer previews the image and the HTML too; a narrow window still shows them
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(knowledgePath(team.orgSlug, project.key))
  await row(viewer, 'checkout-screen.png').locator('[data-knowledge-preview-toggle]').click()
  await expect(row(viewer, 'checkout-screen.png').locator('img[data-knowledge-preview-image]')).toBeVisible()
  await viewer.setViewportSize({ width: 320, height: 800 })
  await row(viewer, 'glossary.html').locator('[data-knowledge-preview-toggle]').click()
  await expect(viewer.frameLocator('iframe[data-knowledge-preview-frame]').getByRole('heading', { name: 'Glossary of terms' })).toBeVisible({ timeout: 20_000 })
  await expectNoSeriousViolations(viewer)
  console.log(`[kb-1.3] e2e: the 80-page PDF's first page drew ${pdfMs} ms after Preview; sandbox ${sandbox}; frame origin ${seen.origin}`)
})

test('DRD-1: a scan is Ready and says that no text was found; the details open by keyboard; a file with text says nothing; a Viewer reads it too', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Scans', key: 'SCN' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await page.goto(knowledgePath(team.orgSlug, project.key))
  await expect(page.locator('[data-knowledge-empty]')).toBeVisible()

  // pages with lines on them and no letter, which text recognition leaves without text too (DRD-5), and a cover before empty pages
  const pdf = (name: string, pages: PdfPage[]) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(pdfFile(pages)) })
  await page.locator('[data-knowledge-file-input]').setInputFiles([
    pdf('drawings.pdf', [{ drawn: true }, { drawn: true }]),
    pdf('cover-only.pdf', [{ lines: ['The signed pages follow'] }, ...Array.from({ length: 9 }, () => ({}))]),
    { name: 'rate-limits.pdf', mimeType: 'application/pdf', buffer: readFileSync(join(FIXTURES, 'rate-limits.pdf')) },
  ])
  await Promise.all(['drawings.pdf', 'cover-only.pdf', 'rate-limits.pdf'].map((name) => readyWithin(page, name)))

  const scan = row(page, 'drawings.pdf')
  await expect(scan.locator('[data-knowledge-reading-note="no_text"]')).toContainText('No text was found in this file. It may be a scan.')
  await expect(row(page, 'cover-only.pdf').locator('[data-knowledge-reading-note="little_text"]')).toContainText('very little text for its number of pages')
  await expect(row(page, 'rate-limits.pdf').locator('[data-knowledge-reading]')).toHaveCount(0)

  // the details, by the keyboard alone
  const toggle = scan.getByRole('button', { name: 'Details of what was found in drawings.pdf' })
  await toggle.focus()
  await page.keyboard.press('Enter')
  const details = scan.getByRole('list', { name: 'What was found in drawings.pdf' })
  await expect(details.getByRole('listitem')).toHaveCount(1)
  await expect(details).toContainText('Upload a version with real text')
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 720 })
  await expect(details).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await scan.getByRole('button', { name: 'Hide details of what was found in drawings.pdf' }).press('Enter')
  await expect(details).toHaveCount(0)

  // the note stays after a reload, and a Viewer reads the same words
  await page.reload()
  await expect(row(page, 'drawings.pdf').locator('[data-knowledge-reading-note]')).toBeVisible()
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(knowledgePath(team.orgSlug, project.key))
  await expect(row(viewer, 'drawings.pdf').locator('[data-knowledge-reading-note]')).toContainText('No text was found in this file. It may be a scan.')
  await expect(viewer.locator('[data-knowledge-choose]')).toHaveCount(0)
})

test('DRD-2: Word files say that they have open changes, comments or struck-through text; search shows both texts of a change with their marks', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Word demo', key: 'WD' })
  await page.goto(knowledgePath(team.orgSlug, project.key))
  const files = ['word-changes.docx', 'word-comments.docx', 'word-struck.docx', 'word-header.docx']
  await page.locator('[data-knowledge-file-input]').setInputFiles(files.map((f) => join(FIXTURES, f)))
  for (const f of files) await readyWithin(page, f)

  const note = (name: string) => row(page, name).locator('[data-knowledge-reading-note]')
  await expect(note('word-changes.docx')).toContainText('This file has open changes (2).')
  await expect(note('word-comments.docx')).toContainText('This file has comments (2).')
  await expect(note('word-struck.docx')).toContainText('This file has struck-through text')
  await expect(note('word-header.docx')).toHaveCount(0)
  await row(page, 'word-changes.docx').locator('[data-knowledge-reading-toggle]').click()
  await expect(row(page, 'word-changes.docx').locator('[data-knowledge-reading-item="open_changes"]')).toContainText('Settle the changes in Word')
  await expectNoSeriousViolations(page)

  const hit = (name: string) => page.locator('[data-knowledge-hit]').filter({ hasText: name })
  await search(page, 'answer within')
  await expect(hit('word-changes.docx')).toContainText('[deleted: 2 days][inserted: 5 days]')
  await expect(hit('word-comments.docx')).toContainText('[Comment 1: Operations says 5 days, not 2]')
  await search(page, 'superseded')
  await expect(hit('word-header.docx')).toContainText('Page header: DRAFT, superseded by policy 12')
})

test('DRD-3: a workbook names its hidden sheets; search shows a row under its headings, and says when it is from a hidden sheet', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Excel demo', key: 'XL' })
  await page.goto(knowledgePath(team.orgSlug, project.key))
  const files = ['excel-hidden.xlsx', 'excel-blanks.xlsx', 'excel-empty-sheet.xlsx']
  await page.locator('[data-knowledge-file-input]').setInputFiles(files.map((f) => join(FIXTURES, f)))
  for (const f of files) await readyWithin(page, f)

  const hidden = row(page, 'excel-hidden.xlsx')
  await expect(hidden.locator('[data-knowledge-reading-note]')).toContainText('This workbook has hidden sheets (2). And 1 more note.')
  await hidden.locator('[data-knowledge-reading-toggle]').click()
  await expect(hidden.locator('[data-knowledge-reading-item="hidden_sheets"]')).toContainText('Where: Rates 2025, Lists.')
  await expect(hidden.locator('[data-knowledge-reading-item="hidden_cells"]')).toContainText('Where: Sheet "Rates": row 3; column C.')
  await expect(row(page, 'excel-blanks.xlsx').locator('[data-knowledge-reading-note]')).toHaveCount(0)

  await search(page, 'France')
  const hit = (name: string) => page.locator('[data-knowledge-hit]').filter({ hasText: name })
  await expect(hit('excel-blanks.xlsx')).toContainText('| Row | Country | Limit | Days | Rate |')
  await expect(hit('excel-hidden.xlsx').filter({ hasText: 'Hidden sheet: Rates 2025' })).toHaveCount(1)
  await search(page, 'Oslo')
  await expect(hit('excel-empty-sheet.xlsx')).toContainText('Fees')
})

test('DRD-6: search finds the formula behind a fee, with the headings of what it works with, and what may be entered', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Formulas demo', key: 'FX' })
  await page.goto(knowledgePath(team.orgSlug, project.key))
  await page.locator('[data-knowledge-file-input]').setInputFiles(join(FIXTURES, 'excel-formulas.xlsx'))
  await readyWithin(page, 'excel-formulas.xlsx')
  await expect(row(page, 'excel-formulas.xlsx').locator('[data-knowledge-reading-note]')).toHaveCount(0)

  await search(page, 'FeeRate')
  const hits = page.locator('[data-knowledge-hit]').filter({ hasText: 'excel-formulas.xlsx' })
  const formulas = hits.filter({ hasText: 'Formulas on this sheet' })
  await expect(formulas).toContainText('C2:C4 (Fee) = `IF(B2>1000,B2*FeeRate,Rates!$B$3)` (not calculated in 1 of 3 cells), with B (Order value)')
  await expect(hits.filter({ hasText: 'Named ranges' })).toContainText('now 0.02')
  await search(page, 'paid')
  await expect(hits.filter({ hasText: 'What can be entered on this sheet' })).toContainText('one of Open, Paid')
})

test('SRC-1: documents a script pushed show their source and open their original; one that is gone says so and stays; a Viewer sees it too', async ({ page, browser, specsTeam, consoleGuard, requestGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Pushed', key: 'PSH' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')

  // the script: a token, no session
  const token = await apiTokenOf(team, team.owner.email, ['knowledge:write'])
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${stack.web}/api/v1/orgs/${team.orgId}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    expect(res.status, `${method} ${path}`).toBeLessThan(300)
    return res.json()
  }
  const { source } = await api('POST', `/spec-projects/${project.id}/knowledge-sources`, { name: 'Company handbook' })
  const originals = ['leave', 'travel', 'expenses'].map((id) => ({ id, name: `${id}.md`, text: `# ${id}\n\nThe quillwort rule of ${id}.\n`, url: `https://docs.example.test/handbook/${id}` }))
  const push = async () => {
    const answer = await api('POST', `/spec-projects/${project.id}/knowledge`, {
      files: originals.map((o) => ({
        name: o.name,
        contentType: 'text/markdown',
        sizeBytes: Buffer.byteLength(o.text),
        sha256: createHash('sha256').update(o.text).digest('hex'),
        source: { sourceId: source.id, externalId: o.id, url: o.url, modifiedAt: '2026-12-01T08:30:00.000Z' },
      })),
    })
    for (const upload of answer.uploads as Array<{ fileId: string; version: number; url: string; headers: Record<string, string> }>) {
      const text = originals[answer.files.findIndex((f: { id: string }) => f.id === upload.fileId)]!.text
      expect((await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: text })).ok).toBe(true)
      await api('POST', `/knowledge/${upload.fileId}/versions/${upload.version}/complete`)
    }
    return (answer.uploads as unknown[]).length
  }
  expect(await push()).toBe(3)
  expect(await push()).toBe(0)

  await openShown(page, team, knowledgePath(team.orgSlug, project.key), row(page, 'leave.md'))
  await Promise.all(originals.map((o) => readyWithin(page, o.name)))
  const leave = row(page, 'leave.md')
  await expect(leave.locator('[data-knowledge-source-from]')).toHaveText(/^From Company handbook, changed there on Dec 1, 2026/)
  await expect(leave.locator('[data-knowledge-source-managed]')).toHaveText('Its name and content come from there. To rename or replace it, change the original.')
  await expect(page.locator('[data-knowledge-withdrawn]')).toHaveCount(0)

  // Open the original, by the keyboard: a new tab, which learns nothing about where the person came from
  requestGuard.allow('https://docs.example.test')
  let referer: string | undefined
  await page.context().route('https://docs.example.test/**', (route) => {
    referer = route.request().headers().referer
    return route.fulfill({ contentType: 'text/html', body: '<title>The original</title>' })
  })
  await leave.getByRole('link', { name: 'Open the original of leave.md in a new tab' }).focus()
  const [original] = await Promise.all([page.context().waitForEvent('page'), page.keyboard.press('Enter')])
  await expect(original).toHaveTitle('The original')
  expect([original.url(), referer, await original.evaluate(() => [document.referrer, window.opener])]).toEqual(['https://docs.example.test/handbook/leave', undefined, ['', null]])
  await original.close()

  // the next full run does not name two of them (TRC-3: since when, and why)
  const gone = /^Withdrawn on \w+ \d{1,2}, \d{4}$/
  await api('POST', `/knowledge-sources/${source.id}/seen`, { externalIds: ['travel'] })
  await reloadShown(page, team, leave)
  await expect(leave.locator('[data-knowledge-withdrawn]')).toHaveText(gone)
  await expect(leave.locator('[data-knowledge-withdrawn-reason]')).toHaveText('Its source no longer has it.')
  await expect(row(page, 'travel.md').locator('[data-knowledge-withdrawn]')).toHaveCount(0)
  await leave.locator('[data-knowledge-preview-toggle]').click()
  await expect(leave).toContainText('The quillwort rule of leave.')
  await search(page, 'quillwort leave')
  const hit = page.locator('[data-knowledge-hit]').filter({ hasText: 'leave.md' })
  await expect(hit.locator('[data-knowledge-hit-source]')).toContainText('From Company handbook')
  await expect(hit.locator('[data-knowledge-hit-source] [data-knowledge-withdrawn]')).toHaveText(gone)
  await expect(hit.locator('[data-knowledge-original]')).toHaveAttribute('href', 'https://docs.example.test/handbook/leave')

  // the file is not replaced by hand, and the page says why
  consoleGuard.allow(/status of 409/)
  await page.locator('[data-knowledge-file-input]').setInputFiles({ name: 'travel.md', mimeType: 'text/markdown', buffer: Buffer.from('# Mine') })
  await expect(page.getByRole('alert').filter({ hasText: 'A file with this name comes from a source' })).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 320, height: 720 })
  await expect(leave.locator('[data-knowledge-source]')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(page)

  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, knowledgePath(team.orgSlug, project.key), row(viewer, 'leave.md'))
  await expect(row(viewer, 'leave.md').locator('[data-knowledge-withdrawn]')).toHaveText(gone)
  await expect(row(viewer, 'travel.md').locator('[data-knowledge-original]')).toBeVisible()
  await expect(viewer.locator('[data-knowledge-source-managed]')).toHaveCount(0)
})

test('DRD-4: an exported Confluence page says what was left out; search shows its table rows and never its hidden text', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Confluence demo', key: 'CONF' })
  await page.goto(knowledgePath(team.orgSlug, project.key))
  const files = ['confluence-export.html', 'glossary.html']
  await page.locator('[data-knowledge-file-input]').setInputFiles(files.map((f) => join(FIXTURES, f)))
  for (const f of files) await readyWithin(page, f)

  const exported = row(page, 'confluence-export.html')
  await expect(exported.locator('[data-knowledge-reading-note]')).toContainText('This file has struck-through text (1). And 2 more notes.')
  await exported.locator('[data-knowledge-reading-toggle]').click()
  await expect(exported.locator('[data-knowledge-reading-item="hidden_text"]')).toContainText('This file has hidden text (1). It was left out.')
  await expect(exported.locator('[data-knowledge-reading-item="macros"]')).toContainText('Where: drawio.')
  await expect(row(page, 'glossary.html').locator('[data-knowledge-reading-note]')).toHaveCount(0)
  await expectNoSeriousViolations(page)

  await search(page, 'Iceland')
  const hit = page.locator('[data-knowledge-hit]').filter({ hasText: 'confluence-export.html' })
  await expect(hit).toContainText('| Region | Country | Amount | Days |')
  await expect(hit).toContainText('13,400 ISK | 21 |')
  await search(page, 'Assistant trips approved')
  await expect(page.locator('[data-knowledge-no-hits]')).toBeVisible()
})

test('DRD-7: a presentation names its hidden slide, and search finds a decision in the speaker notes with its slide', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Slides demo', key: 'SLID' })
  await page.goto(knowledgePath(team.orgSlug, project.key))
  const files = ['slides-notes.pptx', 'slides-moved.pptx', 'roadmap.pptx']
  await page.locator('[data-knowledge-file-input]').setInputFiles(files.map((f) => join(FIXTURES, f)))
  for (const f of files) await readyWithin(page, f)

  const deck = row(page, 'slides-notes.pptx')
  await expect(deck.locator('[data-knowledge-reading-note]')).toContainText('This presentation has hidden slides (1). And 1 more note.')
  await deck.locator('[data-knowledge-reading-toggle]').click()
  await expect(deck.locator('[data-knowledge-reading-item="hidden_slides"]')).toContainText('Where: slide 3.')
  await expect(row(page, 'roadmap.pptx').locator('[data-knowledge-reading-note]')).toHaveCount(0)
  await expectNoSeriousViolations(page)

  await search(page, 'Legal agreed')
  // the words come first; where the search by meaning runs, another slide may follow
  const hit = page.locator('[data-knowledge-hit]').filter({ hasText: 'slides-notes.pptx' }).first()
  await expect(hit).toContainText('Slide 4: Refunds')
  await expect(hit).toContainText('Decided on 3 March: 5 days, Legal agreed.')
  await search(page, 'bank one day')
  await expect(page.locator('[data-knowledge-hit]').filter({ hasText: 'slides-moved.pptx' })).toContainText('Slide 3: Send the money')
})

test('DRD-10: an old text file names its encoding, and search shows its accents and the rows of a CSV file', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Old files demo', key: 'OLDT' })
  // the price list has a column of streets, which waits for a decision unless the organisation does not look for addresses (DSI-6)
  const { policy } = await clientOf(team).call('orgs.personalData.get', { params: { orgId: team.orgId } })
  await clientOf(team).call('orgs.personalData.set', { params: { orgId: team.orgId }, body: { policy: { ...policy, address: 'allow' } } })
  await page.goto(knowledgePath(team.orgSlug, project.key))
  const files = ['returns-windows-1252.txt', 'rates-semicolon.csv', 'excel-unicode-text.txt']
  await page.locator('[data-knowledge-file-input]').setInputFiles(files.map((f) => join(FIXTURES, f)))
  for (const f of files) await readyWithin(page, f)

  const old = row(page, 'returns-windows-1252.txt')
  await expect(old.locator('[data-knowledge-reading-note]')).toContainText('This file does not say how its letters are stored.')
  await old.locator('[data-knowledge-reading-toggle]').click()
  await expect(old.locator('[data-knowledge-reading-item="encoding_guessed"]')).toContainText('Where: Windows-1252.')
  await expect(row(page, 'excel-unicode-text.txt').locator('[data-knowledge-reading-note]')).toHaveCount(0)
  await expectNoSeriousViolations(page)

  const hit = (name: string) => page.locator('[data-knowledge-hit]').filter({ hasText: name })
  await search(page, 'Rückgabe')
  await expect(hit('returns-windows-1252.txt')).toContainText('erhält den Kaufpreis innerhalb von 30 Tagen zurück')
  await search(page, 'Käthe')
  await expect(hit('rates-semicolon.csv')).toContainText('| Row | Zone | Straße | Gebühr |')
  await expect(hit('rates-semicolon.csv')).toContainText('| Süd | Käthe-Kollwitz-Straße 5; Hof | 12,50 |')
  await search(page, 'Österreich')
  await expect(hit('excel-unicode-text.txt')).toContainText('Wien')
})
