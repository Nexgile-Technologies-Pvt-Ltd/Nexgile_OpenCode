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
 *
 * Each run prints `[sag-02]` lines with what it measured (for the issue's closing comment).
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { addProjectMember, createProject, expect, specsPaths, test } from './support/specs-fixtures.ts'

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
  await expect(row(page, 'has-secret.md').locator('[data-knowledge-reason]')).toContainText('aws-access-key')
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

  // The screenshot through the picker: Ready, with no description yet
  await page.locator('[data-knowledge-file-input]').setInputFiles(join(FIXTURES, 'checkout-screen.png'))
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
  await expect(png.locator('[data-knowledge-describe-error]')).toHaveText('A description can be at most 2000 characters.')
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
