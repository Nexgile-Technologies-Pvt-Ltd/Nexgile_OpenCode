/**
 * `takeUpgrade` (SHW-1): an upgrade that is not for the server's own WebSockets goes to somebody else, before the server
 * looks at it. Runs a real WsRpcServer with an HTTP handler on a free port.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { connect } from 'node:net'
import WebSocket from 'ws'
import { WsRpcServer, type WsRpcServerOptions } from '../server'

let server: WsRpcServer | null = null
afterEach(async () => {
  await server?.close()
  server = null
})

async function started(options: Partial<WsRpcServerOptions>): Promise<number> {
  server = new WsRpcServer({
    host: '127.0.0.1', port: 0, requireAuth: false, validateToken: async () => true, serverId: 'test',
    httpHandler: (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      res.end('page')
    },
    ...options,
  })
  await server.listen()
  return server.port
}

/** Sends an upgrade by hand, with bytes right behind the head, and gives back what came until the socket closed. */
function rawUpgrade(port: number, path: string, behind = ''): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1')
    let got = ''
    socket.on('connect', () => socket.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n${behind}`))
    socket.on('data', d => {
      got += d.toString()
    })
    socket.on('close', () => resolve(got))
    socket.on('error', reject)
    socket.setTimeout(4000, () => socket.destroy(new Error(`nothing closed the socket, got ${JSON.stringify(got)}`)))
  })
}

const opened = (port: number, path: string): Promise<'open' | 'refused'> =>
  new Promise(resolve => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`)
    ws.on('open', () => {
      ws.close()
      resolve('open')
    })
    ws.on('error', () => resolve('refused'))
  })

describe('takeUpgrade', () => {
  it('has the socket and the bytes that came with the request, and the check of the server is not asked for it', async () => {
    const checked: string[] = []
    const port = await started({
      verifyUpgrade: req => {
        checked.push(req.url!)
        return true
      },
      takeUpgrade: (req, socket, head) => {
        if (!req.url!.startsWith('/app/')) return false
        socket.end(`HTTP/1.1 101 Mine\r\n\r\n${head.toString()}`)
        return true
      },
    })
    const answer = await rawUpgrade(port, '/app/live', 'first words')
    expect(answer.startsWith('HTTP/1.1 101 Mine')).toBe(true)
    expect(await opened(port, '/')).toBe('open')
    expect(checked).toEqual(['/'])
    expect(server!.getConnectedClientCount?.() ?? 0).toBe(0)
  })

  it('that says no leaves the request to the server, with its own check', async () => {
    const port = await started({ takeUpgrade: () => false, verifyUpgrade: req => req.url !== '/refused' })
    expect(await opened(port, '/')).toBe('open')
    expect(await opened(port, '/refused')).toBe('refused')
  })

  it('that throws closes that one socket, and the server goes on', async () => {
    const port = await started({
      takeUpgrade: req => {
        if (req.url === '/broken') throw new Error('broken')
        return false
      },
    })
    expect(await rawUpgrade(port, '/broken')).toBe('')
    expect(await opened(port, '/')).toBe('open')
    expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('page')
  })
})
