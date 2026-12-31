/** WIS-4 (#2366): which machines a connection may reach. What somebody types as an address must not lead into the network of the platform, whatever its name says. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { addressesOf, lineOf } from '../line.ts'

const known: Record<string, string[]> = { 'db.example.com': ['93.184.216.34'], 'two.example.com': ['93.184.216.34', '10.0.0.7'], 'inside.example.com': ['169.254.169.254'], 'here.example.com': ['127.0.0.1'] }
const resolve = async (host: string) => { const found = known[host]; if (!found) throw new Error('ENOTFOUND'); return found }
const closed = { allowPrivate: [], resolve }
const HERE = { allowPrivate: ['127.0.0.0/8'], resolve }

describe('an address', () => {
  test('inside of a private network is not called, by its number or by a name, and one of several is enough for a no', async () => {
    for (const host of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '[::1]', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', 'two.example.com', 'inside.example.com', 'here.example.com']) {
      const { code, message } = (await addressesOf(host, closed, false).then(() => ({ code: 'called', message: '' }), (error: unknown) => error)) as { code: string; message: string }
      expect([host, code, message.includes('private network')]).toEqual([host, 'not_reachable', true])
    }
    expect(await addressesOf('DB.example.com', closed, false)).toEqual(['93.184.216.34'])
    await expect(addressesOf('nobody.example.com', closed, false)).rejects.toThrow('is not known')
  })

  test('that the operator named is called, also without encryption; without encryption nothing in the open network is', async () => {
    expect(await addressesOf('here.example.com', HERE, true)).toEqual(['127.0.0.1'])
    await expect(addressesOf('10.0.0.1', HERE, false)).rejects.toThrow('private network')
    await expect(addressesOf('db.example.com', HERE, true)).rejects.toThrow('only called on an encrypted connection')
  })
})

describe('a call over HTTP', () => {
  let server: ReturnType<typeof Bun.serve>
  const came: string[] = []
  beforeAll(() => {
    server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => {
      const { pathname } = new URL(request.url)
      came.push(`${request.headers.get('host')} ${pathname}`)
      return pathname === '/away' ? Response.redirect('/elsewhere', 302) : new Response('here')
    } })
  })
  afterAll(() => server.stop(true))
  const call = (url: string, rules: Parameters<typeof lineOf>[0] = HERE, isPlain = true) => lineOf(rules, { isPlain }).fetch(url, {})

  test('goes to the address that was looked at, under the name that was asked for, and follows nobody elsewhere', async () => {
    const answer = await call(`http://here.example.com:${server.port}/away`)
    expect([answer.status, came]).toEqual([302, [`here.example.com:${server.port} /away`]])
  })

  test('is not made without encryption, with an account in the address, with another protocol, or into the network of the platform', async () => {
    came.length = 0
    await expect(call(`http://here.example.com:${server.port}/`, HERE, false)).rejects.toThrow('only called on an encrypted connection')
    await expect(call(`http://who:word@here.example.com:${server.port}/`)).rejects.toThrow('not called')
    await expect(call('file:///etc/passwd')).rejects.toThrow('not called')
    await expect(call(`http://here.example.com:${server.port}/`, closed)).rejects.toThrow('private network')
    await expect(call('https://inside.example.com/latest/meta-data', closed, false)).rejects.toThrow('private network')
    await Bun.sleep(50)
    expect(came).toEqual([])
  })

  test('of a driver opens no socket to such a machine either', async () => {
    const { signal } = new AbortController()
    await expect(lineOf(closed, { isPlain: false }).connect({ host: 'here.example.com', port: server.port! }, signal)).rejects.toThrow('private network')
    const socket = await lineOf(HERE, { isPlain: true }).connect({ host: 'here.example.com', port: server.port! }, signal)
    expect(socket.remoteAddress).toBe('127.0.0.1')
    socket.destroy()
  })
})
