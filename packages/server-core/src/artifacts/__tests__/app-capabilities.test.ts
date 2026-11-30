/**
 * ART-70 (#312): an app keeps data through the hooks of `@nexgile/artifact`.
 *
 * - The compiler declares the page capabilities from the hooks the source imports (`useRows`/`useRow`
 *   → `db`, `useDownload` → `downloads`, `useProjectFiles` → `files`), in the built page's
 *   `nexgile-capabilities` meta, so `declaredCapabilities` gives them and the viewer adds its script.
 * - The to-do fixture app, built and given the viewer's own script (`injectCapabilityShim`), in a
 *   sandboxed frame under the ART-60 policy: its rows come from the parent through the real protocol,
 *   nothing is written as it loads, a write and a `rows` push from the parent redraw it; in an export
 *   (the script's kept mode) it draws the kept rows and says it is read-only.
 * - On the server, an app is a page like an html one: its rows are read unasked and written after one
 *   consent, `write_rows` / `read_rows` take it, `artifact.publish` is refused `unavailable` (an app's
 *   version is its TSX: rows keep what people enter), and its export keeps the rows read-only.
 * Frames are skipped where no Chromium is installed.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appCapabilitiesOf } from '@nexgile/shared/artifacts/app-source'
import {
  ArtifactCapabilityRateLimiter,
  CAPABILITY_PROTOCOL,
  declaredCapabilities,
  injectCapabilityShim,
  type ArtifactCapabilityCallResult,
} from '@nexgile/shared/artifacts/capabilities'
import { changeArtifactConfig } from '@nexgile/shared/artifacts/store'
import { getSessionToolRegistry, type SessionToolContext } from '@nexgile/session-tools-core'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import { callArtifactCapability, EXPORTED_ROWS_READ_ONLY, pageHtmlForExport } from '../capabilities'
import { buildArtifactToolCallbacks } from '../tool-callbacks'
import type { ArtifactSessionFacts } from '../provenance'
import { withArtifactFramePolicy } from '@nexgile/shared/artifacts/frame-policy'
import { inlineArtifactKit } from '@nexgile/shared/artifacts/kit'
import { builtKitReader } from '../../../../shared/src/artifacts/__tests__/kit-source'
import { launchTestBrowser, releaseTestBrowser } from '../../../../shared/src/artifacts/__tests__/test-browser'
import { appBuildErrorText, buildAppArtifact, setAppBuildKit, stopAppBuildWorker, type AppBuildResult } from '../app-build'

type Browser = import('playwright').Browser
// The callbacks below run in the page; this package has no DOM types.
declare const document: any

const kit = builtKitReader()
const TODO_APP = readFileSync(join(import.meta.dir, '..', '..', '..', '..', '..', 'apps', 'electron', 'e2e', 'fixtures', 'artifacts', 'app-todo.tsx'), 'utf8')
let browser: Browser | null = null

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

function built(result: AppBuildResult): Extract<AppBuildResult, { ok: true }> {
  if (!result.ok) throw new Error(appBuildErrorText(result.errors))
  return result
}

const APP = (imports: string, body = '<p>ok</p>') => `${imports}\nexport default function App() {\n  return ${body}\n}\n`

describe('appCapabilitiesOf', () => {
  it('maps each hook imported from @nexgile/artifact to its capability, in the order pages declare them', () => {
    expect(appCapabilitiesOf(`import { useRows } from '@nexgile/artifact'`)).toEqual(['db'])
    expect(appCapabilitiesOf(`import { useRow, useCapabilityError } from "@nexgile/artifact"`)).toEqual(['db'])
    expect(appCapabilitiesOf(`import { useProjectFiles, useDownload, useRows as useTable } from '@nexgile/artifact'`)).toEqual(['downloads', 'db', 'files'])
    expect(appCapabilitiesOf(`import {\n  useDownload,\n  type Row,\n} from '@nexgile/artifact'`)).toEqual(['downloads'])
    // useCapabilityError reads refusals only; types ask for nothing
    expect(appCapabilitiesOf(`import { useCapabilityError } from '@nexgile/artifact'`)).toEqual([])
    expect(appCapabilitiesOf(`import type { Row } from '@nexgile/artifact'`)).toEqual([])
    expect(appCapabilitiesOf(`import { type Row } from '@nexgile/artifact'`)).toEqual([])
  })

  it('maps useAi to ai, after the others (ART-76)', () => {
    expect(appCapabilitiesOf(`import { useAi } from '@nexgile/artifact'`)).toEqual(['ai'])
    expect(appCapabilitiesOf(`import { useAi, useRows } from '@nexgile/artifact'`)).toEqual(['db', 'ai'])
    expect(appCapabilitiesOf(`import type { AiRequest } from '@nexgile/artifact'`)).toEqual([])
  })

  it('asks for every capability when the module is reached whole', () => {
    expect(appCapabilitiesOf(`import * as artifact from '@nexgile/artifact'`)).toEqual(['downloads', 'db', 'files', 'ai'])
    expect(appCapabilitiesOf(`export * from '@nexgile/artifact'`)).toEqual(['downloads', 'db', 'files', 'ai'])
    expect(appCapabilitiesOf(`const m = import('@nexgile/artifact')`)).toEqual(['downloads', 'db', 'files', 'ai'])
    expect(appCapabilitiesOf(`export { useFiles } from '@nexgile/artifact'; export { useDownload } from '@nexgile/artifact'`)).toEqual(['downloads'])
  })

  it('reads no other module, no comment and no string', () => {
    expect(appCapabilitiesOf(`import { useRows } from 'react'`)).toEqual([])
    expect(appCapabilitiesOf(`// import { useRows } from '@nexgile/artifact'\n/* import { useDownload } from '@nexgile/artifact' */`)).toEqual([])
    expect(appCapabilitiesOf(`const text = "useRows"`)).toEqual([])
  })
})

describe('the built page declares what the hooks need (ART-70)', () => {
  it('puts the capabilities of the hooks the source imports in the page\'s meta', async () => {
    const page = built(await buildAppArtifact(TODO_APP))
    expect(page.capabilities).toEqual(['downloads', 'db', 'files'])
    expect(page.imports).toContain('@nexgile/artifact')
    expect(page.html).toContain('<meta name="nexgile-capabilities" content="downloads db files">')
    // What the viewer, the render check and exports read
    expect(declaredCapabilities({ type: 'app' }, page.html)).toEqual(['downloads', 'db', 'files'])
  }, 30_000)

  it('declares ai for an app that asks the model with useAi (ART-76)', async () => {
    const asks = built(await buildAppArtifact(APP(`import { useAi } from '@nexgile/artifact'`, `<button onClick={() => void useAiRef.complete('Hi')}>Ask</button>`).replace('export default function App() {', 'export default function App() {\n  const useAiRef = useAi()')))
    expect(asks.capabilities).toEqual(['ai'])
    expect(asks.html).toContain('<meta name="nexgile-capabilities" content="ai">')
    expect(declaredCapabilities({ type: 'app' }, asks.html)).toEqual(['ai'])
  }, 30_000)

  it('declares only db for an app with rows, and nothing for one without hooks', async () => {
    const rows = built(await buildAppArtifact(APP(`import { useRows } from '@nexgile/artifact'`, `<p>{useRows('notes').rows.length}</p>`)))
    expect(rows.capabilities).toEqual(['db'])
    expect(declaredCapabilities({ type: 'app' }, rows.html)).toEqual(['db'])
    const plain = built(await buildAppArtifact(APP(`import { useState } from 'react'`, `<p>{String(useState(1)[0])}</p>`)))
    expect(plain.capabilities).toEqual([])
    expect(plain.html).not.toContain('nexgile-capabilities')
    // An import nothing uses is dropped by the compiler, and asks for nothing
    const unused = built(await buildAppArtifact(APP(`import { useDownload } from '@nexgile/artifact'`)))
    expect(unused.imports).not.toContain('@nexgile/artifact')
    expect(unused.capabilities).toEqual([])
    expect(unused.html).not.toContain('nexgile-capabilities')
  }, 30_000)
})

/**
 * The to-do app in a sandboxed frame, as the viewer shows it: the viewer's script first in its head,
 * the ART-60 policy, the kit inlined. The parent answers the frame's calls from rows it keeps, records
 * each call, and after a write tells the frame its rows changed, as the viewer's host does.
 */
async function drawTodo(html: string, options: { kept?: { collections: Array<{ name: string; rows: unknown[] }>; readOnly: string } } = {}) {
  const declared = declaredCapabilities({ type: 'app' }, html)
  const page = withArtifactFramePolicy(await inlineArtifactKit(injectCapabilityShim(html, declared, options.kept), kit))
  const context = await browser!.newContext({ offline: true })
  const requests: string[] = []
  context.on('request', request => requests.push(request.url()))
  const tab = await context.newPage()
  const errors: string[] = []
  tab.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  tab.on('pageerror', error => errors.push(error.message))
  // The viewer's frame (HtmlArtifactRenderer): scripts and forms, never the same origin
  await tab.setContent('<iframe sandbox="allow-scripts allow-forms" style="width:640px;height:640px"></iframe>')
  await tab.evaluate(
    ({ srcdoc, protocol }: { srcdoc: string; protocol: string }) => {
      const host = globalThis as any
      host.__calls = []
      host.__rows = [{ id: 't1', data: { title: 'Water the plants', done: false }, updatedAt: '2026-11-24T09:00:00.000Z', by: 'agent' }]
      const frame = document.querySelector('iframe')
      host.__push = () => frame.contentWindow.postMessage({ protocol, type: 'rows', collections: ['todos'] }, '*')
      host.addEventListener('message', (event: any) => {
        const message = event.data
        if (!message || message.protocol !== protocol || message.type !== 'call') return
        host.__calls.push(`${message.name}.${message.method}`)
        const answer = (value: unknown) => event.source.postMessage({ protocol, type: 'result', call: message.call, ok: true, value }, '*')
        if (message.name === 'db' && message.method === 'list') return answer(host.__rows)
        if (message.name === 'db' && message.method === 'add') {
          const id = `r${host.__rows.length + 1}`
          host.__rows.push({ id, data: message.args[1], updatedAt: '2026-11-24T10:00:00.000Z', by: 'user' })
          answer({ id })
          host.__push()
          return
        }
        event.source.postMessage({ protocol, type: 'result', call: message.call, ok: false, error: { code: 'unavailable', message: 'Not in this test.' } }, '*')
      })
      frame.srcdoc = srcdoc
    },
    { srcdoc: page, protocol: CAPABILITY_PROTOCOL },
  )
  const frame = (await (await tab.$('iframe'))!.contentFrame())!
  await frame.waitForSelector('#count:not(:has-text("Loading"))', { timeout: 10_000 })
  return { tab, frame, context, errors, requests: () => requests.filter(url => !url.startsWith('about:') && !url.startsWith('data:')) }
}

describe('the to-do app in a sandboxed frame with the viewer\'s script (ART-60 policy, no network)', () => {
  it('draws the rows the viewer gives, writes nothing as it loads, and redraws after a write', async () => {
    if (!browser) return
    const page = built(await buildAppArtifact(TODO_APP))
    const { tab, frame, context, errors, requests } = await drawTodo(page.html)
    try {
      expect(await frame.locator('#todos li').allTextContents()).toEqual(['Water the plants'])
      expect(await frame.locator('#count').textContent()).toBe('1 open')
      // Opening asks nothing: only reads went to the viewer
      expect(await tab.evaluate(() => (globalThis as any).__calls)).toEqual(['db.list'])
      await frame.fill('#title', 'Buy stamps')
      await frame.click('#add')
      await frame.waitForSelector('#todos li:nth-child(2)')
      expect(await frame.locator('#todos li').allTextContents()).toEqual(['Water the plants', 'Buy stamps'])
      expect(await frame.locator('#todos li').nth(1).getAttribute('data-by')).toBe('user')
      expect(await frame.inputValue('#title')).toBe('')
      // A row the agent writes (write_rows) arrives as a rows push
      await tab.evaluate(() => {
        const host = globalThis as any
        host.__rows.push({ id: 'a1', data: { title: 'From the agent', done: true }, updatedAt: '2026-11-24T11:00:00.000Z', by: 'agent' })
        host.__push()
      })
      await frame.waitForSelector('#todos li:nth-child(3)')
      expect(await frame.locator('#count').textContent()).toBe('2 open')
      // A refused capability is said in the app, and nothing throws
      await frame.click('#csv')
      await frame.waitForSelector('#refusal')
      expect(await frame.locator('#refusal').getAttribute('data-code')).toBe('unavailable')
      expect(errors).toEqual([])
      expect(requests()).toEqual([])
    } finally {
      await context.close()
    }
  }, 30_000)

  it('in an export draws the kept rows and says it is read-only when the person writes', async () => {
    if (!browser) return
    const page = built(await buildAppArtifact(TODO_APP))
    const kept = { collections: [{ name: 'todos', rows: [{ id: 'k1', data: { title: 'Kept row', done: false }, updatedAt: '2026-11-24T08:00:00.000Z', by: 'user' }] }], readOnly: 'This copy shows the rows as they were and cannot change them.' }
    const { tab, frame, context, errors, requests } = await drawTodo(page.html, { kept })
    try {
      expect(await frame.locator('#todos li').allTextContents()).toEqual(['Kept row'])
      await frame.fill('#title', 'Nope')
      await frame.click('#add')
      await frame.waitForSelector('#refusal')
      expect(await frame.locator('#refusal').getAttribute('data-code')).toBe('read_only')
      expect(await frame.locator('#todos li').allTextContents()).toEqual(['Kept row'])
      // The export never calls out of its frame
      expect(await tab.evaluate(() => (globalThis as any).__calls)).toEqual([])
      expect(errors).toEqual([])
      expect(requests()).toEqual([])
    } finally {
      await context.close()
    }
  }, 30_000)
})

describe('an app on the server: rows, consent, write_rows and its export (ART-70)', () => {
  let base: string
  let workspace: ArtifactWorkspace
  let service: ArtifactService
  let folder: string
  const chat: ArtifactSessionFacts = { sessionId: 'chat-1', turnId: 'msg-1' }
  const registry = getSessionToolRegistry()

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'artifact-app-rows-'))
    workspace = { id: 'ws-1', rootPath: join(base, 'workspace') }
    mkdirSync(workspace.rootPath)
    folder = join(base, 'project')
    mkdirSync(join(folder, 'keys'), { recursive: true })
    writeFileSync(join(folder, '.env'), 'TOKEN=only-for-the-server\n')
    writeFileSync(join(folder, 'keys', 'deploy.txt'), 'not for apps\n')
    writeFileSync(join(folder, 'README.md'), '# Project\n')
    service = new ArtifactService()
  })
  afterEach(() => {
    rmSync(base, { recursive: true, force: true })
  })

  async function makeApp(): Promise<string> {
    const written = await service.create(
      workspace,
      { type: 'app', name: 'To-do app', description: 'To-dos that stay.', icon: 'list', content: TODO_APP },
      { kind: 'agent', facts: chat },
    )
    return written.config.id
  }
  const call = (id: string, capability: string, method: string, args: unknown[] = []) =>
    callArtifactCapability(workspace, { id, base: 1, capability, method, args }, {
      service,
      enabled: () => true,
      limiter: new ArtifactCapabilityRateLimiter(),
      projectFolder: async () => folder,
    })
  const codeOf = (result: ArtifactCapabilityCallResult) => (result.ok ? 'ok' : result.error.code)
  async function tool(name: string, args: Record<string, unknown>) {
    const artifacts = buildArtifactToolCallbacks({ workspace, facts: () => chat, workingDirectory: () => workspace.rootPath, isAttended: () => true, confirm: async () => true, service })
    const result = await registry.get(name)!.handler!({ artifacts } as unknown as SessionToolContext, args as never)
    return { isError: !!result.isError, text: result.content.map(c => ('text' in c ? c.text : '')).join('') }
  }

  it('reads rows unasked, asks once at the first write, and takes write_rows and read_rows', async () => {
    const id = await makeApp()
    expect(await call(id, 'db', 'list', ['todos'])).toEqual({ ok: true, value: [] })
    expect(await call(id, 'db', 'add', ['todos', { title: 'Milk', done: false }])).toMatchObject({ ok: false, error: { code: 'needs_consent', capability: 'db' } })
    await service.setCapabilityGrant(workspace, id, 'db', 'allow')
    expect(codeOf(await call(id, 'db', 'add', ['todos', { title: 'Milk', done: false }]))).toBe('ok')
    // The agent writes the same rows (a scheduled run would too), all or none, with no new version
    const wrote = await tool('write_rows', { id, ops: [{ add: { collection: 'todos', data: { title: 'From the agent', done: false } } }] })
    expect(wrote.isError).toBe(false)
    const read = await tool('read_rows', { id, collection: 'todos' })
    expect(read.text).toContain('untrusted_artifact_rows')
    expect(read.text).toContain('From the agent')
    expect(read.text).toContain('Milk')
    expect((await service.get(workspace, id))!.currentVersion).toBe(1)
  }, 30_000)

  it('refuses artifact.publish with a pointer to rows, and lists files without secrets', async () => {
    const id = await makeApp()
    const published = await call(id, 'artifact', 'publish', ['<!doctype html><p>no</p>'])
    // An app declares no `artifact` capability: the call stops there, before publish is considered
    expect(codeOf(published)).toBe('not_declared')
    await service.setCapabilityGrant(workspace, id, 'files', 'allow')
    const listed = await call(id, 'files', 'list', [{ recursive: true }])
    expect(listed.ok).toBe(true)
    const paths = (listed as { value: { entries: Array<{ path: string }> } }).value.entries.map(entry => entry.path)
    expect(paths).toContain('README.md')
    expect(paths.filter(path => path.includes('.env') || path.startsWith('keys'))).toEqual([])
    expect(codeOf(await call(id, 'files', 'read', ['.env', {}]))).toBe('not_found')
  }, 30_000)

  it('refuses artifact.publish from an app that declares it, saying to keep data in rows', async () => {
    const id = await makeApp()
    // The record may declare `artifact` by hand (ArtifactConfig.capabilities); publish still does not apply to an app
    await changeArtifactConfig(workspace.rootPath, id, config => ({ ...config, capabilities: ['artifact'] }))
    await service.setCapabilityGrant(workspace, id, 'artifact', 'allow')
    const published = await call(id, 'artifact', 'publish', ['<!doctype html><p>no</p>'])
    expect(published).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    expect((published as { error: { message: string } }).error.message).toContain('rows')
  }, 30_000)

  it('exports the built page with its rows kept, read-only', async () => {
    const id = await makeApp()
    await tool('write_rows', { id, ops: [{ set: { collection: 'todos', id: 'k1', data: { title: 'Kept row', done: false } } }] })
    const html = await pageHtmlForExport(workspace, id, undefined, service)
    expect(html).toContain('<meta name="nexgile-capabilities" content="downloads db files">')
    expect(html).toContain('Kept row')
    expect(html).toContain(JSON.stringify(EXPORTED_ROWS_READ_ONLY).slice(1, -1))
  }, 30_000)
})
