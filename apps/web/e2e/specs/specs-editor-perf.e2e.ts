/**
 * SPC-03's performance targets on the local stack, with the page's `?perf=1` hook (`editor-perf.ts`):
 *
 * - AC8: input-to-paint at the 95th percentile under 50 ms while typing in a 200 KB document with 20 remote carets
 *   moving (platform-api's `scripts/spec-document.ts carets`: 20 connections whose carets move every 100 ms).
 * - AC16: a 512 KB document opens to `synced` with its first screen drawn in under 3 s at the 95th percentile over 10
 *   opens, and a paste of 300 KB (or one that would take the document past 512 KB) is refused with
 *   `specs.editor.pasteTooLarge`, the document unchanged.
 *
 * The targets are for Chromium on the CI Linux runner, on the built app people get: the `@perf` tests check them, and
 * CI runs those in Chromium against `cloud:dev --web=dist` (the security job's built-app step, as WEB-18's audit
 * paging budget). They skip on a development server. The stack jobs serve the Vite development server's unbundled
 * modules and run two tests at once; there the same journeys run in every browser and log their numbers only (CI's
 * Chromium on the development server: AC8 p95 87 to 117 ms, AC16 3.6 to 4.9 s; on the built app here, 4 CPUs: 22 to
 * 26 ms and 1.4 to 1.7 s). Locally, run the `@perf` tests against `cloud:dev --web=dist`.
 *
 * The opens wait with `page.waitForFunction`, not `expect(locator)`: each failed try of an `expect` takes an aria
 * snapshot of the whole page for its message, about 400 ms of the page's main thread with a 512 KB document on it,
 * which would hold up the very paint being measured.
 */
import type { Browser, Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { expect, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'
import { caretAtEndOf, collabStatus, editorContent, editorSpec, openDocument, p95, remoteCarets, seedDocument, storedMarkdown, type EditorSpec } from './support/spec-editor.ts'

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

/** The targets are the built app's: true when the stack serves the Vite development server (its client script). */
async function onDevelopmentServer(page: Page): Promise<boolean> {
  return (await (await page.request.get(`${stack.web}/`)).text()).includes('/@vite/client')
}

/**
 * AC8's journey: the person types " typing words" 12 times (156 keys) after the introduction of a 200 KB document
 * while 20 remote carets move; the carets are drawn, keep moving, and the text arrives. Returns the input-to-paint of
 * each key (ms).
 */
async function typeAmongTwentyCarets(page: Page, browser: Browser, browserName: string, specsTeam: SpecsTeamBuilder): Promise<number[]> {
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
    const where = () => editorContent(page).locator('.collaboration-carets__caret').evaluateAll(els => els.map(e => e.parentElement?.textContent?.slice(0, 40)).join('|'))
    const before = await where()
    await caretAtEndOf(page, 'A large document for the performance checks.')
    await page.evaluate(() => (window as unknown as { __specEditorPerf: Perf }).__specEditorPerf.reset())
    for (let i = 0; i < 12; i++) await page.keyboard.type(' typing words', { delay: 40 })
    await expect.poll(where, { message: 'the remote carets moved while typing' }).not.toBe(before)
    const samples = (await perfOf(page))!.inputToPaint
    expect(samples.length).toBeGreaterThanOrEqual(150)
    const sorted = [...samples].sort((a, b) => a - b)
    console.log(`[spc-03] ${browserName} input-to-paint over ${samples.length} keys, 200 KB, 20 carets: p50 ${sorted[samples.length >> 1]!.toFixed(1)} ms, p95 ${p95(samples).toFixed(1)} ms, max ${sorted.at(-1)!.toFixed(1)} ms`)
    await expect(editorContent(page)).toContainText('typing words typing words')
    return samples
  } finally {
    await carets.stop()
  }
}

/** AC16's document: a requirements document of 512 KB of Markdown (SPC-01's limit: as close to it as whole requirements go). */
async function largeDocument(browser: Browser, specsTeam: SpecsTeamBuilder): Promise<{ team: SpecsTeam; target: EditorSpec; documentId: string; markdown: string }> {
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  const documentId = target.documents.requirements!
  const markdown = requirementsOfSize(512 * 1024)
  expect(Buffer.byteLength(markdown)).toBeGreaterThan(510 * 1024)
  await seedDocument(team, documentId, markdown)
  return { team, target, documentId, markdown }
}

/** Opens the document `times` times; for each, the time from the navigation to `synced` with the first screen drawn (ms). */
async function opens(page: Page, browserName: string, team: SpecsTeam, target: EditorSpec, times: number): Promise<number[]> {
  const opened: number[] = []
  const path = `/o/${team.orgSlug}/specs/${target.project.key}/s/${target.spec.slug}/requirements?perf=1`
  for (let i = 0; i < times; i++) {
    await page.goto(path)
    await page.waitForFunction(() => (window as unknown as { __specEditorPerf?: Perf }).__specEditorPerf?.syncedPaintAt != null, null, { timeout: 30_000, polling: 100 })
    opened.push((await perfOf(page))!.syncedPaintAt!)
    await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced')
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible()
  }
  const sorted = [...opened].sort((a, b) => a - b)
  console.log(`[spc-03] ${browserName} 512 KB open to synced and drawn, ${times} opens: p50 ${sorted[times >> 1]!.toFixed(0)} ms, p95 ${p95(opened).toFixed(0)} ms, max ${sorted.at(-1)!.toFixed(0)} ms (first ${opened[0]!.toFixed(0)} ms)`)
  return opened
}

test('AC8: typing in a 200 KB document with 20 remote carets moving: the carets move and the text arrives (input-to-paint logged; its target is checked on the built app)', async ({ page, browser, browserName, specsTeam }) => {
  test.setTimeout(240_000)
  await typeAmongTwentyCarets(page, browser, browserName, specsTeam)
})

test('@perf AC8: input-to-paint p95 under 50 ms typing in a 200 KB document with 20 remote carets moving (Chromium, built app)', async ({ page, browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'the target is for Chromium')
  test.skip(await onDevelopmentServer(page), 'the target is the built app\'s: run it against `cloud:dev --web=dist`')
  test.setTimeout(240_000)
  const samples = await typeAmongTwentyCarets(page, browser, browserName, specsTeam)
  expect(p95(samples), 'input-to-paint p95 (ms)').toBeLessThan(50)
})

test('AC16: a 512 KB document opens synced and drawn (times logged; its target is checked on the built app); a 300 KB paste and one past 512 KB are refused', async ({ page, browser, browserName, specsTeam }) => {
  test.setTimeout(300_000)
  const { team, target, documentId, markdown } = await largeDocument(browser, specsTeam)
  await opens(page, browserName, team, target, 3)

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

test('@perf AC16: a 512 KB document is synced and drawn in under 3 s, p95 of 10 opens (Chromium, built app)', async ({ page, browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'the target is for Chromium')
  test.skip(await onDevelopmentServer(page), 'the target is the built app\'s: run it against `cloud:dev --web=dist`')
  test.setTimeout(300_000)
  const { team, target } = await largeDocument(browser, specsTeam)
  const opened = await opens(page, browserName, team, target, 10)
  expect(p95(opened), 'open p95 (ms)').toBeLessThan(3_000)
})
