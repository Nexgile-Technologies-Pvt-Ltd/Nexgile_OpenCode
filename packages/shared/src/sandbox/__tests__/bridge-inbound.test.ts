/**
 * The network bridge's inbound socket (RUN-17 step 1): the bridge script run with Bun (and Node.js where it is
 * installed, as Electron runs it on the desktop), a fake inner server and a Unix socket.
 *
 * Outside a sandbox the bridge shares this process's network, which is all the protocol needs: `PORT <n>\n`
 * answered `OK\n` and piped, or `ERR\n`; every other first line, a line over 32 bytes and a second of silence
 * closed without a connection to the inner server; 64 connections at most; a piped connection closed when idle;
 * the variable kept out of the command's environment. On Linux with bubblewrap the last part runs a server in a
 * real `limited` sandbox (`SessionSandbox.wrapSpawn` with `inbound`) and reaches it from outside.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BRIDGE_SCRIPT_SOURCE } from '../bridge-script.ts'
import { detectSandboxBackend, SANDBOX_INBOUND_DIR, SANDBOX_INBOUND_ENV } from '../backends.ts'
import { SessionSandbox } from '../session-sandbox.ts'
import { SANDBOX_CHAT_PORTS_ENV } from '../chat-ports.ts'
import { normalizeSandboxSettings } from '../settings.ts'

const work = mkdtempSync(join(tmpdir(), 'nx-inbound-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

/** Node.js 18 or later, when installed: the desktop runs the bridge under Electron's Node.js. */
function nodeRuntime(): string | null {
  const probe = spawnSync('node', ['--version'], { encoding: 'utf8' })
  const major = Number(/^v(\d+)/.exec(probe.stdout ?? '')?.[1] ?? 0)
  return probe.status === 0 && major >= 18 ? 'node' : null
}
const runtimes: Array<[string, string]> = [['Bun', process.execPath]]
const node = nodeRuntime()
if (node) runtimes.push(['Node.js', node])
else console.log('[bridge-inbound] Node.js 18+ is not installed here: the bridge is tested under Bun only')

let counter = 0
const children = new Set<ChildProcess>()
afterEach(() => {
  for (const child of children) child.kill('SIGKILL')
  children.clear()
})

interface Bridge {
  child: ChildProcess
  inbound: string
  /** The egress socket the bridge's proxy port forwards to (nothing listens there unless a test makes it). */
  egress: string
  output: () => string
  exited: Promise<number | null>
}

async function waitFor(check: () => boolean, ms = 5000, what = 'the condition'): Promise<void> {
  const until = Date.now() + ms
  while (!check()) {
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`)
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

/** Starts the bridge with `command` as its command, the inbound socket in a new folder (unless `inbound` is given). */
async function startBridge(runtime: string, command: string[], options: { source?: string; inbound?: string; waitForSocket?: boolean; proxyPort?: number; chatPorts?: string } = {}): Promise<Bridge> {
  counter += 1
  const dir = join(work, `b${counter}`)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const script = join(dir, 'bridge.cjs')
  writeFileSync(script, options.source ?? BRIDGE_SCRIPT_SOURCE)
  const inbound = options.inbound ?? join(dir, 'in.sock')
  // The egress socket is used only where a test connects to the bridge's proxy port (0: any free one)
  const child = spawn(runtime, [script, join(dir, 'egress.sock'), String(options.proxyPort ?? 0), ...command], {
    env: { ...process.env, [SANDBOX_INBOUND_ENV]: inbound, ...(options.chatPorts ? { [SANDBOX_CHAT_PORTS_ENV]: options.chatPorts } : {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  children.add(child)
  let output = ''
  child.stdout!.on('data', (d: Buffer) => { output += d.toString() })
  child.stderr!.on('data', (d: Buffer) => { output += d.toString() })
  const exited = new Promise<number | null>(resolve => child.on('exit', code => resolve(code)))
  if (options.waitForSocket !== false) await waitFor(() => existsSync(inbound) && statSync(inbound).isSocket(), 10_000, 'the inbound socket')
  return { child, inbound, egress: join(dir, 'egress.sock'), output: () => output, exited }
}

/** An inner server that answers `echo:<data>` and counts the connections it accepted. */
async function innerServer(host = '127.0.0.1'): Promise<{ port: number; accepted: () => number; close: () => void } | null> {
  let accepted = 0
  const sockets = new Set<net.Socket>()
  const server = net.createServer((socket) => {
    accepted += 1
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => socket.destroy())
    socket.on('data', d => socket.write(`echo:${d.toString()}`))
  })
  const ok = await new Promise<boolean>((resolve) => {
    server.once('error', () => resolve(false))
    server.listen(0, host, () => resolve(true))
  })
  if (!ok) return null
  return {
    port: (server.address() as net.AddressInfo).port,
    accepted: () => accepted,
    close: () => {
      for (const socket of sockets) socket.destroy()
      server.close()
    },
  }
}

interface Talk { data: string; closed: boolean; ms: number }

/** Sends `send` (each string after `gapMs`), and collects what comes back until the bridge closes or `waitMs` pass. */
function talk(path: string, send: string[], options: { waitMs?: number; gapMs?: number } = {}): Promise<Talk> {
  return new Promise((resolve) => {
    const started = Date.now()
    const socket = net.connect(path)
    let data = ''
    let done = false
    const finish = (closed: boolean) => {
      if (done) return
      done = true
      socket.destroy()
      resolve({ data, closed, ms: Date.now() - started })
    }
    socket.on('data', d => { data += d.toString('latin1') })
    socket.on('close', () => finish(true))
    socket.on('error', () => finish(true))
    socket.on('connect', () => {
      send.forEach((chunk, i) => setTimeout(() => { if (!done) socket.write(chunk) }, i * (options.gapMs ?? 0)))
    })
    setTimeout(() => finish(false), options.waitMs ?? 600)
  })
}

/** Opens a connection for `port` and resolves once the bridge said OK (the socket stays open). */
function openPiped(path: string, port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(path)
    let data = ''
    const onData = (d: Buffer) => {
      data += d.toString()
      if (data.startsWith('OK\n')) {
        socket.off('data', onData)
        resolve(socket)
      } else if (data.length >= 3) reject(new Error(`answered ${JSON.stringify(data)}`))
    }
    socket.on('data', onData)
    socket.on('error', reject)
    socket.on('connect', () => socket.write(`PORT ${port}\n`))
  })
}

function roundTrip(socket: net.Socket, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = ''
    const onData = (d: Buffer) => {
      data += d.toString()
      if (data.includes(text)) {
        socket.off('data', onData)
        resolve(data)
      }
    }
    socket.on('data', onData)
    socket.write(text)
    setTimeout(() => reject(new Error(`no answer to ${text}, got ${JSON.stringify(data)}`)), 2000)
  })
}

const SLEEP = ['/bin/sh', '-c', 'sleep 60']

// The bridge runs only inside bubblewrap's limited sandbox (Linux, and the cloud runner's Linux image): a Unix
// socket and a POSIX shell, which Windows does not give it
for (const [name, runtime] of runtimes) {
  describe.skipIf(process.platform === 'win32')(`the inbound socket under ${name}`, () => {
    it('answers OK for a port that listens, then pipes both ways, bytes sent with the line included', async () => {
      const inner = await innerServer()
      const bridge = await startBridge(runtime, SLEEP)
      const answer = await talk(bridge.inbound, [`PORT ${inner!.port}\nhello`], { waitMs: 800 })
      expect(answer.data).toBe('OK\necho:hello')
      const piped = await openPiped(bridge.inbound, inner!.port)
      expect(await roundTrip(piped, 'second')).toBe('echo:second')
      piped.destroy()
      expect(inner!.accepted()).toBe(2)
      inner!.close()
    })

    it('SHW-6: an answer of a program that closes right after it arrives whole, also at a reader that is slow', async () => {
      const whole = 3_000_000
      const inner = net.createServer((socket) => {
        socket.on('error', () => socket.destroy())
        socket.once('data', () => socket.end(Buffer.alloc(whole, 97)))
      })
      await new Promise<void>(resolve => inner.listen(0, '127.0.0.1', resolve))
      const bridge = await startBridge(runtime, SLEEP)
      const got = await Promise.all(Array.from({ length: 6 }, async () => {
        const piped = await openPiped(bridge.inbound, (inner.address() as net.AddressInfo).port)
        let bytes = 0
        const closed = new Promise<void>(resolve => piped.once('close', () => resolve()))
        piped.on('data', (chunk: Buffer) => {
          bytes += chunk.length
          piped.pause()
          setTimeout(() => piped.resume(), 1)
        })
        piped.write('all of it')
        await closed
        return bytes
      }))
      expect(got).toEqual(Array.from({ length: 6 }, () => whole))
      inner.close()
    }, 20_000)

    it('answers ERR for PORT 0, PORT 65536, PORT abc, other malformed ports and a port where nothing listens', async () => {
      const inner = await innerServer()
      const bridge = await startBridge(runtime, SLEEP)
      const closed = await innerServer()
      const unused = closed!.port
      closed!.close()
      for (const line of ['PORT 0', 'PORT 65536', 'PORT abc', 'PORT -1', 'PORT 1e3', 'PORT  80', 'PORT 80 ', 'PORT 99999', 'PORT ', `PORT ${unused}`]) {
        const answer = await talk(bridge.inbound, [`${line}\n`], { waitMs: 1500 })
        expect({ line, data: answer.data, closed: answer.closed }).toEqual({ line, data: 'ERR\n', closed: true })
      }
      expect(inner!.accepted()).toBe(0)
      inner!.close()
    })

    it.skipIf(process.platform !== 'linux')('SHW-2: names the ports that something listens on, from 1024 up and without its own, and no longer the one that closed', async () => {
      const probe = await innerServer()
      const proxyPort = probe!.port
      probe!.close()
      const [inner, other] = [await innerServer(), await innerServer('0.0.0.0')]
      const bridge = await startBridge(runtime, SLEEP, { proxyPort })
      const listed = async () => {
        const answer = await talk(bridge.inbound, ['LIST\n'], { waitMs: 1500 })
        expect(answer.closed).toBe(true)
        expect(answer.data).toMatch(/^PORTS(?: \d+)*\n$/)
        return answer.data.trim().split(' ').slice(1).map(Number)
      }
      const ports = await listed()
      expect(ports).toContain(inner!.port)
      expect(ports).toContain(other!.port)
      expect(ports).not.toContain(proxyPort)
      expect(ports).toEqual([...new Set(ports)].filter(port => port >= 1024).sort((a, b) => a - b))
      // It looks and connects to nothing
      expect(inner!.accepted()).toBe(0)
      inner!.close()
      expect(await listed()).not.toContain(inner!.port)
      other!.close()
      for (const line of ['list', 'LIST 1', ' LIST', 'LISTEN']) expect((await talk(bridge.inbound, [`${line}\n`], { waitMs: 1500 })).data).toBe('')
    })

    it('a port that it listens on for another server of the chat is not its own: it neither lists nor reaches it from outside', async () => {
      const folder = join(work, `chat-${++counter}`)
      mkdirSync(folder)
      const elsewhere = net.createServer((socket) => {
        socket.on('error', () => socket.destroy())
        socket.on('data', d => socket.write(d.toString().startsWith('PORT ') ? 'OK\n' : `elsewhere:${d.toString()}`))
      })
      await new Promise<void>(resolve => elsewhere.listen(join(folder, 'ports.sock'), resolve))
      const [free, mine] = [await innerServer(), await innerServer()]
      const port = free!.port
      free!.close()
      const bridge = await startBridge(runtime, SLEEP, { chatPorts: folder })
      const listed = async () => (await talk(bridge.inbound, ['LIST\n'], { waitMs: 1500 })).data.trim().split(' ').slice(1).map(Number)
      const inside = () => new Promise<string>((resolve) => {
        const socket = net.connect(port, '127.0.0.1', () => socket.write('hello'))
        socket.on('data', (d) => { resolve(d.toString()); socket.destroy() })
        socket.on('error', () => resolve('closed'))
      })
      try {
        // The second one is a port that a program in here has itself
        for (const one of [port, mine!.port]) writeFileSync(join(folder, String(one)), '')
        for (let i = 0; i < 200 && await inside() === 'closed'; i++) await Bun.sleep(20)
        expect(await inside()).toBe('elsewhere:hello')
        expect(await listed()).not.toContain(port)
        expect((await talk(bridge.inbound, [`PORT ${port}\n`], { waitMs: 1500 })).data).toBe('ERR\n')
        expect((await talk(bridge.inbound, [`KEEP ${port}\n`], { waitMs: 1500 })).data).toBe('ERR\n')
        expect(await listed()).toContain(mine!.port)
        expect(await roundTrip(await openPiped(bridge.inbound, mine!.port), 'here')).toBe('echo:here')
        // The one elsewhere ends, and a program in here takes the port
        rmSync(join(folder, String(port)))
        for (let i = 0; i < 200 && await inside() !== 'closed'; i++) await Bun.sleep(20)
        const taken = net.createServer(socket => socket.end('mine now'))
        await new Promise<void>(resolve => taken.listen(port, '127.0.0.1', resolve))
        expect(await listed()).toContain(port)
        expect((await talk(bridge.inbound, [`PORT ${port}\n`], { waitMs: 1500 })).data).toBe('OK\nmine now')
        taken.close()
      } finally {
        mine!.close()
        elsewhere.close()
      }
    })

    it('a chat\'s own commands have more connections than the browser, and take none of its', async () => {
      const inner = await innerServer()
      const bridge = await startBridge(runtime, SLEEP)
      const kept = await Promise.all(Array.from({ length: 200 }, () => new Promise<net.Socket>((resolve, reject) => {
        const socket = net.connect(bridge.inbound, () => socket.write(`KEEP ${inner!.port}\n`))
        socket.once('data', d => (d.toString() === 'OK\n' ? resolve(socket) : reject(new Error(d.toString()))))
        socket.once('error', reject)
        socket.once('close', () => reject(new Error('closed')))
      })))
      expect(await roundTrip(await openPiped(bridge.inbound, inner!.port), 'browser')).toBe('echo:browser')
      for (const socket of kept) socket.destroy()
      inner!.close()
    })

    it('RUN-22: answers ERR for its own proxy port, so the egress proxy is never reached through the inbound socket', async () => {
      const probe = await innerServer()
      const proxyPort = probe!.port
      probe!.close()
      const bridge = await startBridge(runtime, SLEEP, { proxyPort })
      let egressConnections = 0
      const egress = net.createServer((socket) => {
        egressConnections += 1
        socket.on('error', () => socket.destroy())
        socket.end()
      })
      await new Promise<void>(resolve => egress.listen(bridge.egress, resolve))
      // Control: the bridge's proxy listens on that port, and a connection to it reaches the egress socket
      await new Promise<void>((resolve, reject) => {
        const direct = net.connect(proxyPort, '127.0.0.1')
        direct.on('connect', () => { direct.write('x'); setTimeout(() => { direct.destroy(); resolve() }, 200) })
        direct.on('error', reject)
      })
      expect(egressConnections).toBe(1)
      // Through the inbound socket: ERR and closed, and the egress socket gets nothing more
      const answer = await talk(bridge.inbound, [`PORT ${proxyPort}\nGET http://example.test/ HTTP/1.1\r\n\r\n`], { waitMs: 1500 })
      expect(answer).toMatchObject({ data: 'ERR\n', closed: true })
      await new Promise(resolve => setTimeout(resolve, 200))
      expect(egressConnections).toBe(1)
      egress.close()
    })

    it('closes without connecting on any other first line, a line over 32 bytes, or no newline within 1 s', async () => {
      const inner = await innerServer()
      const bridge = await startBridge(runtime, SLEEP)
      const p = inner!.port
      // A CRLF line is not the protocol's either: `PORT <n>\r` is another first line
      for (const send of [[`GET / HTTP/1.1\n`], [`port ${p}\n`], [`PORT${p}\n`], [`PORT ${p}\r\n`], [`\n`], [`OK\n`], [`PORT ${p}`.padEnd(32, ' ') + '\n'], ['x'.repeat(40)]]) {
        const answer = await talk(bridge.inbound, send, { waitMs: 1500 })
        expect({ send, data: answer.data, closed: answer.closed }).toEqual({ send, data: '', closed: true })
      }
      // The 33-byte line (32 characters and the newline) is closed; 32 bytes with the newline is a line, answered
      const thirtyThree = `PORT ${'0'.repeat(27)}\n`
      expect(Buffer.byteLength(thirtyThree)).toBe(33)
      expect(await talk(bridge.inbound, [thirtyThree], { waitMs: 1500 })).toMatchObject({ data: '', closed: true })
      const thirtyTwo = `PORT ${'0'.repeat(26)}\n`
      expect(Buffer.byteLength(thirtyTwo)).toBe(32)
      expect(await talk(bridge.inbound, [thirtyTwo], { waitMs: 1500 })).toMatchObject({ data: 'ERR\n', closed: true })
      // Silence, and a line that never ends: closed after a second
      for (const send of [[], [`PORT ${p}`]]) {
        const answer = await talk(bridge.inbound, send, { waitMs: 3000 })
        expect(answer).toMatchObject({ data: '', closed: true })
        expect(answer.ms).toBeGreaterThanOrEqual(900)
        expect(answer.ms).toBeLessThan(2500)
      }
      // The line split over several writes is still one line
      expect((await talk(bridge.inbound, ['POR', 'T ', `${p}\n`], { gapMs: 50, waitMs: 800 })).data).toBe('OK\n')
      expect(inner!.accepted()).toBe(1)
      inner!.close()
    })

    it('keeps at most 64 connections open: the 65th is closed at once while the first 64 keep working', async () => {
      const inner = await innerServer()
      const bridge = await startBridge(runtime, SLEEP)
      const open = await Promise.all(Array.from({ length: 64 }, () => openPiped(bridge.inbound, inner!.port)))
      const extra = await talk(bridge.inbound, [`PORT ${inner!.port}\n`], { waitMs: 1500 })
      expect(extra).toMatchObject({ data: '', closed: true })
      expect(extra.ms).toBeLessThan(500)
      expect(inner!.accepted()).toBe(64)
      const answers = await Promise.all(open.map((socket, i) => roundTrip(socket, `n${i};`)))
      expect(answers.every((answer, i) => answer === `echo:n${i};`)).toBe(true)
      // One closed: room for one more
      open[0]!.destroy()
      await new Promise(resolve => setTimeout(resolve, 100))
      const again = await openPiped(bridge.inbound, inner!.port)
      expect(await roundTrip(again, 'again')).toBe('echo:again')
      for (const socket of [...open, again]) socket.destroy()
      inner!.close()
    })

    it('closes a piped connection that is idle for the limit (shortened here), and data keeps it open', async () => {
      const inner = await innerServer()
      const source = BRIDGE_SCRIPT_SOURCE.replace('const INBOUND_IDLE_MS = 600000;', 'const INBOUND_IDLE_MS = 400;')
      expect(source).not.toBe(BRIDGE_SCRIPT_SOURCE)
      const bridge = await startBridge(runtime, SLEEP, { source })
      const answer = await talk(bridge.inbound, [`PORT ${inner!.port}\n`, 'a', 'b', 'c'], { gapMs: 250, waitMs: 3000 })
      expect(answer.data).toBe('OK\necho:aecho:becho:c')
      expect(answer.closed).toBe(true)
      // The last data at about 750 ms, then 400 ms idle
      expect(answer.ms).toBeGreaterThanOrEqual(1050)
      expect(answer.ms).toBeLessThan(2500)
      inner!.close()
    })

    it('CLI-4: keeps a connection of KEEP however long it is silent, and lets one side end while the other one still speaks', async () => {
      const inner = await innerServer()
      const source = BRIDGE_SCRIPT_SOURCE.replace('const INBOUND_IDLE_MS = 600000;', 'const INBOUND_IDLE_MS = 200;')
      const bridge = await startBridge(runtime, SLEEP, { source })
      const answer = await talk(bridge.inbound, [`KEEP ${inner!.port}\n`, 'a', 'b'], { gapMs: 600, waitMs: 1700 })
      expect(answer).toMatchObject({ data: 'OK\necho:aecho:b', closed: false })
      // Whoever answers only when the question is over
      const patient = net.createServer({ allowHalfOpen: true }, (socket) => {
        let asked = ''
        socket.on('data', (d) => { asked += d.toString() })
        socket.on('end', () => setTimeout(() => socket.end(`heard ${asked}`), 100))
      })
      await new Promise<void>(resolve => patient.listen(0, '127.0.0.1', resolve))
      const heard = await new Promise<string>((resolve, reject) => {
        const socket = net.connect({ path: bridge.inbound, allowHalfOpen: true })
        let data = ''
        socket.on('data', (d) => { data += d.toString() })
        socket.on('error', reject)
        socket.on('end', () => resolve(data))
        socket.on('connect', () => socket.end(`KEEP ${(patient.address() as net.AddressInfo).port}\nthe question`))
      })
      expect(heard).toBe('OK\nheard the question')
      expect((await talk(bridge.inbound, ['KEEP 1\n'])).data).toBe('ERR\n')
      expect((await talk(bridge.inbound, ['KEEP 0\n'])).data).toBe('ERR\n')
      patient.close()
      inner!.close()
    }, 15_000)

    it('reaches a server that listens on [::1] only', async () => {
      const inner = await innerServer('::1')
      if (!inner) {
        console.log('[bridge-inbound] no IPv6 loopback here: the [::1] case is not run')
        return
      }
      const bridge = await startBridge(runtime, SLEEP)
      expect((await talk(bridge.inbound, [`PORT ${inner.port}\nsix`], { waitMs: 800 })).data).toBe('OK\necho:six')
      inner.close()
    })

    it('keeps the variable out of the command\'s environment, replaces a stale socket file, and removes the socket at exit', async () => {
      const dir = join(work, `stale-${name}`)
      mkdirSync(dir, { recursive: true })
      const inbound = join(dir, 'in.sock')
      // What a killed bridge leaves: a file where the socket goes (a restart uses the same path)
      writeFileSync(inbound, 'stale')
      const bridge = await startBridge(runtime, ['/bin/sh', '-c', `echo "inbound=[\${${SANDBOX_INBOUND_ENV}-unset}]"; sleep 1; exit 7`], { inbound })
      expect(statSync(inbound).isSocket()).toBe(true)
      expect(await bridge.exited).toBe(7)
      expect(bridge.output()).toContain('inbound=[unset]')
      expect(existsSync(inbound)).toBe(false)
    })

    it('exits 126 with the error when the socket cannot be made', async () => {
      const bridge = await startBridge(runtime, SLEEP, { inbound: join(work, 'missing-folder', 'in.sock'), waitForSocket: false })
      expect(await bridge.exited).toBe(126)
      expect(bridge.output()).toContain('[nexgile sandbox] inbound bridge failed:')
    })

    it('runs no inbound socket without the variable', async () => {
      counter += 1
      const dir = join(work, `none${counter}`)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'bridge.cjs'), BRIDGE_SCRIPT_SOURCE)
      const env = { ...process.env }
      delete env[SANDBOX_INBOUND_ENV]
      const out = spawnSync(runtime, [join(dir, 'bridge.cjs'), join(dir, 'egress.sock'), '0', '/bin/sh', '-c', 'ls -A .; echo done'], { cwd: dir, env, encoding: 'utf8' })
      expect(out.status).toBe(0)
      expect(out.stdout).not.toContain('in.sock')
      expect(out.stdout).toContain('done')
    })
  })
}

describe('SessionSandbox.wrapSpawn\'s inbound option (any platform: the backend is named, nothing runs)', () => {
  const settings = (network: 'limited' | 'blocked' | 'open') => () => normalizeSandboxSettings({ enabled: true, network, allowedDomains: [] })
  const make = (id: string, kind: 'bwrap' | 'sandbox-exec' | 'wsl', network: 'limited' | 'blocked' | 'open', platform: NodeJS.Platform = 'linux') => new SessionSandbox({
    sessionId: id,
    platform,
    homeDir: work,
    configDir: join(work, '.nexgile'),
    runtimePath: '/opt/app/bun',
    loadSettings: settings(network),
    detectBackend: async () => ({ kind, supportsLimitedNetwork: kind !== 'wsl' }),
  })

  // Linux and macOS hosts: on Windows the folders have no POSIX modes, and the paths a Linux sandbox binds are not the host's
  it.skipIf(process.platform === 'win32')('makes `<base>/inbound/<id>/in.sock` (folders 0700) with limited bubblewrap, beside the shared bridge folder', async () => {
    const sandbox = make('inbound-fake', 'bwrap', 'limited')
    const wrapped = await sandbox.wrapSpawn('/bin/sh', ['-c', 'true'], work, { inbound: { id: 'f00d:../x' } })
    expect(wrapped.inboundSocket).toMatch(/\/nxsbx-inbound-fake-[^/]+\/inbound\/f00dx\/in\.sock$/)
    const folder = join(wrapped.inboundSocket!, '..')
    expect(statSync(folder).mode & 0o777).toBe(0o700)
    expect(statSync(join(folder, '..')).mode & 0o777).toBe(0o700)
    expect(wrapped.args.join(' ')).toContain(`--bind ${folder} ${SANDBOX_INBOUND_DIR} --setenv ${SANDBOX_INBOUND_ENV} ${SANDBOX_INBOUND_DIR}/in.sock`)
    // Two starts, two folders; the bridge folder every command binds holds none
    const second = await sandbox.wrapSpawn('/bin/sh', ['-c', 'true'], work, { inbound: { id: 'beef' } })
    expect(join(second.inboundSocket!, '..')).not.toBe(folder)
    const bridgeFolder = wrapped.args[wrapped.args.indexOf('/tmp/.nexgile-sandbox') - 1]!
    expect(bridgeFolder.endsWith('/bridge')).toBe(true)
    expect(folder.startsWith(bridgeFolder)).toBe(false)
    await expect(sandbox.wrapSpawn('/bin/sh', ['-c', 'true'], work, { inbound: { id: '::' } })).rejects.toThrow('An inbound socket needs an id')
    await sandbox.dispose()
  })

  it('makes none with blocked or open network, with sandbox-exec or WSL, or when the sandbox is off', async () => {
    for (const [kind, network, platform] of [['bwrap', 'blocked', 'linux'], ['bwrap', 'open', 'linux'], ['sandbox-exec', 'limited', 'darwin'], ['wsl', 'limited', 'win32']] as const) {
      const sandbox = make(`inbound-${kind}-${network}`, kind, network, platform)
      const wrapped = await sandbox.wrapSpawn('/bin/sh', ['-c', 'true'], work, { inbound: { id: 'dev' } })
      expect({ kind, network, socket: wrapped.inboundSocket }).toEqual({ kind, network, socket: undefined })
      expect(wrapped.args.join(' ')).not.toContain(SANDBOX_INBOUND_DIR)
      await sandbox.dispose()
    }
    const off = new SessionSandbox({ sessionId: 'inbound-off', homeDir: work, loadSettings: () => normalizeSandboxSettings({ enabled: false }) })
    expect(await off.wrapSpawn('/bin/sh', ['-c', 'true'], work, { inbound: { id: 'dev' } })).toEqual({ file: '/bin/sh', args: ['-c', 'true'], env: {}, sandboxed: false })
  })
})

const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null }
const linux = backend.kind === 'bwrap' ? describe : describe.skip
if (backend.kind !== 'bwrap') console.log(`[bridge-inbound] no bubblewrap here: the real sandbox cases are not run (${'reason' in backend ? backend.reason : process.platform})`)

linux('a dev server in a real limited sandbox (bubblewrap)', () => {
  let home: string
  let cwd: string
  let sandbox: SessionSandbox

  beforeAll(() => {
    // Not under /tmp: the sandbox replaces /tmp with its own private folder
    home = mkdtempSync('/var/tmp/nx-inbound-home-')
    cwd = join(home, 'project')
    mkdirSync(cwd, { recursive: true })
    sandbox = new SessionSandbox({
      sessionId: 'inbound-real',
      homeDir: home,
      configDir: join(home, '.nexgile'),
      loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: [] }),
    })
  })
  afterAll(async () => {
    await sandbox.dispose()
    rmSync(home, { recursive: true, force: true })
  })

  async function run(command: string, inbound?: string): Promise<{ child: ChildProcess; socket?: string; output: () => string; exited: Promise<number | null> }> {
    const wrapped = await sandbox.wrapSpawn('/bin/sh', ['-c', command], cwd, inbound ? { inbound: { id: inbound } } : {})
    expect(wrapped.sandboxed).toBe(true)
    const child = spawn(wrapped.file, wrapped.args, { cwd, env: { ...process.env, ...wrapped.env, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
    children.add(child)
    let output = ''
    child.stdout!.on('data', (d: Buffer) => { output += d.toString() })
    child.stderr!.on('data', (d: Buffer) => { output += d.toString() })
    const exited = new Promise<number | null>(resolve => child.on('exit', code => resolve(code)))
    return { child, ...(wrapped.inboundSocket ? { socket: wrapped.inboundSocket } : {}), output: () => output, exited }
  }

  it('reaches the server inside through its own socket, which no other command of the session sees', async () => {
    const server = `${JSON.stringify(process.execPath)} -e "require('net').createServer(s => s.end('inside:' + process.env.HOME)).listen(5173, '127.0.0.1', () => console.log('listening'))"`
    const dev = await run(`echo "var=[\${${SANDBOX_INBOUND_ENV}-unset}]"; ${server}`, 'dev-1')
    expect(dev.socket).toMatch(/\/inbound\/dev-1\/in\.sock$/)
    const folder = join(dev.socket!, '..')
    expect(statSync(folder).mode & 0o777).toBe(0o700)
    expect(statSync(join(folder, '..')).mode & 0o777).toBe(0o700)
    await waitFor(() => dev.output().includes('listening') && existsSync(dev.socket!), 15_000, 'the dev server')
    expect(dev.output()).toContain('var=[unset]')
    expect((await talk(dev.socket!, ['PORT 5173\n'], { waitMs: 1500 })).data).toBe(`OK\ninside:${home}`)
    // Nothing on another port of that sandbox
    expect((await talk(dev.socket!, ['PORT 5174\n'], { waitMs: 1500 })).data).toBe('ERR\n')
    // Port 5173 of the host is not the sandbox's
    expect(await new Promise<boolean>((resolve) => {
      const probe = net.connect(5173, '127.0.0.1')
      probe.once('connect', () => { probe.destroy(); resolve(true) })
      probe.once('error', () => resolve(false))
    })).toBe(false)

    // Another command of the same session (an agent's Bash command): no socket, no variable
    const other = await run([
      `ls -A ${SANDBOX_INBOUND_DIR} 2>&1 | sed "s/^/listing:/"`,
      // Check 27 searches the whole filesystem in the runner's container; here the places a socket could be
      `echo "found=[$(find /tmp /var/tmp ${home} /run -name in.sock 2>/dev/null | head -5)]"`,
      `echo "var=[\${${SANDBOX_INBOUND_ENV}-unset}]"`,
    ].join('; '))
    expect(await other.exited).toBe(0)
    expect(other.output()).not.toMatch(/listing:.*in\.sock/)
    expect(other.output()).toContain('found=[]')
    expect(other.output()).toContain('var=[unset]')
    dev.child.kill('SIGTERM')
    await dev.exited
  })

  it('makes no socket outside limited mode, and none unless asked', async () => {
    const blocked = new SessionSandbox({
      sessionId: 'inbound-blocked',
      homeDir: home,
      configDir: join(home, '.nexgile'),
      loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'blocked' }),
    })
    const wrapped = await blocked.wrapSpawn('/bin/true', [], cwd, { inbound: { id: 'dev-2' } })
    expect(wrapped.inboundSocket).toBeUndefined()
    expect(wrapped.args).toContain('--unsetenv')
    expect(wrapped.args).not.toContain(SANDBOX_INBOUND_DIR)
    await blocked.dispose()
    const plain = await sandbox.wrapSpawn('/bin/true', [], cwd)
    expect(plain.inboundSocket).toBeUndefined()
    expect(plain.args.join(' ')).toContain(`--unsetenv ${SANDBOX_INBOUND_ENV}`)
  })
})
