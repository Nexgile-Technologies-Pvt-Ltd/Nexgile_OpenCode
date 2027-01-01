/**
 * MCH-9 (#2334): WebSockets and streams (./mux.ts). The two ends of a WebSocket as the connection below the streams (`wireOf`, `serverWire`), and a stream that is
 * itself a WebSocket on its way: the end that a server here took (`tiedHandlers`) and the one that was opened here (`tieClient`).
 */
import type { ServerWebSocket } from 'bun'
import { CLOSED, type Message, type MuxStream, type Wire } from './mux.ts'

/** The client's end of a WebSocket. */
export const wireOf = (socket: WebSocket): Wire => ({
  send(frame) {
    if (socket.readyState === WebSocket.OPEN) socket.send(frame as Uint8Array<ArrayBuffer>)
  },
  get bufferedAmount() {
    return socket.bufferedAmount
  },
  close: (code, reason) => socket.close(code >= 3000 || code === 1000 ? code : 1000, reason),
})

/** The server's end. */
export const serverWire = (ws: Pick<ServerWebSocket<unknown>, 'sendBinary' | 'getBufferedAmount' | 'close'>): Wire => ({
  send: (frame) => void ws.sendBinary(frame),
  get bufferedAmount() {
    return ws.getBufferedAmount()
  },
  close: (code, reason) => ws.close(code, reason),
})

/** So much may wait on its way to one side; whoever sends more is cut off, as on a connection that is stuck. */
export const WAITING_BYTES = 32 * 1024 * 1024

/** The first message of a stream. What comes after it waits on its way until `go` was called. null: the stream closed before. */
export function firstOf(stream: MuxStream, signal?: AbortSignal): Promise<{ message: Message; go(): void } | null> {
  return new Promise((resolve) => {
    const gone = () => stream.close(CLOSED.gone, 'nobody waits')
    const over = (first: { message: Message; go(): void } | null) => {
      signal?.removeEventListener('abort', gone)
      resolve(first)
    }
    if (signal?.aborted) gone()
    signal?.addEventListener('abort', gone)
    stream.handle({ onMessage: (message) => new Promise<void>((go) => over({ message, go })), onClose: () => over(null) })
  })
}

/** What a server's WebSocket has to know of its stream. `go`: whoever reads the stream is there. */
export interface Tied {
  stream: MuxStream
  go(): void
}

/** What a close frame may say, by a server. */
const mayClose = (code: number): boolean => (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) || (code >= 3000 && code <= 4999)
/** A side that went without a word. */
const codeOf = (code: number): number => (code === 1005 || code === 1006 ? CLOSED.gone : code)
const bytesOf = (message: string | ArrayBuffer | ArrayBufferView): Message => {
  if (typeof message === 'string') return message
  return message instanceof ArrayBuffer ? new Uint8Array(message) : new Uint8Array(message.buffer, message.byteOffset, message.byteLength)
}

/** The handlers of a server whose WebSockets each have a stream. */
export function tiedHandlers(tooSlow: string) {
  const waiting = new WeakMap<ServerWebSocket<Tied>, () => void>()
  return {
    open(ws: ServerWebSocket<Tied>) {
      const { stream, go } = ws.data
      stream.handle({
        async onMessage(message) {
          const sent = typeof message === 'string' ? ws.sendText(message) : ws.sendBinary(message)
          if (sent === -1) await new Promise<void>((resolve) => waiting.set(ws, () => (waiting.delete(ws), resolve())))
        },
        onClose(code, reason) {
          waiting.get(ws)?.()
          ws.close(mayClose(code) ? code : CLOSED.gone, reason)
        },
      })
      go()
    },
    message(ws: ServerWebSocket<Tied>, message: string | Buffer) {
      const { stream } = ws.data
      stream.send(bytesOf(message))
      if (stream.queuedBytes > WAITING_BYTES) ws.close(1013, tooSlow)
    },
    close(ws: ServerWebSocket<Tied>, code: number, reason: string) {
      waiting.get(ws)?.()
      ws.data.stream.close(codeOf(code), reason)
    },
    drain: (ws: ServerWebSocket<Tied>) => waiting.get(ws)?.(),
  }
}

/** What a WebSocket client may close with. */
const clientMayClose = (code: number): boolean => code === 1000 || (code >= 3000 && code <= 4999)
/** So much may lie in the client's own buffer before the stream waits. */
const TO_SERVER_BYTES = 4 * 1024 * 1024

/** Ties a WebSocket that is being opened here to its stream. `opened`: the first message, once it is open. `pingMs`: whoever is there hears that often that somebody is. */
export function tieClient(socket: WebSocket, stream: MuxStream, o: { openMs: number; opened(socket: WebSocket): string; pingMs?: number }): void {
  socket.binaryType = 'arraybuffer'
  let pings: ReturnType<typeof setInterval> | undefined
  const opened = new Promise<void>((resolve) => {
    const late = setTimeout(() => socket.close(), o.openMs)
    socket.addEventListener('open', () => {
      clearTimeout(late)
      stream.send(o.opened(socket))
      if (o.pingMs) pings = setInterval(() => socket.readyState === WebSocket.OPEN && (socket as WebSocket & { ping(): void }).ping(), o.pingMs)
      resolve()
    })
    socket.addEventListener('close', () => (clearTimeout(late), clearInterval(pings), resolve()))
  })
  stream.handle({
    async onMessage(message) {
      await opened
      if (socket.readyState !== WebSocket.OPEN) return
      socket.send(message as string | Uint8Array<ArrayBuffer>)
      // the browser's client does not say when there is room again
      while (socket.bufferedAmount > TO_SERVER_BYTES && socket.readyState === WebSocket.OPEN) await Bun.sleep(5)
    },
    onClose: (code, reason) => socket.close(clientMayClose(code) ? code : 1000, reason),
  })
  socket.addEventListener('message', ({ data }) => {
    stream.send(bytesOf(data as string | ArrayBuffer))
    if (stream.queuedBytes > WAITING_BYTES) stream.close(1013, 'too slow', { now: true })
  })
  socket.addEventListener('close', ({ code, reason }) => stream.close(codeOf(code), reason))
}
