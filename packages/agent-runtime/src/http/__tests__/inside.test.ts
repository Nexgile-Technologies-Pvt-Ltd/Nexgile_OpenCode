/** An address that somebody typed leads to no system that nobody opened (OPN-2). */
import { describe, expect, test } from 'bun:test'
import { overProxy } from '../addresses.ts'
import { byWay, wayTo } from '../inside.ts'

const says = (...numbers: string[]) => ({ insideHosts: [], isOverProxy: () => false, lookup: async () => numbers })

describe('the way to an address', () => {
  test('outside: to the number that was looked at, with the name for the certificate and for the host', async () => {
    expect(await wayTo(new URL('https://erp.acme.test:8443/agents?x=1'), says('93.184.215.14'))).toEqual({
      kind: 'open', url: 'https://93.184.215.14:8443/agents?x=1', init: { headers: { host: 'erp.acme.test:8443' }, proxy: false, asked: 'https://erp.acme.test:8443/agents?x=1', tls: { serverName: 'erp.acme.test' } },
    })
    expect(await wayTo(new URL('https://erp.acme.test/a'), says('2a00:1450::5'))).toMatchObject({ kind: 'open', url: 'https://[2a00:1450::5]/a', init: { headers: { host: 'erp.acme.test' } } })
  })

  test('inside: only when the settings name the host, and one number of several is enough to refuse it', async () => {
    const url = new URL('https://erp.acme.test/agents')
    expect(await wayTo(url, says('10.0.0.7'))).toEqual({ kind: 'closed', why: 'inside' })
    expect(await wayTo(url, says('93.184.215.14', '10.0.0.7'))).toEqual({ kind: 'closed', why: 'inside' })
    expect(await wayTo(url, { ...says('10.0.0.7'), insideHosts: ['.acme.test'] })).toMatchObject({ kind: 'open', url: 'https://10.0.0.7/agents' })
    expect(await wayTo(url, { ...says('10.0.0.7'), insideHosts: ['other.test'] })).toEqual({ kind: 'closed', why: 'inside' })
  })

  test('the numbers of a machine in a cloud, and of nobody, open for no setting', async () => {
    for (const number of ['169.254.169.254', '0.0.0.0', '::ffff:a9fe:a9fe']) expect(await wayTo(new URL('https://erp.acme.test/'), { ...says(number), insideHosts: ['*', 'erp.acme.test'] })).toEqual({ kind: 'closed', why: 'never' })
    expect(await wayTo(new URL('http://metadata.google.internal/x'), { ...says('93.184.215.14'), insideHosts: ['*'] })).toEqual({ kind: 'closed', why: 'never' })
  })

  test.each(['https://127.0.0.1/', 'https://localhost/', 'https://a.localhost/', 'https://localhost./', 'https://[::1]/', 'https://2130706433/', 'https://0x7f.1/', 'https://127.1/', 'https://[::ffff:127.0.0.1]/', 'https://0177.0.0.1/'])('this machine in every spelling: %s', async (text) => {
    expect(await wayTo(new URL(text), says('93.184.215.14'))).toEqual({ kind: 'closed', why: 'inside' })
  })

  test('a name that nobody knows, now or because the service for names is away', async () => {
    expect(await wayTo(new URL('https://gone.acme.test/'), says())).toEqual({ kind: 'closed', why: 'unknown' })
    expect(await wayTo(new URL('https://gone.acme.test/'), { insideHosts: [], isOverProxy: () => false, lookup: async () => { throw new Error('away') } })).toEqual({ kind: 'closed', why: 'unknown' })
  })

  test('through the proxy of the company the address stays as it is, and a host inside is refused all the same', async () => {
    const env = { HTTPS_PROXY: 'http://proxy.test:3128', NO_PROXY: 'direct.test' }
    const isOverProxy = (url: URL) => overProxy(url, env)
    expect(await wayTo(new URL('https://erp.acme.test/a'), { ...says(), isOverProxy })).toEqual({ kind: 'open', url: 'https://erp.acme.test/a', init: { headers: {} } })
    expect(await wayTo(new URL('https://erp.acme.test/a'), { ...says('10.0.0.7'), isOverProxy })).toEqual({ kind: 'closed', why: 'inside' })
    expect(await wayTo(new URL('https://below.direct.test/a'), { ...says('93.184.215.14'), isOverProxy })).toMatchObject({ kind: 'open', url: 'https://93.184.215.14/a', init: { proxy: false } })
  })

  test('nobody asks the proxy for a name that is none of the internet, unless the settings name it', async () => {
    for (const text of ['https://intranet/', 'https://wiki.corp/', 'https://db.prod.internal/']) {
      const url = new URL(text)
      expect([text, await wayTo(url, { ...says(), isOverProxy: () => true })]).toEqual([text, { kind: 'closed', why: 'inside' }])
      expect(await wayTo(url, { ...says(), isOverProxy: () => true, insideHosts: [url.hostname] })).toEqual({ kind: 'open', url: text, init: { headers: {} } })
    }
  })

  test('no header of the caller takes the place of the host', async () => {
    const way = await wayTo(new URL('https://erp.acme.test/a'), says('93.184.215.14'))
    if (way.kind !== 'open') throw new Error('closed')
    expect(byWay(way, { method: 'POST', headers: { host: 'other.test', 'x-one': '1' } })).toEqual({ method: 'POST', headers: { host: 'erp.acme.test', 'x-one': '1' }, proxy: false, asked: 'https://erp.acme.test/a', tls: { serverName: 'erp.acme.test' } } as RequestInit)
  })
})
