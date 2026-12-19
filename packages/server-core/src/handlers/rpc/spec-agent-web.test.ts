/**
 * AGT-8: the `specs:agentWebOpen` handler with a fake reader. The request is checked before the reader is asked, a
 * page that blocks the browser becomes `blocked` with nothing of it kept, the answer is cut to the limits, and a reader
 * that throws or is missing answers `failed`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { SPEC_AGENT_WEB_TEXT_MAX, type SpecAgentWebOpenRequest, type SpecAgentWebPage } from '@nexgile/shared/specs/agent-web'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { HANDLED_CHANNELS, registerSpecAgentWebHandlers, type SpecAgentWebReader } from './spec-agent-web'

const WORKSPACE_ID = 'ws-agt8-test'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let tmp: string

function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer = {
    handle(channel, handler) { handlers.set(channel, handler) },
    push() {},
    async invokeClient() { return undefined },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
  const ctx: RequestContext = { clientId: 'platform-specs-agent', workspaceId: null, webContentsId: null }
  const open = (workspaceId: unknown, request: unknown) => handlers.get(RPC_CHANNELS.specs.AGENT_WEB_OPEN)!(ctx, workspaceId, request) as Promise<SpecAgentWebPage>
  return { server, handlers, open }
}

const page = (over: Partial<SpecAgentWebPage> = {}): SpecAgentWebPage => ({
  outcome: 'ok',
  url: 'https://example.com/a',
  status: 200,
  title: 'A page',
  text: 'Some text',
  truncated: false,
  links: [{ url: 'https://example.com/b', text: 'B', context: 'B' }],
  reason: null,
  ...over,
})

function reader(answer: (request: SpecAgentWebOpenRequest) => SpecAgentWebPage | Promise<SpecAgentWebPage>) {
  const asked: SpecAgentWebOpenRequest[] = []
  const r: SpecAgentWebReader = {
    async open(request) {
      asked.push(request)
      return answer(request)
    },
  }
  return { reader: r, asked }
}

async function refusal(promise: Promise<unknown>): Promise<{ message: string; reason: unknown }> {
  try {
    await promise
  } catch (error) {
    return { message: (error as Error).message, reason: (error as { data?: { reason?: unknown } }).data?.reason }
  }
  throw new Error('expected a refusal')
}

beforeAll(() => {
  savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  tmp = mkdtempSync(join(tmpdir(), 'agt8-web-'))
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(configFile, JSON.stringify({
    workspaces: [{ id: WORKSPACE_ID, name: 'AGT-8 test', slug: 'agt8', rootPath: tmp, createdAt: 1 }],
    activeWorkspaceId: WORKSPACE_ID,
  }))
})
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
  rmSync(tmp, { recursive: true, force: true })
})

describe('specs:agentWebOpen', () => {
  it('registers its one channel; refuses an unknown workspace and a bad request before the reader is asked', async () => {
    const { server, handlers, open } = fakeServer()
    const r = reader(() => page())
    registerSpecAgentWebHandlers(server, r.reader)
    expect([...handlers.keys()]).toEqual([...HANDLED_CHANNELS])
    expect(await refusal(open('nope', { url: 'https://example.com/', kind: 'page' }))).toEqual({ message: 'unknown_workspace: Workspace not found.', reason: 'unknown_workspace' })
    for (const bad of [{ url: 'file:///etc/passwd', kind: 'page' }, { url: 'https://user:SECRET@example.com/', kind: 'page' }, { url: 'https://example.com/', kind: 'video' }, { url: 'https://example.com/', kind: 'page', headers: {} }, 'https://example.com/']) {
      const refused = await refusal(open(WORKSPACE_ID, bad))
      expect(refused.reason).toBe('invalid_argument')
      expect(refused.message).not.toContain('SECRET')
    }
    expect(r.asked).toEqual([])
  })

  it('answers the page as read, its address without the fragment, cut to the limits', async () => {
    const { server, open } = fakeServer()
    const r = reader(() => page({ text: 'x'.repeat(SPEC_AGENT_WEB_TEXT_MAX + 50) }))
    registerSpecAgentWebHandlers(server, r.reader)
    const answer = await open(WORKSPACE_ID, { url: 'https://example.com/a#part', kind: 'page' })
    expect(r.asked).toEqual([{ url: 'https://example.com/a', kind: 'page' }])
    expect(answer.outcome).toBe('ok')
    expect(answer.truncated).toBe(true)
    expect(answer.text.length).toBe(SPEC_AGENT_WEB_TEXT_MAX)
    expect(answer.links).toEqual([{ url: 'https://example.com/b', text: 'B', context: 'B' }])
  })

  it('a results page with a captcha, or an error, is blocked, and nothing of it is answered', async () => {
    const { server, open } = fakeServer()
    let next = page({ title: 'DuckDuckGo', text: 'Unfortunately, bots use DuckDuckGo too. Please complete the following challenge.' })
    registerSpecAgentWebHandlers(server, reader(() => next).reader)
    const search = { url: 'https://html.duckduckgo.com/html/?q=gdpr', kind: 'search' }
    expect(await open(WORKSPACE_ID, search)).toEqual({ outcome: 'blocked', url: 'https://example.com/a', status: 200, title: '', text: '', truncated: false, links: [], reason: 'challenge' })
    next = page({ status: 502 })
    expect((await open(WORKSPACE_ID, search)).reason).toBe('status_502')
    next = page({ status: 404 })
    expect((await open(WORKSPACE_ID, search)).outcome).toBe('blocked')
    // a page the agent chose that is missing is no block
    expect((await open(WORKSPACE_ID, { url: 'https://example.com/gone', kind: 'page' })).outcome).toBe('ok')
    next = page({ status: 429 })
    expect((await open(WORKSPACE_ID, { url: 'https://example.com/busy', kind: 'page' })).reason).toBe('status_429')
  })

  it('a refusal of the address rules is answered as it came, with nothing of a page', async () => {
    const { server, open } = fakeServer()
    registerSpecAgentWebHandlers(server, reader((req) => ({ ...page(), outcome: 'refused', url: req.url, reason: 'metadata', text: 'leftover' })).reader)
    expect(await open(WORKSPACE_ID, { url: 'http://169.254.169.254/latest/meta-data/', kind: 'page' })).toEqual({ outcome: 'refused', url: 'http://169.254.169.254/latest/meta-data/', status: 200, title: '', text: '', truncated: false, links: [], reason: 'metadata' })
  })

  it('without a reader, or when the reader throws, the page failed', async () => {
    const none = fakeServer()
    registerSpecAgentWebHandlers(none.server, null)
    expect(await none.open(WORKSPACE_ID, { url: 'https://example.com/', kind: 'page' })).toMatchObject({ outcome: 'failed', reason: 'no_browser' })
    const throwing = fakeServer()
    registerSpecAgentWebHandlers(throwing.server, reader(() => { throw new Error('Chromium went away') }).reader)
    expect(await throwing.open(WORKSPACE_ID, { url: 'https://example.com/', kind: 'page' })).toMatchObject({ outcome: 'failed', reason: 'network', text: '' })
  })
})
