/** MCH-9 (#2334): the two ends of a WebSocket as the connection below the streams (./mux.ts). */
import type { ServerWebSocket } from 'bun'
import type { Wire } from './mux.ts'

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
