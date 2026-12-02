import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { APP_PAGE_ERROR_MESSAGE_TYPE, type ArtifactPageOptions, type ArtifactPageResult } from '@nexgile/shared/artifacts/page-types'
import { artifactPaths } from '@nexgile/shared/artifacts/store'
import type { ArtifactAskToChangeResult } from '@nexgile/shared/artifacts/selection'
import type { RpcServer, HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import { builtKitReader } from '../../../../shared/src/artifacts/__tests__/kit-source'
import type { HandlerDeps } from '../handler-deps'
import { registerArtifactsHandlers } from './artifacts'
import { getArtifactService, type ArtifactWriter } from '../../artifacts/service'
import { APP_ERROR_MESSAGE_TYPE, setAppBuildKit, stopAppBuildWorker } from '../../artifacts/app-build'
import { clearSelectionGuards, selectionGuardFor } from '../../artifacts/selection-guards'
import { configureThreadsService, getThreadsService, resetThreadsServiceForTests, type ThreadsServiceHost } from '../../threads/service'

// ART-68 (#310): the viewer reads an app's built page through artifacts:getPage, and an app that
// stops with an error is sent to whoever may change it with Ask to fix (ART-49's path, the error as
// the selection, nothing held).

const WORKSPACE_ID = 'ws-art68-test'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let root: string

const APP = "import { useState } from 'react'\nexport default function App() {\n  const [n, setN] = useState(0)\n  return <button onClick={() => setN(n + 1)}>Clicked {n} times</button>\n}\n"
const TASKS_APP = "import { useRows } from '@nexgile/artifact'\nexport default function App() {\n  const { rows } = useRows<{ title: string }>('tasks')\n  return <ul>{rows.map(row => <li key={row.id}>{row.data.title}</li>)}</ul>\n}\n"

interface Sent { sessionId: string; text: string; options: Record<string, unknown> | undefined }

function harness(sessions: Set<string>) {
  const sent: Sent[] = []
  const manager = {
    getSession: async (id: string) => (sessions.has(id) ? { id } : null),
    createSession: async () => ({ id: 'new-1' }),
    sendMessage: async (sessionId: string, text: string, _a: unknown, _s: unknown, options?: Record<string, unknown>) => {
      sent.push({ sessionId, text, options })
    },
    getArtifactSessionFacts: () => null,
    notifyConfigFileChange: () => {},
    enqueuePageThumbnail: () => {},
  } as unknown as HandlerDeps['sessionManager']
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer = {
    handle(channel, handler) { handlers.set(channel, handler) },
    push() {},
    async invokeClient() { return undefined },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
  const noop = () => {}
  registerArtifactsHandlers(server, {
    sessionManager: manager,
    oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
    platform: {
      appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true,
      logger: { info: noop, warn: noop, error: noop, debug: noop },
      imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') },
    },
  } as HandlerDeps)
  const ctx: RequestContext = { clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: 1 }
  const page = (id: string, n?: number, options?: ArtifactPageOptions) => handlers.get(RPC_CHANNELS.artifacts.GET_PAGE)!(ctx, WORKSPACE_ID, id, n, options) as Promise<ArtifactPageResult>
  const ask = (request: unknown) => handlers.get(RPC_CHANNELS.artifacts.ASK_TO_CHANGE)!(ctx, WORKSPACE_ID, request) as Promise<ArtifactAskToChangeResult>
  return { page, ask, sent }
}

async function create(type: 'app' | 'html' | 'doc', content: string, writer: ArtifactWriter = { kind: 'user' }): Promise<string> {
  const written = await getArtifactService().create({ id: WORKSPACE_ID, rootPath: root }, { type, name: 'Click counter', description: 'Counts clicks.', icon: 'app', content }, writer)
  return written.config.id
}

const boom = { kind: 'error', message: 'Cannot read properties of undefined (reading \'map\')' }

describe('app pages in the viewer (ART-68)', () => {
  beforeAll(() => {
    savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
    setAppBuildKit(builtKitReader())
  })
  afterAll(async () => {
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
    setAppBuildKit(null)
    await stopAppBuildWorker()
  })
  beforeEach(() => {
    clearSelectionGuards()
    resetThreadsServiceForTests()
    root = mkdtempSync(join(tmpdir(), 'art68-ws-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({
      workspaces: [{ id: WORKSPACE_ID, name: 'ART-68 test', slug: 'art68', rootPath: root, createdAt: 1 }],
      activeWorkspaceId: WORKSPACE_ID,
    }))
  })
  afterEach(() => {
    clearSelectionGuards()
    resetThreadsServiceForTests()
    rmSync(root, { recursive: true, force: true })
  })

  it('the viewer and the page agree on the error message type', () => {
    expect(APP_PAGE_ERROR_MESSAGE_TYPE).toBe(APP_ERROR_MESSAGE_TYPE)
  })

  it("gives an app's built page, an html version's content, and refuses other types", async () => {
    const { page } = harness(new Set())
    const app = await create('app', APP)
    const built = await page(app)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.n).toBe(1)
    expect(built.html).toContain('<div id="root"></div>')
    expect(built.html).toBe(readFileSync(artifactPaths(root, app).builtPage(1), 'utf-8'))
    expect(built.html).not.toContain('useState(0)')

    const html = await create('html', '<!doctype html><p>Hello</p>')
    expect(await page(html, 1)).toEqual({ ok: true, n: 1, html: '<!doctype html><p>Hello</p>' })

    const doc = await create('doc', '# Notes\n')
    expect(await page(doc)).toEqual({ ok: false, n: 1, problem: 'not_a_page', error: 'A doc artifact is not a page.' })
  })

  it("#550: Compare's page holds the rows the app keeps now, read-only; the viewer's page stays as built", async () => {
    const { page } = harness(new Set())
    const app = await create('app', TASKS_APP)
    await getArtifactService().update({ id: WORKSPACE_ID, rootPath: root }, app, { base: 1, content: TASKS_APP.replace('<ul>', '<ul className="list">') }, { kind: 'user' })
    await getArtifactService().writeRows({ id: WORKSPACE_ID, rootPath: root }, app, [
      { op: 'set', collection: 'tasks', id: 't1', data: { title: 'Water plants' } },
      { op: 'set', collection: 'tasks', id: 't2', data: { title: 'Call mum </script>' } },
    ], 'user')

    const live = await page(app, 1)
    expect(live.ok && live.keptRows).toBe(undefined)
    expect(live.ok && live.html).not.toContain('Water plants')
    for (const n of [1, 2]) {
      const kept = await page(app, n, { rows: 'kept' })
      expect(kept.ok).toBe(true)
      if (!kept.ok) continue
      expect(kept.n).toBe(n)
      expect(kept.keptRows).toBe(2)
      expect(kept.html).toContain('data-nexgile-capabilities="shim"')
      expect(kept.html).toContain('Water plants')
      // The rows are data inside the script: a row's own closing tag cannot end it
      expect(kept.html).not.toContain('Call mum </script>')
      expect(kept.html).toContain('This version is shown to compare')
    }

    // An app that keeps no rows: its page as built, nothing held
    const counter = await create('app', APP)
    const plain = await page(counter, 1, { rows: 'kept' })
    expect(plain.ok && plain.keptRows).toBe(0)
    expect(plain.ok && plain.html).toBe(readFileSync(artifactPaths(root, counter).builtPage(1), 'utf-8'))
  })

  it('builds a missing page again, and says so when it cannot', async () => {
    const { page } = harness(new Set())
    const app = await create('app', APP)
    const file = artifactPaths(root, app).builtPage(1)
    rmSync(file)
    const again = await page(app, 1)
    expect(again.ok).toBe(true)
    expect(existsSync(file)).toBe(true)

    // A kit that cannot build it any more: no page, and why
    rmSync(file)
    setAppBuildKit(async () => undefined)
    try {
      const none = await page(app, 1)
      expect(none.ok).toBe(false)
      if (!none.ok) {
        expect(none.problem).toBe('not_built')
        expect(none.error).toContain('has not been built')
      }
    } finally {
      setAppBuildKit(builtKitReader())
    }
  })

  it('sends Ask to fix to the chat that owns the app, with the error as data and no part held', async () => {
    const app = await create('app', APP, { kind: 'agent', facts: { sessionId: 'chat-1' } })
    const { ask, sent } = harness(new Set(['chat-1']))
    const result = await ask({ id: app, version: 1, selection: boom, instruction: 'Please fix this error.' })
    expect(result).toEqual({ sentTo: { kind: 'chat', sessionId: 'chat-1' }, where: 'the app, which stopped with an error' })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toBe(`> ${boom.message}\n\n"Click counter" stopped with this error: Please fix this error.`)
    const note = String(sent[0]!.options!.turnNote)
    expect(note).toContain(`<app_error id="${app}" version="1" type="app">\n${boom.message}\n</app_error>`)
    expect(note).toContain('update_artifact (base 1)')
    expect(selectionGuardFor('chat-1', root, app)?.guard).toEqual({ kind: 'whole' })
  })

  it('refuses Ask to fix on a type that reports no error', async () => {
    const html = await create('html', '<!doctype html><p>Hello</p>', { kind: 'agent', facts: { sessionId: 'chat-1' } })
    const { ask, sent } = harness(new Set(['chat-1']))
    await expect(ask({ id: html, version: 1, selection: boom, instruction: 'Fix it' })).rejects.toThrow(/Ask to fix applies to an app's error/)
    expect(sent).toHaveLength(0)
  })

  it("posts a project chat's app error to its coordinator with the fix rule, not the part rule", async () => {
    const app = await create('app', APP, { kind: 'agent', facts: { sessionId: 'coord-session', coordinatorOf: 'p1' } })
    configureThreadsService(() => ({}) as ThreadsServiceHost)
    const threads = getThreadsService()
    threads.refuseElsewhere = () => {}
    const posted: string[] = []
    Object.defineProperty(threads, 'coordinator', { value: { postMessage: (_ws: string, _p: string, text: string) => { posted.push(text); return {} } } })
    const { ask } = harness(new Set())
    expect((await ask({ id: app, version: 1, selection: boom, instruction: 'Please fix this error.' })).sentTo).toEqual({ kind: 'coordinator', projectId: 'p1' })
    expect(posted[0]).toContain('stopped in the viewer with this error')
    expect(posted[0]).toContain(boom.message)
    expect(posted[0]).toContain('update_artifact (base 1)')
    expect(posted[0]).not.toContain('Change only that part')
  })
})
