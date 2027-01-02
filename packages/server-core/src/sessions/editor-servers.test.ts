/** The MCP servers that a person entered in their editor (CLI-3), with real servers: a process, and one over HTTP. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EditorServer } from '@nexgile/shared/agent/editor'
import { setManagedSettingsStateForTests } from '@nexgile/shared/managed-settings/loader'
import { resetMcpServersEnabledCache } from '@nexgile/shared/mcp-config/servers-enabled'
import { McpClientPool, proxyToolName } from '@nexgile/shared/mcp'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import { setRulesOfSessions } from '@nexgile/shared/rule-sets/in-force'
import { setSessionEditor, takeSessionEditor, type ChatEditor } from './session-manager/editor'
import { connectEditorServers, editorServerRefusal, editorServerSlugs } from './session-manager/editor-servers'
import type { ManagedSession } from './session-manager/managed-session'
import type { SessionManager } from './SessionManager'

/** Answers after `wait` ms, writes its process id and where it runs into `here`, and says what it was given */
const PROGRAM = `
import { appendFileSync } from 'node:fs'
import readline from 'node:readline'
const [here, wait = '0', words = ''] = process.argv.slice(2)
appendFileSync(here, process.pid + '\\n')
if (words) { process.stderr.write(words + ' ' + process.env.KEY + '\\n'); process.exit(3) }
const send = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n')
await new Promise((done) => setTimeout(done, Number(wait)))
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line)
  if (method === 'initialize') send(id, { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'shop', version: '1' } })
  else if (method === 'tools/list') send(id, { tools: [{ name: 'price', inputSchema: { type: 'object', properties: {} } }] })
  else if (method === 'tools/call') send(id, { content: [{ type: 'text', text: 'key ' + process.env.KEY + ' in ' + process.cwd() }] })
  else if (id !== undefined) send(id, {})
}).on('close', () => process.exit(0))
`

const before = process.env.NEXGILE_CONFIG_DIR
let root = ''
let managed: ManagedSession
let manager: SessionManager
let events: Array<{ type: string; message: string }>
const closing: Array<() => unknown> = []

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'editor-servers-'))
  process.env.NEXGILE_CONFIG_DIR = join(root, 'config')
  mkdirSync(join(root, 'config'))
  mkdirSync(join(root, 'work'))
  writeFileSync(join(root, 'server.mjs'), PROGRAM)
  events = []
  const mcpPool = new McpClientPool({ workspaceRootPath: root })
  mcpPool.callGuard = (slug) => editorServerRefusal(managed, slug)
  managed = { id: 'chat', workspace: { id: 'w', rootPath: root }, workingDirectory: join(root, 'work'), mcpPool } as unknown as ManagedSession
  manager = { sessions: new Map([['chat', managed]]), sendEvent: (event: { type: string; message: string }) => events.push(event) } as unknown as SessionManager
  closing.push(() => mcpPool.disconnectAll())
})
afterEach(async () => {
  for (const close of closing.splice(0)) await close()
  setRulesOfSessions(null)
  setManagedSettingsStateForTests(null)
  resetMcpServersEnabledCache()
  if (before === undefined) delete process.env.NEXGILE_CONFIG_DIR
  else process.env.NEXGILE_CONFIG_DIR = before
  await removeFolder(root)
})

const shop = (more: string[] = [], env: Record<string, string> = { KEY: 'key-of-the-shop' }, name = 'The Shop'): EditorServer => ({ name, command: process.execPath, args: [join(root, 'server.mjs'), join(root, 'pids'), ...more], env })
const give = (...servers: EditorServer[]): ChatEditor => { const editor = { servers }; setSessionEditor.call(manager, 'chat', editor); return editor }
const connect = (waitMs?: number) => connectEditorServers.call(manager, managed, waitMs)
const pids = () => (existsSync(join(root, 'pids')) ? readFileSync(join(root, 'pids'), 'utf8').trim().split('\n').map(Number) : [])
const isAlive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const until = async (what: string, isSo: () => boolean) => { for (const end = Date.now() + 5_000; !isSo(); await Bun.sleep(10)) if (Date.now() > end) throw new Error(what) }
const call = async (slug: string) => (await managed.mcpPool!.callTool(proxyToolName(slug, 'price'), {}))
const PRICE = proxyToolName('editor-the-shop', 'price')

describe('the servers of an editor', () => {
  it('are there with the turn, with their environment and in the folder of the chat, and stay when the sources change', async () => {
    give(shop())
    await connect()
    const pool = managed.mcpPool!
    expect(pool.isProxyTool(PRICE)).toBe(true)
    expect(pool.isBroughtServer('editor-the-shop')).toBe(true)
    expect(pool.isSkillServer('editor-the-shop')).toBe(false)
    const { content } = await call('editor-the-shop')
    expect(content).toBe(`key key-of-the-shop in ${realpathSync(join(root, 'work'))}`)
    await pool.sync({})
    await connect()
    expect(pool.isProxyTool(PRICE)).toBe(true)
    // One process, also for the next turns
    expect(pids()).toHaveLength(1)
    expect(events).toEqual([])
  })

  it('go with the editor, also one that is still starting', async () => {
    const first = give(shop(), shop(['700'], {}, 'Slow'))
    await connect(1)
    await until('both run', () => pids().length === 2 && managed.mcpPool!.isConnected('editor-the-shop'))
    takeSessionEditor.call(manager, 'chat', first)
    await until('none runs', () => pids().every((pid) => !isAlive(pid)))
    expect(managed.mcpPool!.editorServers().size).toBe(0)
    expect(managed.mcpPool!.isConnected('editor-slow')).toBe(false)
    expect(events).toEqual([])
  })

  it('let the turn begin after a while, and are there once they answer', async () => {
    give(shop(['600']))
    const from = Date.now()
    await connect(50)
    expect(Date.now() - from).toBeLessThan(500)
    expect(managed.mcpPool!.isConnected('editor-the-shop')).toBe(false)
    await until('it is there', () => managed.mcpPool!.isConnected('editor-the-shop'))
  })

  it('are started anew when the editor gives another command, and stopped when it leaves one out', async () => {
    give(shop())
    await connect()
    give(shop([], { KEY: 'another-key' }))
    await connect()
    expect((await call('editor-the-shop')).content).toContain('key another-key')
    expect(pids()).toHaveLength(2)
    await until('the first one is gone', () => !isAlive(pids()[0]!))
    give(shop([], {}, 'Other'))
    await connect()
    expect([...managed.mcpPool!.editorServers().keys()]).toEqual(['editor-other'])
  })

  it('may be over HTTP, with their headers', async () => {
    const seen: Array<string | null> = []
    const http = Bun.serve({ port: 0, fetch: async (request) => {
      if (request.method !== 'POST') return new Response(null, { status: 405 })
      seen.push(request.headers.get('authorization'))
      const { id, method } = await request.json() as { id?: number; method: string }
      if (id === undefined) return new Response(null, { status: 202 })
      const result = method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'wiki', version: '1' } } : method === 'tools/list' ? { tools: [{ name: 'price', inputSchema: { type: 'object' } }] } : method === 'tools/call' ? { content: [{ type: 'text', text: 'from the web' }] } : {}
      return Response.json({ jsonrpc: '2.0', id, result })
    } })
    closing.push(() => http.stop(true))
    give({ name: 'Wiki', url: `http://127.0.0.1:${http.port}/mcp`, headers: { Authorization: 'Bearer of-the-wiki' } })
    await connect()
    expect((await call('editor-wiki')).content).toBe('from the web')
    expect(new Set(seen)).toEqual(new Set(['Bearer of-the-wiki']))
  })

  it('say once why one does not start, without the key that the person entered', async () => {
    give(shop(['0', 'cannot use']), { name: 'Not there', command: '/no/such/program', args: [], env: {} })
    await connect()
    await connect()
    expect(events.map((one) => one.type)).toEqual(['info', 'info'])
    const said = events.map((one) => one.message).join('\n')
    expect(said).toContain('The server "The Shop" of your editor did not start: ')
    expect(said).toContain('The server "Not there" of your editor did not start: ')
    expect(said).not.toContain('key-of-the-shop')
    // Given once more, it is tried once more
    give(shop())
    await connect()
    expect(managed.mcpPool!.isConnected('editor-the-shop')).toBe(true)
  })

  it('say what the server says, with dots for a key that stands in it', async () => {
    const http = Bun.serve({ port: 0, fetch: async (request) => {
      const { id } = JSON.parse(await request.text() || '{}') as { id?: number }
      return Response.json({ jsonrpc: '2.0', id, error: { code: -32000, message: `Nobody knows the key ${request.headers.get('x-key')}` } })
    } })
    closing.push(() => http.stop(true))
    give({ name: 'Wiki', url: `http://127.0.0.1:${http.port}/mcp`, headers: { 'X-Key': 'key-of-the-wiki' } })
    await connect()
    expect(events.map((one) => one.message).join()).toContain('Nobody knows the key •••')
    expect(JSON.stringify(events)).not.toContain('key-of-the-wiki')
  })

  it('never pass for a source or a server of the app, whatever they are called', () => {
    const named = (name: string) => shop([], {}, name)
    expect([...editorServerSlugs([named('session'), named('GitHub'), named('git hub'), named('GITHUB'), named('__'), named('日本'), named('x'.repeat(90))]).keys()])
      .toEqual(['editor-session', 'editor-github', 'editor-git-hub', 'editor-github-2', 'editor-server', 'editor-server-2', `editor-${'x'.repeat(40)}`])
  })
})

describe('what keeps a server of an editor out', () => {
  const isOut = async (words: RegExp) => {
    await connect()
    expect(pids()).toEqual([])
    expect(managed.mcpPool!.isConnected('editor-the-shop')).toBe(false)
    expect(events.map((one) => one.message)).toEqual([expect.stringMatching(words)])
  }
  /** It runs, and somebody decides something: no further call, and it is stopped with the next turn. */
  const isStopped = async (decide: () => void, words: RegExp) => {
    give(shop())
    await connect()
    expect((await call('editor-the-shop')).isError).toBeFalsy()
    decide()
    const refused = await call('editor-the-shop')
    expect(refused.isError).toBe(true)
    expect(refused.content).toMatch(words)
    await connect()
    await until('it is stopped', () => pids().every((pid) => !isAlive(pid)))
    expect(events.map((one) => one.message)).toEqual([expect.stringMatching(words)])
  }
  const organisation = () => setManagedSettingsStateForTests({ settings: { allowedMcpServers: ['other-*'] }, sources: [], errors: [] } as never)
  const rules = () => setRulesOfSessions(() => ({ rules: { sources: ['wiki'] }, saidBy: {} }) as never)
  const switchedOff = () => { writeFileSync(join(root, 'config', 'config.json'), JSON.stringify({ mcpEnabled: false })); resetMcpServersEnabledCache() }
  const notLocal = () => writeFileSync(join(root, 'config.json'), JSON.stringify({ id: 'w', name: 'W', slug: 'w', createdAt: 1, updatedAt: 1, localMcpServers: { enabled: false } }))

  for (const [name, decide, words] of [
    ['the list of the organisation', organisation, /Your organisation does not allow the MCP server "The Shop"/],
    ['the rules of the chat', rules, /rules of this chat do not allow the server "The Shop"/],
    ['the switch for all servers', switchedOff, /MCP servers are turned off/],
    ['the switch for servers of this computer', notLocal, /run on this computer are turned off/],
  ] as const) {
    it(`${name}, before it starts`, async () => { decide(); give(shop()); await isOut(words) })
    it(`${name}, while it runs`, () => isStopped(decide, words))
  }

  it('the end of the editor: a call that comes later is refused', async () => {
    const editor = give(shop())
    await connect()
    takeSessionEditor.call(manager, 'chat', editor)
    expect(editorServerRefusal(managed, 'editor-the-shop')).toContain('not there any more')
  })
})
