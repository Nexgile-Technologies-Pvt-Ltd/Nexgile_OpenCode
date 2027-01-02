/**
 * The servers of a chat at `localhost` for its commands (chat-ports.ts), for real under bubblewrap: the servers and the commands are in sandboxes of their own,
 * as the runner makes them, and nothing is in between but the bridge, the folder and the runner's sockets.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { createPortRouter, listPorts } from '@nexgile/server-core/dev-servers/port-router'
import { detectSandboxBackend, normalizeSandboxSettings, SessionSandbox, type SessionSandboxOptions } from '@nexgile/shared/sandbox'
import { CHATS_PORTS_ENV, chatPortsFolder } from '@nexgile/shared/sandbox/chat-ports'
import { ChatPorts, type ChatPortsOptions, type ChatServer } from '../chat-ports.ts'

const isLinux = process.platform === 'linux'
const backend = isLinux ? await detectSandboxBackend('linux') : { kind: null }

let root: string
let folder: string
let servers: ChatServer[] = []
let ports: ChatPorts
const before = process.env[CHATS_PORTS_ENV]
const ends: Array<() => void | Promise<void>> = []

beforeAll(() => {
  // Not under /tmp: a sandbox has a folder of its own in its place. Elsewhere than on Linux nothing below runs
  root = mkdtempSync(isLinux ? '/var/tmp/nx-chat-ports-' : join(tmpdir(), 'nx-chat-ports-'))
})
beforeEach(() => {
  folder = join(root, 'chats')
  servers = []
  ports = made()
  ports.open()
  process.env[CHATS_PORTS_ENV] = folder
})
afterEach(async () => {
  ports.close()
  for (const end of ends.splice(0).reverse()) await end()
  if (before === undefined) delete process.env[CHATS_PORTS_ENV]
  else process.env[CHATS_PORTS_ENV] = before
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const made = (more: Partial<ChatPortsOptions> = {}) => new ChatPorts({ root: folder, servers: () => servers, everyMs: 50, ...more })
const filesOf = (of: Parameters<typeof chatPortsFolder>[1]): string[] => (existsSync(chatPortsFolder(folder, of)) ? readdirSync(chatPortsFolder(folder, of)).sort() : [])

describe.skipIf(!isLinux)('which ports a chat has', () => {
  let count = 0
  /** A sandbox that says it listens on `own`. */
  const server = async (owner: string, own: number[], more: Partial<ChatServer> = {}): Promise<ChatServer & { own: number[]; listens: Server }> => {
    count += 1
    const place = join(root, `in-${count}`)
    mkdirSync(place)
    const socket = join(place, 'in.sock')
    const said = { owner, terminalId: `t${count}`, socket, startedAt: count, own, ...more }
    const listens = createServer(client => client.on('error', () => undefined).once('data', (line) => {
      const text = line.toString()
      if (text === 'LIST\n') client.end(`PORTS ${said.own.join(' ')}\n`)
      else client.end(said.own.includes(Number(text.trim().split(' ')[1])) ? `OK\n${owner}` : 'ERR\n')
    }))
    await new Promise<void>(resolve => listens.listen(socket, resolve))
    ends.push(() => new Promise<void>(resolve => listens.close(() => resolve())))
    const one = Object.assign(said, { listens })
    servers.push(one)
    return one
  }
  const nameOf = (one: ChatServer) => ({ server: basename(dirname(one.socket)) })

  it('its commands have those of all its servers, a server those of the others, and nobody those of another chat', async () => {
    const [api, web, other] = [await server('one', [4000]), await server('one', [5173, 24678]), await server('two', [4000, 9000])]
    await ports.look()
    expect(filesOf({ chat: 'one' })).toEqual(['24678', '4000', '5173', 'ports.sock'])
    expect(filesOf(nameOf(api))).toEqual(['24678', '5173', 'ports.sock'])
    expect(filesOf(nameOf(web))).toEqual(['4000', 'ports.sock'])
    expect(filesOf({ chat: 'two' })).toEqual(['4000', '9000', 'ports.sock'])
    expect(filesOf(nameOf(other))).toEqual(['ports.sock'])
  })

  it('a terminal of one person alone gives nothing and gets everything', async () => {
    await server('one', [4000])
    const own = await server('one', [5432], { isOwn: true })
    await ports.look()
    expect(filesOf({ chat: 'one' })).toEqual(['4000', 'ports.sock'])
    expect(filesOf(nameOf(own))).toEqual(['4000', 'ports.sock'])
  })

  it('the application of a workstream is for the commands of its chat, not for the chat\'s own servers', async () => {
    ports.close()
    ports = made({ chatOfApp: owner => (owner === 'thread-app-a' ? 'one' : null) })
    const app = await server('thread-app-a', [3000])
    await ports.look()
    expect(filesOf({ chat: 'one' })).toEqual(['3000', 'ports.sock'])
    const api = await server('one', [4000])
    await ports.look()
    expect(filesOf({ chat: 'one' })).toEqual(['3000', '4000', 'ports.sock'])
    expect(filesOf(nameOf(api))).toEqual(['ports.sock'])
    expect(filesOf(nameOf(app))).toEqual(['ports.sock'])
    await server('thread-app-b', [3001])
    await ports.look()
    expect(filesOf({ chat: 'one' })).not.toContain('3001')
  })

  it('follows what opens, closes and ends without being asked, and leaves nothing behind', async () => {
    const api = await server('one', [])
    await ports.look()
    const until = async (want: string[]) => {
      for (let i = 0; i < 100 && filesOf({ chat: 'one' }).join() !== want.join(); i++) await Bun.sleep(10)
      expect(filesOf({ chat: 'one' })).toEqual(want)
    }
    await until(['ports.sock'])
    api.own = [4000]
    await until(['4000', 'ports.sock'])
    api.own = [4001]
    await until(['4001', 'ports.sock'])
    servers = []
    // The folder of the chat stays, since a command that runs has this very one; that of the server goes with its sandbox
    await until([])
    expect(existsSync(chatPortsFolder(folder, { chat: 'one' }))).toBe(true)
    expect(existsSync(chatPortsFolder(folder, nameOf(api)))).toBe(false)
  })

  it('a server that is about to start finds the others; one that never came is forgotten', async () => {
    let now = 0
    ports.close()
    ports = made({ now: () => now })
    await server('one', [4000])
    await ports.starts('one', 'coming')
    expect(filesOf({ server: 'coming' })).toEqual(['4000', 'ports.sock'])
    now = 61_000
    await ports.look()
    expect(existsSync(chatPortsFolder(folder, { server: 'coming' }))).toBe(false)
  })

  it('a look that is asked for during another one sees what came in between', async () => {
    const api = await server('one', [4000])
    const first = ports.look()
    api.own = [4000, 4001]
    await Promise.all([first, ports.look(), ports.look()])
    expect(filesOf({ chat: 'one' })).toEqual(['4000', '4001', 'ports.sock'])
  })

  it('a server that is too busy to answer keeps the ports that it had', async () => {
    const api = await server('one', [4000])
    await ports.look()
    api.listens.removeAllListeners('connection').on('connection', client => { ends.push(() => { client.destroy() }) })
    await ports.look()
    expect(filesOf({ chat: 'one' })).toEqual(['4000', 'ports.sock'])
  })

  it('a server that is gone takes the ports of nobody else, and a closed one writes no more', async () => {
    const dead = await server('one', [7000])
    await server('one', [4000])
    await new Promise<void>(resolve => dead.listens.close(() => resolve()))
    await ports.look()
    expect(filesOf({ chat: 'one' })).toEqual(['4000', 'ports.sock'])
    ports.close()
    await ports.look()
    expect(filesOf({ chat: 'one' })).toEqual([])
  })
})

describe.if(backend.kind === 'bwrap')('the servers of a chat in its commands (bubblewrap)', () => {
  let work: string
  const SERVER = `
const [port, name, next] = process.argv.slice(2)
Bun.serve({ port: Number(port), hostname: process.env.ON ?? '127.0.0.1', async fetch(req) {
  const url = new URL(req.url)
  if (url.pathname === '/big') return new Response('x'.repeat(4_000_000) + 'end')
  if (url.pathname === '/next') return new Response(name + ' asked ' + await fetch('http://localhost:' + next).then(r => r.text(), () => 'nobody'))
  return new Response(name + (req.method === 'POST' ? ' got ' + (await req.text()).length : ''))
} })
console.log('ready')
`
  beforeEach(() => {
    work = join(root, 'workspace')
    mkdirSync(work, { recursive: true })
    writeFileSync(join(work, 'server.ts'), SERVER)
  })

  const sandboxOf = (chat: string, more: Partial<SessionSandboxOptions> = {}) => {
    const sandbox = new SessionSandbox({
      sessionId: chat, workspaceRootPath: root, homeDir: join(root, 'home'), configDir: join(root, 'config'), extraHiddenPaths: () => [folder],
      loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: [] }), ...more,
    })
    ends.push(() => sandbox.dispose())
    return sandbox
  }
  const started: ChildProcess[] = []
  afterEach(() => { for (const child of started.splice(0)) child.kill('SIGKILL') })

  let count = 0
  /** As the terminals start one: announced, with an inbound socket, and listed while it runs. */
  async function serve(chat: string, port: number, name: string, { next = 0, ...more }: Partial<ChatServer> & { next?: number } = {}): Promise<ChatServer & { stop: () => Promise<void>; said: () => string }> {
    count += 1
    const id = `srv${count}`
    await ports.starts(chat, id)
    const { file, args, env, inboundSocket } = await sandboxOf(chat).wrapSpawn(process.execPath, ['server.ts', String(port), name, String(next)], work, { inbound: { id } })
    const child = spawn(file, args, { cwd: work, env: { ...process.env, ...env } })
    started.push(child)
    let text = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => { text += part })
    const one = { owner: chat, terminalId: id, socket: inboundSocket!, startedAt: count, ...more }
    servers.push(one)
    for (let i = 0; i < 400 && !text.includes('ready') && child.exitCode === null; i++) await Bun.sleep(10)
    await ports.look()
    const stop = async () => {
      const gone = new Promise(resolve => child.once('exit', resolve))
      child.kill('SIGKILL')
      await gone
      servers = servers.filter(server => server !== one)
      await ports.look()
    }
    return Object.assign(one, { stop, said: () => text })
  }
  async function run(chat: string, script: string, more: Partial<SessionSandboxOptions> = {}): Promise<string> {
    const { file, args, env } = await sandboxOf(chat, more).wrapSpawn('bash', ['-c', script], work)
    const child = spawn(file, args, { cwd: work, env: { ...process.env, ...env } })
    started.push(child)
    let text = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => { text += part })
    await new Promise(resolve => child.once('close', resolve))
    return text.trim()
  }
  const ask = (port: number, path = '') => `curl -s --noproxy localhost -m 5 http://localhost:${port}/${path} || echo closed`

  it('a command, and the server beside it, reach a server of their chat; another chat has its own on the same port', async () => {
    await serve('one', 4000, 'api of one')
    const web = await serve('one', 5173, 'web of one', { next: 4000 })
    await serve('two', 4000, 'api of two')
    const [one, two, three] = await Promise.all([
      run('one', `${ask(4000)}; echo; ${ask(5173, 'next')}; echo; curl -s --noproxy localhost -d 12345 http://localhost:4000`),
      run('two', `${ask(4000)}; echo; ${ask(5173)}`),
      run('three', ask(4000)),
    ])
    expect(one.split('\n')).toEqual(['api of one', 'web of one asked api of one', 'api of one got 5'])
    expect(two.split('\n')).toEqual(['api of two', 'closed'])
    expect(three).toBe('closed')
    // What a server has of another one is not its own, for the browser and for a preview
    expect(await listPorts(web.socket)).toEqual([5173])
  }, 30_000)

  it('no connection goes in a circle once the server behind a port is gone', async () => {
    const api = await serve('one', 4000, 'api')
    const web = await serve('one', 5173, 'web', { next: 4000 })
    await serve('one', 5174, 'second web', { next: 4000 })
    const router = createPortRouter({ inboundSockets: () => servers })
    expect(await router.attempt(4000)).toMatchObject({ result: 'ok', terminalId: api.terminalId })
    await api.stop()
    expect(await router.attempt(4000)).toMatchObject({ result: 'no_listener' })
    expect(await run('one', `${ask(5173, 'next')}; echo; ${ask(4000)}`)).toBe('web asked nobody\nclosed')
    expect(await listPorts(web.socket)).toEqual([5173])
  }, 30_000)

  it('a command that runs sees a server come and go, and the next one may take the port', async () => {
    const waits = run('one', `until [ "$(${ask(4000)})" = api ]; do sleep 0.05; done; echo came; touch ${work}/seen; while [ "$(${ask(4000)})" = api ]; do sleep 0.05; done; echo went`)
    const api = await serve('one', 4000, 'api')
    for (let i = 0; i < 400 && !existsSync(join(work, 'seen')); i++) await Bun.sleep(10)
    await api.stop()
    expect(await waits).toBe('came\nwent')
    expect(await run('one', `${process.execPath} server.ts 4000 mine & sleep 1; ${ask(4000)}; kill %1`)).toContain('mine')
  }, 30_000)

  it('a server starts again on its own port, and a port of another one is taken, as on one computer', async () => {
    const api = await serve('one', 4000, 'api')
    await api.stop()
    const again = await serve('one', 4000, 'api again')
    expect(await run('one', ask(4000))).toBe('api again')
    const clash = await serve('one', 4000, 'second')
    expect(clash.said()).toMatch(/EADDRINUSE|in use/i)
    expect(again.said()).not.toMatch(/in use/i)
  }, 30_000)

  it('a long answer comes whole, and many come at once', async () => {
    await serve('one', 4000, 'api')
    const out = await run('one', [
      `curl -s --noproxy localhost --limit-rate 8M http://localhost:4000/big | tail -c 6; echo`,
      `curl -s --noproxy localhost http://localhost:4000/big | wc -c`,
      `seq 150 | xargs -P 150 -I{} curl -s --noproxy localhost -m 20 http://localhost:4000/{} | grep -o api | wc -l`,
    ].join('\n'))
    expect(out.split('\n').map(line => line.trim())).toEqual(['xxxend', '4000003', '150'])
  }, 40_000)

  it('a command changes nothing there and sees no other chat; one that is kept apart, or without a network, has none', async () => {
    await serve('one', 4000, 'api')
    await serve('two', 4100, 'of two')
    const mine = chatPortsFolder(folder, { chat: 'one' })
    const look = [
      `rm -f ${mine}/* 2>/dev/null; touch ${mine}/9 2>/dev/null; ls ${mine} | tr '\\n' ' '; echo`,
      `ls ${folder} | wc -l`,
      'env | grep -c CHATS\\\\?_PORTS',
      ask(4000),
    ].join('\n')
    expect((await run('one', look)).split('\n').map(line => line.trim())).toEqual(['4000 ports.sock', '1', '0', 'api'])
    expect(await run('one', ask(4000), { workspaceRootPath: undefined })).toBe('closed')
    expect(await run('one', ask(4000), { portsOf: () => null })).toBe('closed')
    expect(await run('one', ask(4000), { loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'blocked' }) })).toBe('closed')
  }, 30_000)
})
