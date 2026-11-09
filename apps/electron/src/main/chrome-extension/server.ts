/**
 * The desktop end of the Nexgile Code Chrome extension (issue #75, CW-53).
 *
 * When the user picks "Your Chrome" in Settings › Browser, the app listens on 127.0.0.1 for the
 * extension's WebSocket. Only the Nexgile Code extension may connect (its fixed origin) and only
 * with the pairing token from the connection code the user pasted into it. The agent's browser
 * commands then go to that Chrome as requests; the extension answers and forwards DevTools events.
 */

import { EventEmitter } from 'events'
import { createServer, type Server } from 'http'
import { randomBytes, timingSafeEqual } from 'crypto'
import { WebSocketServer, type WebSocket } from 'ws'

/** Fixed by the `key` in the extension's manifest.json */
export const CHROME_EXTENSION_ID = 'njalmalhfckbdniehobmplkhmbnglbbp'
export const CHROME_EXTENSION_ORIGIN = `chrome-extension://${CHROME_EXTENSION_ID}`
export const CHROME_EXTENSION_PATH = '/nexgile-chrome'
export const DEFAULT_CHROME_BRIDGE_PORT = 47615
const PORT_ATTEMPTS = 10
const HELLO_TIMEOUT_MS = 5_000
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
const KEEPALIVE_MS = 20_000

export interface ChromeBridgeStatus {
  /** The app is waiting for the extension */
  listening: boolean
  /** The extension is connected and paired */
  connected: boolean
  /** "NXG-<port>-<token>", to paste into the extension; null while not listening */
  connectionCode: string | null
  /** The connected Chrome's user agent */
  userAgent?: string
}

export function newPairingToken(): string {
  return randomBytes(18).toString('base64url')
}

export function formatConnectionCode(port: number, token: string): string {
  return `NXG-${port}-${token}`
}

function sameToken(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export class ChromeNotConnectedError extends Error {
  constructor() {
    super('Your Chrome is not connected. In Nexgile Code, open Settings › Browser, copy the connection code, and paste it into the Nexgile Code extension in Chrome (or switch the agent back to the built-in browser).')
    this.name = 'ChromeNotConnectedError'
  }
}

/**
 * Events: 'status' (ChromeBridgeStatus), 'event' (name, params) for every extension event,
 * 'disconnected' when the extension goes away.
 */
export class ChromeExtensionServer extends EventEmitter {
  private http: Server | null = null

  private wss: WebSocketServer | null = null

  private socket: WebSocket | null = null

  private userAgent: string | undefined

  private port: number | null = null

  private token = ''

  private nextId = 1

  private pending = new Map<number, Pending>()

  private keepalive: ReturnType<typeof setInterval> | null = null

  constructor(private readonly options: { origin?: string; preferredPort?: number } = {}) {
    super()
  }

  get isListening(): boolean {
    return this.http !== null
  }

  get isConnected(): boolean {
    return this.socket !== null
  }

  status(): ChromeBridgeStatus {
    return {
      listening: this.isListening,
      connected: this.isConnected,
      connectionCode: this.port !== null ? formatConnectionCode(this.port, this.token) : null,
      ...(this.userAgent ? { userAgent: this.userAgent } : {}),
    }
  }

  /** Starts listening (or changes the token if already listening). Resolves with the port. */
  async start(token: string): Promise<number> {
    if (this.http && this.port !== null) {
      if (token !== this.token) {
        this.token = token
        // A new code: the paired extension must pair again
        this.dropSocket(4401, 'pairing changed')
        this.emitStatus()
      }
      return this.port
    }
    this.token = token
    const preferred = this.options.preferredPort ?? DEFAULT_CHROME_BRIDGE_PORT
    let lastError: unknown
    for (let attempt = 0; attempt < (preferred === 0 ? 1 : PORT_ATTEMPTS); attempt++) {
      const port = preferred === 0 ? 0 : preferred + attempt
      try {
        this.port = await this.listen(port)
        this.emitStatus()
        return this.port
      } catch (error) {
        lastError = error
      }
    }
    throw new Error(`Could not listen for the Chrome extension: ${lastError instanceof Error ? lastError.message : String(lastError)}`)
  }

  private listen(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const http = createServer((_req, res) => {
        res.writeHead(426)
        res.end()
      })
      const wss = new WebSocketServer({
        server: http,
        path: CHROME_EXTENSION_PATH,
        maxPayload: 64 * 1024 * 1024,
        // Web pages and other extensions cannot set this header to the extension's origin
        verifyClient: ({ origin }: { origin?: string }) => origin === (this.options.origin ?? CHROME_EXTENSION_ORIGIN),
      })
      wss.on('connection', socket => this.onConnection(socket))
      http.once('error', reject)
      http.listen(port, '127.0.0.1', () => {
        http.off('error', reject)
        this.http = http
        this.wss = wss
        resolve((http.address() as { port: number }).port)
      })
    })
  }

  stop(): void {
    this.dropSocket(1001, 'app stopped listening')
    this.wss?.close()
    this.http?.close()
    this.wss = null
    this.http = null
    this.port = null
    this.emitStatus()
  }

  private onConnection(socket: WebSocket): void {
    let paired = false
    const helloTimer = setTimeout(() => { if (!paired) socket.close(4408, 'no hello') }, HELLO_TIMEOUT_MS)

    socket.on('message', raw => {
      let message: any
      try {
        message = JSON.parse(String(raw))
      } catch {
        return
      }
      if (!paired) {
        if (message?.type !== 'hello' || typeof message.token !== 'string' || !sameToken(message.token, this.token)) {
          clearTimeout(helloTimer)
          socket.close(4401, 'bad connection code')
          return
        }
        paired = true
        clearTimeout(helloTimer)
        // One Chrome at a time: the newest pairing wins
        this.dropSocket(4409, 'another Chrome connected')
        this.socket = socket
        this.userAgent = typeof message.userAgent === 'string' ? message.userAgent : undefined
        socket.send(JSON.stringify({ type: 'welcome', appVersion: process.env.npm_package_version }))
        this.startKeepalive()
        this.emitStatus()
        return
      }
      if (typeof message?.id === 'number') {
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.pending.delete(message.id)
        clearTimeout(pending.timer)
        if (message.error !== undefined) pending.reject(new Error(String(message.error)))
        else pending.resolve(message.result)
        return
      }
      if (typeof message?.event === 'string') this.emit('event', message.event, message.params)
    })

    socket.on('close', () => {
      clearTimeout(helloTimer)
      if (this.socket !== socket) return
      this.socket = null
      this.userAgent = undefined
      this.stopKeepalive()
      this.rejectAll(new ChromeNotConnectedError())
      this.emit('disconnected')
      this.emitStatus()
    })
    socket.on('error', () => {})
  }

  private dropSocket(code: number, reason: string): void {
    const socket = this.socket
    if (!socket) return
    this.socket = null
    this.userAgent = undefined
    this.stopKeepalive()
    this.rejectAll(new ChromeNotConnectedError())
    try {
      socket.close(code, reason)
    } catch {
      // already closing
    }
    this.emit('disconnected')
  }

  private rejectAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.reject(error)
      this.pending.delete(id)
    }
  }

  private startKeepalive(): void {
    this.stopKeepalive()
    // Keeps Chrome's service worker awake while paired
    this.keepalive = setInterval(() => { void this.request('ping', {}, 10_000).catch(() => {}) }, KEEPALIVE_MS)
  }

  private stopKeepalive(): void {
    if (this.keepalive) clearInterval(this.keepalive)
    this.keepalive = null
  }

  private emitStatus(): void {
    this.emit('status', this.status())
  }

  /** Sends a request to the extension and resolves with its answer. */
  request<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS): Promise<T> {
    const socket = this.socket
    if (!socket) return Promise.reject(new ChromeNotConnectedError())
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Chrome did not answer "${method}" within ${Math.round(timeoutMs / 1000)}s`))
      }, timeoutMs)
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
      socket.send(JSON.stringify({ id, method, params }))
    })
  }
}
