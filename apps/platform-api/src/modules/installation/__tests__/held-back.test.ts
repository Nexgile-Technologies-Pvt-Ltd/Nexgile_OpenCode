/** CTL-10: a call that the network of the company holds back says so, and is not told as a host that is down. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { createServer, type AddressInfo } from 'node:net'
import { safeFetch, SafeFetchError } from '../../../http/safe-fetch.ts'
import { onHeldBack } from '../gate.ts'
import { heldBack } from '../held-back.ts'

const HOST = 'https://tickets.nowhere.test/api'
const coded = (code: string, message = '') => Object.assign(new Error(message), { code })

describe('why a call was held back', () => {
  const env = { HTTPS_PROXY: 'http://proxy.acme.test:3128', NO_PROXY: 'near.acme.test' }
  const why = (error: unknown, address = HOST, with_: Record<string, string> = env) => heldBack(error, address, with_)?.why ?? null

  test('the proxy says no, wants a login or is away, and a certificate of nobody', () => {
    expect(why(coded('ERR_PROXY_TUNNEL', 'Proxy refused to open a tunnel: 403 Forbidden'))).toBe('proxy_refused')
    expect(why(coded('ERR_PROXY_TUNNEL', 'Proxy refused to open a tunnel: 407 Proxy Authentication Required'))).toBe('proxy_login')
    for (const code of ['ECONNREFUSED', 'ConnectionRefused', 'ENOTFOUND', 'EAI_AGAIN', 'FailedToOpenSocket']) expect([code, why(coded(code))]).toEqual([code, 'proxy_away'])
    for (const code of ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID']) expect([code, why(coded(code), HOST, {})]).toEqual([code, 'certificate'])
  })

  test('a host that does not answer itself is none of them', () => {
    expect([why(coded('ECONNREFUSED'), 'https://near.acme.test/x'), why(coded('ENOTFOUND'), HOST, {}), why(coded('ECONNRESET')), why(new Error('no')), why(null)]).toEqual([null, null, null, null, null])
  })
})

describe('a call through a made-up proxy', () => {
  let answer = ''
  const proxy = createServer((socket) => socket.on('error', () => {}).once('data', () => socket.end(`HTTP/1.1 ${answer}\r\nContent-Length: 0\r\n\r\n`)))
  const names = ['HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy'] as const
  const before = Object.fromEntries(names.map((name) => [name, process.env[name]]))
  let address = ''
  const heard: string[] = []
  beforeAll(async () => {
    await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done))
    address = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
    for (const name of names) delete process.env[name]
    onHeldBack((host, why) => void heard.push(`${host} ${why}`))
  })
  afterEach(() => void (heard.length = 0))
  afterAll(() => {
    onHeldBack(() => {})
    proxy.close()
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value
  })

  test.each([
    ['403 Forbidden', 'proxy_refused', 'does not let the call through'],
    ['407 Proxy Authentication Required', 'proxy_login', 'asks for a login'],
    [null, 'proxy_away', 'cannot be reached'],
  ] as const)('%p', async (said, why, words) => {
    answer = said ?? ''
    process.env.HTTPS_PROXY = said === null ? 'http://127.0.0.1:1' : address
    const failed = await safeFetch(HOST, { out: 'sources', resolve: async () => ['93.184.216.34'] }).catch((error: unknown) => error)
    expect(failed).toBeInstanceOf(SafeFetchError)
    expect(failed).toMatchObject({ reason: 'network', detail: why, message: expect.stringContaining(words) })
    expect(heard).toEqual([`tickets.nowhere.test ${why}`])
  })
})
