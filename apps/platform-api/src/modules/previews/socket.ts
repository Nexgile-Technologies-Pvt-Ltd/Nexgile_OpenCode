/**
 * A WebSocket of an app behind a preview address (SHW-1): the visitor's connection ends here, and a second one goes to the app through the workspace's
 * runner. The second is opened first, so that the app decides whether there is one and which subprotocol it speaks.
 *
 * It holds as long as the visitor may open the preview (asked again every `RECHECK_MS`) and stays open however long it is silent: the app hears a ping
 * every `PING_MS`, and the visitor one from the listener. A side that does not read what the other sends is closed when too much waits.
 */
import type { ServerWebSocket } from 'bun'
import { asOneRequest } from '@nexgile/db'
import { PREVIEW_CALL_PREFIX } from '@nexgile/platform-client/internal'
import type { UpgradeMeta, WebSocketData, WebSocketRoute } from '../../server.ts'
import type { CameFrom } from '../address-lists/came-from.ts'
import { COME_IN_MS, type PreviewsDoor, type Visitor } from './door.ts'
import type { PreviewResult } from './metrics.ts'

export const PREVIEW_SOCKET_KIND = 'preview'
export const PING_MS = 30_000
/** The app takes the connection within this time. */
export const OPEN_MS = 20_000
/** Waiting for a side that does not read. */
export const MOST_WAITING_BYTES = 8 * 1024 * 1024

/** Closed by us: codes of the range that an app is free to use otherwise would confuse it, so the ones of the protocol. */
const CLOSE = { policy: 1008, tooMuch: 1013 } as const

interface PreviewSocket extends Record<string, unknown> {
  link: Link
}

/** The two sides of one connection. */
class Link {
  private visitor: ServerWebSocket<WebSocketData<PreviewSocket>> | null = null
  private readonly early: Array<string | Buffer> = []
  private earlyBytes = 0
  private isOver = false
  private readonly stops: Array<() => void> = []
  /** Closed by the app before the visitor's side was open. */
  private ended: { code: number; reason: string } | null = null

  constructor(private readonly door: PreviewsDoor, readonly app: WebSocket, private readonly who: { visitor: Visitor; pass: string; from: CameFrom }, private readonly giveBack: () => void) {
    app.binaryType = 'nodebuffer'
    app.addEventListener('message', ({ data }: MessageEvent) => this.toVisitor(data as string | Buffer))
    app.addEventListener('close', ({ code, reason }) => this.end(code, reason))
    app.addEventListener('error', () => {})
  }

  opened(ws: ServerWebSocket<WebSocketData<PreviewSocket>>): void {
    this.visitor = ws
    for (const message of this.early.splice(0)) this.toVisitor(message)
    if (this.ended) {
      this.closeVisitor(this.ended.code, this.ended.reason)
      return
    }
    const pings = setInterval(() => { if (this.app.readyState === WebSocket.OPEN) (this.app as WebSocket & { ping(): void }).ping() }, PING_MS)
    const { preview } = this.who.visitor
    this.stops.push(
      () => clearInterval(pings),
      this.door.watch(preview, () => {
        this.door.visitor(preview.name, this.who.pass, this.who.from).then((still) => { if (!still) this.stop(CLOSE.policy, 'This preview is not open for you any more') }, () => {})
      }),
    )
  }

  toApp(message: string | Buffer): void {
    if (this.app.readyState !== WebSocket.OPEN) return
    this.app.send(message)
    this.count(message, 'up')
    if (this.app.bufferedAmount > MOST_WAITING_BYTES) this.stop(CLOSE.tooMuch, 'The app does not read')
  }

  private toVisitor(message: string | Buffer): void {
    const ws = this.visitor
    if (!ws) {
      this.early.push(message)
      this.earlyBytes += Buffer.byteLength(message)
      if (this.earlyBytes > MOST_WAITING_BYTES) this.stop(CLOSE.tooMuch, 'Too much at once')
      return
    }
    const sent = ws.send(message)
    this.count(message, 'down')
    // 0: it was not taken, so what follows would miss it. An empty message answers 0 as well, and that one is well
    if ((sent === 0 && message.length > 0) || ws.getBufferedAmount() > MOST_WAITING_BYTES) this.stop(CLOSE.tooMuch, 'The visitor does not read')
  }

  private count(message: string | Buffer, direction: 'up' | 'down'): void {
    const { id } = this.who.visitor.preview
    this.door.countBytes(id, Buffer.byteLength(message), direction).then((full) => { if (full !== null) this.stop(CLOSE.policy, 'This preview sent as much as it may in one day') }, () => {})
  }

  /** The app closed it. */
  private end(code: number, reason: string): void {
    this.over()
    if (this.visitor) this.closeVisitor(code, reason)
    else this.ended = { code, reason }
  }

  private closeVisitor(code: number, reason: string): void {
    const ws = this.visitor!
    // 1006: the app went away without a word, and so do we
    if (code === 1006 || code === 1015) ws.terminate()
    else if (isSendable(code)) ws.close(code, reason)
    else ws.close()
  }

  /** The visitor closed it. */
  left(code: number, reason: string): void {
    this.over()
    if (this.app.readyState === WebSocket.CLOSED) return
    if (isSendable(code)) this.app.close(code, reason)
    else this.app.close()
  }

  /** We close both. */
  private stop(code: number, reason: string): void {
    if (this.isOver) return
    this.over()
    this.app.close(1000)
    if (this.visitor) this.visitor.close(code, reason)
    else this.ended = { code, reason }
  }

  over(): void {
    if (this.isOver) return
    this.isOver = true
    for (const stop of this.stops) stop()
    this.giveBack()
  }
}

/** Codes that a close frame may carry. */
const isSendable = (code: number): boolean => (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) || (code >= 3000 && code <= 4999)

/** Waits until the app took it: the WebSocket, or the status it refused with. */
function opening(app: WebSocket, aborted: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (isOpen: boolean) => {
      clearTimeout(timer)
      resolve(isOpen)
    }
    const timer = setTimeout(() => settle(false), OPEN_MS)
    app.addEventListener('open', () => settle(true), { once: true })
    app.addEventListener('close', () => settle(false), { once: true })
    app.addEventListener('error', () => settle(false), { once: true })
    aborted.addEventListener('abort', () => settle(false), { once: true })
  })
}

export function previewSocketRoute(door: PreviewsDoor): WebSocketRoute<PreviewSocket> {
  return {
    kind: PREVIEW_SOCKET_KIND,
    // Its addresses are other hosts, which the listener finds first
    match: () => false,
    async upgrade(request: Request, _server, meta: UpgradeMeta) {
      const name = door.nameOf(request)
      const url = new URL(request.url)
      const refuse = (result: PreviewResult, status: number): Response => {
        door.metrics.requests.inc({ kind: 'socket', result })
        return new Response(null, { status, headers: { 'cache-control': 'no-store' } })
      }
      if (name === null) return refuse('elsewhere', 404)
      let came: Awaited<ReturnType<PreviewsDoor['comeIn']>>
      let way: Awaited<ReturnType<PreviewsDoor['wayTo']>>
      try {
        came = await asOneRequest(COME_IN_MS, () => door.comeIn(request, url, name, { ...meta, allowSilence: () => {} }, 'socket'))
        if (came instanceof Response) return came.status === 303 ? new Response(null, { status: 401 }) : came
        way = await door.wayTo(came.visitor)
      } catch (err) {
        return door.notNow(request, 'socket', err, meta)
      }
      const { visitor } = came
      if (!way) return refuse('asleep', 503)
      const place = door.places.take(visitor.preview.id)
      if (!place) return refuse('busy', 503)
      const giveBack = door.isOpen('socket', place)
      const protocols = (request.headers.get('sec-websocket-protocol') ?? '').split(',').map((one) => one.trim()).filter(Boolean)
      const headers = await door.headersFor(request, visitor, way, 'socket')
      let app: WebSocket
      try {
        app = new WebSocket(`${way.base.replace(/^http/, 'ws')}${PREVIEW_CALL_PREFIX}${url.pathname}${url.search}`, { headers: Object.fromEntries(headers), ...(protocols.length > 0 && { protocols }), ...door.connectOptions(way.base) } as unknown as string[])
      } catch {
        giveBack()
        return refuse('no_answer', 400)
      }
      const link = new Link(door, app, came, giveBack)
      if (!(await opening(app, request.signal))) {
        link.over()
        app.close()
        // The app refused it, does not run, or knows no WebSocket at this path
        return refuse('no_answer', 502)
      }
      door.metrics.requests.inc({ kind: 'socket', result: 'app' })
      return { data: { link }, headers: { ...(app.protocol !== '' && { 'sec-websocket-protocol': app.protocol }) } }
    },
    handlers: {
      open: (ws) => ws.data.link.opened(ws),
      message: (ws, message) => ws.data.link.toApp(message),
      close: (ws, code, reason) => ws.data.link.left(code, reason),
    },
  }
}
