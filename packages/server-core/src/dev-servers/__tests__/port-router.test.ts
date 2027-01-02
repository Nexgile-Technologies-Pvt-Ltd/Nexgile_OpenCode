/**
 * The port router (RUN-17 step 3) against fake inbound sockets that speak the bridge's protocol (`PORT <n>\n`,
 * answered `OK\n` or `ERR\n`), and once against the real bridge script run with Bun.
 *
 * Covers the order (the preferred owner's sockets first, then newest to oldest), an `ERR` moving on to the next
 * socket, a socket whose bridge is gone being dropped until its dev server starts again, one not there yet asked
 * again later (RUN-22), a link or a file in a socket's place never connected to (RUN-22), the 1 s limit on an answer,
 * a socket at its stream limit skipped (result `limit`), bytes after `OK` reaching the caller, `answers` and
 * `listening`, a port outside 1 to 65535, and the result reported for each connect.
 */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { BRIDGE_SCRIPT_SOURCE } from '@nexgile/shared/sandbox/bridge-script'
import { connectThroughInbound, createPortRouter, PORT_ROUTER_ATTEMPT_MS, type InboundSocket, type PortRouterAttempt } from '../port-router'

const work = mkdtempSync(join(tmpdir(), 'nx-router-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

type Behaviour =
  /** Answers OK for these ports (then echoes `<name>:<data>`), ERR for the rest. */
  | { kind: 'serve'; ports: number[]; greeting?: string }
  /** Answers `LIST` with this, and `PORT` as a bridge without that port. */
  | { kind: 'says'; answer: string }
  /** Reads the line and never answers. */
  | { kind: 'silent' }
  /** Closes every connection at once (a bridge at its 64 connections). */
  | { kind: 'close' }

interface FakeBridge {
  path: string
  /** The PORT lines it was sent. */
  asked: string[]
  close(): void
}

const servers: Array<{ close(): void }> = []
afterEach(() => {
  for (const server of servers.splice(0)) server.close()
})

let count = 0
async function fakeBridge(name: string, behaviour: Behaviour): Promise<FakeBridge> {
  count += 1
  const dir = join(work, `f${count}`)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'in.sock')
  const asked: string[] = []
  const sockets = new Set<net.Socket>()
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => socket.destroy())
    if (behaviour.kind === 'close') {
      socket.destroy()
      return
    }
    let line = ''
    let piped = false
    socket.on('data', (d: Buffer) => {
      if (piped) {
        socket.write(`${name}:${d.toString()}`)
        return
      }
      line += d.toString()
      const end = line.indexOf('\n')
      if (end === -1) return
      asked.push(line.slice(0, end))
      if (behaviour.kind === 'silent') return
      if (behaviour.kind === 'says') {
        socket.end(line === 'LIST\n' ? behaviour.answer : 'ERR\n')
        return
      }
      const port = Number(line.slice(5, end))
      const rest = line.slice(end + 1)
      if (!behaviour.ports.includes(port)) {
        socket.end('ERR\n')
        return
      }
      piped = true
      socket.write(`OK\n${behaviour.greeting ?? ''}`)
      if (rest) socket.write(`${name}:${rest}`)
    })
  })
  await new Promise<void>(resolve => server.listen(path, resolve))
  const handle = {
    path,
    asked,
    close: () => {
      for (const socket of sockets) socket.destroy()
      server.close()
    },
  }
  servers.push(handle)
  return handle
}

function source(entries: InboundSocket[]) {
  return { inboundSockets: () => entries }
}

function read(stream: Duplex, until: string, ms = 2000): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = ''
    const timer = setTimeout(() => reject(new Error(`got ${JSON.stringify(data)}, waiting for ${until}`)), ms)
    stream.on('data', (d: Buffer) => {
      data += d.toString()
      if (data.includes(until)) {
        clearTimeout(timer)
        resolve(data)
      }
    })
  })
}

// The router runs only on the cloud runner (Linux), and since RUN-22 it connects only to a path that lstat() reports
// as a socket. On Windows the fake bridges' Unix sockets are not reported as one, so every socket reads as gone
const posixSockets = process.platform !== 'win32'

describe.skipIf(!posixSockets)('ports', () => {
  it('names what every sandbox listens on with who started it, and the newest command where one owner has two', async () => {
    const entries: InboundSocket[] = []
    for (const [owner, terminalId, startedAt, answer] of [
      ['session-a', 'a:1', 100, 'PORTS 3000 5432\n'],
      ['session-a', 'a:2', 300, 'PORTS 3000\n'],
      ['thread-app-thr_1', 't:1', 200, 'PORTS 3000 80 70000\n'],
      ['session-b', 'b:1', 400, 'PORTS\n'],
      // A command can put any program in the place of its bridge
      ['session-c', 'c:1', 500, 'PORTS 1234 x\n'],
      ['session-d', 'd:1', 600, `PORTS ${'9'.repeat(5000)}`],
      // One from before this question closes without a word
      ['session-e', 'e:1', 700, ''],
    ] as const) entries.push({ owner, terminalId, startedAt, socket: (await fakeBridge(owner, { kind: 'says', answer })).path })
    const found = await createPortRouter(source(entries)).ports()
    expect(found.sort((a, b) => a.owner.localeCompare(b.owner) || a.port - b.port)).toEqual([
      { owner: 'session-a', terminalId: 'a:2', port: 3000 },
      { owner: 'session-a', terminalId: 'a:1', port: 5432 },
      { owner: 'thread-app-thr_1', terminalId: 't:1', port: 3000 },
    ])
  })

  it('waits a moment for a bridge that says nothing, and leaves it out with those that are gone', async () => {
    const silent = await fakeBridge('silent', { kind: 'silent' })
    const good = await fakeBridge('good', { kind: 'says', answer: 'PORTS 5173\n' })
    const router = createPortRouter(source([
      { owner: 'silent', terminalId: 's:1', socket: silent.path, startedAt: 1 },
      { owner: 'gone', terminalId: 'g:1', socket: join(work, 'no-such.sock'), startedAt: 2 },
      { owner: 'good', terminalId: 'x:1', socket: good.path, startedAt: 3 },
    ]), { attemptMs: 150 })
    const started = Date.now()
    expect(await router.ports()).toEqual([{ owner: 'good', terminalId: 'x:1', port: 5173 }])
    expect(Date.now() - started).toBeLessThan(1_000)
  })
})

describe.skipIf(!posixSockets)('createPortRouter', () => {
  it('tries the preferred owner\'s sockets first, then the others from newest to oldest', async () => {
    const a = await fakeBridge('a', { kind: 'serve', ports: [3000] })
    const b = await fakeBridge('b', { kind: 'serve', ports: [3000] })
    const c = await fakeBridge('c', { kind: 'serve', ports: [3000] })
    const attempts: PortRouterAttempt[] = []
    const router = createPortRouter(source([
      { owner: 'session-a', terminalId: 'a:task:1', socket: a.path, startedAt: 100 },
      { owner: 'session-b', terminalId: 'b:task:1', socket: b.path, startedAt: 300 },
      { owner: 'session-c', terminalId: 'c:task:1', socket: c.path, startedAt: 200 },
    ]), { onAttempt: attempt => attempts.push(attempt) })

    for (const [owner, expected] of [['session-a', 'a'], ['session-b', 'b'], ['session-c', 'c'], [null, 'b'], ['someone-else', 'b']] as const) {
      const stream = await router.connect(3000, { preferOwner: owner })
      expect(stream).not.toBeNull()
      stream!.write('hi')
      expect(await read(stream!, 'hi')).toBe(`${expected}:hi`)
      stream!.destroy()
    }
    expect(attempts.map(a => [a.result, a.owner, a.asked])).toEqual([['ok', 'session-a', 1], ['ok', 'session-b', 1], ['ok', 'session-c', 1], ['ok', 'session-b', 1], ['ok', 'session-b', 1]])
  })

  it('asks nobody but the only owner: an older server of someone else on the same port does not answer for it (CWK-4)', async () => {
    const older = await fakeBridge('older', { kind: 'serve', ports: [3000] })
    const mine = await fakeBridge('mine', { kind: 'serve', ports: [4000] })
    const attempts: PortRouterAttempt[] = []
    const router = createPortRouter(source([
      { owner: 'session-a', terminalId: 'a:task:1', socket: older.path, startedAt: 1 },
      { owner: 'the-try', terminalId: 't:task:1', socket: mine.path, startedAt: 2 },
    ]), { onAttempt: attempt => attempts.push(attempt) })
    expect(await router.connect(3000, { onlyOwner: 'the-try' })).toBeNull()
    expect(await router.connect(3000, { onlyOwner: 'nobody' })).toBeNull()
    expect(older.asked).toEqual([])
    expect(attempts.map(attempt => [attempt.result, attempt.asked, attempt.preferOwner])).toEqual([['no_listener', 1, 'the-try'], ['no_listener', 0, 'nobody']])
    const stream = await router.connect(4000, { onlyOwner: 'the-try', preferOwner: 'session-a' })
    stream!.write('hi')
    expect(await read(stream!, 'hi')).toBe('mine:hi')
    stream!.destroy()
    expect(await router.answers(4000, 'the-try')).toBe(true)
    expect(await router.answers(3000, 'the-try')).toBe(false)
    expect(await router.answers(3000)).toBe(true)
  })

  it('moves on after ERR, and gives null (no_listener) when no sandbox listens on the port', async () => {
    const old = await fakeBridge('old', { kind: 'serve', ports: [5173] })
    const fresh = await fakeBridge('fresh', { kind: 'serve', ports: [8080] })
    const attempts: PortRouterAttempt[] = []
    const router = createPortRouter(source([
      { owner: 's1', terminalId: 's1:task:1', socket: old.path, startedAt: 1 },
      { owner: 's2', terminalId: 's2:task:1', socket: fresh.path, startedAt: 2 },
    ]), { onAttempt: attempt => attempts.push(attempt) })
    const stream = await router.connect(5173, { preferOwner: 's2' })
    expect(fresh.asked).toEqual(['PORT 5173'])
    expect(old.asked).toEqual(['PORT 5173'])
    stream!.destroy()
    expect(await router.connect(9100)).toBeNull()
    expect(attempts.at(-1)).toMatchObject({ port: 9100, result: 'no_listener', asked: 2 })
    // The runner's own ports are no different: the router only asks the sandboxes
    expect(await router.answers(9101)).toBe(false)
  })

  it('a socket whose bridge is gone is passed over until its dev server starts again', async () => {
    const live = await fakeBridge('live', { kind: 'serve', ports: [4000] })
    const dead = await fakeBridge('dead', { kind: 'serve', ports: [4000] })
    const entries: InboundSocket[] = [
      { owner: 's', terminalId: 's:task:1', socket: live.path, startedAt: 1 },
      { owner: 's', terminalId: 's:task:2', socket: dead.path, startedAt: 2 },
    ]
    const router = createPortRouter(source(entries))
    dead.close()
    rmSync(dead.path, { force: true })
    expect(await router.answers(4000)).toBe(true)
    expect(dead.asked).toEqual([])
    // Its socket removed (the bridge ended cleanly), the live one answers; a killed one's is dropped (below)
    const again = await fakeBridge('dead-again', { kind: 'serve', ports: [4000] })
    entries[1] = { ...entries[1]!, socket: again.path }
    // Same path and start as before would stay dropped; a new start (restart) is tried again
    entries[1] = { ...entries[1]!, startedAt: 3 }
    const stream = await router.connect(4000)
    stream!.write('x')
    expect(await read(stream!, 'x')).toBe('dead-again:x')
    stream!.destroy()
  })

  it('drops a socket whose bridge was killed (its file left, the connection refused), and asks it no more', async () => {
    const live = await fakeBridge('live', { kind: 'serve', ports: [4000] })
    // A bridge killed with SIGKILL leaves its socket file: nothing accepts on it any more
    const killed = join(work, `killed-${count}`, 'in.sock')
    mkdirSync(join(killed, '..'), { recursive: true })
    const holder = spawn(process.execPath, ['-e', `require('net').createServer().listen(${JSON.stringify(killed)}, () => console.log('ready'))`], { stdio: ['ignore', 'pipe', 'inherit'] })
    await new Promise<void>(resolve => holder.stdout!.once('data', () => resolve()))
    holder.kill('SIGKILL')
    await new Promise(resolve => holder.once('exit', resolve))
    expect(statSync(killed).isSocket()).toBe(true)
    const attempts: PortRouterAttempt[] = []
    const router = createPortRouter(source([
      { owner: 's', terminalId: 's:task:1', socket: live.path, startedAt: 1 },
      { owner: 's', terminalId: 's:task:2', socket: killed, startedAt: 2 },
    ]), { onAttempt: attempt => attempts.push(attempt) })
    expect(await router.answers(4000)).toBe(true)
    expect(await router.answers(4000)).toBe(true)
    // The killed one (newest) was asked the first time only
    expect(attempts.map(a => a.asked)).toEqual([2, 1])
  })

  it('RUN-22: asks a socket that is not there yet (its bridge still starting) again, and reaches it once it listens', async () => {
    const attempts: PortRouterAttempt[] = []
    const dir = join(work, `early-${count}`)
    mkdirSync(dir, { recursive: true })
    const path = join(dir, 'in.sock')
    // The same process (same start) throughout: a drop would last its whole life
    const router = createPortRouter(source([{ owner: 's', terminalId: 's', socket: path, startedAt: 5 }]), { onAttempt: attempt => attempts.push(attempt) })
    expect(await router.answers(3000)).toBe(false)
    expect(await router.answers(3000)).toBe(false)
    // Asked both times: not dropped
    expect(attempts.map(a => [a.result, a.asked])).toEqual([['no_listener', 1], ['no_listener', 1]])
    // Its bridge listens now
    const server = net.createServer(socket => socket.once('data', () => socket.write('OK\nfrom-the-bridge')))
    await new Promise<void>(resolve => server.listen(path, resolve))
    servers.push({ close: () => server.close() })
    const stream = await router.connect(3000)
    expect(stream).not.toBeNull()
    expect(await read(stream!, 'from-the-bridge')).toBe('from-the-bridge')
    stream!.destroy()
    expect(attempts.at(-1)).toMatchObject({ result: 'ok', asked: 1 })
  })

  it('RUN-22: never follows a link put in a socket\'s place, nor connects to a file there: both dropped, the target never asked', async () => {
    // The runner's own socket (a stand-in for the Git credential socket or another sandbox's egress socket)
    const runnerOwn = await fakeBridge('runner-own', { kind: 'serve', ports: [3000] })
    const linked = join(work, `linked-${count}`)
    mkdirSync(linked, { recursive: true })
    symlinkSync(runnerOwn.path, join(linked, 'in.sock'))
    const file = join(work, `file-${count}`)
    mkdirSync(file, { recursive: true })
    writeFileSync(join(file, 'in.sock'), 'not a socket')
    const attempts: PortRouterAttempt[] = []
    const router = createPortRouter(source([
      { owner: 's', terminalId: 's', socket: join(linked, 'in.sock'), startedAt: 2 },
      { owner: 's', terminalId: 's:task:1', socket: join(file, 'in.sock'), startedAt: 1 },
    ]), { onAttempt: attempt => attempts.push(attempt) })
    expect(await router.connect(3000)).toBeNull()
    expect(runnerOwn.asked).toEqual([])
    // Dropped: the next connect asks neither
    expect(await router.connect(3000)).toBeNull()
    expect(attempts.map(a => [a.result, a.asked])).toEqual([['no_listener', 2], ['no_listener', 0]])
    expect(runnerOwn.asked).toEqual([])
    // The debugger's single-socket path refuses a link the same way
    await expect(connectThroughInbound(join(linked, 'in.sock'), 3000)).rejects.toThrow('The program\'s sandbox is gone')
    expect(runnerOwn.asked).toEqual([])
  })

  it('gives each socket 1 s to answer, then tries the next (result timeout when none answers)', async () => {
    expect(PORT_ROUTER_ATTEMPT_MS).toBe(1000)
    const hung = await fakeBridge('hung', { kind: 'silent' })
    const ok = await fakeBridge('ok', { kind: 'serve', ports: [3000] })
    const attempts: PortRouterAttempt[] = []
    const router = createPortRouter(source([
      { owner: 'x', terminalId: 'x:task:1', socket: hung.path, startedAt: 2 },
      { owner: 'y', terminalId: 'y:task:1', socket: ok.path, startedAt: 1 },
    ]), { onAttempt: attempt => attempts.push(attempt) })
    const started = Date.now()
    const stream = await router.connect(3000)
    const ms = Date.now() - started
    expect(stream).not.toBeNull()
    stream!.destroy()
    expect(ms).toBeGreaterThanOrEqual(950)
    expect(ms).toBeLessThan(1800)
    expect(attempts[0]).toMatchObject({ result: 'ok', owner: 'y', asked: 2 })
    const alone = createPortRouter(source([{ owner: 'x', terminalId: 'x:task:1', socket: hung.path, startedAt: 2 }]), { attemptMs: 200, onAttempt: attempt => attempts.push(attempt) })
    expect(await alone.connect(3000)).toBeNull()
    expect(attempts.at(-1)).toMatchObject({ result: 'timeout', asked: 1 })
    expect(attempts.at(-1)!.ms).toBeGreaterThanOrEqual(190)
  })

  it('skips a socket at its stream limit, and a bridge that closes at once counts as its limit', async () => {
    const busy = await fakeBridge('busy', { kind: 'serve', ports: [3000] })
    const attempts: PortRouterAttempt[] = []
    const router = createPortRouter(source([{ owner: 's', terminalId: 's:task:1', socket: busy.path, startedAt: 1 }]), { maxPerSocket: 2, onAttempt: attempt => attempts.push(attempt) })
    const first = await router.connect(3000)
    const second = await router.connect(3000)
    expect(first && second).toBeTruthy()
    expect(await router.connect(3000)).toBeNull()
    expect(attempts.at(-1)).toMatchObject({ result: 'limit', asked: 0 })
    first!.destroy()
    await new Promise(resolve => setTimeout(resolve, 50))
    const third = await router.connect(3000)
    expect(third).not.toBeNull()
    second!.destroy()
    third!.destroy()

    const full = await fakeBridge('full', { kind: 'close' })
    const closing = createPortRouter(source([{ owner: 's', terminalId: 's:task:1', socket: full.path, startedAt: 1 }]), { onAttempt: attempt => attempts.push(attempt) })
    expect(await closing.connect(3000)).toBeNull()
    expect(attempts.at(-1)).toMatchObject({ result: 'limit', asked: 1 })
  })

  it('hands over bytes the dev server sent right after OK', async () => {
    const eager = await fakeBridge('eager', { kind: 'serve', ports: [3000], greeting: 'HTTP/1.1 200 OK\r\n' })
    const router = createPortRouter(source([{ owner: 's', terminalId: 's:task:1', socket: eager.path, startedAt: 1 }]))
    const stream = await router.connect(3000)
    expect(await read(stream!, '200 OK')).toBe('HTTP/1.1 200 OK\r\n')
    stream!.destroy()
  })

  it('answers false for ports outside 1 to 65535 without asking, and survives a source that throws', async () => {
    const any = await fakeBridge('any', { kind: 'serve', ports: [1] })
    const router = createPortRouter(source([{ owner: 's', terminalId: 's:task:1', socket: any.path, startedAt: 1 }]))
    for (const port of [0, -1, 65536, 1.5, Number.NaN]) expect(await router.answers(port)).toBe(false)
    expect(any.asked).toEqual([])
    expect(await router.listening(1)).toBe(true)
    const broken = createPortRouter({ inboundSockets: () => { throw new Error('host gone') } })
    expect(await broken.answers(3000)).toBe(false)
    expect(await createPortRouter(source([])).listening(3000)).toBe(false)
  })

  it('SHW-1: attempt says whose dev server answered, and why there is no stream; connect stays as it was', async () => {
    const mine = await fakeBridge('mine', { kind: 'serve', ports: [3000] })
    const other = await fakeBridge('other', { kind: 'serve', ports: [3000, 4000] })
    const full = await fakeBridge('full-2', { kind: 'close' })
    const silent = await fakeBridge('silent-2', { kind: 'silent' })
    const entry = (owner: string, socket: string, startedAt: number): InboundSocket => ({ owner, terminalId: `${owner}:task:1`, socket, startedAt })
    const router = createPortRouter(source([entry('chat-a', mine.path, 1), entry('chat-b', other.path, 2)]), { attemptMs: 200 })

    const found = await router.attempt(3000, { onlyOwner: 'chat-a' })
    expect([found.result, found.owner]).toEqual(['ok', 'chat-a'])
    found.stream!.write('hi')
    expect(await read(found.stream!, 'hi')).toBe('mine:hi')
    found.stream!.destroy()

    // Another chat's app on the same port never answers for it, and the port of nobody is nobody's
    expect(await router.attempt(4000, { onlyOwner: 'chat-a' })).toEqual({ result: 'no_listener' })
    for (const port of [0, 65536, 1.5, Number.NaN]) expect(await router.attempt(port)).toEqual({ result: 'no_listener' })
    expect(await createPortRouter(source([entry('s', full.path, 1)])).attempt(3000)).toEqual({ result: 'limit' })
    expect(await createPortRouter(source([entry('s', silent.path, 1)]), { attemptMs: 200 }).attempt(3000)).toEqual({ result: 'timeout' })
    expect(await router.connect(4000, { onlyOwner: 'chat-a' })).toBeNull()

    // Whoever asks may give the app more time than the router itself does
    const started = performance.now()
    expect(await createPortRouter(source([entry('s', silent.path, 1)]), { attemptMs: 50 }).attempt(3000, { onlyOwner: 's', attemptMs: 400 })).toEqual({ result: 'timeout' })
    expect(performance.now() - started).toBeGreaterThanOrEqual(390)
  })
})

describe.skipIf(!posixSockets)('connectThroughInbound (RUN-13: the debugger reaches one program\'s inspector)', () => {
  it('asks that one socket for the port and hands over its stream, bytes after OK included', async () => {
    const bridge = await fakeBridge('own', { kind: 'serve', ports: [9229], greeting: 'hello' })
    const other = await fakeBridge('other', { kind: 'serve', ports: [9229] })
    const stream = await connectThroughInbound(bridge.path, 9229)
    stream.write('ping')
    expect(await read(stream, 'own:ping')).toBe('helloown:ping')
    stream.destroy()
    expect(bridge.asked).toEqual(['PORT 9229'])
    // Never another sandbox's socket, even one that serves the same port
    expect(other.asked).toEqual([])
  })

  it('says why in words: nothing listens, no answer in time, the sandbox gone', async () => {
    const refusing = await fakeBridge('own', { kind: 'serve', ports: [] })
    await expect(connectThroughInbound(refusing.path, 9229)).rejects.toThrow('Nothing listens on port 9229 in the program\'s sandbox')
    const silent = await fakeBridge('silent', { kind: 'silent' })
    await expect(connectThroughInbound(silent.path, 9229, 50)).rejects.toThrow('The program\'s sandbox did not answer for port 9229 in time')
    await expect(connectThroughInbound(join(work, 'gone', 'in.sock'), 9229)).rejects.toThrow('The program\'s sandbox is gone')
    const closing = await fakeBridge('closing', { kind: 'close' })
    await expect(connectThroughInbound(closing.path, 9229)).rejects.toThrow(/sandbox is gone|Nothing listens/)
  })
})

// The bridge runs only inside bubblewrap's sandbox (a limited network on Linux), with a POSIX shell for its command
// (/bin/sh here): Windows never starts it
describe.skipIf(!posixSockets)('ports that are not for the workspace', () => {
  it('are neither listed nor reached, also when somebody names their owner (SHW-6)', async () => {
    const own = await fakeBridge('editor', { kind: 'serve', ports: [8765, 3000] })
    const listed = await fakeBridge('listed', { kind: 'says', answer: 'PORTS 3000 8765\n' })
    const entry = (path: string): InboundSocket => ({ owner: 'editor:1', terminalId: 't', socket: path, startedAt: 1, except: [8765] })
    const router = createPortRouter(source([entry(own.path)]))
    expect((await router.attempt(8765, { onlyOwner: 'editor:1' })).result).toBe('no_listener')
    expect(own.asked).toEqual([])
    const { stream } = await router.attempt(3000)
    expect(stream).toBeDefined()
    stream!.destroy()
    expect((await createPortRouter(source([entry(listed.path)])).ports()).map(({ port }) => port)).toEqual([3000])
  })
})

describe.skipIf(process.platform === 'win32')('createPortRouter with the real bridge script (Bun)', () => {
  const children: ChildProcess[] = []
  afterAll(() => {
    for (const child of children) child.kill('SIGKILL')
  })

  it('reaches a server through the bridge, and drops the socket once the bridge is killed', async () => {
    const inner = net.createServer(socket => socket.end('from-inner'))
    await new Promise<void>(resolve => inner.listen(0, '127.0.0.1', resolve))
    const port = (inner.address() as net.AddressInfo).port
    const dir = join(work, 'real')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileSync(join(dir, 'bridge.cjs'), BRIDGE_SCRIPT_SOURCE)
    const socket = join(dir, 'in.sock')
    const child = spawn(process.execPath, [join(dir, 'bridge.cjs'), join(dir, 'egress.sock'), '0', '/bin/sh', '-c', 'sleep 60'], {
      env: { ...process.env, NEXGILE_SANDBOX_INBOUND_SOCKET: socket },
      stdio: 'ignore',
    })
    children.push(child)
    const until = Date.now() + 10_000
    while (!existsSync(socket) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 20))
    const attempts: PortRouterAttempt[] = []
    const router = createPortRouter(source([{ owner: 's', terminalId: 's:task:1', socket, startedAt: 1 }]), { onAttempt: attempt => attempts.push(attempt) })
    // The bridge has its socket a moment before it answers, and on a busy machine that is longer than one try
    let stream = await router.connect(port)
    while (!stream && Date.now() < until) stream = await router.connect(port)
    expect(await read(stream!, 'from-inner')).toBe('from-inner')
    // A port nothing on this machine listens on now (outside a sandbox the bridge shares this machine's network)
    const probe = net.createServer()
    await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve))
    const freePort = (probe.address() as net.AddressInfo).port
    await new Promise<void>(resolve => probe.close(() => resolve()))
    expect(await router.answers(freePort)).toBe(false)
    // kill -9: no cleanup by the bridge, the socket file stays and refuses connections
    child.kill('SIGKILL')
    await new Promise(resolve => child.once('exit', resolve))
    const started = Date.now()
    expect(await router.answers(port)).toBe(false)
    expect(Date.now() - started).toBeLessThan(2000)
    const asked = attempts.length
    expect(await router.answers(port)).toBe(false)
    expect(attempts.at(-1)).toMatchObject({ result: 'no_listener', asked: 0 })
    expect(attempts.length).toBe(asked + 1)
    inner.close()
  })
})
