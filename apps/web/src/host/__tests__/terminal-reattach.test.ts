/**
 * WEB-08: a terminal after a reconnect. The web app's client (`WsRpcClient` and the client API `buildClientApi` builds
 * from `CHANNEL_MAP`) talks to a fake runner over stand-in sockets. The runner keeps a terminal's output (`buffer`,
 * RUN-07) and sends it to the attached client as `terminal:data`. The connection drops while the terminal still
 * prints; once the client is back, the view (`attachTerminal`, as TerminalPanel uses it) opens the terminal again and
 * shows the runner's copy: every line once, none lost, none twice.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { buildClientApi } from '@nexgile/app-ui/transport/build-api'
import { CHANNEL_MAP } from '@nexgile/app-ui/transport/channel-map'
import { WsRpcClient } from '@nexgile/app-ui/transport/client'
import { workspaceBreadcrumb } from '@nexgile/app-ui/shared/workspace-breadcrumbs'
import { attachTerminal, type TerminalAttachment } from '@/components/terminal/terminal-attachment'
import type { TerminalInfo } from '@nexgile/shared/protocol'
import { setupHost } from './fakes'

const TERMINAL = 'session-1'

/** A stand-in for `WebSocket` served by `FakeRunner`. */
class FakeSocket {
  static runner: FakeRunner
  readonly OPEN = 1
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: ((event: { code?: number; reason?: string; wasClean?: boolean }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  constructor(readonly url: string) {
    FakeSocket.runner.connected(this)
  }
  send(data: string): void {
    FakeSocket.runner.received(this, JSON.parse(data) as Record<string, unknown>)
  }
  close(): void {
    this.readyState = 3
  }
  deliver(message: Record<string, unknown>): void {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(message) })
  }
}

/** The runner's side: one terminal's output so far, sent to the connection that is open. */
class FakeRunner {
  buffer = ''
  socket: FakeSocket | null = null
  sockets = 0
  opens = 0
  /** Output the terminal prints between receiving an open and answering it. */
  printWhileOpening: string[] = []
  /** Answers to opens are held while this is set. */
  holdOpens: Array<() => void> | null = null

  connected(socket: FakeSocket): void {
    this.sockets++
    this.socket = socket
    queueMicrotask(() => {
      socket.readyState = 1
      socket.onopen?.()
    })
  }

  received(socket: FakeSocket, message: Record<string, unknown>): void {
    if (message.type === 'handshake') {
      socket.deliver({ id: String(message.id ?? 'ack'), type: 'handshake_ack', clientId: `c${this.sockets}`, registeredChannels: ['terminal:open', 'terminal:data', 'terminal:exit'] })
      return
    }
    if (message.type !== 'request') return
    if (message.channel === 'terminal:open') {
      this.opens++
      for (const line of this.printWhileOpening.splice(0)) this.print(line)
      const info: TerminalInfo = { terminalId: TERMINAL, kind: 'shell', name: 'bash', command: null, sessionId: TERMINAL, cwd: '/data/w', shell: '/bin/bash', pid: 7, running: true, exitCode: null, buffer: this.buffer } as TerminalInfo
      const answer = () => socket.deliver({ id: message.id, type: 'response', channel: message.channel, result: info })
      if (this.holdOpens) this.holdOpens.push(answer)
      else answer()
      return
    }
    socket.deliver({ id: message.id, type: 'response', channel: message.channel, result: null })
  }

  /** The terminal prints `text`: kept, and sent to the open connection. */
  print(text: string): void {
    this.buffer += text
    this.socket?.deliver({ id: `e${this.buffer.length}`, type: 'event', channel: 'terminal:data', args: [TERMINAL, text] })
  }

  /** The connection drops (the gateway's 4108, WEB-05); the client comes back by itself. */
  drop(): void {
    const socket = this.socket
    this.socket = null
    if (!socket) return
    socket.readyState = 3
    socket.onclose?.({ code: 4108, reason: 'test drop', wasClean: true })
  }
}

const g = globalThis as unknown as { WebSocket: unknown }
const originalWebSocket = g.WebSocket
let runner: FakeRunner
let client: WsRpcClient
let attachment: TerminalAttachment | null = null

beforeEach(() => {
  runner = new FakeRunner()
  FakeSocket.runner = runner
  g.WebSocket = FakeSocket
  client = new WsRpcClient('ws://127.0.0.1:1/rpc', { maxReconnectDelay: 20, connectTimeout: 60_000 })
})

afterEach(() => {
  attachment?.dispose()
  attachment = null
  client.destroy()
  g.WebSocket = originalWebSocket
})

/** A screen that keeps what it shows, and how many times it was reset. */
function recorder() {
  const screen = { text: '', resets: 0, reset() { screen.text = ''; screen.resets++ }, write(data: string) { screen.text += data }, size: () => ({ cols: 80, rows: 24 }) }
  return screen
}

async function connectAndAttach(screen: ReturnType<typeof recorder>) {
  client.connect()
  await waitFor(() => client.isConnected)
  const api = buildClientApi(client, CHANNEL_MAP)
  const seen: Array<{ again: boolean }> = []
  failures = []
  attachment = attachTerminal({
    api: api.terminal,
    terminalId: TERMINAL,
    screen,
    onReconnected: api.onReconnected,
    events: { attached: (_info, how) => { seen.push(how) }, failed: (error) => { failures.push(error) }, exited: () => {} },
  })
  await waitFor(() => seen.length === 1)
  return seen
}

let failures: unknown[] = []

async function waitFor(check: () => boolean, ms = 2_000): Promise<void> {
  const until = Date.now() + ms
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out')
    await Bun.sleep(5)
  }
}

const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}\r\n`).join('')

describe('a terminal after a reconnect (WEB-08)', () => {
  test('output printed while the connection was down shows once the client is back, every line once', async () => {
    runner.print(lines(1, 3))
    const screen = recorder()
    const seen = await connectAndAttach(screen)
    expect(screen.text).toBe(lines(1, 3))
    runner.print(lines(4, 5))
    expect(screen.text).toBe(lines(1, 5))

    runner.drop()
    runner.print(lines(6, 9))
    expect(screen.text).toBe(lines(1, 5))

    await waitFor(() => seen.length === 2)
    expect(seen[1]).toEqual({ again: true })
    expect(runner.sockets).toBe(2)
    expect(runner.opens).toBe(2)
    expect(screen.text).toBe(lines(1, 9))
    runner.print(lines(10, 10))
    expect(screen.text).toBe(lines(1, 10))
    for (let n = 1; n <= 10; n++) expect(screen.text.split(`line ${n}\r\n`).length - 1).toBe(1)
  })

  test('output that comes while the open is answered is in the copy, and not written twice', async () => {
    const screen = recorder()
    const seen = await connectAndAttach(screen)
    runner.drop()
    runner.printWhileOpening = [lines(1, 2)]
    await waitFor(() => seen.length === 2)
    expect(screen.text).toBe(lines(1, 2))
    expect(failures).toEqual([])
  })

  test('two drops in a row: the open lost with the first new connection shows nothing, the latest one shows', async () => {
    runner.print(lines(1, 1))
    const screen = recorder()
    const seen = await connectAndAttach(screen)
    const held: Array<() => void> = []
    runner.holdOpens = held
    runner.drop()
    await waitFor(() => held.length === 1)
    runner.print(lines(2, 2))
    runner.drop()
    runner.print(lines(3, 3))
    await waitFor(() => held.length === 2)
    runner.holdOpens = null
    held[1]!()
    // The first one's connection is gone: its answer never comes
    held[0]!()
    await waitFor(() => seen.length === 2)
    expect(screen.text).toBe(lines(1, 3))
    const resets = screen.resets
    await Bun.sleep(40)
    expect(screen.resets).toBe(resets)
    expect(screen.text).toBe(lines(1, 3))
    expect(seen).toHaveLength(2)
    expect(failures).toEqual([])
  })

  test('disposed: nothing is written after the view is gone', async () => {
    runner.print(lines(1, 1))
    const screen = recorder()
    await connectAndAttach(screen)
    attachment!.dispose()
    attachment = null
    runner.print(lines(2, 2))
    runner.drop()
    await Bun.sleep(80)
    expect(screen.text).toBe(lines(1, 1))
  })
})

describe('the terminal\'s breadcrumbs in the web host', () => {
  test('go to its crash reporter with area workspace, and nowhere once the host is gone', () => {
    const crumbs: unknown[] = []
    const crash = { enabled: false, consentChanged: () => {}, captureException: () => {}, addBreadcrumb: (crumb: unknown) => { crumbs.push(crumb) } }
    const { host } = setupHost({ kind: 'cloud-runner', deps: { crash } })
    workspaceBreadcrumb({ message: 'terminal_reattach', data: { reason: 'dropped-output' } })
    expect(crumbs).toEqual([{ category: 'workspace', message: 'terminal_reattach', data: { reason: 'dropped-output', area: 'workspace' } }])
    host.dispose()
    workspaceBreadcrumb({ message: 'terminal_reattach', data: { reason: 'reconnect' } })
    expect(crumbs).toHaveLength(1)
  })
})
