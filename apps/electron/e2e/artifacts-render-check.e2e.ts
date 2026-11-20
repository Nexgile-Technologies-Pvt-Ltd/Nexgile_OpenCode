/**
 * ART-20 (#253): the render check, the agent's one look at an artifact before it replies.
 *
 * - A page 600 px wide is drawn at 390 and 1280 px, light and dark; the overflow at 390 px comes
 *   back naming the element, the agent's fix makes v2 with no finding, and nothing asks for a third.
 * - Grey-on-grey text that reads in light is a contrast finding in dark only.
 * - The check makes no network request: a picture from a local server is a blocked load, and the
 *   server is never asked.
 * - A text-only model gets the lint list and no pictures; one that sees images gets the four.
 * - With the check off in Settings, the result says "not checked" and the version is saved.
 * - The viewer's Checks tab shows the four pictures and the findings (screenshots, light and dark).
 * - ART-57 (#294): a plain page (the browser's font, one size, no surface, all grey) gets the design
 *   findings; its fix pass, a page made from an ART-53 template, gets none. Each of the eighteen
 *   templates, made with create_artifact, gets no design finding from the real render check.
 *
 * Set ART20_SHOTS to a folder to keep screenshots.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { formatViolations, scanAccessibility } from './support/axe'
import type { ElectronAPI } from '../src/shared/types'

type Api = ElectronAPI
const T = (name: string) => `mcp__session__${name}`

const TOKENS = ':root{--bg:#fff;--ink:#111;--muted:#555}@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#111;--ink:#eee;--muted:#2a2a2a}}:root[data-theme="dark"]{--bg:#111;--ink:#eee;--muted:#2a2a2a}body{background:var(--bg);color:var(--ink);font-family:system-ui;margin:0;padding:16px}.muted{color:var(--muted)}'
const page = (body: string, title = 'Release plan page') =>
  `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${title}</title>\n<style>${TOKENS}</style>\n</head>\n<body>\n${body}\n</body>\n</html>\n`
const WIDE = page('<h1>Release plan</h1>\n<div class="wide" style="width:600px">The plan for the next release, step by step.</div>')
const PROSE = 'Every region grew this quarter, led by the enterprise segment and two large renewals that closed in August. '
/** A page with no font, one type size, no surface and no colour: what the design check is for. */
const PLAIN = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Quarter summary page</title>\n</head>\n<body>\n<h3>Quarter summary</h3>\n<section><h2 style="font-size:1em">Revenue</h2><p>${PROSE.repeat(5)}</p></section>\n<section><h2 style="font-size:1em">Costs</h2><p>${PROSE.repeat(5)}</p></section>\n</body>\n</html>\n`
/** The ART-53 templates (resources/docs/artifact-templates), as the agent reads them. */
const TEMPLATE_DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'resources', 'docs', 'artifact-templates')
const TEMPLATES = readdirSync(TEMPLATE_DIR).filter(name => name.endsWith('.html')).sort().map(file => ({ file, html: readFileSync(join(TEMPLATE_DIR, file), 'utf8') }))
/** The fix pass: the page remade from the findings-report template. */
const DESIGNED = TEMPLATES.find(t => t.file === 'report-findings.html')!.html
const DESIGN_FINDING = /Plain type:|Flat type:|Flat page:|Monotone:|Long lines:|Cramped:/
/** A page on a style whose two cards touch: only Cramped. */
const CRAMPED = DESIGNED.replace('</head>', '<style>.touching { display: grid; grid-template-columns: 1fr 1fr; gap: 0; margin-block: 32px; } .touching > .ui-card { margin: 0; }</style>\n</head>')
  .replace(/<main([^>]*)>/, '<main$1>\n<div class="touching"><section class="ui-card" id="first-card"><h3>North</h3><p>Renewals closed early in the quarter, ahead of plan.</p></section><section class="ui-card" id="second-card"><h3>South</h3><p>Two large deals slipped into next quarter.</p></section></div>')
const DARK_CONTRAST = page('<h1>Release notes</h1>\n<p class="muted">Small print about the release.</p>', 'Release notes page')

/** Every other type the app draws: each is drawn through the page the gallery draws it with. */
const OTHER_TYPES: Record<string, string> = {
  // Tall: twelve steps top to bottom, drawn at its own size (not capped as a thumbnail is)
  mermaid: `flowchart TD\n${Array.from({ length: 11 }, (_, i) => `  S${i}[Step ${i + 1}] --> S${i + 1}[Step ${i + 2}]`).join('\n')}`,
  slides: JSON.stringify({ title: 'Release plan', slides: [{ layout: 'title', title: 'Release plan', subtitle: 'What ships on Friday' }, { title: 'Steps', bullets: ['Build', 'Test', 'Ship'] }] }),
  design: JSON.stringify({ title: 'Launch post', frames: [{ id: 'a', preset: 'social-square', elements: [{ id: 't', type: 'text', x: 40, y: 40, w: 600, h: 120, text: 'We ship on Friday' }] }] }),
  sheet: JSON.stringify({ sheets: [{ name: 'Plan', cells: { A1: { v: 'Step' }, B1: { v: 'Days' }, A2: { v: 'Build' }, B2: { v: 3 } } }] }),
  data: JSON.stringify({ title: 'Signups', tiles: [{ kind: 'kpi', label: 'Paid conversion', value: '4.2%' }] }),
  whiteboard: JSON.stringify({ nodes: [{ id: 'a', kind: 'sticky', x: 0, y: 0, text: 'Idea' }, { id: 'b', kind: 'sticky', x: 240, y: 0, text: 'Ship' }], edges: [{ id: 'e1', from: 'a', to: 'b' }] }),
}

let llm: FakeLlmServer
let pixelServer: Server
let pixelHits = 0
let pixelUrl = ''
/** What the model was told after each tool call, in order. */
const toolResults: string[] = []
/** For each tool result, how many pictures came with it (image parts in the request after it). */
const withPictures: number[] = []

function textOf(message: any): string {
  if (typeof message?.content === 'string') return message.content
  if (Array.isArray(message?.content)) return message.content.map((p: any) => p?.text ?? '').join('')
  return ''
}

const imagesIn = (message: any): number => (Array.isArray(message?.content) ? message.content.filter((p: any) => p?.type === 'image_url' || p?.type === 'image').length : 0)

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const lastTool = messages.map(m => m?.role).lastIndexOf('tool')
  const lastPrompt = messages.map(m => m?.role === 'user' && /RC_[A-Z]+/.test(textOf(m))).lastIndexOf(true)
  const marker = /RC_[A-Z]+/.exec(textOf(messages[lastPrompt]))?.[0] ?? ''
  const create = (name: string, type: string, content: string): FakeTurn => ({ toolCalls: [{ name: T('create_artifact'), arguments: { type, name, description: 'Made for the render check test.', icon: 'page', content } }] })

  if (lastTool > lastPrompt) {
    const text = textOf(messages[lastTool])
    toolResults.push(text)
    withPictures.push(messages.slice(lastTool).reduce((n: number, m: any) => n + imagesIn(m), 0))
    // The scripted fix pass: the overflow comes back, the agent lets the box fit the phone
    // The design fix pass: the plain page comes back with design findings, the agent puts it on a style
    if (text.includes('Render check of version 1') && text.includes('Plain type:')) {
      const id = /"id":\s*"([^"]+)"/.exec(text)![1]
      return { toolCalls: [{ name: T('update_artifact'), arguments: { id, base: 1, content: DESIGNED, changeNote: 'Remade from the findings-report template' } }] }
    }
    // Every template, one create_artifact after another
    if (marker === 'RC_TEMPLATES') {
      const made = messages.slice(lastPrompt).filter(m => m?.role === 'tool').length
      const next = TEMPLATES[made]
      if (next) return create(`Template ${next.file}`, 'html', next.html)
    }
    if (text.includes('Render check of version 1') && text.includes('Overflow at 390 px')) {
      const id = /"id":\s*"([^"]+)"/.exec(text)![1]
      return { toolCalls: [{ name: T('update_artifact'), arguments: { id, base: 1, edits: [{ old: 'style="width:600px"', new: 'style="max-width:100%"' }], changeNote: 'Fit the phone width' } }] }
    }
    return { content: `Done with ${marker}.` }
  }
  if (lastPrompt !== messages.length - 1) return undefined
  if (marker === 'RC_WIDE') return create('Release plan page', 'html', WIDE)
  if (marker === 'RC_DARK') return create('Release notes page', 'html', DARK_CONTRAST)
  if (marker === 'RC_PLAIN') return create('Quarter summary page', 'html', PLAIN)
  if (marker === 'RC_CRAMPED') return create('Regions page', 'html', CRAMPED)
  if (marker === 'RC_TEMPLATES') return create(`Template ${TEMPLATES[0]!.file}`, 'html', TEMPLATES[0]!.html)
  if (marker === 'RC_NET') return create('Pixel test page', 'html', page(`<h1>Pixel</h1>\n<img src="${pixelUrl}" alt="A pixel" width="10" height="10">`, 'Pixel test page'))
  if (marker === 'RC_SEE') return create('Seen release page', 'html', page('<h1>Seen</h1>\n<p>Everything fits.</p>', 'Seen release page'))
  if (marker === 'RC_OFF') return create('Unchecked release page', 'html', page('<h1>Unchecked</h1>', 'Unchecked release page'))
  if (marker === 'RC_TYPES') {
    return {
      toolCalls: Object.entries(OTHER_TYPES).map(([type, content]) => ({
        name: T('create_artifact'),
        arguments: { type, name: `Release ${type} sample`, description: 'Made for the render check test.', icon: 'page', content },
      })),
    }
  }
  if (marker === 'RC_SVG') return create('Release mark drawing', 'svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" fill="#3b6"/></svg>')
  return undefined
}

test.beforeEach(async () => {
  toolResults.length = 0
  withPictures.length = 0
  pixelHits = 0
  pixelServer = createServer((_req, res) => { pixelHits += 1; res.writeHead(200, { 'content-type': 'image/gif' }); res.end(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64')) })
  await new Promise<void>(resolve => pixelServer.listen(0, '127.0.0.1', resolve))
  pixelUrl = `http://127.0.0.1:${(pixelServer.address() as AddressInfo).port}/pixel.gif`
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
  await new Promise<void>(resolve => pixelServer.close(() => resolve()))
})

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ART20_SHOTS
  if (dir) await window.screenshot({ path: `${dir}/${name}.png` })
}

const call = <R,>(window: Page, fn: keyof Api, ...args: unknown[]): Promise<R> =>
  window.evaluate(({ fn, args }) => ((globalThis as unknown as { electronAPI: Record<string, (...a: unknown[]) => Promise<unknown>> }).electronAPI[fn]!(...args)), { fn: fn as string, args }) as Promise<R>

async function go(window: Page, route: string): Promise<void> {
  await window.evaluate((route) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
  }, route)
}

const viewer = (window: Page) => window.locator('[data-testid="artifact-view"][data-surface="viewer"]')

interface Listed { id: string; name: string; currentVersion: number }
interface RenderRecord { status: string; findings: Array<{ kind: string; text: string }>; pictures: Array<{ width: number; theme: string; file: string; height: number; pageHeight: number }>; fixPass?: boolean }

async function ask(window: Page, marker: string, prompt: string): Promise<string[]> {
  const before = toolResults.length
  await sendPrompt(window, `${prompt} ${marker}`)
  await expect(transcriptMessage(window, `Done with ${marker}.`)).toBeVisible({ timeout: 120_000 })
  return toolResults.slice(before)
}

test('ART-20: each visual artifact is drawn at 390 and 1280 px in light and dark before the reply, once, with no network', async ({ launch }) => {
  test.setTimeout(600_000)
  const running = await launch()
  const { app, window } = running
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)
  const [workspace] = await call<Array<{ id: string }>>(window, 'getWorkspaces')
  const ws = workspace!.id
  const record = async (id: string, n: number) =>
    (await call<{ version: { check?: { render?: RenderRecord } } }>(window, 'getArtifactVersion', ws, id, n)).version.check?.render
  const byName = async (name: string) => (await call<Listed[]>(window, 'listArtifacts', ws)).find(a => a.name === name)!

  // 1. 600 px wide: the overflow at 390 px names the element; the fix makes v2 with none; no third pass.
  //    The fake model is text-only, so it gets the lint list and no pictures.
  let results = await ask(window, 'RC_WIDE', 'Make a release plan page')
  expect(results).toHaveLength(2)
  expect(results[0]).toContain('Render check of version 1 (drawn at 390 and 1280 px, light and dark): ')
  expect(results[0]).toMatch(/Overflow at 390 px: the page is \d+ px wide in a 390 px window/)
  expect(results[0]).toContain('div.wide')
  expect(results[0]).not.toContain('Overflow at 1280 px')
  expect(results[0]).toContain('That update is the one fix pass')
  expect(results[0]).toContain('Your model cannot see images: the 4 pictures were not shown to you')
  expect(results[1]).toContain('Render check of version 2 (drawn at 390 and 1280 px, light and dark): no findings.')
  expect(withPictures).toEqual([0, 0])
  const wide = await byName('Release plan page')
  expect(wide.currentVersion).toBe(2)
  const v1 = await record(wide.id, 1)
  expect(v1?.status).toBe('checked')
  expect(v1?.findings.map(f => f.kind)).toContain('overflow')
  expect(v1?.pictures.map(p => `${p.width}-${p.theme}`)).toEqual(['390-light', '390-dark', '1280-light', '1280-dark'])
  expect((await record(wide.id, 2))?.findings).toEqual([])

  // 2. Grey on grey: reads in light, a contrast finding in dark only
  results = await ask(window, 'RC_DARK', 'Make the release notes page')
  expect(results).toHaveLength(1)
  expect(results[0]).toContain('Contrast below WCAG AA in dark')
  expect(results[0]).not.toContain('Contrast below WCAG AA in light')
  expect(results[0]).toContain('Small print about the release')
  const dark = await record((await byName('Release notes page')).id, 1)
  expect(dark?.findings.filter(f => f.kind === 'contrast').every(f => f.text.includes(' in dark '))).toBe(true)

  // 3. No network: the picture from the local server is a blocked load, and the server is never asked
  results = await ask(window, 'RC_NET', 'Make a pixel test page')
  expect(results[0]).toContain(`Blocked load: ${pixelUrl}`)
  expect(pixelHits).toBe(0)

  // 4. An svg is drawn too (fitted to the window), with no findings
  results = await ask(window, 'RC_SVG', 'Draw a release mark')
  expect(results[0]).toContain('Render check of version 1 (drawn at 390 and 1280 px, light and dark): no findings.')

  // 4b. Mermaid, slides, design, sheet, data and whiteboard are drawn too: four pictures each, nothing empty or failing
  await ask(window, 'RC_TYPES', 'Make one of each other kind')
  for (const type of Object.keys(OTHER_TYPES)) {
    const made = await byName(`Release ${type} sample`)
    expect(made, type).toBeTruthy()
    const checked = await record(made.id, 1)
    expect(checked?.status, `${type}: ${(checked as { detail?: string } | undefined)?.detail}`).toBe('checked')
    expect(checked?.pictures, type).toHaveLength(4)
    expect(checked?.findings.filter(f => f.kind === 'empty' || f.kind === 'console' || f.kind === 'blocked'), `${type}: ${JSON.stringify(checked?.findings)}`).toEqual([])
    // A tall diagram keeps its size: the desktop picture is taller than the thumbnail's 577 px cap
    if (type === 'mermaid') expect(checked!.pictures.find(p => p.width === 1280 && p.theme === 'light')!.pageHeight).toBeGreaterThan(900)
  }

  // 5. With the check off in Settings: saved, "not checked"
  await call(window, 'setArtifactsSettings', { renderCheck: false })
  results = await ask(window, 'RC_OFF', 'Make an unchecked page')
  expect(results[0]).toContain('Render check of version 1: not checked, because the render check is turned off')
  expect((await byName('Unchecked release page')).currentVersion).toBe(1)
  await call(window, 'setArtifactsSettings', { renderCheck: true })

  // 6. A model that sees images gets the four pictures after the result
  await window.evaluate(async () => {
    const a = (window as unknown as { electronAPI: any }).electronAPI
    for (const c of await a.listLlmConnections()) {
      if (c.customEndpoint) await a.saveLlmConnection({ ...c, customEndpoint: { ...c.customEndpoint, supportsImages: true } })
    }
  })
  await startNewSession(window)
  const seenFrom = withPictures.length
  results = await ask(window, 'RC_SEE', 'Make a page you can see')
  expect(results[0]).toContain('The pictures are attached after this text, in this order: 1. 390 px, light; 2. 390 px, dark; 3. 1280 px, light; 4. 1280 px, dark.')
  expect(withPictures.slice(seenFrom)).toEqual([4])

  // 7. The Checks tab of v1 shows the four pictures and the overflow
  await go(window, `artifacts/${wide.id}`)
  await expect(viewer(window).getByTestId('artifact-version-label')).toHaveText('v2 of 2')
  await viewer(window).getByRole('tab', { name: 'History' }).click()
  await window.locator('[data-testid="artifact-history-row"][data-version="1"]').getByTestId('artifact-history-open').click()
  await expect(viewer(window).getByTestId('artifact-version-label')).toHaveText('v1 of 2')
  await viewer(window).getByRole('tab', { name: 'Checks' }).click()
  const render = window.getByTestId('artifact-checks-render')
  await expect(render).toHaveAttribute('data-status', 'checked')
  const pictures = window.getByTestId('artifact-check-picture')
  await expect(pictures).toHaveCount(4)
  for (let i = 0; i < 4; i++) await expect(pictures.nth(i)).toHaveAttribute('data-loaded', 'true')
  await expect(render.locator('[data-testid="artifact-check-finding"][data-kind="overflow"]')).toContainText('div.wide')
  await shot(window, 'art20-checks-v1-light')
  let violations = await scanAccessibility(window, '[data-testid="artifact-checks"]')
  expect(violations, formatViolations(violations)).toEqual([])

  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark' })
  await expect(pictures.first()).toBeVisible()
  await shot(window, 'art20-checks-v1-dark')
  violations = await scanAccessibility(window, '[data-testid="artifact-checks"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })

  // The unchecked version says why
  await go(window, `artifacts/${(await byName('Unchecked release page')).id}`)
  await viewer(window).getByRole('tab', { name: 'Checks' }).click()
  await expect(window.getByTestId('artifact-checks-render')).toHaveAttribute('data-status', 'off')
  await expect(window.getByTestId('artifact-checks-render-skipped')).toBeVisible()
  await shot(window, 'art20-checks-off')
  expect(pixelHits).toBe(0)
  expect(running.pageErrors).toEqual([])
})

test('ART-57: a plain page gets the design findings, and its fix pass from a template gets none', async ({ launch }) => {
  test.setTimeout(300_000)
  const running = await launch()
  const { app, window } = running
  await setUpFakeModel(window, llm)
  const [workspace] = await call<Array<{ id: string }>>(window, 'getWorkspaces')
  const ws = workspace!.id
  const record = async (id: string, n: number) =>
    (await call<{ version: { check?: { render?: RenderRecord } } }>(window, 'getArtifactVersion', ws, id, n)).version.check?.render

  const results = await ask(window, 'RC_PLAIN', 'Make a quarter summary page')
  expect(results).toHaveLength(2)
  for (const finding of ['Plain type:', 'Flat type:', 'Flat page:', 'Monotone:', 'Long lines:']) expect(results[0]).toContain(finding)
  expect(results[0]).toContain('kit:styles/<style>.css')
  expect(results[1]).toContain('Render check of version 2')
  expect(results[1]).not.toMatch(DESIGN_FINDING)
  // The finding never blocks the save: version 1 is saved with them
  expect(results[0]).toMatch(/"version": 1/)

  const made = (await call<Listed[]>(window, 'listArtifacts', ws)).find(a => a.name === 'Quarter summary page')!
  expect((await record(made.id, 1))?.findings.filter(f => f.kind === 'design').length).toBe(5)
  expect((await record(made.id, 2))?.findings.filter(f => f.kind === 'design')).toEqual([])

  // Cards that touch, on an otherwise designed page: Cramped and nothing else of the design kind
  const cramped = await ask(window, 'RC_CRAMPED', 'Make a regions page')
  expect(cramped).toHaveLength(1)
  expect(cramped[0]).toMatch(/Cramped: section#first-card(\.ui-card)? and section#second-card/)
  expect(cramped[0]!.replace(/Cramped:/, '')).not.toMatch(DESIGN_FINDING)

  // The viewer's Checks tab lists the design findings of v1, and none for v2
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await go(window, `artifacts/${made.id}`)
  await expect(viewer(window).getByTestId('artifact-version-label')).toHaveText('v2 of 2')
  await viewer(window).getByRole('tab', { name: 'Checks' }).click()
  const render = window.getByTestId('artifact-checks-render')
  await expect(render).toHaveAttribute('data-status', 'checked')
  await expect(render.locator('[data-testid="artifact-check-finding"][data-kind="design"]')).toHaveCount(0)
  await shot(window, 'art57-checks-v2-template')
  await viewer(window).getByRole('tab', { name: 'History' }).click()
  await window.locator('[data-testid="artifact-history-row"][data-version="1"]').getByTestId('artifact-history-open').click()
  await expect(viewer(window).getByTestId('artifact-version-label')).toHaveText('v1 of 2')
  await viewer(window).getByRole('tab', { name: 'Checks' }).click()
  await expect(render.locator('[data-testid="artifact-check-finding"][data-kind="design"]')).toHaveCount(5)
  await expect(render.locator('[data-testid="artifact-check-finding"][data-kind="design"]').first()).toContainText('Plain type')
  await shot(window, 'art57-checks-v1-plain')
  await viewer(window).getByRole('tab', { name: 'Preview' }).click()
  await shot(window, 'art57-v1-plain-page')
  await viewer(window).getByRole('tab', { name: 'History' }).click()
  await window.locator('[data-testid="artifact-history-row"][data-version="2"]').getByTestId('artifact-history-open').click()
  await viewer(window).getByRole('tab', { name: 'Preview' }).click()
  await window.waitForTimeout(1500)
  await shot(window, 'art57-v2-template-page')
  expect(running.pageErrors).toEqual([])
})

test('ART-57: every ART-53 template, made with create_artifact, gets no design finding from the render check', async ({ launch }) => {
  test.setTimeout(900_000)
  const { app, window } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setUpFakeModel(window, llm)
  const [workspace] = await call<Array<{ id: string }>>(window, 'getWorkspaces')
  const ws = workspace!.id
  expect(TEMPLATES.length).toBe(18)

  const before = toolResults.length
  await sendPrompt(window, 'Make every template RC_TEMPLATES')
  await expect(transcriptMessage(window, 'Done with RC_TEMPLATES.')).toBeVisible({ timeout: 840_000 })
  const results = toolResults.slice(before)
  expect(results).toHaveLength(TEMPLATES.length)

  const listed = await call<Listed[]>(window, 'listArtifacts', ws)
  for (const [i, { file }] of TEMPLATES.entries()) {
    // Each result is the template's own, checked (not skipped), with no design finding
    expect({ file, named: results[i]!.includes(`Template ${file}`) }).toEqual({ file, named: true })
    expect({ file, checked: /Render check of version 1 \(drawn at 390 and 1280 px, light and dark\)/.test(results[i]!) }).toEqual({ file, checked: true })
    expect({ file, design: DESIGN_FINDING.exec(results[i]!)?.[0] ?? null }).toEqual({ file, design: null })
    const made = listed.find(a => a.name === `Template ${file}`)!
    const render = (await call<{ version: { check?: { render?: RenderRecord } } }>(window, 'getArtifactVersion', ws, made.id, 1)).version.check?.render
    expect({ file, status: render?.status, design: render?.findings.filter(f => f.kind === 'design') }).toEqual({ file, status: 'checked', design: [] })
  }
})
