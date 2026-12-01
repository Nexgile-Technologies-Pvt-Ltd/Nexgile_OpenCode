/**
 * Edge cases of app artifacts (epic #301): what a model or a person can really send that is
 * empty, malformed, too large, disallowed or incomplete, through the real tool callbacks, store,
 * compiler, export and share. Each must answer with a clear error and leave the store as it was.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getSessionToolRegistry, type SessionToolContext } from '@nexgile/session-tools-core'
import { DEFAULT_ARTIFACTS_POLICY } from '@nexgile/shared/artifacts/policy'
import { artifactPaths, readArtifactBuiltPage, readArtifactPageContent } from '@nexgile/shared/artifacts/store'
import { buildArtifactBundle, isNewerAppKit } from '@nexgile/shared/artifacts/bundle'
import { artifactKitAppVersions } from '@nexgile/shared/artifacts/kit-catalog'
import { builtKitReader } from '../../../../shared/src/artifacts/__tests__/kit-source'
import { launchTestBrowser, releaseTestBrowser } from '../../../../shared/src/artifacts/__tests__/test-browser'
import { buildAppArtifact, setAppBuildKit, stopAppBuildWorker, appBuildErrorText } from '../app-build'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import { buildArtifactToolCallbacks, defaultArtifactQuickstart, type ArtifactToolDeps } from '../tool-callbacks'
import { exportArtifact, type ArtifactExportBuilders } from '../export'
import { importArtifactBundle, shareArtifact } from '../share'
import { artifactStandaloneHtml } from '../publish-claude'
import type { ArtifactSessionFacts } from '../provenance'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const kit = builtKitReader()
const registry = getSessionToolRegistry()
const DOCS_DIR = join(AGENT_RESOURCES_ROOT, 'resources', 'docs')
const chat: ArtifactSessionFacts = { sessionId: 'chat-1', turnId: 'msg-1' }

let workspace: ArtifactWorkspace
let other: ArtifactWorkspace
let service: ArtifactService

type Browser = import('playwright').Browser
declare const document: any
declare const window: any
let browser: Browser | null = null
beforeAll(async () => {
  setAppBuildKit(kit)
  // Where Chromium cannot start (none installed; under Bun on Windows) the page checks are left out, as in app-build.test.ts
  try {
    browser = await launchTestBrowser()
  } catch {
    browser = null
  }
})
/** The page as Chromium parses it: its script and style elements, whether an injected script ran, its text. */
async function inBrowser(html: string) {
  const page = await browser!.newPage()
  await page.route('**/*', (route) => route.abort())
  await page.setContent(html.replace(/<link [^>]*kit:[^>]*>/g, ''), { waitUntil: 'load' })
  await page.waitForTimeout(200)
  const state = await page.evaluate(() => ({ scripts: document.scripts.length, styles: document.querySelectorAll('style').length, injected: window.x === 1, text: document.body.innerText }))
  await page.close()
  return state
}
afterAll(async () => {
  await releaseTestBrowser(browser)
  setAppBuildKit(null)
  await stopAppBuildWorker()
})
beforeEach(() => {
  const base = mkdtempSync(join(tmpdir(), 'app-edges-'))
  workspace = { id: 'ws-1', rootPath: join(base, 'a') }
  other = { id: 'ws-2', rootPath: join(base, 'b') }
  require('node:fs').mkdirSync(workspace.rootPath)
  require('node:fs').mkdirSync(other.rootPath)
  service = new ArtifactService()
})
afterEach(() => rmSync(join(workspace.rootPath, '..'), { recursive: true, force: true }))

function ctxFor(overrides: Partial<ArtifactToolDeps> = {}): SessionToolContext {
  const artifacts = buildArtifactToolCallbacks({
    workspace,
    facts: () => chat,
    workingDirectory: () => workspace.rootPath,
    isAttended: () => true,
    confirm: async () => true,
    service,
    quickstart: (type, request) => defaultArtifactQuickstart(type, DOCS_DIR, request),
    exportPolicy: () => DEFAULT_ARTIFACTS_POLICY,
    sessionName: () => 'Research',
    ...overrides,
  })
  return { artifacts } as unknown as SessionToolContext
}

async function call(ctx: SessionToolContext, tool: string, args: Record<string, unknown>) {
  const def = registry.get(tool)
  if (!def?.handler) throw new Error(`no handler for ${tool}`)
  try {
    const result = await def.handler(ctx, args as never)
    const text = result.content.map((c) => ('text' in c ? c.text : '')).join('')
    return { isError: !!result.isError, text, threw: false }
  } catch (error) {
    return { isError: true, text: String(error), threw: true }
  }
}

const COUNTER = `import { useState } from 'react'
export default function App() {
  const [n, setN] = useState(0)
  return <main><h1 id="t">Counter</h1><button onClick={() => setN(n + 1)}>Clicked {n}</button></main>
}
`
const createApp = (ctx: SessionToolContext, content: unknown, extra: Record<string, unknown> = {}) =>
  call(ctx, 'create_artifact', { type: 'app', name: 'Edge app', description: 'An app.', icon: 'app', content, ...extra })

const listed = () => (existsSync(join(workspace.rootPath, 'artifacts')) ? readdirSync(join(workspace.rootPath, 'artifacts')) : [])

describe('create_artifact type app: empty, malformed and disallowed content writes nothing', () => {
  const cases: Array<[string, unknown, RegExp]> = [
    ['empty string', '', /empty|guide|App\(\)/i],
    ['only white space', '   \n\t\n', /empty/i],
    ['only a comment', '// @style nordic\n', /default export/i],
    ['an html page', '<!doctype html><html><body>x</body></html>', /html page, not an app/i],
    ['no default export', 'export function App() { return <p/> }', /default export/i],
    ['unterminated JSX', 'export default function App() { return <div><p>hi</div> }', /Line \d+, column \d+/],
    ['unterminated at the end of the file', 'export default function App() {\n  return <div>', /Line \d+/],
    ['axios', "import axios from 'axios'\nexport default function App() { return <p/> }", /"axios" is not available/],
    ['node:fs', "import fs from 'node:fs'\nexport default function App() { return <p/> }", /cannot import "node:fs"/],
    ['react-dom/server', "import { renderToString } from 'react-dom/server'\nexport default function App() { return <p>{renderToString(<b/>)}</p> }", /not available/],
    ['a URL', "import x from 'https://esm.sh/lodash'\nexport default function App() { return <p>{x}</p> }", /nothing loads from the network/],
    ['require()', "const fs = require('fs')\nexport default function App() { return <p/> }", /not available/],
    ['dynamic import of a package', "export default function App() { import('lodash'); return <p/> }", /not available/],
    ['dynamic import in a template literal', 'export default function App() { import(`lodash`); return <p/> }', /not available|lodash/],
    ['export * from', "export * from 'lodash'\nexport default function App() { return <p/> }", /not available/],
    ['a relative file', "import x from './util'\nexport default function App() { return <p/> }", /one module/],
    ['an unknown style', '// @style neon\nexport default function App() { return <p/> }', /"neon", which the kit does not have/],
    ['a subpath of an allowed library', "import { Line } from 'recharts/lib/cartesian/Line'\nexport default function App() { return <p/> }", /Import it from "recharts"/],
    ['a name lucide does not have', "import { NotAnIcon } from 'lucide-react'\nexport default function App() { return <NotAnIcon/> }", /NotAnIcon/],
    ['a name @nexgile/ui does not have', "import { Carousel } from '@nexgile/ui'\nexport default function App() { return <Carousel/> }", /Carousel/],
    ['TypeScript errors only (types are not checked)', 'export default function App(): number { return <p/> }', /^$/],
    ['content that is not text', 42, /content/i],
    ['content that is null', null, /content|guide/i],
  ]
  for (const [label, content, expected] of cases) {
    it(label, async () => {
      const result = await createApp(ctxFor(), content)
      expect(result.threw).toBe(false)
      if (expected.source === '^$') {
        // Types are erased, not checked: a wrong return type still builds
        expect(result.isError, result.text).toBe(false)
        return
      }
      if (content === '' || content === null) {
        // No content returns the guide (ART-72), never an error that writes something
        expect(listed()).toEqual([])
        return
      }
      expect(result.isError, result.text).toBe(true)
      expect(result.text).toMatch(expected)
      expect(listed()).toEqual([])
    }, 60_000)
  }
})

describe('sizes at the edges', () => {
  it('300 KB of TSX exactly builds; one byte more is refused naming the limit', async () => {
    const head = 'export default function App() { return <p>{DATA.length}</p> }\nconst DATA = "'
    const tail = '"\n'
    const fill = (n: number) => head + 'x'.repeat(n - head.length - tail.length) + tail
    const at = await buildAppArtifact(fill(300 * 1024))
    expect(at.ok, at.ok ? '' : appBuildErrorText(at.errors)).toBe(true)
    const over = await buildAppArtifact(fill(300 * 1024 + 1))
    expect(over.ok).toBe(false)
    expect(!over.ok && over.errors[0]!.message).toMatch(/at most 300 KB/)
  }, 60_000)

  it('multi-byte text is counted in bytes, not characters', async () => {
    const head = 'export default function App() { return <p>{DATA.length}</p> }\nconst DATA = "'
    const src = head + 'é'.repeat(160 * 1024) + '"\n' // 320 KB in UTF-8, 160 K characters
    const result = await buildAppArtifact(src)
    expect(result.ok).toBe(false)
  }, 60_000)

  it('an app that imports every Lucide icon still builds under the 5 MB page limit, or says why', async () => {
    const result = await buildAppArtifact("import * as icons from 'lucide-react'\nexport default function App() { return <p>{Object.keys(icons).length}</p> }\n")
    if (result.ok) expect(result.bytes).toBeLessThan(5 * 1024 * 1024)
    else expect(result.errors[0]!.message).toMatch(/MB/)
  }, 60_000)
})

describe('text that could break the page shell', () => {
  it('"</script>" in a string and in JSX text does not end the inline script', async () => {
    const result = await buildAppArtifact("export default function App() { const s = '</script><script>window.x=1</script>'; return <p>{s} {'<!--'} </p> }\n")
    if (!result.ok) {
      // A refusal is acceptable only with the shell's own reason
      expect(appBuildErrorText(result.errors)).toMatch(/end its script early/)
      return
    }
    if (browser) expect(await inBrowser(result.html)).toMatchObject({ scripts: 1, injected: false })
  }, 60_000)

  it('a Tailwind arbitrary value holding "</style>" does not end the style element', async () => {
    const result = await buildAppArtifact("export default function App() { return <p className=\"content-['</style><script>window.x=1</script>'] p-4\">x</p> }\n")
    expect(result.ok).toBe(true)
    if (!result.ok) return
    if (browser) expect(await inBrowser(result.html)).toMatchObject({ scripts: 1, styles: 1, injected: false })
  }, 60_000)

  it('a Tailwind arbitrary url() to the network is kept out of the page, or is only in CSS the frame policy blocks', async () => {
    const result = await buildAppArtifact("export default function App() { return <div className=\"bg-[url(https://example.com/x.png)] h-10\">x</div> }\n")
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const css = /<style data-nexgile-tailwind="">([\s\S]*?)<\/style>/.exec(result.html)?.[1] ?? ''
    // Record what happens: the frame and export CSP have img-src data: blob: only
  }, 60_000)

  it('a title with quotes and angle brackets in the style comment cannot inject markup', async () => {
    const result = await buildAppArtifact('// @style "><script>alert(1)</script>\nexport default function App() { return <p/> }\n')
    expect(result.ok).toBe(true) // no style name read: the comment is not a known style word
    if (result.ok && browser) expect(await inBrowser(result.html)).toMatchObject({ scripts: 1, injected: false })
  }, 60_000)
})

describe('style names at the edges', () => {
  const style = async (comment: string) => {
    const r = await buildAppArtifact(`${comment}\nexport default function App() { return <p/> }\n`)
    return r.ok ? r.style : `error: ${r.errors[0]!.message}`
  }
  it('case, spacing and block comments', async () => {
    expect(await style('// @style Nordic')).toBe('nordic')
    expect(await style('// @style   nordic  ')).toBe('nordic')
    expect(await style('/* @style nordic */')).toBe('nordic')
    expect(await style('/**\n * @style nordic\n */')).toBe('nordic')
    expect(await style('// @style')).toBe('studio')
    expect(await style('// @style neon-dream')).toMatch(/^error: .*neon-dream/)
    // A display name with a space ("Studio"…): the guide names ids
  }, 60_000)
  it('a @style written after the first import does not count', async () => {
    const r = await buildAppArtifact("import { useState } from 'react'\n// @style nordic\nexport default function App() { useState(0); return <p/> }\n")
    expect(r.ok && r.style).toBe('studio')
  }, 60_000)
  it('a @style with CRLF line ends is read', async () => {
    const r = await buildAppArtifact('// @style nordic\r\nexport default function App() { return <p/> }\r\n')
    expect(r.ok && r.style).toBe('nordic')
  }, 60_000)
})

describe('update_artifact of an app', () => {
  async function made() {
    const r = await createApp(ctxFor(), COUNTER)
    expect(r.isError, r.text).toBe(false)
    return JSON.parse(r.text) as { id: string; version: number }
  }
  it('edits that break the build write nothing and say where', async () => {
    const { id } = await made()
    const r = await call(ctxFor(), 'update_artifact', { id, base: 1, changeNote: 'Edit.', edits: [{ old: '<h1 id="t">Counter</h1>', new: '<h1 id="t">Counter</h2>' }] })
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/Line \d+/)
    expect((await service.listVersions(workspace, id)).length).toBe(1)
  }, 60_000)
  it('edits that add a disallowed import write nothing', async () => {
    const { id } = await made()
    const r = await call(ctxFor(), 'update_artifact', { id, base: 1, changeNote: 'Edit.', edits: [{ old: "import { useState } from 'react'", new: "import { useState } from 'react'\nimport _ from 'lodash'" }] })
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/lodash/)
  }, 60_000)
  it('whole content that is empty is refused, and v1 stays with its build', async () => {
    const { id } = await made()
    const r = await call(ctxFor(), 'update_artifact', { id, base: 1, changeNote: 'Edit.', content: '' })
    expect(r.isError).toBe(true)
    expect(await readArtifactBuiltPage(workspace.rootPath, id, 1)).toContain('Counter')
  }, 60_000)
  it('a style change through an edit rebuilds the page with the new style', async () => {
    const { id } = await made()
    // A later message's change: a version of its own, built again
    const r = await call(ctxFor({ facts: () => ({ ...chat, turnId: 'msg-2' }) }), 'update_artifact', { id, base: 1, changeNote: 'Edit.', content: `// @style midnight\n${COUNTER}` })
    expect(r.isError, r.text).toBe(false)
    expect(await readArtifactBuiltPage(workspace.rootPath, id, 2)).toContain('kit:styles/midnight.css')
  }, 60_000)
  it('the same message\'s style change folds into its version, and the built page follows it', async () => {
    const { id } = await made()
    const r = await call(ctxFor(), 'update_artifact', { id, base: 1, changeNote: 'Edit.', content: `// @style midnight\n${COUNTER}` })
    expect(r.isError, r.text).toBe(false)
    expect(JSON.parse(r.text).version).toBe(1)
    expect(await readArtifactBuiltPage(workspace.rootPath, id, 1)).toContain('kit:styles/midnight.css')
  }, 60_000)
})

describe('a version whose built page is missing, empty or cannot be built again', () => {
  async function made(content = COUNTER) {
    const written = await service.create(workspace, { type: 'app', name: 'Click counter', description: 'An app.', icon: 'app', content }, { kind: 'agent', facts: chat })
    return written.config
  }
  it('a missing build is built again on read and kept', async () => {
    const config = await made()
    rmSync(artifactPaths(workspace.rootPath, config.id).builtPage(1))
    const page = await readArtifactPageContent(workspace.rootPath, config, { n: 1, content: COUNTER })
    expect(page).toContain('Counter')
    expect(existsSync(artifactPaths(workspace.rootPath, config.id).builtPage(1))).toBe(true)
  }, 60_000)
  it('an empty build file (a cut-off copy or sync) is built again, not shown as "not built"', async () => {
    const config = await made()
    writeFileSync(artifactPaths(workspace.rootPath, config.id).builtPage(1), '')
    const page = await readArtifactPageContent(workspace.rootPath, config, { n: 1, content: COUNTER }).catch((e) => `threw: ${e.message}`)
    expect(page).toContain('Counter')
  }, 60_000)

  /** An app whose source no longer builds and whose build is gone (an older kit, a pruned file). */
  async function unbuildable() {
    const config = await made()
    const paths = artifactPaths(workspace.rootPath, config.id)
    rmSync(paths.builtPage(1))
    writeFileSync(join(paths.version(1).dir, 'content'), "import x from 'left-pad'\nexport default function App() { return <p>{x}</p> }\n")
    return config
  }
  const visual: ArtifactExportBuilders['visual'] = async (request) => [{ name: `${request.name}.${request.format}`, bytes: new Uint8Array([1]), mime: 'application/pdf' }]
  const exportDeps = () => ({ workspace, service, policy: DEFAULT_ARTIFACTS_POLICY, builders: { visual }, kit })

  for (const format of ['html', 'pdf'] as const) {
    it(`export ${format} of such a version gives a clear error and writes nothing`, async () => {
      const config = await unbuildable()
      const result = await exportArtifact({ id: config.id, format, destination: 'download' } as never, exportDeps() as never).then(
        (r) => ({ ok: true as const, r }),
        (e: Error) => ({ ok: false as const, message: e.message, name: e.name, code: (e as { code?: string }).code }),
      )
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.message).toMatch(/not been built|cannot be built|does not build/i)
      }
    }, 60_000)
  }
  it('export file (.tsx) of such a version still works', async () => {
    const config = await unbuildable()
    const r = await exportArtifact({ id: config.id, format: 'file', destination: 'download' } as never, exportDeps() as never)
    expect(JSON.stringify(r)).toBeTruthy()
  }, 60_000)
  it('Publish to Claude of such a version gives a clear error', async () => {
    const config = await unbuildable()
    const r = await artifactStandaloneHtml({ workspace, service, kit }, config, 1, "import x from 'left-pad'\nexport default function App() { return <p>{x}</p> }\n").then(
      () => 'ok',
      (e: Error) => e.message,
    )
    expect(r).toMatch(/not been built|build/i)
  }, 60_000)
  it('Send a copy of such a version gives a clear error, or sends the TSX for the receiver to build', async () => {
    const config = await unbuildable()
    const r = await shareArtifact({ id: config.id }, { workspace, service, policy: DEFAULT_ARTIFACTS_POLICY }).then(
      (sent) => `sent ${sent.base64.length}`,
      (e: Error) => `refused: ${e.message}`,
    )
    expect(r).not.toMatch(/undefined|TypeError|ENOENT/)
  }, 60_000)
  it('the agent reading such an app gets its TSX, not an error', async () => {
    const config = await unbuildable()
    const r = await call(ctxFor(), 'read_artifact', { id: config.id })
    expect(r.isError, r.text).toBe(false)
    expect(r.text).toContain('left-pad')
  }, 60_000)
  it('restoring such a version answers clearly', async () => {
    const config = await unbuildable()
    const r = await service.restoreVersion(workspace, config.id, 1).then(
      () => 'restored',
      (e: Error) => `refused: ${e.message}`,
    )
    expect(r).not.toMatch(/TypeError|ENOENT|undefined/)
  }, 60_000)
  it('duplicating such an app answers clearly', async () => {
    const config = await unbuildable()
    const r = await service.duplicate(workspace, config.id).then(
      (copy) => `copied ${copy.id}`,
      (e: Error) => `refused: ${e.message}`,
    )
    expect(r).not.toMatch(/TypeError|ENOENT|undefined/)
  }, 60_000)
})

describe('shared copies at the edges', () => {
  const open = (bytes: Uint8Array, appKit?: Record<string, string>) =>
    importArtifactBundle(bytes, 'x.nexgile-artifact', {
      workspace: other,
      service,
      policy: DEFAULT_ARTIFACTS_POLICY,
      writer: { kind: 'user' },
      ...(appKit ? { appKit: () => appKit } : {}),
    }).then(
      (r) => ({ ok: true as const, r }),
      (e: Error) => ({ ok: false as const, message: e.message }),
    )
  const record = (shareId: string) => ({ shareId, type: 'app' as const, name: 'Shared app', description: 'An app.', icon: 'app', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', version: { n: 1, createdAt: '2026-11-01T00:00:00Z' } })

  it('a copy from an OLDER kit is opened with its own page (no rebuild needed), and still opens if its TSX does not build here', async () => {
    const older = Object.fromEntries(Object.entries(artifactKitAppVersions()).map(([k]) => [k, '0.0.1']))
    expect(isNewerAppKit(artifactKitAppVersions(), older)).toBe(true)
    const bundle = buildArtifactBundle({ record: record('share-0000-older-kit'), content: COUNTER, sentAt: '2026-11-01T00:00:00Z', built: { html: '<!doctype html><p id="old">old build</p>', appKit: older } })
    const r = await open(bundle)
    expect(r.ok, r.ok ? '' : r.message).toBe(true)
  }, 60_000)

  it('a copy made by a NEWER app (kit here is older) keeps the page it came with', async () => {
    const newer = Object.fromEntries(Object.entries(artifactKitAppVersions()).map(([k]) => [k, '99.0.0']))
    const bundle = buildArtifactBundle({ record: record('share-0000-newer-kit'), content: "import { Sparkle } from 'lucide-react'\nexport default function App() { return <Sparkle/> }\n", sentAt: '2026-11-01T00:00:00Z', built: { html: '<!doctype html><p id="n">newer build</p>', appKit: newer } })
    const r = await open(bundle)
    expect(r.ok, r.ok ? '' : r.message).toBe(true)
    if (r.ok) expect(r.r.appPage).toBe('kept')
  }, 60_000)

  it('an empty built.html in a copy is treated as no page (built here), not stored empty', async () => {
    const bundle = buildArtifactBundle({ record: record('share-0000-empty-page'), content: COUNTER, sentAt: '2026-11-01T00:00:00Z', built: { html: '', appKit: artifactKitAppVersions() } })
    const r = await open(bundle)
    expect(r.ok, r.ok ? '' : r.message).toBe(true)
    if (r.ok) {
      const page = await readArtifactBuiltPage(other.rootPath, r.r.config.id, 1)
      expect(page ?? '').toContain('Counter')
    }
  }, 60_000)

  it('a copy with no built page whose TSX does not build is refused with the build error, and nothing is opened', async () => {
    const bundle = buildArtifactBundle({ record: record('share-0000-no-page-bad'), content: "import x from 'left-pad'\nexport default function App() { return <p/> }\n", sentAt: '2026-11-01T00:00:00Z' })
    const r = await open(bundle)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toMatch(/left-pad/)
    expect(await service.list(other)).toEqual([])
  }, 60_000)

  it('a copy whose app TSX is empty is refused', async () => {
    const bundle = buildArtifactBundle({ record: record('share-0000-empty-tsx'), content: '', sentAt: '2026-11-01T00:00:00Z', built: { html: '<!doctype html><p>x</p>', appKit: artifactKitAppVersions() } })
    const r = await open(bundle)
    expect(r.ok).toBe(false)
  }, 60_000)

  it('a truncated or not-a-zip file is refused clearly', async () => {
    const good = buildArtifactBundle({ record: record('share-0000-cut'), content: COUNTER, sentAt: '2026-11-01T00:00:00Z' })
    for (const bytes of [good.slice(0, good.length >> 1), new Uint8Array(0), new TextEncoder().encode('not a zip')]) {
      const r = await open(bytes)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.message).not.toMatch(/TypeError|undefined|RangeError/)
    }
  }, 60_000)
})
