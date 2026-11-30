/**
 * ART-74 (#316): exporting, publishing, sharing and opening an app artifact, over real stores and
 * the real compiler (the kit built from source).
 *
 * - Export: HTML is the built page with the kit inlined, the export CSP and read-only rows, and it
 *   runs with the network blocked (a Chromium page, when Playwright's browser is installed); PDF
 *   prints that same page; `file` is the `.tsx` source. The secret check and the policy cover them.
 * - Publish to Claude gives the page the HTML export writes, byte for byte.
 * - Send a copy carries the TSX and the built page with the kit versions it was built against;
 *   opening it keeps every version with its build. A newer kit here builds again; a build that
 *   fails then keeps the page that came; an equal kit keeps the page as it came, without a build.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { DEFAULT_ARTIFACTS_POLICY } from '@nexgile/shared/artifacts/policy'
import { buildArtifactBundle, isNewerAppKit, readArtifactBundle } from '@nexgile/shared/artifacts/bundle'
import { artifactKitAppVersions } from '@nexgile/shared/artifacts/kit-catalog'
import { readArtifactBuiltPage } from '@nexgile/shared/artifacts/store'
import { builtKitReader } from '../../../../shared/src/artifacts/__tests__/kit-source'
import { launchTestBrowser, releaseTestBrowser } from '../../../../shared/src/artifacts/__tests__/test-browser'
import { setAppBuildKit, stopAppBuildWorker } from '../app-build'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import { ArtifactShareError, importArtifactBundle, shareArtifact } from '../share'
import { artifactStandaloneHtml } from '../publish-claude'
import { ArtifactExportError, exportArtifact, type ArtifactExportBuilders, type ArtifactVisualExportRequest } from '../export'

type Browser = import('playwright').Browser
// The callbacks below run in the page; this package has no DOM types.
declare const document: any

const j = (...parts: string[]) => parts.join('')
// Built from parts so the repository holds no key
const AWS_KEY = j('AKIA', 'Z7QW3RTY', 'UIOP4ASD')

const kit = builtKitReader()
const TODO_APP = readFileSync(join(import.meta.dir, '..', '..', '..', '..', '..', 'apps', 'electron', 'e2e', 'fixtures', 'artifacts', 'app-todo.tsx'), 'utf8')
const counter = (title: string) => `import { useState } from 'react'

export default function App() {
  const [count, setCount] = useState(0)
  return (
    <main>
      <h1 id="title">${title}</h1>
      <button id="add" type="button" onClick={() => setCount(count + 1)}>Clicked {count} times</button>
    </main>
  )
}
`
/** Passes the store's source check, but does not build: it imports a package outside the allowlist. */
const UNBUILDABLE = `import pad from 'left-pad'

export default function App() {
  return <p>{pad('x', 3)}</p>
}
`
const SHIPPED_PAGE = '<!doctype html><html><head><title>Shipped</title></head><body><p id="shipped">Built where it was sent from</p></body></html>'

let browser: Browser | null = null
let base: string
let sender: ArtifactWorkspace
let receiver: ArtifactWorkspace
let service: ArtifactService
let drawn: ArtifactVisualExportRequest[]

const visual: ArtifactExportBuilders['visual'] = async (request) => {
  drawn.push(request)
  return [{ name: `${request.name}.${request.format}`, bytes: new TextEncoder().encode(`%${request.format}`), mime: 'application/pdf' }]
}

beforeAll(async () => {
  setAppBuildKit(kit)
  try {
    browser = await launchTestBrowser()
  } catch {
    browser = null
  }
})
afterAll(async () => {
  await releaseTestBrowser(browser)
  setAppBuildKit(null)
  await stopAppBuildWorker()
})

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'art74-'))
  sender = { id: 'ws-a', rootPath: join(base, 'a') }
  receiver = { id: 'ws-b', rootPath: join(base, 'b') }
  mkdirSync(sender.rootPath)
  mkdirSync(receiver.rootPath)
  service = new ArtifactService()
  drawn = []
})
afterEach(() => {
  rmSync(base, { recursive: true, force: true })
})

async function makeApp(content: string, name = 'Click counter'): Promise<string> {
  const written = await service.create(sender, { type: 'app', name, description: `${name}.`, icon: 'app', content }, { kind: 'agent', facts: { sessionId: 'chat-1', turnId: 'turn-1' } })
  return written.config.id
}

const exportDeps = (policy = DEFAULT_ARTIFACTS_POLICY) => ({ workspace: sender, service, policy, builders: { visual }, kit })

describe('exporting an app (ART-74)', () => {
  it('HTML is the built page, offline: kit inlined, the export CSP, rows read-only, no kit: or outside address left', async () => {
    const id = await makeApp(TODO_APP, 'To-do app')
    const result = await exportArtifact({ id, format: 'html', destination: 'download' }, exportDeps())
    expect(result.files.map(f => f.name)).toEqual(['To-do app.html'])
    const html = Buffer.from(result.files[0]!.base64!, 'base64').toString('utf8')
    expect(html).toContain('http-equiv="Content-Security-Policy"')
    expect(html).toMatch(/default-src 'none'|connect-src 'none'/)
    expect(html).toContain('<meta name="nexgile-capabilities" content="downloads db files">')
    expect(html).toContain('read_only')
    // The kit's files are in the page, not named
    const markup = html.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    expect(markup).not.toMatch(/(src|href)="kit:/i)
    expect(html).toContain('<style data-kit="ui.css">')
    expect(markup).not.toMatch(/<(script|link|img)[^>]+(src|href)="https?:/i)
    // The TSX itself is not the page
    expect(html).not.toContain("from '@nexgile/artifact'")
  }, 60_000)

  it('the exported HTML runs in a fresh browser with the network blocked', async () => {
    if (!browser) return
    const id = await makeApp(counter('Offline counter'))
    const result = await exportArtifact({ id, format: 'html', destination: 'download' }, exportDeps())
    const html = Buffer.from(result.files[0]!.base64!, 'base64').toString('utf8')
    const context = await browser.newContext({ offline: true })
    const outside: string[] = []
    await context.route('**/*', route => {
      outside.push(route.request().url())
      return route.abort()
    })
    try {
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.setContent(html, { waitUntil: 'load' })
      await page.waitForSelector('#title', { timeout: 10_000 })
      expect(await page.textContent('#title')).toBe('Offline counter')
      await page.click('#add')
      await page.click('#add')
      expect(await page.evaluate(() => document.querySelector('#add')?.textContent)).toBe('Clicked 2 times')
      expect(errors).toEqual([])
      expect(outside).toEqual([])
    } finally {
      await context.close()
    }
  }, 60_000)

  it('PDF prints the same page the HTML export writes; file is the .tsx source', async () => {
    const id = await makeApp(counter('Printed'))
    const html = await exportArtifact({ id, format: 'html', destination: 'download' }, exportDeps())
    await exportArtifact({ id, format: 'pdf', destination: 'download' }, exportDeps())
    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toMatchObject({ type: 'app', format: 'pdf' })
    expect(drawn[0]!.document).toBe(Buffer.from(html.files[0]!.base64!, 'base64').toString('utf8'))

    const folder = join(base, 'out')
    mkdirSync(folder)
    const file = await exportArtifact({ id, format: 'file', destination: 'folder', folder }, exportDeps())
    expect(file.files.map(f => f.name)).toEqual(['Click counter.tsx'])
    expect(readdirSync(folder)).toEqual(['Click counter.tsx'])
    expect(readFileSync(join(folder, 'Click counter.tsx'), 'utf8')).toBe(counter('Printed'))
  }, 60_000)

  it('the policy and the secret check cover every format', async () => {
    const id = await makeApp(counter('Policy'))
    const onlyPdf = { ...DEFAULT_ARTIFACTS_POLICY, exportFormats: ['pdf'] }
    for (const format of ['html', 'file'] as const) {
      const refused = await exportArtifact({ id, format, destination: 'download' }, exportDeps(onlyPdf)).catch((e: unknown) => e)
      expect(refused).toBeInstanceOf(ArtifactExportError)
      expect((refused as ArtifactExportError).code).toBe('not_allowed')
    }
    // A version holding a key (written before ART-23, or restored) leaves in no format
    const { writeFileSync } = await import('node:fs')
    const { artifactPaths } = await import('@nexgile/shared/artifacts/store')
    const contentFile = artifactPaths(sender.rootPath, id).version(1).content
    writeFileSync(contentFile, counter('Policy').replace('Policy', `Policy ${AWS_KEY}`))
    for (const format of ['html', 'pdf', 'file'] as const) {
      const refused = await exportArtifact({ id, format, destination: 'download' }, exportDeps()).catch((e: unknown) => e)
      expect((refused as ArtifactExportError).code).toBe('secret')
    }
  }, 60_000)
})

describe('Publish to Claude of an app (ART-74)', () => {
  it('publishes the page the HTML export writes, byte for byte', async () => {
    const id = await makeApp(TODO_APP, 'To-do app')
    const config = (await service.get(sender, id))!
    const exported = await exportArtifact({ id, format: 'html', destination: 'download' }, exportDeps())
    const published = await artifactStandaloneHtml({ workspace: sender, service, kit }, config, 1, TODO_APP)
    expect(published).toBe(Buffer.from(exported.files[0]!.base64!, 'base64').toString('utf8'))
  }, 60_000)
})

describe('Send a copy of an app and open it (ART-74)', () => {
  const send = (id: string, version?: number) =>
    shareArtifact({ id, ...(version ? { version } : {}) }, { workspace: sender, service, policy: DEFAULT_ARTIFACTS_POLICY })
  const open = (base64: string, appKit?: Record<string, string>) =>
    importArtifactBundle(new Uint8Array(Buffer.from(base64, 'base64')), 'Click counter.nexgile-artifact', {
      workspace: receiver,
      service,
      policy: DEFAULT_ARTIFACTS_POLICY,
      writer: { kind: 'user' },
      ...(appKit ? { appKit: () => appKit } : {}),
    })

  it('carries the TSX, the built page and the kit versions it was built against', async () => {
    const id = await makeApp(counter('Counter'))
    const sent = await send(id)
    const files = unzipSync(new Uint8Array(Buffer.from(sent.base64, 'base64')))
    expect(Object.keys(files).sort()).toEqual(['artifact.json', 'built.html', 'content', 'manifest.json'])
    expect(strFromU8(files.content!)).toBe(counter('Counter'))
    expect(strFromU8(files['built.html']!)).toBe((await readArtifactBuiltPage(sender.rootPath, id, 1))!)
    const manifest = JSON.parse(strFromU8(files['manifest.json']!))
    expect(manifest.appKit).toEqual(artifactKitAppVersions())
    expect(manifest.appKit['app/react.mjs']).toBe('18.3.1')
    expect(manifest.kit).toEqual(expect.arrayContaining(['ui.css']))
  }, 60_000)

  it('a round trip keeps every version and its build', async () => {
    const id = await makeApp(counter('Counter'))
    const first = await open((await send(id)).base64)
    expect(first).toMatchObject({ status: 'created', version: 1, appPage: 'kept' })
    await service.update(sender, id, { base: 1, content: counter('Counter v2') }, { kind: 'user' })
    const second = await open((await send(id)).base64)
    expect(second).toMatchObject({ status: 'updated', version: 2, appPage: 'kept' })
    // The same copy again changes nothing
    expect(await open((await send(id)).base64)).toMatchObject({ status: 'unchanged', version: 2 })

    const opened = second.config.id
    for (const n of [1, 2]) {
      expect(await readArtifactBuiltPage(receiver.rootPath, opened, n)).toBe((await readArtifactBuiltPage(sender.rootPath, id, n))!)
      const read = await service.getVersion(receiver, opened, n)
      expect('content' in read && read.content).toBe(counter(n === 1 ? 'Counter' : 'Counter v2'))
    }
    expect((await service.get(receiver, opened))!.origin).toBe('imported')
  }, 60_000)

  it('builds again with a newer kit here, and keeps the page that came when that build fails', async () => {
    const id = await makeApp(counter('Counter'))
    const sent = await send(id)
    const newer = { ...artifactKitAppVersions(), 'app/react.mjs': '18.4.0' }
    const rebuilt = await open(sent.base64, newer)
    expect(rebuilt.appPage).toBe('built')
    expect(await readArtifactBuiltPage(receiver.rootPath, rebuilt.config.id, 1)).toContain('Counter')

    // A copy whose TSX does not build here: the newer kit's build fails, the shipped page stays
    const bundle = buildArtifactBundle({
      record: { shareId: 'share-0000-unbuildable', type: 'app', name: 'Old app', description: 'An app.', icon: 'app', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', version: { n: 1, createdAt: '2026-11-01T00:00:00Z' } },
      content: UNBUILDABLE,
      sentAt: '2026-11-01T00:00:00Z',
      built: { html: SHIPPED_PAGE, appKit: { 'app/react.mjs': '18.0.0' } },
    })
    const kept = await open(Buffer.from(bundle).toString('base64'), newer)
    expect(kept).toMatchObject({ status: 'created', appPage: 'kept_build_failed' })
    expect(await readArtifactBuiltPage(receiver.rootPath, kept.config.id, 1)).toBe(SHIPPED_PAGE)
  }, 60_000)

  it('an equal kit keeps the page as it came, without building; a copy with no page is built here', async () => {
    const same = buildArtifactBundle({
      record: { shareId: 'share-0000-same-kit', type: 'app', name: 'Same kit', description: 'An app.', icon: 'app', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', version: { n: 1, createdAt: '2026-11-01T00:00:00Z' } },
      content: UNBUILDABLE,
      sentAt: '2026-11-01T00:00:00Z',
      built: { html: SHIPPED_PAGE, appKit: artifactKitAppVersions() },
    })
    // UNBUILDABLE would be refused if it were built: it is not
    const opened = await open(Buffer.from(same).toString('base64'))
    expect(opened.appPage).toBe('kept')
    expect(await readArtifactBuiltPage(receiver.rootPath, opened.config.id, 1)).toBe(SHIPPED_PAGE)

    // An older app's copy has no built page: the TSX is built here, as any write is
    const pageless = buildArtifactBundle({
      record: { shareId: 'share-0000-no-page', type: 'app', name: 'No page', description: 'An app.', icon: 'app', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', version: { n: 1, createdAt: '2026-11-01T00:00:00Z' } },
      content: counter('Built here'),
      sentAt: '2026-11-01T00:00:00Z',
    })
    const built = await open(Buffer.from(pageless).toString('base64'))
    expect(built.appPage).toBeUndefined()
    expect(await readArtifactBuiltPage(receiver.rootPath, built.config.id, 1)).toContain('Built here')
  }, 60_000)

  it('a shipped page holding a key is refused, and nothing is opened', async () => {
    const bundle = buildArtifactBundle({
      record: { shareId: 'share-0000-key-in-page', type: 'app', name: 'Keyed', description: 'An app.', icon: 'app', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', version: { n: 1, createdAt: '2026-11-01T00:00:00Z' } },
      content: counter('Fine'),
      sentAt: '2026-11-01T00:00:00Z',
      built: { html: SHIPPED_PAGE.replace('Built where', `${AWS_KEY} built where`), appKit: artifactKitAppVersions() },
    })
    await expect(open(Buffer.from(bundle).toString('base64'))).rejects.toThrow()
    expect(await service.list(receiver)).toEqual([])
  }, 60_000)

  it('refuses to send an app whose version holds a key', async () => {
    const id = await makeApp(counter('Counter'))
    const { writeFileSync } = await import('node:fs')
    const { artifactPaths } = await import('@nexgile/shared/artifacts/store')
    writeFileSync(artifactPaths(sender.rootPath, id).version(1).content, counter(`Counter ${AWS_KEY}`))
    const refused = await send(id).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(ArtifactShareError)
    expect((refused as ArtifactShareError).code).toBe('secret')
  }, 60_000)
})

describe('the bundle\'s built page and kit versions (ART-74)', () => {
  const record = (type: 'app' | 'html') => ({ shareId: `share-0000-${type}-bundle`, type, name: 'X', description: '', icon: 'app', createdAt: 'x', updatedAt: 'x', version: { n: 1, createdAt: 'x' } })

  it('reads an app\'s built page back, and ignores one in any other type\'s file', () => {
    const app = readArtifactBundle(buildArtifactBundle({ record: record('app'), content: 'tsx', sentAt: 'now', built: { html: SHIPPED_PAGE, appKit: { 'app/react.mjs': '18.3.1' } } }))
    expect(app.builtPage).toBe(SHIPPED_PAGE)
    expect(app.manifest.appKit).toEqual({ 'app/react.mjs': '18.3.1' })
    const html = readArtifactBundle(buildArtifactBundle({ record: record('html'), content: '<p>x</p>', sentAt: 'now', built: { html: SHIPPED_PAGE, appKit: {} } }))
    expect(html.builtPage).toBeUndefined()
  })

  it('keeps only kit entries that read as a path and a version', () => {
    const bytes = buildArtifactBundle({ record: record('app'), content: 'tsx', sentAt: 'now', built: { html: SHIPPED_PAGE, appKit: { 'app/react.mjs': '18.3.1', '../x': '1.0.0', 'app/y.mjs': 'latest' } } })
    expect(readArtifactBundle(bytes).manifest.appKit).toEqual({ 'app/react.mjs': '18.3.1' })
  })

  it('isNewerAppKit: newer only when some library is later and none earlier', () => {
    const built = { 'app/react.mjs': '18.3.1', 'app/recharts.mjs': '3.10.1' }
    expect(isNewerAppKit(built, built)).toBe(false)
    expect(isNewerAppKit({ ...built, 'app/recharts.mjs': '3.10.2' }, built)).toBe(true)
    expect(isNewerAppKit({ ...built, 'app/recharts.mjs': '3.9.9' }, built)).toBe(false)
    expect(isNewerAppKit({ 'app/react.mjs': '19.0.0', 'app/recharts.mjs': '3.9.0' }, built)).toBe(false)
    // A library only this kit has is newer; one only the sender's had is not
    expect(isNewerAppKit({ ...built, 'app/nexgile-ui.mjs': '1.0.0' }, built)).toBe(true)
    expect(isNewerAppKit({ 'app/react.mjs': '18.3.1' }, built)).toBe(false)
    expect(isNewerAppKit(built, undefined)).toBe(false)
  })
})
