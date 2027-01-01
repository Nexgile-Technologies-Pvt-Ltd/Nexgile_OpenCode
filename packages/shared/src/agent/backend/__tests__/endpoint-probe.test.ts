import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createServer, type Server } from 'node:net'
import { isLoopbackUrl, probeLocalEndpoint, saysNobodyListens } from '../endpoint-probe.ts'

/** A port nothing listens on: bind one, note it, close it. */
async function freePort(): Promise<number> {
  const server: Server = createServer()
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  await new Promise<void>(resolve => server.close(() => resolve()))
  return port
}

describe('probeLocalEndpoint', () => {
  let http: ReturnType<typeof Bun.serve>
  let requests = 0
  beforeAll(() => {
    http = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => { requests++; return new Response('not here', { status: 404 }) } })
  })
  afterAll(() => { http.stop(true) })

  it('only treats loopback addresses as local', () => {
    expect(isLoopbackUrl('http://127.0.0.1:11434/v1')).toBe(true)
    expect(isLoopbackUrl('http://localhost:1234')).toBe(true)
    expect(isLoopbackUrl('http://[::1]:8000/v1')).toBe(true)
    expect(isLoopbackUrl('https://api.example.com/v1')).toBe(false)
    expect(isLoopbackUrl('http://10.0.0.5:8000')).toBe(false)
    expect(isLoopbackUrl('not a url')).toBe(false)
  })

  it('names the address when nothing listens on a local port', async () => {
    const url = `http://127.0.0.1:${await freePort()}/v1`
    const message = await probeLocalEndpoint(url)
    expect(message).toContain(url)
    expect(message).toContain('connection refused')
  })

  it('passes a server that accepts the connection, and sends it no request', async () => {
    expect(await probeLocalEndpoint(`http://127.0.0.1:${http.port}/v1`)).toBeNull()
    expect(await probeLocalEndpoint(`http://localhost:${http.port}/v1`)).toBeNull()
    expect(requests).toBe(0)
  })

  it('names localhost when neither IPv4 nor IPv6 answers', async () => {
    const port = await freePort()
    expect(await probeLocalEndpoint(`http://localhost:${port}/v1`)).toContain('connection refused')
  })

  it('takes a computer without IPv6 for one where nobody listens on ::1, and a server that is slow or resets for one that is there', () => {
    expect(['ECONNREFUSED', 'EAFNOSUPPORT', 'EADDRNOTAVAIL'].map(saysNobodyListens)).toEqual([true, true, true])
    expect(['ETIMEDOUT', 'ECONNRESET', 'EACCES', undefined].map(saysNobodyListens)).toEqual([false, false, false, false])
  })

  it('never probes remote hosts or empty URLs', async () => {
    expect(await probeLocalEndpoint('https://unreachable.invalid/v1')).toBeNull()
    expect(await probeLocalEndpoint(undefined)).toBeNull()
    expect(await probeLocalEndpoint('  ')).toBeNull()
  })
})
