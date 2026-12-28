/** An address that somebody typed leads to no system that nobody opened (OPN-2). */
import { describe, expect, test } from 'bun:test'
import { isNamed, reachOf, wayTo } from '../inside.ts'

const NO_ENV = {}
const says = (...numbers: string[]) => ({ insideHosts: [], env: NO_ENV, lookup: async () => numbers })

describe('where a number is', () => {
  test.each([
    ['8.8.8.8', 'outside'], ['172.15.0.1', 'outside'], ['172.32.0.1', 'outside'], ['100.63.255.255', 'outside'], ['2a00:1450::5', 'outside'],
    ['10.0.0.7', 'inside'], ['172.16.0.1', 'inside'], ['172.31.255.255', 'inside'], ['192.168.1.1', 'inside'], ['100.64.0.1', 'inside'], ['127.0.0.1', 'inside'], ['127.9.9.9', 'inside'], ['::1', 'inside'], ['fd12::1', 'inside'],
    ['169.254.169.254', 'never'], ['0.0.0.0', 'never'], ['100.100.100.200', 'never'], ['255.255.255.255', 'never'], ['224.0.0.1', 'never'], ['::', 'never'], ['fe80::1', 'never'], ['fd00:ec2::254', 'never'], ['no number', 'never'],
    // an old number in a new one is the old one
    ['::ffff:10.0.0.7', 'inside'], ['::ffff:a00:7', 'inside'], ['::ffff:169.254.169.254', 'never'], ['64:ff9b::a9fe:a9fe', 'never'], ['64:ff9b::808:808', 'outside'], ['2002:a00:7::1', 'inside'], ['::a00:7', 'inside'],
  ] as const)('%s: %s', (ip, reach) => expect(reachOf(ip)).toBe(reach))
})

describe('the way to an address', () => {
  test('outside: to the number that was looked at, with the name for the certificate and for the host', async () => {
    expect(await wayTo(new URL('https://erp.acme.test:8443/agents?x=1'), says('203.0.113.7'))).toEqual({
      kind: 'open', url: 'https://203.0.113.7:8443/agents?x=1', init: { headers: { host: 'erp.acme.test:8443' }, proxy: false, tls: { serverName: 'erp.acme.test' } },
    })
    expect(await wayTo(new URL('https://erp.acme.test/a'), says('2a00:1450::5'))).toMatchObject({ kind: 'open', url: 'https://[2a00:1450::5]/a', init: { headers: { host: 'erp.acme.test' } } })
  })

  test('inside: only when the settings name the host, and one number of several is enough to refuse it', async () => {
    const url = new URL('https://erp.acme.test/agents')
    expect(await wayTo(url, says('10.0.0.7'))).toEqual({ kind: 'closed', why: 'inside' })
    expect(await wayTo(url, says('203.0.113.7', '10.0.0.7'))).toEqual({ kind: 'closed', why: 'inside' })
    expect(await wayTo(url, { ...says('10.0.0.7'), insideHosts: ['.acme.test'] })).toMatchObject({ kind: 'open', url: 'https://10.0.0.7/agents' })
    expect(await wayTo(url, { ...says('10.0.0.7'), insideHosts: ['other.test'] })).toEqual({ kind: 'closed', why: 'inside' })
  })

  test('the numbers of a machine in a cloud, and of nobody, open for no setting', async () => {
    for (const number of ['169.254.169.254', '0.0.0.0', '::ffff:a9fe:a9fe']) expect(await wayTo(new URL('https://erp.acme.test/'), { ...says(number), insideHosts: ['*', 'erp.acme.test'] })).toEqual({ kind: 'closed', why: 'never' })
    expect(await wayTo(new URL('http://metadata.google.internal/x'), { ...says('203.0.113.7'), insideHosts: ['*'] })).toEqual({ kind: 'closed', why: 'never' })
  })

  test.each(['https://127.0.0.1/', 'https://localhost/', 'https://a.localhost/', 'https://localhost./', 'https://[::1]/', 'https://2130706433/', 'https://0x7f.1/', 'https://127.1/', 'https://[::ffff:127.0.0.1]/', 'https://0177.0.0.1/'])('this machine in every spelling: %s', async (text) => {
    expect(await wayTo(new URL(text), says('203.0.113.7'))).toEqual({ kind: 'closed', why: 'inside' })
  })

  test('a name that nobody knows, now or because the service for names is away', async () => {
    expect(await wayTo(new URL('https://gone.acme.test/'), says())).toEqual({ kind: 'closed', why: 'unknown' })
    expect(await wayTo(new URL('https://gone.acme.test/'), { insideHosts: [], env: NO_ENV, lookup: async () => { throw new Error('away') } })).toEqual({ kind: 'closed', why: 'unknown' })
  })

  test('through the proxy of the company the address stays as it is, and a host inside is refused all the same', async () => {
    const env = { HTTPS_PROXY: 'http://proxy.test:3128', NO_PROXY: 'direct.test' }
    expect(await wayTo(new URL('https://erp.acme.test/a'), { ...says(), env })).toEqual({ kind: 'open', url: 'https://erp.acme.test/a', init: { headers: {} } })
    expect(await wayTo(new URL('https://erp.acme.test/a'), { ...says('10.0.0.7'), env })).toEqual({ kind: 'closed', why: 'inside' })
    expect(await wayTo(new URL('https://below.direct.test/a'), { ...says('203.0.113.7'), env })).toMatchObject({ kind: 'open', url: 'https://203.0.113.7/a', init: { proxy: false } })
  })
})

test('a list of hosts: a name, all below one, and one with its port', () => {
  const url = new URL('https://erp.acme.test:8443/')
  for (const list of [['erp.acme.test'], ['ERP.acme.test'], ['.acme.test'], ['erp.acme.test:8443']]) expect(isNamed(list, url)).toBe(true)
  for (const list of [[], ['acme.test'], ['erp.acme.test:443'], ['.me.test'], ['rp.acme.test']]) expect(isNamed(list, url)).toBe(false)
})
