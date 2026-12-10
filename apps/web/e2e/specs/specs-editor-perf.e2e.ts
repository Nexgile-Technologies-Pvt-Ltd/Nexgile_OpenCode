/**
 * SPC-03's performance targets on the local stack, with the page's `?perf=1` hook (`editor-perf.ts`):
 *
 * - AC8: input-to-paint at the 95th percentile under 50 ms while typing in a 200 KB document with 20 remote carets
 *   moving (platform-api's `scripts/spec-document.ts carets`: 20 connections whose carets move every 100 ms).
 * - AC16: a 512 KB document opens to `synced` with its first screen drawn in under 3 s at the 95th percentile over 10
 *   opens, and a paste of 300 KB (or one that would take the document past 512 KB) is refused with
 *   `specs.editor.pasteTooLarge`, the document unchanged.
 *
 * The targets are for Chromium on the CI Linux runner; other browsers log their numbers only. The opens wait with
 * `page.waitForFunction`, not `expect(locator)`: each failed try of an `expect` takes an aria snapshot of the whole page
 * for its message, about 400 ms of the page's main thread with a 512 KB document on it, which would hold up the very
 * paint being measured.
 */
import type { Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { expect, test } from './support/specs-fixtures.ts'
import { caretAtEndOf, collabStatus, editorContent, editorSpec, openDocument, p95, remoteCarets, seedDocument, storedMarkdown } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'

/** A requirements document of about `bytes` UTF-8 bytes (never more). */
function requirementsOfSize(bytes: number): string {
  let text = '# Requirements Document: Large\n\n## Introduction\n\nA large document for the performance checks.\n\n## Requirements\n\n'
  for (let i = 1; ; i++) {
    const block = `### Requirement ${i}: Item ${i}\n\n**User Story:** As a person, I want item ${i} kept, so that the check has text to draw.\n\n#### Acceptance Criteria\n\n1. WHEN item ${i} is saved THEN THE system SHALL keep it\n2. IF item ${i} cannot be saved THEN THE system SHALL say so\n\n`
    if (Buffer.byteLength(text + block) > bytes) return text
    text += block
  }
}

interface Perf { inputToPaint: number[]; syncedPaintAt: number | null; reset(): void }
const perfOf = (page: Page) => page.evaluate(() => {
  const perf = (window as unknown as { __specEditorPerf?: Perf }).__specEditorPerf
  return perf ? { inputToPaint: [...perf.inputToPaint], syncedPaintAt: perf.syncedPaintAt } : null
})

test('AC8: input-to-paint p95 under 50 ms typing in a 200 KB document with 20 remote carets moving', async ({ page, browser, browserName, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  const markdown = requirementsOfSize(200 * 1024)
  expect(Buffer.byteLength(markdown)).toBeGreaterThan(195 * 1024)
  await seedDocument(team, target.documents.requirements!, markdown)
  await openDocument(page, team, target, 'requirements', '?perf=1')
  await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced')

  const carets = await remoteCarets(team, target, 'requirements', [EDITOR, VIEWER], 20, 180)
  try {
    await expect(editorContent(page).locator('.collaboration-carets__caret')).toHaveCount(20, { timeout: 30_000 })
    await expect(page.locator('[data-presence]')).toHaveAttribute('data-presence', '3')
    // the carets keep moving while the person types
    const carets = () => editorContent(page).locator('.collaboration-carets__caret').evaluateAll(els => els.map(e => e.parentElement?.textContent?.slice(0, 40)).join('|'))
    const before = await carets()
    await caretAtEndOf(page, 'A large document for the performance checks.')
    await page.evaluate(() => (window as unknown as { __specEditorPerf: Perf }).__specEditorPerf.reset())
    for (let i = 0; i < 12; i++) await page.keyboard.type(' typing words', { delay: 40 })
    await expect.poll(carets, { message: 'the remote carets moved while typing' }).not.toBe(before)
    const perf = await perfOf(page)
    const samples = perf!.inputToPaint
    expect(samples.length).toBeGreaterThanOrEqual(150)
    const sorted = [...samples].sort((a, b) => a - b)
    console.log(`[spc-03] ${browserName} input-to-paint over ${samples.length} keys, 200 KB, 20 carets: p50 ${sorted[samples.length >> 1]!.toFixed(1)} ms, p95 ${p95(samples).toFixed(1)} ms, max ${sorted.at(-1)!.toFixed(1)} ms`)
    if (browserName === 'chromium') expect(p95(samples), 'input-to-paint p95 (ms)').toBeLessThan(50)
    await expect(editorContent(page)).toContainText('typing words typing words')
  } finally {
    await carets.stop()
  }
})

test('AC16: a 512 KB document is synced and drawn in under 3 s (p95 of 10 opens); a 300 KB paste and one past 512 KB are refused', async ({ page, browser, browserName, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  const documentId = target.documents.requirements!
  // SPC-01's limit is 512 KB of Markdown: as close to it as whole requirements go
  const markdown = requirementsOfSize(512 * 1024)
  expect(Buffer.byteLength(markdown)).toBeGreaterThan(510 * 1024)
  await seedDocument(team, documentId, markdown)

  const opens: number[] = []
  const path = `/o/${team.orgSlug}/specs/${target.project.key}/s/${target.spec.slug}/requirements?perf=1`
  for (let i = 0; i < 10; i++) {
    await page.goto(path)
    await page.waitForFunction(() => (window as unknown as { __specEditorPerf?: Perf }).__specEditorPerf?.syncedPaintAt != null, null, { timeout: 30_000, polling: 100 })
    opens.push((await perfOf(page))!.syncedPaintAt!)
    await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced')
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible()
  }
  const sorted = [...opens].sort((a, b) => a - b)
  console.log(`[spc-03] ${browserName} 512 KB open to synced and drawn, 10 opens: p50 ${sorted[5]!.toFixed(0)} ms, p95 ${p95(opens).toFixed(0)} ms, max ${sorted[9]!.toFixed(0)} ms (first ${opens[0]!.toFixed(0)} ms)`)
  if (browserName === 'chromium') expect(p95(opens), 'open p95 (ms)').toBeLessThan(3_000)

  // a 300 KB paste: refused, nothing changes
  const shown = await editorContent(page).textContent()
  await caretAtEndOf(page, 'A large document for the performance checks.')
  const paste = (text: string) => page.evaluate((text) => {
    const data = new DataTransfer()
    data.setData('text/plain', text)
    // Firefox's ClipboardEvent drops the clipboardData it is given: set it on the event (as pasteHtml does)
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
    if (event.clipboardData !== data) Object.defineProperty(event, 'clipboardData', { value: data })
    document.querySelector('[data-spec-editor-content]')!.dispatchEvent(event)
  }, text)
  await paste('x'.repeat(300 * 1024))
  await expect(page.locator('[data-paste-refused]')).toHaveText(en('specs.editor.pasteTooLarge'))
  expect(await editorContent(page).textContent()).toBe(shown)
  // a small paste that would take the document past 512 KB: refused too
  await paste('y'.repeat(512 * 1024 - Buffer.byteLength(markdown) + 10))
  await expect(page.locator('[data-paste-refused]')).toBeVisible()
  expect(await editorContent(page).textContent()).toBe(shown)
  // SPC-02 stores the Markdown 2 s after a change: 3 s unchanged
  await holds(() => storedMarkdown(team, documentId), markdown, 3_000, 'the stored Markdown')
})
