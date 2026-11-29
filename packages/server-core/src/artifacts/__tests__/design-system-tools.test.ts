/**
 * ART-32 (#265): the design system in force reaches the artifact tools: the quickstart of html,
 * slides, design and data; a deck without a theme; and the render check's colour finding.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getSessionToolRegistry, type SessionToolContext } from '@nexgile/session-tools-core'
import { lookUpDesignSystem } from '@nexgile/shared/design-system'
import { compileCanvasSpec } from '@nexgile/ui/canvas/deck-tools'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import { buildArtifactToolCallbacks, defaultArtifactQuickstart, type ArtifactToolDeps } from '../tool-callbacks'
import { dashboardBrandFor, designSystemGuide, offSystemRenderFinding, withDesignSystemDashboardBrand, withDesignSystemDeckTheme } from '../design-system'
import { compileDataArtifact } from '@nexgile/shared/artifacts/data'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const registry = getSessionToolRegistry()
const DOCS_DIR = join(AGENT_RESOURCES_ROOT, 'resources', 'docs')
const chat = { sessionId: 'chat-1', turnId: 'msg-1' }

let root: string
let workspace: ArtifactWorkspace
let project: string
let plain: string
let config: string
let service: ArtifactService

const TAILWIND = "module.exports = { theme: { extend: { colors: { primary: '#0f766e', background: '#fffdf8', foreground: '#1c1917' } } } }\n"

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'artifact-ds-'))
  workspace = { id: 'ws-1', rootPath: join(root, 'workspace') }
  project = join(root, 'project')
  plain = join(root, 'plain')
  config = join(root, 'config')
  for (const dir of [workspace.rootPath, project, plain, config]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(project, 'tailwind.config.js'), TAILWIND)
  service = new ArtifactService()
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/** A lookup on `folder` with this test's config folder (the person's default lives there). */
const lookupIn = (folder: string) => () => lookUpDesignSystem({ cwd: folder, configDir: config, machineDir: join(root, 'machine') })

/** The same chat at a later message: its writes make versions of their own (one message, one version). */
const laterCtx = (folder: string) => ctxFor(folder, { facts: () => ({ ...chat, turnId: 'msg-2' }) })

function ctxFor(folder: string, overrides: Partial<ArtifactToolDeps> = {}): SessionToolContext {
  const artifacts = buildArtifactToolCallbacks({
    workspace,
    facts: () => chat,
    workingDirectory: () => folder,
    isAttended: () => true,
    confirm: async () => true,
    service,
    quickstart: (type) => defaultArtifactQuickstart(type, DOCS_DIR),
    designSystem: lookupIn(folder),
    ...overrides,
  })
  return { artifacts } as unknown as SessionToolContext
}

async function call(ctx: SessionToolContext, tool: string, args: Record<string, unknown>) {
  const result = await registry.get(tool)!.handler!(ctx, args as never)
  const text = result.content.map((c) => ('text' in c ? c.text : '')).join('')
  if (result.isError) throw new Error(text)
  return text
}

/** A project design-system folder as the person's default (`<config>/design-system`). */
function saveDefault(accent: string) {
  mkdirSync(join(config, 'design-system'), { recursive: true })
  writeFileSync(join(config, 'design-system', 'manifest.json'), JSON.stringify({ name: 'Acme default', version: 1 }))
  writeFileSync(join(config, 'design-system', 'tokens.json'), JSON.stringify({ themes: { light: { primary: accent, background: '#ffffff', foreground: '#111827' } } }))
}

describe('create_artifact quickstart (ART-32)', () => {
  it("an html page's guide carries the project's Tailwind primary as its --accent", async () => {
    const guide = await call(ctxFor(project), 'create_artifact', { type: 'html' })
    expect(guide).toContain('DESIGN SYSTEM')
    expect(guide).toContain('primary #0f766e')
    expect(guide).toContain('tailwind.config.js')
    expect(guide).toContain('--accent: #0f766e;')
    expect(guide).toContain('--paper: #fffdf8;')
  })

  it("a deck's and a design's guide carry the system as a canvas theme; data gets its colours", async () => {
    const slides = await call(ctxFor(project), 'create_artifact', { type: 'slides' })
    expect(slides).toContain('"accent": "#0F766E"')
    expect(slides).toContain('leave "theme" out and the app gives it this theme')
    const design = await call(ctxFor(project), 'create_artifact', { type: 'design' })
    expect(design).toContain('"accent": "#0F766E"')
    const data = await call(ctxFor(project), 'create_artifact', { type: 'data' })
    expect(data).toContain('"colors": #0f766e')
  })

  it('a type made without a look gets no design system; a folder with none says so', async () => {
    const doc = await call(ctxFor(project), 'create_artifact', { type: 'doc' })
    expect(doc).not.toContain('DESIGN SYSTEM')
    const none = await call(ctxFor(plain), 'create_artifact', { type: 'html' })
    expect(none).toContain('In force: none.')
    expect(none).not.toContain('Starter for this page')
  })

  it("after saving a default, a folder without tokens uses it", async () => {
    saveDefault('#7c3aed')
    const guide = await call(ctxFor(plain), 'create_artifact', { type: 'html' })
    expect(guide).toContain("the person's default design system")
    expect(guide).toContain('--accent: #7c3aed;')
  })

  it('without a folder there is no design system part, and the default lookup never throws', async () => {
    expect(designSystemGuide('html', undefined)).toBe('')
    const ctx = ctxFor(plain, { workingDirectory: () => undefined, designSystem: undefined })
    const guide = await call(ctx, 'create_artifact', { type: 'html' })
    expect(guide).not.toContain('DESIGN SYSTEM')
  })
})

describe('a deck without a theme (ART-32)', () => {
  const deck = '{\n  "title": "Launch",\n  "slides": [\n    { "title": "Launch plan" },\n    { "title": "Highlights", "bullets": ["One"] }\n  ]\n}'

  it('gets the design system theme, keeps the rest of its text, and the result says so', async () => {
    const ctx = ctxFor(project)
    const result = JSON.parse(await call(ctx, 'create_artifact', { type: 'slides', name: 'Launch deck', description: 'The launch.', icon: 'slides', content: deck }))
    expect(result.designSystem).toContain('was added as its "theme"')
    const saved = await service.getVersion(workspace, result.id, 1)
    if ('error' in saved) throw new Error('unreadable')
    expect(saved.content).toContain('"slides": [\n    { "title": "Launch plan" },')
    const compiled = compileCanvasSpec(JSON.parse(saved.content), 'slides')
    expect(compiled.theme.accent).toBe('#0F766E')
    // A slide edit written against the agent's own text still applies
    const v2 = JSON.parse(await call(laterCtx(project), 'update_artifact', { id: result.id, base: 1, edits: [{ old: '"Highlights"', new: '"What we shipped"' }], changeNote: 'Retitled slide 2.' }))
    expect(v2.version).toBe(2)
  })

  it("a deck with its own theme, or in a folder without a system, is kept as written", () => {
    const themed = '{"theme":"dark","slides":[{"title":"A"}]}'
    expect(withDesignSystemDeckTheme(themed, lookupIn(project)())).toBeUndefined()
    expect(withDesignSystemDeckTheme(deck, lookupIn(plain)())).toBeUndefined()
    expect(withDesignSystemDeckTheme('{}', lookupIn(project)())!.content).toStartWith('{"theme": {')
    expect(withDesignSystemDeckTheme('# Markdown deck', lookupIn(project)())).toBeUndefined()
  })
})

describe('the render check reports colours outside the design system (ART-32)', () => {
  const PIXEL = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')
  const pictures = [390, 1280].flatMap((width) => (['light', 'dark'] as const).map((theme) => ({ width, theme, data: PIXEL, mimeType: 'image/jpeg' as const, height: 800, pageHeight: 800 })))
  const renderCheck = { enabled: () => true, seesImages: () => false, checker: async () => ({ pictures, findings: [], ms: 5 }) }
  const page = (accent: string) =>
    `<!doctype html><html><head><title>Sheet</title><style>:root{--accent:${accent}} h1{color:#0F766E;background:#fff}</style></head><body><h1>Sheet</h1></body></html>`

  it('a page in a colour of its own gets a color finding; the same colour in another case does not', async () => {
    const ctx = ctxFor(project, { renderCheck })
    const off = JSON.parse(await call(ctx, 'create_artifact', { type: 'html', name: 'Product sheet', description: 'A product sheet.', icon: 'page', content: page('#e11d48') }))
    expect(off.renderCheck).toContain('1 finding')
    expect(off.renderCheck).toContain('Uses colours outside the design system in force: #e11d48')
    const on = JSON.parse(await call(ctx, 'create_artifact', { type: 'html', name: 'Product sheet two', description: 'A product sheet.', icon: 'page', content: page('rgb(15, 118, 110)') }))
    expect(on.renderCheck).toContain('no findings')
  })

  it('no system in force: no finding; the theme the app gives a deck counts as the system', () => {
    expect(offSystemRenderFinding('html', page('#e11d48'), lookupIn(plain)())).toBeUndefined()
    const themed = withDesignSystemDeckTheme('{"slides":[{"title":"A"}]}', lookupIn(project)())!.content
    expect(offSystemRenderFinding('slides', themed, lookupIn(project)())).toBeUndefined()
    expect(offSystemRenderFinding('doc', page('#e11d48'), lookupIn(project)())).toBeUndefined()
  })
})

describe('a dashboard without a brand (ART-56, #293)', () => {
  const dashboard = '{\n  "title": "Revenue",\n  "style": "midnight",\n  "tiles": [\n    { "kind": "kpi", "label": "Revenue", "value": "$4.2M" }\n  ]\n}'

  it('gets the design system as its brand, drawn over its style, and the result says so', async () => {
    const ctx = ctxFor(project)
    const result = JSON.parse(await call(ctx, 'create_artifact', { type: 'data', name: 'Revenue this quarter', description: 'Revenue this quarter.', icon: 'chart', content: dashboard }))
    expect(result.designSystem).toContain('was added as its "brand"')
    const saved = await service.getVersion(workspace, result.id, 1)
    if ('error' in saved) throw new Error('unreadable')
    // The agent's own text is kept after the brand
    expect(saved.content).toContain('"title": "Revenue",\n  "style": "midnight",')
    const compiled = compileDataArtifact(JSON.parse(saved.content))
    expect(compiled.style).toBe('midnight')
    expect(compiled.brand?.light).toEqual({ accent: '#0f766e', paper: '#fffdf8', ink: '#1c1917' })
    // An edit written against the agent's own text still applies, and the brand stays
    const v2 = JSON.parse(await call(laterCtx(project), 'update_artifact', { id: result.id, base: 1, edits: [{ old: '"$4.2M"', new: '"$4.4M"' }], changeNote: 'New figure.' }))
    expect(v2.version).toBe(2)
    const second = await service.getVersion(workspace, result.id, 2)
    if ('error' in second) throw new Error('unreadable')
    expect(compileDataArtifact(JSON.parse(second.content)).brand?.light.accent).toBe('#0f766e')
  })

  it('a whole new version without a brand gets it again', async () => {
    const ctx = ctxFor(project)
    const result = JSON.parse(await call(ctx, 'create_artifact', { type: 'data', name: 'Revenue this quarter', description: 'Revenue this quarter.', icon: 'chart', content: dashboard }))
    const v2 = JSON.parse(await call(laterCtx(project), 'update_artifact', { id: result.id, base: 1, content: dashboard.replace('$4.2M', '$4.5M'), changeNote: 'New figure.' }))
    expect(v2.designSystem).toContain('"brand"')
    const second = await service.getVersion(workspace, result.id, 2)
    if ('error' in second) throw new Error('unreadable')
    expect(compileDataArtifact(JSON.parse(second.content)).brand?.light.accent).toBe('#0f766e')
  })

  it("the person's default carries its name and fonts; a dashboard with a brand, or no system, is kept as written", () => {
    saveDefault('#7c3aed')
    writeFileSync(join(config, 'design-system', 'design-system.json'), JSON.stringify({ name: 'Acme default', version: 1 }))
    const brand = dashboardBrandFor(lookupIn(plain)())!
    expect(brand.name).toBe('Acme default')
    expect(brand.light.accent).toBe('#7c3aed')
    const own = '{"brand":{"light":{"accent":"#000000"}},"tiles":[{"kind":"kpi","label":"A","value":1}]}'
    expect(withDesignSystemDashboardBrand(own, lookupIn(project)())).toBeUndefined()
    rmSync(join(config, 'design-system'), { recursive: true, force: true })
    expect(withDesignSystemDashboardBrand(dashboard, lookupIn(plain)())).toBeUndefined()
    expect(withDesignSystemDashboardBrand('not json', lookupIn(project)())).toBeUndefined()
  })

  it("the brand's colours are the system's, so the render check finds nothing off-system", () => {
    const branded = withDesignSystemDashboardBrand(dashboard, lookupIn(project)())!.content
    expect(offSystemRenderFinding('data', branded, lookupIn(project)())).toBeUndefined()
  })

  it('the data guide says the brand is added', () => {
    expect(designSystemGuide('data', lookupIn(project)())).toContain('Leave "brand" out')
  })
})
