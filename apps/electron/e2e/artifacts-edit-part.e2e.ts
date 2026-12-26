/**
 * ART-49 (#282): select part of an artifact and have the agent change only that part, with a
 * scripted model on the Pi backend, in the side panel beside the chat that made the artifact.
 *
 * - Selecting one heading and asking for new wording changes only that heading in v2 (the diff of
 *   v1 and v2 is that heading); the request carried the part as data; the change is highlighted.
 * - Undo restores v1's text as v3.
 * - A scripted edit touching a paragraph outside the selection is refused, and nothing is written.
 * - Selecting slide 2's title in a deck sends `slideId` and the change applies to slide 2 only.
 * - A page (html): with Edit on, the element under the pointer gets the teal box in the page; a
 *   click on the heading opens the edit card for it, and the change applies to that heading only.
 *
 * Set ART49_SHOTS to a folder to keep screenshots.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel, transcriptMessage } from './support/chat'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeToolCall, type FakeTurn } from './support/fake-llm-server'
import { scanAccessibility, formatViolations } from './support/axe'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

const T = (name: string) => `mcp__session__${name}`
const NOTES = '# Release notes\n\n## Introduction\n\nThis release brings faster sync and a new editor.\n\n## Setup\n\nInstall the app, then sign in.\n'
const DECK = JSON.stringify({
  title: 'Quarterly review',
  slides: [
    { id: 's1', layout: 'title', title: 'Quarterly review', subtitle: 'Q3' },
    { id: 's2', layout: 'bullets', title: 'Roadmap', bullets: ['Ship sync', 'New editor'] },
    { id: 's3', layout: 'bullets', title: 'Roadmap', bullets: ['Hire two engineers'] },
  ],
}, null, 2)

const PAGE_HTML = [
  '<!doctype html>',
  '<html><head><meta charset="utf-8"><title>Spec</title></head>',
  '<body>',
  '<h1>Audit tracking</h1>',
  '<p>Replace the spreadsheet with one platform.</p>',
  '<h2>Modules</h2>',
  '<p>Three modules.</p>',
  '</body></html>',
  '',
].join('\n')

let llm: FakeLlmServer
let docId = ''
let deckId = ''
let pageId = ''
/** The selection notes the agent was sent, in order. */
let notes: string[] = []

function onUserMessage(text: string): FakeToolCall[] | undefined {
  if (text.includes('MAKE_NOTES')) {
    return [{ name: T('create_artifact'), arguments: { type: 'doc', name: 'Release notes', description: 'Notes for the 2.0 release.', icon: 'doc', content: NOTES } }]
  }
  if (text.includes('MAKE_PAGE')) {
    return [{ name: T('create_artifact'), arguments: { type: 'html', name: 'Audit spec', description: 'The audit tracking spec.', icon: 'doc', content: PAGE_HTML } }]
  }
  if (text.includes('MAKE_DECK')) {
    return [{ name: T('create_artifact'), arguments: { type: 'slides', name: 'Quarterly review', description: 'The Q3 review deck.', icon: 'slides', content: DECK } }]
  }
  if (!text.includes('<artifact_selection')) return undefined
  notes.push(text)
  const base = Number(/<artifact_selection id="[^"]+" version="(\d+)"/.exec(text)?.[1])
  if (text.includes('Call it What is new')) {
    return [{ name: T('update_artifact'), arguments: { id: docId, base, edits: [{ old: '## Introduction', new: '## What is new' }], changeNote: 'Reworded the heading' } }]
  }
  if (text.includes('Also fix setup')) {
    // Touches the Setup paragraph, outside the selected one: refused
    return [{ name: T('update_artifact'), arguments: { id: docId, base, edits: [{ old: 'faster sync', new: 'quicker sync' }, { old: 'Install the app', new: 'Download the app' }], changeNote: 'Two changes' } }]
  }
  if (text.includes('Call it Audit hub')) {
    return [{ name: T('update_artifact'), arguments: { id: pageId, base, edits: [{ old: '<h1>Audit tracking</h1>', new: '<h1>Audit hub</h1>' }], changeNote: 'Renamed the heading' } }]
  }
  if (text.includes('Say Q1 roadmap')) {
    const spec = JSON.parse(DECK)
    spec.slides[1].title = 'Q1 roadmap'
    return [{ name: T('update_artifact'), arguments: { id: deckId, base, content: JSON.stringify(spec, null, 2), changeNote: 'Slide 2 title' } }]
  }
  return undefined
}

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') {
    const result = toolResultTexts(body).at(-1) ?? ''
    return { content: result.includes('Nothing was written') ? 'REFUSED_OUTSIDE: only the selected part may change.' : 'Done, only that part changed.' }
  }
  if (last?.role !== 'user') return undefined
  const calls = onUserMessage(lastUserText(body))
  return calls ? { toolCalls: calls } : undefined
}

test.beforeEach(async () => {
  docId = ''
  deckId = ''
  pageId = ''
  notes = []
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ART49_SHOTS
  if (dir) await window.screenshot({ path: `${dir}/${name}.png` })
}

const composer = (window: Page) => window.locator('[contenteditable="true"]').first()
const panel = (window: Page) => window.getByTestId('artifact-side-panel')

async function send(window: Page, prompt: string): Promise<void> {
  await composer(window).click()
  await window.keyboard.type(prompt)
  await window.keyboard.press('Enter')
  await expect(transcriptMessage(window, prompt)).toBeVisible()
}

async function versionText(window: Page, id: string, n: number): Promise<string> {
  return window.evaluate(async ({ id, n }) => {
    const electronAPI = (window as unknown as { electronAPI: ElectronAPI }).electronAPI
    const ws = (await electronAPI.getWindowWorkspace()) as string
    const result = await electronAPI.getArtifactVersion(ws, id, n)
    return 'error' in result ? '' : result.content
  }, { id, n })
}

async function askToChange(window: Page, instruction: string): Promise<void> {
  const bar = panel(window).getByTestId('artifact-ask-bar')
  await expect(bar).toBeVisible({ timeout: 10_000 })
  await bar.getByTestId('artifact-ask-input').fill(instruction)
  await bar.getByTestId('artifact-ask-send').click()
  await expect(bar).toBeHidden()
}

test('ART-49: ask to change a heading, undo it, and a scripted edit outside the selection is refused', async ({ launch }) => {
  test.setTimeout(360_000)
  const running = await launch()
  const { app, window } = running
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)

  await send(window, 'Write the release notes MAKE_NOTES')
  await expect(panel(window)).toBeVisible({ timeout: 90_000 })
  docId = (await panel(window).getAttribute('data-artifact-id'))!
  const view = panel(window).getByTestId('artifact-view')
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v1 of 1')
  await expect(transcriptMessage(window, 'Done, only that part changed.')).toBeVisible({ timeout: 30_000 })

  // 1. Edit on (the hint says what to do), then select the heading "Introduction" and ask for new wording
  await view.getByTestId('artifact-edit').click()
  await expect(view.getByTestId('artifact-edit')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel(window).getByTestId('artifact-edit-hint')).toBeVisible()
  const heading = view.locator('.artifact-doc-body h2', { hasText: 'Introduction' })
  await heading.dblclick({ position: { x: 24, y: 12 } })
  const bar = panel(window).getByTestId('artifact-ask-bar')
  await expect(bar).toBeVisible({ timeout: 10_000 })
  await expect(bar).toHaveAttribute('data-selection-kind', 'text')
  await shot(window, 'art49-bar')
  const violations = await scanAccessibility(window, '[data-testid="artifact-ask-bar"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await askToChange(window, 'Call it What is new')

  // The chat shows the part quoted and the request; the agent got the part as data
  await expect(transcriptMessage(window, 'Call it What is new').first()).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => notes.length, { timeout: 60_000 }).toBe(1)
  expect(notes[0]).toContain(`<artifact_selection id="${docId}" version="1" type="doc" where="line 3 under &quot;Introduction&quot;">`)
  expect(notes[0]).toContain('<selected_part>\n## Introduction\n</selected_part>')

  // v2 changes only that heading
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 60_000 })
  const v1 = (await versionText(window, docId, 1)).split('\n')
  const v2 = (await versionText(window, docId, 2)).split('\n')
  expect(v2.length).toBe(v1.length)
  const changed = v1.flatMap((line, i) => (line === v2[i] ? [] : [[line, v2[i]]]))
  expect(changed).toEqual([['## Introduction', '## What is new']])

  // The change bar, and the changed heading highlighted
  const changeBar = view.getByTestId('artifact-change-bar')
  await expect(changeBar).toBeVisible({ timeout: 30_000 })
  await expect(changeBar).toContainText('Changed line 3 under "Introduction" in v2')
  await expect.poll(() => window.evaluate(() => {
    const highlight = (CSS as unknown as { highlights: Map<string, Iterable<Range>> }).highlights.get('artifact-changed-part')
    return highlight ? [...highlight].map(r => r.toString()).join('|') : ''
  }), { timeout: 10_000 }).toBe('What is new')
  await shot(window, 'art49-changed')

  // Show change opens the compare of v1 and v2
  await changeBar.getByTestId('artifact-change-show').click()
  await expect(view.getByTestId('artifact-compare')).toBeVisible({ timeout: 10_000 })
  await shot(window, 'art49-compare')
  await view.getByRole('button', { name: 'History', exact: true }).click()

  // 2. Undo restores v1's text as v3
  await expect(changeBar).toBeVisible()
  await changeBar.getByTestId('artifact-change-undo').click()
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v3 of 3', { timeout: 30_000 })
  expect(await versionText(window, docId, 3)).toBe(await versionText(window, docId, 1))
  await expect(changeBar).toBeHidden()

  // 3. A scripted edit outside the selected paragraph is refused
  const paragraph = view.locator('.artifact-doc-body p', { hasText: 'This release brings' })
  await paragraph.click({ clickCount: 3, position: { x: 24, y: 8 } })
  await askToChange(window, 'Make it shorter. Also fix setup')
  await expect.poll(() => notes.length, { timeout: 60_000 }).toBe(2)
  expect(notes[1]).toContain('version="3"')
  await expect(transcriptMessage(window, 'REFUSED_OUTSIDE: only the selected part may change.')).toBeVisible({ timeout: 60_000 })
  const refusal = llm.requests.map(r => toolResultTexts(r.body).at(-1) ?? '').find(text => text.includes('Nothing was written')) ?? ''
  expect(refusal).toContain('The person asked to change only part of "Release notes" (line 5 under "Introduction")')
  expect(refusal).toContain('it changes line 9, after the selected part')
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v3 of 3')
  expect((await window.evaluate(async (id) => {
    const electronAPI = (window as unknown as { electronAPI: ElectronAPI }).electronAPI
    const ws = (await electronAPI.getWindowWorkspace()) as string
    return (await electronAPI.getArtifact(ws, id))?.currentVersion
  }, docId))).toBe(3)

  // 4. Ask agent: the part quoted in this chat's message box; the creation beside the chat closes, so
  //    the person types there at once (379759d5e)
  await paragraph.click({ clickCount: 3, position: { x: 24, y: 8 } })
  await panel(window).getByTestId('artifact-ask-bar').getByTestId('artifact-ask-agent').click()
  await expect(composer(window)).toContainText('> This release brings faster sync and a new editor.')
  await expect(composer(window)).toContainText('(from “Release notes”)')
  await expect(composer(window)).toBeFocused()
  await expect(panel(window)).toHaveCount(0)

  // Ctrl/Cmd+\ shows the creation again, at v3 with Edit off, and the chat's message box says so
  await window.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+Backslash`)
  await expect(panel(window)).toBeVisible()
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v3 of 3')
  await expect(window.getByTestId('artifact-looking-at-chip')).toHaveText('Looking at: Release notes v3')

  // Dark: the bar reads in the dark theme too
  await view.getByTestId('artifact-edit').click()
  await expect(view.getByTestId('artifact-edit')).toHaveAttribute('aria-pressed', 'true')
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await expect(window.locator('html')).toHaveClass(/dark/)
  await view.locator('.artifact-doc-body h2', { hasText: 'Setup' }).dblclick({ position: { x: 24, y: 12 } })
  await expect(panel(window).getByTestId('artifact-ask-bar')).toBeVisible()
  await shot(window, 'art49-bar-dark')
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })

  expect(running.pageErrors).toEqual([])
})

test("ART-49: selecting slide 2's title sends its slideId and changes slide 2 only", async ({ launch }) => {
  test.setTimeout(300_000)
  const running = await launch()
  const { app, window } = running
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)

  await send(window, 'Make the review deck MAKE_DECK')
  await expect(panel(window)).toBeVisible({ timeout: 90_000 })
  deckId = (await panel(window).getAttribute('data-artifact-id'))!
  const view = panel(window).getByTestId('artifact-view')
  const deck = view.getByTestId('slides-viewer')
  await expect(deck).toBeVisible({ timeout: 30_000 })
  await expect(transcriptMessage(window, 'Done, only that part changed.')).toBeVisible({ timeout: 30_000 })

  // Edit on, then go to slide 2, pick its title. In the side panel (under 640 px) the filmstrip gives way to
  // the row of slides under the stage, so click whichever of the two is showing.
  await view.getByTestId('artifact-edit').click()
  await deck.getByRole('button', { name: 'Slide 2: Roadmap' }).filter({ visible: true }).click()
  await expect(deck).toHaveAttribute('data-current-slide-id', 's2')
  const bar = panel(window).getByTestId('artifact-ask-bar')
  await expect(bar).toBeVisible({ timeout: 10_000 })
  await expect(bar).toHaveAttribute('data-selection-kind', 'slide')
  await expect(bar.getByTestId('artifact-ask-part')).toHaveText('Slide 2')
  // Cancel puts the card away although the slide stays the chosen one; a press on the deck brings it back
  await bar.getByTestId('artifact-ask-cancel').click()
  await expect(bar).toHaveCount(0)
  await expect(view.getByTestId('artifact-edit-hint')).toBeVisible()
  await deck.getByRole('button', { name: 'Slide 2: Roadmap' }).filter({ visible: true }).click()
  await expect(bar.getByTestId('artifact-ask-part')).toHaveText('Slide 2')
  await bar.getByTestId('artifact-ask-field').selectOption('title')
  await shot(window, 'art49-slide-bar')
  await askToChange(window, 'Say Q1 roadmap')

  await expect.poll(() => notes.length, { timeout: 60_000 }).toBe(1)
  expect(notes[0]).toContain(`<artifact_selection id="${deckId}" version="1" type="slides" where="slide 2 (id &quot;s2&quot;), its title">`)
  expect(notes[0]).toContain('<highlighted>\nRoadmap\n</highlighted>')
  expect(notes[0]).toContain('edits inside slide "s2"')

  await expect(view.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 60_000 })
  const saved = JSON.parse(await versionText(window, deckId, 2))
  expect(saved.slides.map((s: { title: string }) => s.title)).toEqual(['Quarterly review', 'Q1 roadmap', 'Roadmap'])
  await expect(view.getByTestId('artifact-change-bar')).toContainText('Changed slide 2 (id "s2"), its title in v2')
  await shot(window, 'art49-slide-changed')

  expect(running.pageErrors).toEqual([])
})

test('ART-49 on a page: Edit, the teal box under the pointer, a click on the heading, and only that heading changes', async ({ launch }) => {
  test.setTimeout(240_000)
  const running = await launch()
  const { app, window } = running
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)

  await send(window, 'Write the audit spec page MAKE_PAGE')
  await expect(panel(window)).toBeVisible({ timeout: 90_000 })
  pageId = (await panel(window).getAttribute('data-artifact-id'))!
  const view = panel(window).getByTestId('artifact-view')
  const page = view.frameLocator('iframe').first()
  await expect(page.locator('h1')).toHaveText('Audit tracking', { timeout: 30_000 })
  await expect(transcriptMessage(window, 'Done, only that part changed.')).toBeVisible({ timeout: 30_000 })

  // Edit on: the tip says what to do; the element under the pointer gets the teal box in the page
  await view.getByTestId('artifact-edit').click()
  await expect(view.getByTestId('artifact-edit')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel(window).getByTestId('artifact-edit-hint')).toBeVisible()
  await page.locator('h1').hover()
  await expect(page.locator('[data-nexgile-pick-marker]')).toBeVisible()

  // A click on the heading: the card names it, in the Coding Agent's words
  await page.locator('h1').click()
  const bar = panel(window).getByTestId('artifact-ask-bar')
  await expect(bar).toBeVisible({ timeout: 10_000 })
  await expect(bar).toHaveAttribute('data-selection-kind', 'element')
  await expect(bar.getByTestId('artifact-ask-part')).toHaveText('<h1> “Audit tracking”')
  await expect(bar.getByTestId('artifact-ask-send')).toHaveText('Make the change')
  await expect(panel(window).getByTestId('artifact-edit-hint')).toHaveCount(0)
  await shot(window, 'art49-page-card')
  await bar.getByTestId('artifact-ask-input').fill('Call it Audit hub')
  await bar.getByTestId('artifact-ask-send').click()
  await expect(bar).toBeHidden()

  // The agent was given that heading as the part, and only it changed in v2
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 60_000 })
  expect(notes).toHaveLength(1)
  expect(notes[0]).toContain('Audit tracking')
  expect(notes[0]).toContain('&lt;h1&gt;')
  expect(await versionText(window, pageId, 2)).toBe(PAGE_HTML.replace('<h1>Audit tracking</h1>', '<h1>Audit hub</h1>'))
  await expect(view.frameLocator('iframe').first().locator('h1')).toHaveText('Audit hub', { timeout: 30_000 })

  // Edit off: the page is a page again (no box under the pointer)
  await view.getByTestId('artifact-edit').click()
  await expect(view.getByTestId('artifact-edit')).toHaveAttribute('aria-pressed', 'false')
  await view.frameLocator('iframe').first().locator('p').first().hover()
  await expect(view.frameLocator('iframe').first().locator('[data-nexgile-pick-marker]')).toHaveCount(0)
  expect(running.pageErrors).toEqual([])
})

test('a page without scripts is pointed at too: Edit and Comment pick its parts, and nothing of the page runs', async ({ launch }) => {
  const running = await launch()
  const { app, window } = running
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)
  const slug = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const made = await api.createPage(workspace!.id, {
      name: 'Night report',
      kind: 'static',
      content: '<h1 onmouseover="document.body.dataset.ran = 1">Night report</h1><p>Two alerts were left open.</p>'
        + '<script>document.body.dataset.ran = 1</script>',
    })
    return made.slug
  })
  await window.getByRole('button', { name: 'Creations', exact: true }).first().click()
  await window.getByTestId('artifacts-gallery').getByRole('button', { name: /^Night report, / }).click()
  const view = window.getByTestId('artifact-view')
  await expect(view).toHaveAttribute('data-artifact-id', slug)
  const iframe = view.locator('[data-artifact-html] iframe')
  const page = view.frameLocator('[data-artifact-html] iframe')
  await expect(iframe).toHaveAttribute('sandbox', '')
  await expect(page.locator('h1')).toHaveText('Night report')

  await view.getByTestId('artifact-edit').click()
  await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts')
  await expect(async () => {
    await page.locator('p').hover()
    await page.locator('h1').hover()
    await expect(page.locator('[data-nexgile-pick-marker]')).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
  await page.locator('h1').click()
  const bar = window.getByTestId('artifact-ask-bar')
  await expect(bar.getByTestId('artifact-ask-part')).toHaveText('<h1> “Night report”')

  await view.getByTestId('artifact-comments-toggle').click()
  await expect(bar).toHaveCount(0)
  await page.locator('p').click()
  const box = window.getByTestId('artifact-comment-composer')
  await expect(box).toHaveAttribute('data-target-kind', 'element')

  // Neither the page's script nor its handler ran, though the pointer was on the heading
  expect(await page.locator('body').getAttribute('data-ran')).toBeNull()
  expect(running.pageErrors).toEqual([])
})

test('comments on a page, as the Coding Agent\'s: the teal box under the pointer, a click names the element, a drag an area', async ({ launch }) => {
  test.setTimeout(240_000)
  const running = await launch()
  const { app, window } = running
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)

  await send(window, 'Write the audit spec page MAKE_PAGE')
  await expect(panel(window)).toBeVisible({ timeout: 90_000 })
  const view = panel(window).getByTestId('artifact-view')
  const page = view.frameLocator('iframe').first()
  await expect(page.locator('h1')).toHaveText('Audit tracking', { timeout: 30_000 })

  // Comment on: the page is not drawn again (it keeps its state), All comments waits for ⌄ → Show
  // all comments, and the element under the pointer gets the teal box in the page
  const frameName = await view.locator('iframe').first().getAttribute('name')
  await page.locator('body').evaluate(() => { (window as unknown as { kept: boolean }).kept = true })
  await view.getByTestId('artifact-comments-toggle').click()
  await expect(view.getByTestId('artifact-comments-toggle')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel(window).getByTestId('artifact-comments-list')).toHaveCount(0)
  expect(await view.locator('iframe').first().getAttribute('name')).toBe(frameName)
  expect(await page.locator('body').evaluate(() => (window as unknown as { kept?: boolean }).kept === true)).toBe(true)
  await page.locator('h1').hover({ position: { x: 12, y: 10 } })
  await expect(page.locator('[data-nexgile-pick-marker]')).toBeVisible()

  // A click on the heading: the card beside it names it, and the heading stays boxed
  await page.locator('h1').click({ position: { x: 12, y: 10 } })
  const box = panel(window).getByTestId('artifact-comment-composer')
  await expect(box).toBeVisible({ timeout: 10_000 })
  await expect(box).toHaveAttribute('data-target-kind', 'element')
  await expect(box.getByTestId('artifact-comment-on')).toHaveText('<h1> “Audit tracking”')
  await expect(page.locator('[data-nexgile-pick-marker]')).toBeVisible()
  await shot(window, 'page-comment-card')
  await box.getByTestId('artifact-comment-input').fill('Call it Audit hub')
  await box.getByTestId('artifact-comment-hold').click()
  await expect(box).toBeHidden()
  await expect(page.locator('[data-nexgile-pick-marker]')).toHaveCount(0)
  // Its pin opens the comment's card beside the heading, which is boxed; Escape closes it
  const pinCard = panel(window).getByTestId('artifact-comment-card')
  await view.getByTestId('artifact-comment-pin').first().click()
  await expect(pinCard).toBeVisible()
  await expect(pinCard.getByTestId('artifact-comment-text')).toHaveText('Call it Audit hub')
  await expect(panel(window).getByTestId('artifact-comment-box')).toBeVisible()
  await shot(window, 'page-pin-card')
  await window.keyboard.press('Escape')
  await expect(pinCard).toHaveCount(0)
  await expect(view).toBeVisible()
  // ⌄ → Show all comments opens All comments, the page still not drawn again
  await view.getByTestId('artifact-comments-options').click()
  await window.getByTestId('artifact-comments-show-all').click()
  await expect(panel(window).getByTestId('artifact-comment-row')).toHaveCount(1)
  expect(await page.locator('body').evaluate(() => (window as unknown as { kept?: boolean }).kept === true)).toBe(true)

  // Its × closes it, and still the page is not drawn again
  await panel(window).getByTestId('artifact-comments-list').getByRole('button', { name: 'Close' }).click()
  await expect(panel(window).getByTestId('artifact-comments-list')).toHaveCount(0)
  expect(await page.locator('body').evaluate(() => (window as unknown as { kept?: boolean }).kept === true)).toBe(true)

  // A drag over the page picks an area
  const frame = (await view.locator('iframe').first().boundingBox())!
  await window.mouse.move(frame.x + 60, frame.y + 120)
  await window.mouse.down()
  await window.mouse.move(frame.x + 260, frame.y + 200, { steps: 6 })
  await window.mouse.up()
  await window.waitForTimeout(500)
  await expect(box).toBeVisible({ timeout: 10_000 })
  await expect(box).toHaveAttribute('data-target-kind', 'region')
  await expect(box.getByTestId('artifact-comment-on')).toHaveText(/^A region, (19\d|20\d) × (7\d|8\d)$/)
  await box.getByTestId('artifact-comment-cancel').click()
  await expect(box).toHaveCount(0)

  // Comment off: the page is a page again
  await view.getByTestId('artifact-comments-toggle').click()
  await page.locator('p').first().hover({ position: { x: 12, y: 6 } })
  await expect(page.locator('[data-nexgile-pick-marker]')).toHaveCount(0)
  expect(running.pageErrors).toEqual([])
})
