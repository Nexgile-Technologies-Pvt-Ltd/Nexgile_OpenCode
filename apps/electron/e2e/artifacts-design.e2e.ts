/**
 * The artifact look (ART-12, #245), end to end:
 *
 * - A sample doc, sheet and slides, drawn with the `--art-*` tokens only (kit:artifact-theme.css), render in
 *   light and dark with no serious or critical axe violation (colour contrast included).
 * - Switching the app's theme switches an open artifact without a reload; the view's light/dark toggle
 *   overrides it.
 * - A page that sets its own background keeps it in both themes; an older page with dark text on no
 *   background still shows on a light canvas when the app is dark.
 * - The page view's designed states: empty and too large.
 * - The document chrome and the four states (loading, invalid, empty, too large): accessible names, axe, and
 *   visual baselines in light and dark (the playground's Artifacts sheet).
 *
 * - Design artifacts (ART-42, #275), the type part: the scripted agent makes a design of three frames;
 *   the viewer shows them side by side, zoom to fit fits all, selecting one shows it alone; 9 px text
 *   on a 1080 × 1080 frame is a design-rule finding; each frame's PNG has the frame's pixel size and
 *   the PPTX has three slides; "make the second frame's headline bigger" is a frame edit, so v2
 *   changes only that frame. Light and dark screenshots.
 *
 * Baselines live in artifacts-design.e2e.ts-snapshots/ per platform. A platform without its baselines yet
 * writes them on its first run and says so in the test's annotations, instead of failing.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { ElectronApplication, Frame, Locator, Page, TestInfo } from '@playwright/test'
import { ARTIFACT_DESIGN_SAMPLES } from '@nexgile/shared/artifacts/design-samples'
import { ARTIFACT_COLOR_TOKENS } from '@nexgile/shared/artifacts/design-tokens'
import { unzipSync } from 'fflate'
import { changedDesignFrames } from '@nexgile/shared/artifact-types/design'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { sendPrompt, setUpFakeModel } from './support/chat'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { AXE_TAGS, FAILING_IMPACTS, formatViolations, scanAccessibility, type AxeViolation } from './support/axe'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { openPageByName } from './support/artifacts'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const PLAYGROUND = pathToFileURL(join(HERE, '..', 'dist', 'renderer', 'playground.html')).toString()
const require = createRequire(import.meta.url)
const AXE_SOURCE: string = require('axe-core').source

/** `rgb(r, g, b)` as getComputedStyle writes a hex colour. */
function rgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`
}
const PAPER = { light: rgb(ARTIFACT_COLOR_TOKENS.light.paper), dark: rgb(ARTIFACT_COLOR_TOKENS.dark.paper) }
const INK = { light: rgb(ARTIFACT_COLOR_TOKENS.light.ink), dark: rgb(ARTIFACT_COLOR_TOKENS.dark.ink) }

async function setAppTheme(app: ElectronApplication, theme: 'light' | 'dark'): Promise<void> {
  await app.evaluate(({ nativeTheme }, value) => { nativeTheme.themeSource = value }, theme)
}

async function createPage(window: Page, name: string, content: string | null, kind: 'static' | 'interactive' = 'interactive'): Promise<void> {
  await window.evaluate(async ({ name, content, kind }) => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.createPage(workspace.id, content === null ? { name, kind } : { name, kind, content })
  }, { name, content, kind })
}

async function openPage(window: Page, name: string): Promise<void> {
  await openPageByName(window, name)
}

async function frameOf(window: Page, title: string): Promise<Frame> {
  const handle = await window.locator(`iframe[title="${title}"]`).elementHandle()
  const frame = await handle!.contentFrame()
  return frame!
}

/** axe inside an artifact frame, failing violations only. */
async function scanFrame(frame: Frame): Promise<AxeViolation[]> {
  await frame.evaluate(source => { if (!(window as any).axe) (0, eval)(source) }, AXE_SOURCE)
  const violations: AxeViolation[] = await frame.evaluate(async tags => {
    const result = await (window as any).axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] })
    return result.violations.map((v: any) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      helpUrl: v.helpUrl,
      nodes: v.nodes.map((n: any) => ({ target: n.target.map(String), html: String(n.html).slice(0, 300), failureSummary: n.failureSummary })),
    }))
  }, AXE_TAGS)
  return violations.filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
}

/**
 * The body's colours, or null while the frame is still loading the artifact: the iframe can be found before its
 * page has replaced the first one (Windows, Tests run 49472476716), and expect.poll asks again. A reload later on is
 * still caught by the marker checks.
 */
async function bodyColours(frame: Frame): Promise<{ background: string; color: string; scheme: boolean } | null> {
  return frame
    .evaluate(() => ({
      background: getComputedStyle(document.body).backgroundColor,
      color: getComputedStyle(document.body).color,
      scheme: matchMedia('(prefers-color-scheme: dark)').matches,
    }))
    .catch((error: Error) => {
      if (/Execution context was destroyed/.test(error.message)) return null
      throw error
    })
}

/** Compares a screenshot with the platform's baseline, or writes the baseline when there is none yet. */
async function matchBaseline(target: Locator, name: string, testInfo: TestInfo): Promise<void> {
  const shot = await target.screenshot({ animations: 'disabled', caret: 'hide' })
  writeFileSync(testInfo.outputPath(name), shot)
  const baseline = testInfo.snapshotPath(name)
  if (!existsSync(baseline)) {
    mkdirSync(dirname(baseline), { recursive: true })
    writeFileSync(baseline, shot)
    testInfo.annotations.push({ type: 'baseline-written', description: baseline })
    return
  }
  expect(shot).toMatchSnapshot(name, { maxDiffPixelRatio: 0.01 })
}

/** The colour at the middle of an element, read from its screenshot in the app window. */
async function centrePixel(window: Page, target: Locator): Promise<[number, number, number]> {
  const shot = (await target.screenshot()).toString('base64')
  return window.evaluate(async data => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    const [r, g, b] = context.getImageData(Math.floor(image.width / 2), Math.floor(image.height / 2), 1, 1).data
    return [r!, g!, b!] as [number, number, number]
  }, shot)
}

test('artifact samples: tokens only, contrast in light and dark, theme follows the app, toggle overrides', async ({ launch }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await setAppTheme(app, 'light')
  await enterWithoutConnection(window)
  await window.setViewportSize({ width: 1280, height: 860 }).catch(() => {})
  for (const sample of Object.values(ARTIFACT_DESIGN_SAMPLES)) await createPage(window, sample.title, sample.html)

  const failures: string[] = []
  for (const [kind, sample] of Object.entries(ARTIFACT_DESIGN_SAMPLES)) {
    await setAppTheme(app, 'light')
    await openPage(window, sample.title)
    const frameElement = window.locator(`iframe[title="${sample.title}"]`)
    await expect(frameElement).toHaveAttribute('data-theme', 'light')
    const frame = await frameOf(window, sample.title)
    await expect.poll(() => bodyColours(frame)).toEqual({ background: PAPER.light, color: INK.light, scheme: false })
    // The title is set in the kit's display face
    await expect.poll(() => frame.evaluate(() => document.fonts.check('600 32px Fraunces'))).toBe(true)
    // A marker in the frame's window: still there after the theme switches means it did not reload
    await frame.evaluate(() => { (window as any).__artMarker = 'kept' })
    for (const violation of await scanFrame(frame)) failures.push(`${kind} light: ${formatViolations([violation])}`)
    await window.waitForTimeout(200)
    await window.screenshot({ path: test.info().outputPath(`sample-${kind}-light.png`) })

    // The app goes dark: the open artifact follows, without a reload
    await setAppTheme(app, 'dark')
    await expect(frameElement).toHaveAttribute('data-theme', 'dark')
    await expect.poll(() => bodyColours(frame)).toEqual({ background: PAPER.dark, color: INK.dark, scheme: true })
    expect(await frame.evaluate(() => (window as any).__artMarker)).toBe('kept')
    for (const violation of await scanFrame(frame)) failures.push(`${kind} dark: ${formatViolations([violation])}`)
    await window.waitForTimeout(200)
    await window.screenshot({ path: test.info().outputPath(`sample-${kind}-dark.png`) })

    // The view's toggle overrides the app's theme for this view
    const toggle = window.getByTestId('page-theme-toggle')
    await expect(toggle).toHaveAccessibleName('Show in light')
    await toggle.click()
    await expect(frameElement).toHaveAttribute('data-theme', 'light')
    await expect.poll(() => bodyColours(frame)).toEqual({ background: PAPER.light, color: INK.light, scheme: false })
    expect(await frame.evaluate(() => (window as any).__artMarker)).toBe('kept')
    await expect(toggle).toHaveAccessibleName('Show in dark')
    // The app's theme changing again leaves the view's choice alone
    await setAppTheme(app, 'light')
    await setAppTheme(app, 'dark')
    await window.waitForTimeout(300)
    await expect(frameElement).toHaveAttribute('data-theme', 'light')
  }
  expect(failures.join('\n')).toBe('')
  expect(pageErrors).toEqual([])
})

test('pages with their own colours keep them; the page view shows its designed states', async ({ launch }) => {
  test.setTimeout(180_000)
  const { app, window } = await launch()
  await setAppTheme(app, 'light')
  await enterWithoutConnection(window)
  await window.setViewportSize({ width: 1280, height: 860 }).catch(() => {})

  await createPage(window, 'Own colours', '<!doctype html><html><head><meta charset="utf-8"><title>Own colours</title></head><body style="margin:0;padding:24px;background:#fdf2e0;color:#3b2a1a;font:16px/1.5 Georgia,serif"><h1>Harvest notes</h1><p>Our own paper and ink, in every theme.</p></body></html>')
  await createPage(window, 'Older page', '<!doctype html><html><head><meta charset="utf-8"><title>Older page</title><style>body{font-family:system-ui;margin:24px;color:#1a1a1a}</style></head><body><h1>Build Health</h1><p>Dark text, no background of its own.</p></body></html>', 'static')

  // Own background: the same in light and dark
  await openPage(window, 'Own colours')
  const own = await frameOf(window, 'Own colours')
  await expect.poll(() => bodyColours(own)).toEqual({ background: 'rgb(253, 242, 224)', color: 'rgb(59, 42, 26)', scheme: false })
  await setAppTheme(app, 'dark')
  await expect(window.locator('iframe[title="Own colours"]')).toHaveAttribute('data-theme', 'dark')
  await expect.poll(() => bodyColours(own)).toEqual({ background: 'rgb(253, 242, 224)', color: 'rgb(59, 42, 26)', scheme: true })
  await window.screenshot({ path: test.info().outputPath('own-colours-dark.png') })

  // An older page (dark text on no background) still gets a light canvas while the app is dark
  await openPage(window, 'Older page')
  const older = window.locator('iframe[title="Older page"]')
  await expect(older).toHaveAttribute('data-theme', 'dark')
  await window.waitForTimeout(300)
  const [r, g, b] = await centrePixel(window, older)
  expect(Math.min(r, g, b)).toBeGreaterThan(230)
  await window.screenshot({ path: test.info().outputPath('older-page-dark.png') })

  // Designed states in the page view: empty, too large
  await setAppTheme(app, 'light')
  await createPage(window, 'No content yet', null)
  await openPage(window, 'No content yet')
  const empty = window.getByRole('region', { name: 'Nothing to show yet' })
  await expect(empty).toBeVisible()
  await expect(empty).toHaveAttribute('data-art-theme', 'light')
  await expect(empty.getByRole('button', { name: 'Design this with an agent' })).toBeVisible()

  const huge = `<!doctype html><html><head><meta charset="utf-8"><title>Huge</title></head><body><p>${'x'.repeat(5_400_000)}</p></body></html>`
  await createPage(window, 'Huge page', huge)
  await openPage(window, 'Huge page')
  const tooLarge = window.getByRole('region', { name: 'Too large to show here' })
  await expect(tooLarge).toBeVisible({ timeout: 30_000 })
  await expect(tooLarge).toContainText('more than the 5 MB this view shows')
  await expect(window.locator('iframe[title="Huge page"]')).toHaveCount(0)
  await window.screenshot({ path: test.info().outputPath('page-too-large.png') })
})

test('document chrome and the four states: names, axe and baselines in light and dark', async ({ launch }, testInfo) => {
  test.setTimeout(120_000)
  const { app, window } = await launch()
  await setAppTheme(app, 'light')
  await window.evaluate(() => localStorage.setItem('playground-selected-component', 'artifact-design'))
  await window.goto(PLAYGROUND)
  await window.setViewportSize({ width: 1400, height: 1800 }).catch(() => {})
  const sheet = window.getByTestId('artifact-design-sheet')
  await expect(sheet).toBeVisible({ timeout: 30_000 })
  await window.evaluate(() => document.fonts.ready)

  for (const theme of ['light', 'dark'] as const) {
    const chrome = window.getByTestId(`artifact-chrome-${theme}`).getByTestId('artifact-chrome')
    await expect(chrome).toHaveAttribute('data-art-theme', theme)
    await expect(chrome.getByRole('heading', { name: 'Bakery opening plan' })).toBeVisible()
    await expect(chrome.getByRole('img', { name: 'Document' })).toBeVisible()
    await expect(chrome).toContainText(/Nexgile agent · (19 Nov 2026|Nov 19, 2026)/)
    expect(await chrome.getByRole('heading').evaluate(el => getComputedStyle(el).fontFamily)).toContain('Fraunces')
    expect(await chrome.evaluate(el => getComputedStyle(el).backgroundColor)).toBe(PAPER[theme])

    await expect(window.getByTestId(`artifact-state-loading-${theme}`).getByRole('status', { name: 'Loading the creation' })).toBeVisible()
    const invalid = window.getByTestId(`artifact-state-invalid-${theme}`).getByRole('alert', { name: 'This creation could not be shown' })
    await expect(invalid).toBeVisible()
    await expect(invalid.getByLabel('Source')).toContainText('Dough --> Proof -->')
    await expect(window.getByTestId(`artifact-state-empty-${theme}`).getByRole('region', { name: 'Nothing to show yet' })).toBeVisible()
    const tooLarge = window.getByTestId(`artifact-state-too-large-${theme}`).getByRole('region', { name: 'Too large to show here' })
    await expect(tooLarge).toContainText('It is 7 MB, more than the 5 MB this view shows.')
  }

  const violations = (await scanAccessibility(window, '[data-testid="artifact-design-sheet"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(formatViolations(violations)).toBe('')

  for (const theme of ['light', 'dark'] as const) {
    await matchBaseline(window.getByTestId(`artifact-chrome-${theme}`), `chrome-${theme}.png`, testInfo)
    for (const kind of ['loading', 'invalid', 'empty', 'too-large']) {
      await matchBaseline(window.getByTestId(`artifact-state-${kind}-${theme}`), `state-${kind}-${theme}.png`, testInfo)
    }
  }
  await sheet.screenshot({ path: testInfo.outputPath('artifact-design-sheet.png') })
})

// ── Design artifacts (ART-42, #275) ─────────────────────────────────────────

const LAUNCH_POSTS = {
  title: 'Launch posts',
  frames: [
    {
      id: 'post-1', name: 'Post 1', preset: 'social-square', background: '#F4EFE6',
      elements: [
        { type: 'text', name: 'headline', x: 96, y: 160, w: 888, h: 240, text: 'Nexgile Code 1.0 is here', fontSize: 88, bold: true, color: '#1F2A24' },
        { type: 'text', name: 'fine-print', x: 96, y: 900, w: 600, h: 40, text: 'Terms apply', fontSize: 9, color: '#1F2A24' },
      ],
    },
    {
      id: 'post-2', name: 'Post 2', preset: 'social-square', background: '#1F2A24',
      elements: [{ type: 'text', name: 'headline', x: 96, y: 160, w: 888, h: 240, text: 'Plans, threads, artifacts', fontSize: 64, bold: true, color: '#F4EFE6' }],
    },
    {
      id: 'post-3', name: 'Story', preset: 'social-story', background: '#C8553D',
      elements: [{ type: 'text', name: 'headline', x: 96, y: 320, w: 888, h: 400, text: 'Download today', fontSize: 120, bold: true, color: '#FFFFFF' }],
    },
  ],
}

const DESIGN_TOOL = (name: string) => `mcp__session__${name}`

test('design artifacts: three frames side by side, design rules, PNG per frame, PPTX, a frame edit (ART-42)', async ({ launch, profile }, testInfo) => {
  test.setTimeout(300_000)
  let designId = ''
  const llm: FakeLlmServer = await startFakeLlmServer({
    reply: 'Hello from the fake model.',
    respond: (body: any) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
      const last = messages[messages.length - 1]
      if (last?.role === 'tool') return { content: 'Done with the design.' }
      if (last?.role !== 'user') return undefined
      const text = lastUserText(body)
      if (text.includes('three Instagram posts')) {
        return { toolCalls: [{ name: DESIGN_TOOL('create_artifact'), arguments: { type: 'design', name: 'Launch posts', description: 'Three posts announcing the launch.', icon: 'palette', content: JSON.stringify(LAUNCH_POSTS) } }] }
      }
      if (text.includes("second frame's headline bigger")) {
        return { toolCalls: [{ name: DESIGN_TOOL('update_artifact'), arguments: { id: designId, base: 1, changeNote: 'Bigger headline on post 2', edits: [{ old: 'frames.post-2.elements[name=headline].fontSize', new: '96' }] } }] }
      }
      return undefined
    },
  })
  try {
    const { window, app, pageErrors } = await launch()
    await setUpFakeModel(window, llm)
    const downloads = join(profile.home, 'Downloads-design')
    mkdirSync(downloads, { recursive: true })
    await app.evaluate(({ session, BrowserWindow }, target) => {
      const sessions = new Set([session.defaultSession, ...BrowserWindow.getAllWindows().map(w => w.webContents.session)])
      for (const ses of sessions) ses.on('will-download', (_event, item) => item.setSavePath(`${target}/${item.getFilename()}`))
    }, downloads)

    const toolResults = () => llm.requests.flatMap(r => toolResultTexts(r.body))
    await sendPrompt(window, 'Design three Instagram posts announcing our launch')
    await expect.poll(() => toolResults().find(t => t.includes('"action": "created"')) ?? '', { timeout: 90_000 }).toContain('"type": "design"')
    designId = JSON.parse(toolResults().find(t => t.includes('"action": "created"'))!).id
    // With the design open beside the chat, the Session details panel (open by default, 6aa5a55) is
    // drawn on top of the conversation, Send included; this test is about the design, so close it
    await window.getByRole('button', { name: 'Session details', exact: true }).click()
    await expect(window.locator('[data-session-details]')).toHaveCount(0)
    const ws = await window.evaluate(async () => (await (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI.getWorkspaces())[0]!.id)

    // "Make the second frame's headline bigger": a frame edit, so v2 changes only post-2
    await sendPrompt(window, "Make the second frame's headline bigger")
    await expect.poll(() => toolResults().find(t => t.includes('"version": 2')) ?? '', { timeout: 90_000 }).toContain('"action": "updated"')
    const [v1, v2] = await window.evaluate(async ({ ws, id }) => {
      const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
      const one = await api.getArtifactVersion(ws, id, 1)
      const two = await api.getArtifactVersion(ws, id, 2)
      return ['content' in one ? one.content : '', 'content' in two ? two.content : '']
    }, { ws, id: designId })
    expect(changedDesignFrames(JSON.parse(v1), JSON.parse(v2))).toEqual(['post-2'])
    expect(JSON.parse(v2).frames[1].elements[0].fontSize).toBe(96)

    await window.evaluate((id) => {
      globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true }))
    }, designId)
    const view = window.locator('[data-testid="artifact-view"][data-surface="viewer"]')
    await expect(view).toHaveAttribute('data-artifact-id', designId)
    const design = view.getByTestId('design-artifact')
    const canvas = design.getByTestId('design-artifact-canvas')
    await expect(design.getByText('Frames: 3')).toBeVisible()

    // Side by side: one row, left to right, and zoom to fit shows all three inside the canvas
    const frames = design.locator('[data-design-frame]')
    await expect(frames).toHaveCount(3)
    const insideCanvas = async () => {
      const area = (await canvas.boundingBox())!
      const boxes = await Promise.all([0, 1, 2].map(async i => (await frames.nth(i).boundingBox())!))
      const row = boxes.every((b, i) => i === 0 || b.x > boxes[i - 1]!.x + boxes[i - 1]!.width)
      const fits = boxes.every(b => b.x >= area.x - 1 && b.y >= area.y - 1 && b.x + b.width <= area.x + area.width + 1 && b.y + b.height <= area.y + area.height + 1)
      return row && fits
    }
    await expect.poll(insideCanvas).toBe(true)
    await design.getByTitle(process.platform === 'darwin' ? 'Zoom in (⌘+)' : 'Zoom in (Ctrl++)').click()
    await design.getByTitle(process.platform === 'darwin' ? 'Zoom in (⌘+)' : 'Zoom in (Ctrl++)').click()
    await design.getByTitle(process.platform === 'darwin' ? 'Zoom in (⌘+)' : 'Zoom in (Ctrl++)').click()
    await expect.poll(insideCanvas).toBe(false)
    await design.getByTitle('Zoom presets').click()
    await design.getByRole('button', { name: 'Zoom to Fit' }).click()
    await expect.poll(insideCanvas).toBe(true)

    // 9 px text on the 1080 × 1080 frame is a finding
    await design.locator('[data-design-findings] summary').click()
    await expect(design.locator('[data-design-finding="text-size"]')).toHaveText('Post 1: text is too small for this size')
    await window.waitForTimeout(300)
    await window.screenshot({ path: testInfo.outputPath('design-light.png') })

    // Each frame alone, and its PNG at the frame's pixel size
    const sizes: Record<string, [number, number]> = { 'Post 1': [1080, 1080], 'Post 2': [1080, 1080], Story: [1080, 1920] }
    for (const [name, [w, h]] of Object.entries(sizes)) {
      await design.getByRole('button', { name: `View ${name} alone` }).click()
      await expect(frames).toHaveCount(1)
      await expect(design.getByRole('button', { name: 'All frames' })).toBeVisible()
      await expect(design.getByText(`${name} · ${w}×${h}`)).toBeVisible()
      await design.getByRole('button', { name: 'Export' }).click()
      await window.getByRole('menuitem', { name: 'Download frame as PNG' }).click()
      const file = `Launch-posts-${name.replace(/\s+/g, '-')}.png`
      await expect.poll(() => existsSync(join(downloads, file)) && readFileSync(join(downloads, file)).length > 24, { timeout: 20_000 }).toBe(true)
      const png = readFileSync(join(downloads, file))
      expect(Array.from(png.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47])
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([w, h])
      if (name === 'Post 2') await window.screenshot({ path: testInfo.outputPath('design-frame-alone.png') })
      await design.getByRole('button', { name: 'All frames' }).click()
      await expect(frames).toHaveCount(3)
    }

    // PowerPoint: one frame per slide
    await design.getByRole('button', { name: 'Export' }).click()
    await window.getByRole('menuitem', { name: 'Download PowerPoint (.pptx)' }).click()
    let pptxName: string | undefined
    await expect.poll(() => (pptxName = readdirSync(downloads).find(n => n.endsWith('.pptx'))) !== undefined && readFileSync(join(downloads, pptxName!)).length > 0, { timeout: 20_000 }).toBe(true)
    const pptx = unzipSync(new Uint8Array(readFileSync(join(downloads, pptxName!))))
    expect(Object.keys(pptx).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toHaveLength(3)

    // Dark: the design's own backgrounds stay, the chrome follows
    await setAppTheme(app, 'dark')
    await expect(window.locator('html')).toHaveClass(/dark/)
    await expect.poll(insideCanvas).toBe(true)
    await window.waitForTimeout(300)
    await window.screenshot({ path: testInfo.outputPath('design-dark.png') })

    expect(pageErrors).toEqual([])
  } finally {
    await llm.close()
  }
})
