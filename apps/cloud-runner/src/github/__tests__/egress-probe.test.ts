/**
 * RUN-19: why the network gateway refused a Git host. Which proxy a URL goes through (`HTTPS_PROXY`/`HTTP_PROXY`,
 * `NO_PROXY`); the runner's own `CONNECT` reads RUN-09's `X-Nexgile-Egress-Reason` from a refusal; an allowed
 * CONNECT, no proxy, a proxy that is down or silent answer null; nothing is sent past the CONNECT.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import net from 'node:net'
import { egressRefusal, proxyFor } from '../egress-probe.ts'

const servers: net.Server[] = []
afterEach(() => {
  for (const s of servers.splice(0)) s.close()
})

/** A proxy that answers each CONNECT with `answer`; records what it received. */
async function proxy(answer: (request: string) => string | null): Promise<{ url: string; received: string[] }> {
  const received: string[] = []
  const server = net.createServer(socket => {
    let head = ''
    socket.on('data', chunk => {
      head += chunk.toString('latin1')
      if (!head.includes('\r\n\r\n')) return
      received.push(head)
      const reply = answer(head)
      if (reply !== null) socket.write(reply)
    })
    socket.on('error', () => {})
  })
  servers.push(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`, received }
}

describe('proxyFor', () => {
  test('HTTPS_PROXY for https, HTTP_PROXY for http, lower-case names too; NO_PROXY by host or domain', () => {
    const env = { HTTPS_PROXY: 'http://gw:3128', http_proxy: 'gw2:8080', NO_PROXY: 'localhost, .internal.example, exact.example.com' }
    expect(proxyFor(new URL('https://gitlab.com/a.git'), env)?.href).toBe('http://gw:3128/')
    expect(proxyFor(new URL('http://git.example.org/a.git'), env)?.href).toBe('http://gw2:8080/')
    expect(proxyFor(new URL('https://localhost/a'), env)).toBeNull()
    expect(proxyFor(new URL('https://git.internal.example/a'), env)).toBeNull()
    expect(proxyFor(new URL('https://internal.example/a'), env)).toBeNull()
    expect(proxyFor(new URL('https://exact.example.com/a'), env)).toBeNull()
    expect(proxyFor(new URL('https://sub.exact.example.com/a'), env)).toBeNull()
    expect(proxyFor(new URL('https://notexact.example.com/a'), env)?.host).toBe('gw:3128')
    expect(proxyFor(new URL('https://gitlab.com/a'), { ...env, NO_PROXY: '*' })).toBeNull()
    expect(proxyFor(new URL('https://gitlab.com/a'), {})).toBeNull()
    // Only a plain HTTP proxy is spoken to
    expect(proxyFor(new URL('https://gitlab.com/a'), { HTTPS_PROXY: 'https://gw:3128' })).toBeNull()
    expect(proxyFor(new URL('https://gitlab.com/a'), { HTTPS_PROXY: '::not a url::' })).toBeNull()
  })
})

describe('egressRefusal', () => {
  test("a refusal's reason is read; the CONNECT names the host and port, with the proxy's credentials, and nothing more is sent", async () => {
    const p = await proxy(() => 'HTTP/1.1 403 Forbidden\r\nX-Nexgile-Egress-Reason: not_allowed\r\nContent-Length: 0\r\n\r\n')
    const env = { HTTPS_PROXY: p.url.replace('http://', 'http://run%40ner:s3cret@') }
    expect(await egressRefusal('https://gitlab.example.com/acme/api.git/info/refs?service=git-upload-pack', env)).toBe('not_allowed')
    expect(p.received).toHaveLength(1)
    const request = p.received[0]!
    expect(request.startsWith('CONNECT gitlab.example.com:443 HTTP/1.1\r\nHost: gitlab.example.com:443\r\n')).toBe(true)
    expect(request).toContain(`Proxy-Authorization: Basic ${Buffer.from('run@ner:s3cret').toString('base64')}`)
    expect(request).not.toContain('acme')
    expect(await egressRefusal('http://git.example.org:8080/x.git', { HTTP_PROXY: p.url })).toBe('not_allowed')
    expect(p.received[1]!.startsWith('CONNECT git.example.org:8080 ')).toBe(true)
  })

  test('other reasons pass through; a refusal without the header, an allowed CONNECT, no proxy, a proxy down or silent answer null', async () => {
    const limit = await proxy(() => 'HTTP/1.1 503 Service Unavailable\r\nx-nexgile-egress-reason: private_address\r\n\r\n')
    expect(await egressRefusal('https://10.0.0.5/x.git', { HTTPS_PROXY: limit.url })).toBe('private_address')
    const plain = await proxy(() => 'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n')
    expect(await egressRefusal('https://gitlab.com/x.git', { HTTPS_PROXY: plain.url })).toBeNull()
    const allowed = await proxy(() => 'HTTP/1.1 200 Connection established\r\n\r\n')
    expect(await egressRefusal('https://gitlab.com/x.git', { HTTPS_PROXY: allowed.url })).toBeNull()
    const odd = await proxy(() => 'HTTP/1.1 403 Forbidden\r\nX-Nexgile-Egress-Reason: Not Allowed; drop table\r\n\r\n')
    expect(await egressRefusal('https://gitlab.com/x.git', { HTTPS_PROXY: odd.url })).toBeNull()
    expect(await egressRefusal('https://gitlab.com/x.git', {})).toBeNull()
    expect(await egressRefusal('not a url', { HTTPS_PROXY: allowed.url })).toBeNull()
    const closed = await proxy(() => null)
    servers.pop()!.close()
    expect(await egressRefusal('https://gitlab.com/x.git', { HTTPS_PROXY: closed.url })).toBeNull()
    const silent = await proxy(() => null)
    const started = Date.now()
    expect(await egressRefusal('https://gitlab.com/x.git', { HTTPS_PROXY: silent.url }, 200)).toBeNull()
    expect(Date.now() - started).toBeLessThan(2_000)
  })
})
