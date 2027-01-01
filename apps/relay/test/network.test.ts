/** SRC-10 (#913): every request into the network: the list of hosts, redirects, the credential, sizes and times. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { hostEntryOf, HostNotListed } from '../src/hosts.ts'
import { networkOf, NoAnswer } from '../src/network.ts'

interface Seen {
  path: string
  authorization: string | null
}
const seen: { one: Seen[]; other: Seen[] } = { one: [], other: [] }
let one: Bun.Server<undefined>
let other: Bun.Server<undefined>
beforeAll(() => {
  const answers = (list: Seen[]) => async (req: Request): Promise<Response> => {
    const url = new URL(req.url)
    list.push({ path: url.pathname, authorization: req.headers.get('authorization') })
    if (url.pathname === '/to') return new Response(null, { status: 302, headers: { location: url.searchParams.get('at')! } })
    if (url.pathname === '/large') return new Response('x'.repeat(5000))
    if (url.pathname === '/slow') {
      await Bun.sleep(400)
      return new Response('late')
    }
    if (url.pathname === '/stream') return new Response(new ReadableStream({ async start(c) { c.enqueue(new TextEncoder().encode('first ')); await Bun.sleep(300); c.enqueue(new TextEncoder().encode('second')); c.close() } }))
    return new Response(`${req.method} ${await req.text()}`)
  }
  one = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: answers(seen.one) })
  other = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: answers(seen.other) })
})
afterAll(async () => {
  await one.stop(true)
  await other.stop(true)
})
beforeEach(() => {
  seen.one.length = 0
  seen.other.length = 0
})
const of = (...servers: Bun.Server<undefined>[]) => networkOf(servers.map((s) => hostEntryOf(`127.0.0.1:${s.port}`)!))
const at = (server: Bun.Server<undefined>, path = '/') => `http://127.0.0.1:${server.port}${path}`
const signed = { headers: { Authorization: 'Bearer secret' } }

test('a host that is listed is called, with what was given', async () => {
  const res = await of(one).request(at(one, '/x'), { ...signed, method: 'POST', body: 'hello' })
  expect([res.status, res.text(), seen.one]).toEqual([200, 'POST hello', [{ path: '/x', authorization: 'Bearer secret' }]])
})

describe('a host that is not listed', () => {
  test('is not called', async () => {
    await expect(of(one).request(at(other), signed)).rejects.toBeInstanceOf(HostNotListed)
    await expect(networkOf([]).request(at(one), signed)).rejects.toBeInstanceOf(HostNotListed)
    expect([seen.one, seen.other]).toEqual([[], []])
  })
  test('is not called by a redirect either, at any step', async () => {
    const network = of(one)
    await expect(network.request(at(one, `/to?at=${encodeURIComponent(at(other, '/x'))}`), { ...signed, maxRedirects: 5 })).rejects.toBeInstanceOf(HostNotListed)
    const twice = at(one, `/to?at=${encodeURIComponent(at(other, '/x'))}`)
    await expect(network.request(at(one, `/to?at=${encodeURIComponent(twice)}`), { ...signed, maxRedirects: 5 })).rejects.toBeInstanceOf(HostNotListed)
    for (const place of ['file:///etc/passwd', 'ftp://127.0.0.1/', '//169.254.169.254/latest/meta-data']) await expect(network.request(at(one, `/to?at=${encodeURIComponent(place)}`), { maxRedirects: 5 })).rejects.toBeInstanceOf(HostNotListed)
    await Bun.sleep(50)
    expect(seen.other).toEqual([])
  })
  test('has no part of its address in the error', async () => {
    const err = await of(one).request('https://secret-host.example.test/plans').catch((e: Error) => e)
    expect(String(err)).not.toContain('secret-host')
  })
})

describe('a redirect', () => {
  test('to another listed host goes on without the credential', async () => {
    await of(one, other).request(at(one, `/to?at=${encodeURIComponent(at(other, '/x'))}`), { ...signed, maxRedirects: 1 })
    expect(seen).toEqual({ one: [{ path: '/to', authorization: 'Bearer secret' }], other: [{ path: '/x', authorization: null }] })
  })
  test('to the same one keeps it, and may be a path', async () => {
    await of(one).request(at(one, '/to?at=/y'), { ...signed, maxRedirects: 1 })
    expect(seen.one).toEqual([{ path: '/to', authorization: 'Bearer secret' }, { path: '/y', authorization: 'Bearer secret' }])
  })
  test('is the answer when none are followed, or after as many as are', async () => {
    expect((await of(one).request(at(one, '/to?at=/y'))).status).toBe(302)
    expect((await of(one).request(at(one, `/to?at=${encodeURIComponent('/to?at=/y')}`), { maxRedirects: 1 })).status).toBe(302)
    expect(seen.one.map((s) => s.path)).not.toContain('/y')
  })
})

describe('an answer', () => {
  test('that is too large, or that takes too long, is none', async () => {
    await expect(of(one).request(at(one, '/large'), { maxBytes: 4999 })).rejects.toBeInstanceOf(NoAnswer)
    expect((await of(one).request(at(one, '/large'), { maxBytes: 5000 })).body).toHaveLength(5000)
    await expect(of(one).request(at(one, '/slow'), { timeoutMs: 100 })).rejects.toMatchObject({ word: 'unreachable' })
  })
  test('that is a download has no end time once it began', async () => {
    const res = await of(one).request(at(one, '/stream'), { stream: true, timeoutMs: 200 })
    expect(await new Response(res.stream).text()).toBe('first second')
  })
  test('ends when whoever asked stops waiting', async () => {
    const stop = new AbortController()
    setTimeout(() => stop.abort(new Error('stopped')), 50)
    await expect(of(one).request(at(one, '/slow'), { signal: stop.signal })).rejects.toThrow('stopped')
  })
  test('does not come from a port where nobody is, or from a name nobody knows', async () => {
    const gone = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
    const address = at(gone)
    const list = [hostEntryOf(`127.0.0.1:${gone.port}`)!, hostEntryOf('no-such-host.invalid')!]
    await gone.stop(true)
    await expect(networkOf(list).request(address)).rejects.toMatchObject({ word: 'unreachable' })
    await expect(networkOf(list).request('http://no-such-host.invalid/')).rejects.toMatchObject({ word: 'address_unknown' })
  })
})
