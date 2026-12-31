/**
 * SPC-03's performance targets on the local stack, with the page's `?perf=1` hook (`editor-perf.ts`):
 *
 * - AC8: input-to-paint at the 95th percentile under 50 ms while typing in a 200 KB document with 20 remote carets
 *   moving (platform-api's `scripts/spec-document.ts carets`: 20 connections whose carets move every 100 ms).
 * - AC16: a 512 KB document opens to `synced` with its first screen drawn in under 3 s at the 95th percentile over 10
 *   opens, and a paste of 300 KB (or one that would take the document past 512 KB) is refused with
 *   `specs.editor.pasteTooLarge`, the document unchanged.
 * - PGE-1: a spec with 200 criteria between tree and panel can be read in under 1.5 s, and typing beside both stays under
 *   50 ms at the 95th percentile.
 *
 * The targets are for Chromium on the CI Linux runner, on the built app people get: the `@perf` tests check them, and
 * CI runs those in Chromium against `cloud:dev --web=dist` (the security job's built-app step, as WEB-18's audit
 * paging budget). They skip on a development server. The stack jobs serve the Vite development server's unbundled
 * modules and run two tests at once; there the same journeys run in every browser and log their numbers only (CI's
 * Chromium on the development server: AC8 p95 87 to 117 ms, AC16 3.6 to 4.9 s; on the built app here, 4 CPUs: 22 to
 * 26 ms and 1.4 to 1.7 s when SPC-03 shipped; by 20 Dec, with more of the editor drawn per block, CI's runners measured
 * AC8 at 43 to 66 ms, and a 4-CPU cloud session 52 to 61 ms before the change below and 31 to 42 ms after it; CI then
 * measured 51 and 99 ms, and since remote carets wait while the person types (`CARET_TYPING`, presence.ts) and typing no
 * longer walks a document without suggestions for them (`mayAddSuggestions`), the cloud session measures 30 to 38 ms).
 * AC16 was at 3.0 to 3.7 s for the first open of a browser by 31 Dec: the text was drawn, opened for writing and styled in full three times over.
 * Drawn and opened in one step (`flushSync` in useCollabDocument.ts), it takes 2.5 to 2.8 s, and 2.0 s with the files in the browser.
 * Locally, run the `@perf` tests against `cloud:dev --web=dist`.
 *
 * A document of over 400 top-level blocks draws only the blocks near the screen (`is-large-document`, editor.css). It clips each block at its edge and places
 * absolute children from the block, so a test checks that a remote caret's name above its line and a comment's marker in
 * the document's margin still show where they did.
 *
 * The opens wait with `page.waitForFunction`, not `expect(locator)`: each failed try of an `expect` takes an aria
 * snapshot of the whole page for its message, about 400 ms of the page's main thread with a 512 KB document on it,
 * which would hold up the very paint being measured.
 */
import type { Browser, Locator, Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { comment, type NewFinding } from './support/findings.ts'
import { createSpec, expect, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'
import { caretAtEndOf, collabStatus, documentText, editorContent, editorSpec, openDocument, p95, remoteCarets, seedDocument, selectText, storedMarkdown, type EditorSpec } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const INTRODUCTION = 'A large document for the performance checks.'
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
 * Counts how often React draws something, for pages that open after this. Whatever it draws while somebody writes costs more than itself: it
 * walks through the whole text each time to keep the caret where it is.
 */
async function countDrawings(page: Page): Promise<{ since(): Promise<number> }> {
  await page.addInitScript(() => {
    const counted = window as unknown as { __drawings: number; __REACT_DEVTOOLS_GLOBAL_HOOK__: unknown }
    counted.__drawings = 0
    counted.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, renderers: new Map(), inject: () => 1, onCommitFiberUnmount: () => {}, onPostCommitFiberRoot: () => {}, onCommitFiberRoot: () => { counted.__drawings++ } }
  })
  let last = 0
  return {
    async since() {
      const now = await page.evaluate(() => (window as unknown as { __drawings: number }).__drawings)
      const drawn = now - last
      last = now
      return drawn
    },
  }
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
    await caretAtEndOf(page, INTRODUCTION)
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

/** RVW-2: the same typing in a 200 KB document with 200 open findings, each with its colour and its chip. Returns the input-to-paint of each key (ms). */
async function typeAmongTwoHundredFindings(page: Page, browser: Browser, browserName: string, specsTeam: SpecsTeamBuilder): Promise<number[]> {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, requirementsOfSize(200 * 1024))
  const kinds = ['contradicts', 'missing', 'unclear', 'twice', 'differs']
  for (let from = 1; from <= 200; from += 20) {
    await Promise.all(Array.from({ length: 20 }, (_, i) => comment(team, documentId, { exact: `WHEN item ${from + i} is saved`, kind: kinds[(from + i) % 5] as NewFinding['kind'], body: `Finding ${from + i}` })))
  }
  const drawings = await countDrawings(page)
  await openDocument(page, team, target, 'requirements', '?perf=1')
  await expect(editorContent(page).locator('[data-finding-chip]')).toHaveCount(200, { timeout: 30_000 })
  await caretAtEndOf(page, INTRODUCTION)
  await page.evaluate(() => (window as unknown as { __specEditorPerf: Perf }).__specEditorPerf.reset())
  await drawings.since()
  for (let i = 0; i < 12; i++) await page.keyboard.type(' typing words', { delay: 40 })
  expect(await drawings.since(), 'the list beside the text is drawn when the text rests, not for each of 156 keys').toBeLessThan(40)
  const samples = (await perfOf(page))!.inputToPaint
  expect(samples.length).toBeGreaterThanOrEqual(150)
  const sorted = [...samples].sort((x, y) => x - y)
  console.log(`[rvw-2] ${browserName} input-to-paint over ${samples.length} keys, 200 KB, 200 findings, kinds shown: p50 ${sorted[samples.length >> 1]!.toFixed(1)} ms, p95 ${p95(samples).toFixed(1)} ms, max ${sorted.at(-1)!.toFixed(1)} ms`)
  return samples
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
async function opens(page: Page, browserName: string, team: SpecsTeam, target: EditorSpec, times: number, what = '512 KB'): Promise<number[]> {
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
  console.log(`[spc-03] ${browserName} ${what} open to synced and drawn, ${times} opens: p50 ${sorted[times >> 1]!.toFixed(0)} ms, p95 ${p95(opened).toFixed(0)} ms, max ${sorted.at(-1)!.toFixed(0)} ms (first ${opened[0]!.toFixed(0)} ms)`)
  return opened
}

/**
 * PGE-1: a spec with 200 criteria as people have it (50 requirements, a tree of features beside it), with tree and panel
 * open. Returns the time of each open to a text that can be read and written (ms), and the input-to-paint of each key (ms).
 */
async function specOfTwoHundredCriteria(page: Page, browser: Browser, browserName: string, specsTeam: SpecsTeamBuilder, times: number): Promise<{ opened: number[]; keys: number[] }> {
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  await Promise.all(Array.from({ length: 12 }, (_, i) => createSpec(team, target.project.id, { name: `Part ${i + 1} of the shop`, type: 'feature' })))
  const criteria = (n: number) => [1, 2, 3, 4].map((k) => `${k}. WHEN customer ${n} asks for part ${k} THE SYSTEM SHALL answer with part ${k} of order ${n}`).join('\n')
  await seedDocument(team, target.documents.requirements!, `# Requirements Document\n\n## Introduction\n\n${INTRODUCTION}\n\n## Requirements\n\n${Array.from({ length: 50 }, (_, i) => `### Requirement ${i + 1}: Part ${i + 1}\n\n**User Story:** As a customer, I want part ${i + 1}, so that I need not search.\n\n#### Acceptance Criteria\n\n${criteria(i + 1)}\n`).join('\n')}`)
  await page.setViewportSize({ width: 1440, height: 900 })
  // The first open of a browser loads the code: it does not count
  await opens(page, browserName, team, target, 1, '200 criteria, first')
  const opened = await opens(page, browserName, team, target, times, '200 criteria, tree, text and panel')
  await expect(page.locator('nav[data-frame-part="tree"]')).toBeVisible()
  await expect(page.locator('[data-agent-drawer]')).toBeVisible()
  await caretAtEndOf(page, INTRODUCTION)
  await page.evaluate(() => (window as unknown as { __specEditorPerf: Perf }).__specEditorPerf.reset())
  for (let i = 0; i < 12; i++) await page.keyboard.type(' typing words', { delay: 40 })
  const keys = (await perfOf(page))!.inputToPaint
  expect(keys.length).toBeGreaterThanOrEqual(150)
  console.log(`[pge-1] ${browserName} input-to-paint over ${keys.length} keys, 200 criteria, tree and panel open: p95 ${p95(keys).toFixed(1)} ms`)
  return { opened, keys }
}

const middle = (samples: number[]) => [...samples].sort((a, b) => a - b)[samples.length >> 1]!

test('PGE-1: a spec with 200 criteria between tree and panel (times logged; the targets are checked on the built app)', async ({ page, browser, browserName, specsTeam }) => {
  test.setTimeout(240_000)
  await specOfTwoHundredCriteria(page, browser, browserName, specsTeam, 3)
})

test('@perf PGE-1: between tree and panel a spec with 200 criteria can be read in under 1.5 s, and typing stays under 50 ms p95 (Chromium, built app)', async ({ page, browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'the target is for Chromium')
  test.skip(await onDevelopmentServer(page), 'the target is the built app\'s: run it against `cloud:dev --web=dist`')
  test.setTimeout(240_000)
  const { opened, keys } = await specOfTwoHundredCriteria(page, browser, browserName, specsTeam, 9)
  expect(middle(opened), 'open, median (ms)').toBeLessThan(1_500)
  expect(p95(keys), 'input-to-paint p95 (ms)').toBeLessThan(50)
})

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

test('RVW-2: typing in a 200 KB document with 200 findings and their kinds shown (input-to-paint logged; its target is checked on the built app)', async ({ page, browser, browserName, specsTeam }) => {
  test.setTimeout(240_000)
  await typeAmongTwoHundredFindings(page, browser, browserName, specsTeam)
})

test('@perf RVW-2: input-to-paint p95 under 50 ms typing in a 200 KB document with 200 findings and their kinds shown (Chromium, built app)', async ({ page, browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'the target is for Chromium')
  test.skip(await onDevelopmentServer(page), 'the target is the built app\'s: run it against `cloud:dev --web=dist`')
  test.setTimeout(240_000)
  const samples = await typeAmongTwoHundredFindings(page, browser, browserName, specsTeam)
  expect(p95(samples), 'input-to-paint p95 (ms)').toBeLessThan(50)
})

test('AC16: a 512 KB document opens synced and drawn (times logged; its target is checked on the built app); a 300 KB paste and one past 512 KB are refused', async ({ page, browser, browserName, specsTeam }) => {
  test.setTimeout(300_000)
  const { team, target, documentId, markdown } = await largeDocument(browser, specsTeam)
  await opens(page, browserName, team, target, 3)

  // a 300 KB paste: refused, nothing changes
  const shown = await documentText(page)
  await caretAtEndOf(page, INTRODUCTION)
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
  expect(await documentText(page)).toBe(shown)
  // a small paste that would take the document past 512 KB: refused too
  await paste('y'.repeat(512 * 1024 - Buffer.byteLength(markdown) + 10))
  await expect(page.locator('[data-paste-refused]')).toBeVisible()
  expect(await documentText(page)).toBe(shown)
  // SPC-02 stores the Markdown 2 s after a change: 3 s unchanged
  await holds(() => storedMarkdown(team, documentId), markdown, 3_000, 'the stored Markdown')
})

test('a long document opens before the numbers of its criteria are drawn, and has all of them then, also after somebody typed', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  const markdown = requirementsOfSize(200 * 1024)
  await seedDocument(team, target.documents.requirements!, markdown)
  const criteria = markdown.match(/^\d+\. /gm)!.length
  await openDocument(page, team, target, 'requirements')
  const numbers = editorContent(page).locator('[data-place-number]')
  await expect(numbers).toHaveCount(criteria, { timeout: 30_000 })
  await expect(numbers.first()).toHaveAttribute('data-number', '1.1')
  // the numbers stay while somebody types, and a criterion that is new gets its own, the next free one
  await caretAtEndOf(page, INTRODUCTION)
  await page.keyboard.type(' typing words')
  await expect(numbers).toHaveCount(criteria)
  await caretAtEndOf(page, 'WHEN item 1 is saved THEN THE system SHALL keep it')
  await page.keyboard.press('Enter')
  await page.keyboard.type('WHEN one is added THE SYSTEM SHALL number it')
  await expect(numbers).toHaveCount(criteria + 1, { timeout: 15_000 })
  await expect(editorContent(page).locator('.spec-numbered', { hasText: 'WHEN one is added' }).locator('[data-place-number]')).toHaveAttribute('data-number', '1.3')
})

test('a long document is there and can be written in one step, from the server and from the copy on this device: no second look at every line', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  await seedDocument(team, target.documents.requirements!, requirementsOfSize(100 * 1024))
  // What stood in the page at the end of each task that drew: the text, and whether a person can write in it. What changes at the text's
  // own element (`contenteditable`) lets the browser work out the look of every line again
  await page.addInitScript(() => {
    const seen: { lines: number; ready: string | null; writes: string | null; frame: number }[] = []
    let frame = 0
    const count = () => {
      frame++
      requestAnimationFrame(count)
    }
    requestAnimationFrame(count)
    Object.assign(window, { __steps: seen })
    new MutationObserver(() => {
      const text = document.querySelector('[data-spec-editor-content]')
      if (!text) return
      const now = { lines: text.childElementCount > 400 ? 1 : 0, ready: text.closest('[data-editor-ready]')?.getAttribute('data-editor-ready') ?? null, writes: text.getAttribute('contenteditable'), frame }
      const last = seen.at(-1)
      if (last?.lines !== now.lines || last.ready !== now.ready || last.writes !== now.writes) seen.push(now)
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['contenteditable', 'data-editor-ready'] })
  })
  for (const from of ['the server', 'the copy on this device']) {
    await openDocument(page, team, target, 'requirements')
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible()
    await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced')
    const steps = await page.evaluate(() => (window as unknown as { __steps: { lines: number; ready: string | null; writes: string | null; frame: number }[] }).__steps)
    const drawn = steps.find((step) => step.lines === 1)!
    expect(drawn.writes, `${from}: the text is drawn as one that can be written`).toBe('true')
    expect(steps.filter((step) => step.lines === 1 && step.writes !== 'true'), `${from}: and stays so`).toEqual([])
    expect(steps.find((step) => step.ready === 'true')!.frame, `${from}: the page says so before the next picture`).toBe(drawn.frame)
    // nothing of it was open while the text was not there
    expect(steps.filter((step) => step.lines === 0 && step.writes === 'true'), `${from}: an empty page cannot be written`).toEqual([])
  }
  await caretAtEndOf(page, INTRODUCTION)
  await page.keyboard.type(' typed')
  await expect(editorContent(page)).toContainText(`${INTRODUCTION} typed`)
})

test('@perf AC16: a 512 KB document is synced and drawn in under 3 s, p95 of 10 opens (Chromium, built app)', async ({ page, browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'the target is for Chromium')
  test.skip(await onDevelopmentServer(page), 'the target is the built app\'s: run it against `cloud:dev --web=dist`')
  test.setTimeout(300_000)
  const { team, target } = await largeDocument(browser, specsTeam)
  const opened = await opens(page, browserName, team, target, 10)
  expect(p95(opened), 'open p95 (ms)').toBeLessThan(3_000)
})

/**
 * How much of `locator`'s box shows its own background colour on the screen (0 to 1): a block that clips what is
 * drawn outside it shows the page behind instead. Read from a screenshot of the box, decoded in the page.
 * With `mark`, the same of its `::before`: a mark is drawn smaller than the place a finger hits.
 */
async function drawnShare(locator: Locator, mark = false): Promise<number> {
  const png = (await locator.screenshot({ animations: 'disabled' })).toString('base64')
  return locator.evaluate(async (element, { png, mark }) => {
    const paint = (colour: string) => {
      const canvas = new OffscreenCanvas(1, 1)
      const context = canvas.getContext('2d')!
      context.fillStyle = colour
      context.fillRect(0, 0, 1, 1)
      return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
    }
    const drawn = getComputedStyle(element, mark ? '::before' : null)
    const [r, g, b] = paint(drawn.backgroundColor)
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], { type: 'image/png' }))
    const canvas = new OffscreenCanvas(image.width, image.height)
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    const data = context.getImageData(0, 0, image.width, image.height).data
    let same = 0
    for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i]! - r!) + Math.abs(data[i + 1]! - g!) + Math.abs(data[i + 2]! - b!) < 40) same++
    const box = element.getBoundingClientRect()
    const share = mark ? (parseFloat(drawn.width) * parseFloat(drawn.height)) / (box.width * box.height) : 1
    return same / (data.length / 4) / share
  }, { png, mark })
}

test('a large document draws only the blocks near the screen; a remote caret\'s name above its line and a comment\'s marker in the margin still show', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  await seedDocument(team, target.documents.requirements!, requirementsOfSize(200 * 1024))
  const editor = team.people[EDITOR]!.page
  for (const person of [page, editor]) {
    await openDocument(person, team, target, 'requirements')
    await expect(collabStatus(person)).toHaveAttribute('data-collab-status', 'synced')
  }
  await expect(editorContent(page)).toHaveClass(/\bis-large-document\b/)

  // the Editor's caret at the end of the one-line introduction: its name is drawn above the line, outside the paragraph
  await caretAtEndOf(editor, INTRODUCTION)
  const name = editorContent(page).locator('.collaboration-carets__label')
  await expect(name).toHaveCount(1)
  // on the screen (the editor starts below the fold at 1280 x 720), where hit testing can see it
  await editorContent(page).getByText(INTRODUCTION).evaluate(e => e.scrollIntoView({ block: 'center' }))
  await expect.poll(async () => (await name.boundingBox())!.y < (await editorContent(page).getByText(INTRODUCTION).boundingBox())!.y).toBe(true)
  await expect.poll(() => drawnShare(name), { message: 'the remote caret\'s name is drawn' }).toBeGreaterThan(0.4)

  // a comment on the introduction's words: its marker sits in the document's left padding, beside the text
  await selectText(page, 'performance checks')
  await page.keyboard.press('Control+Alt+KeyM')
  const form = page.locator('[data-new-comment]')
  await expect(form.locator('[data-comment-input]')).toBeFocused()
  await form.locator('[data-comment-input]').fill('Is 200 KB large enough?')
  await form.locator('[data-comment-send]').click()
  const marker = editorContent(page).locator('[data-comment-marker]')
  await expect(marker).toHaveCount(1)
  const room = await marker.evaluate((element) => {
    const content = element.closest<HTMLElement>('[data-spec-editor-content]')!
    const [box, mark] = [element.getBoundingClientRect(), getComputedStyle(element, '::before')]
    return {
      beforeIt: box.left + parseFloat(mark.left) - content.getBoundingClientRect().left - content.clientLeft,
      afterIt: element.closest('p')!.getBoundingClientRect().left - (box.right - parseFloat(mark.right)),
    }
  })
  expect(room.beforeIt, 'px between the edge of the document and the mark').toBeGreaterThan(0)
  expect(room.afterIt, 'px between the mark and the text').toBeGreaterThan(0)
  // posting the comment scrolls the editor's container to the document's end (it does without content-visibility too)
  await marker.evaluate(e => e.scrollIntoView({ block: 'center' }))
  expect(await drawnShare(marker, true), 'the comment\'s marker is drawn').toBeGreaterThan(0.4)
})
