/** The one rule for addresses (FIN-5). Each way out passes the same list: every-way.test.ts. */
import { describe, expect, test } from 'bun:test'
import { isNamed, judge, overHttpsProxy, overProxy, placeOf, placeOfName, plainHost } from '../addresses.ts'
import { TRIED_ADDRESSES } from '../testing/index.ts'

describe('where a number is', () => {
  test('what is no number is nowhere, and a cable at the end of one makes no address of the internet', () => {
    expect(['no number', '', '10.0.0', '1.2.3.4.5', '2606:4700::1%eth0', 'fe80::1%eth0', 'fd12::1%eth0'].map(placeOf)).toEqual(['never', 'never', 'never', 'never', 'inside', 'never', 'inside'])
  })

  test.each([
    // the edges of the nets
    ['9.255.255.255', 'outside'], ['11.0.0.0', 'outside'], ['172.15.255.255', 'outside'], ['172.32.0.0', 'outside'], ['100.63.255.255', 'outside'], ['100.128.0.0', 'outside'], ['169.253.255.255', 'outside'], ['169.255.0.0', 'outside'],
    ['198.17.255.255', 'outside'], ['198.20.0.0', 'outside'], ['223.255.255.255', 'outside'], ['100.100.100.199', 'inside'], ['100.100.100.201', 'inside'], ['168.63.129.15', 'outside'], ['168.63.129.17', 'outside'], ['1.0.0.0', 'outside'], ['0.255.255.255', 'never'],
    ['1fff:ffff::', 'inside'], ['2000::', 'outside'], ['3ffe::', 'outside'], ['4000::', 'inside'], ['2001:200::', 'outside'], ['2001:1ff::', 'inside'], ['2003::', 'outside'], ['fbff::', 'inside'], ['fe7f::', 'inside'],
  ] as const)('%s: %s', (ip, place) => expect(placeOf(ip)).toBe(place))

  test('an old number in a new one is that one, and only a translated one may be outside', () => {
    const [no, ok] = [['127.0.0.1', '10.0.0.7', '8.8.8.8'], ['169.254.169.254', '0.0.0.0', '224.0.0.1']]
    const hex = (ip: string) => ip.split('.').map(Number).reduce((all, one, i) => all + (i === 2 ? ':' : '') + one.toString(16).padStart(2, '0'), '')
    for (const ip of [...no, ...ok]) {
      const worst = ok.includes(ip) ? 'never' : 'inside'
      for (const inNew of [`::ffff:${ip}`, `::ffff:${hex(ip)}`, `0:0:0:0:0:ffff:${hex(ip)}`, `::ffff:0:${hex(ip)}`, `2002:${hex(ip)}::1`]) expect([inNew, placeOf(inNew)]).toEqual([inNew, worst])
      expect([ip, placeOf(`64:ff9b::${hex(ip)}`)]).toEqual([ip, placeOf(ip)])
    }
    // a net of the company's own that translates says nothing about where it leads
    expect([placeOf('64:ff9b:1::808:808'), placeOf('64:ff9b:0:1::808:808')]).toEqual(['inside', 'inside'])
  })
})

test('what a name says by itself', () => {
  const said = ['shop.example.com', 'internal.example.com', 'corp.example', 'localhost', 'a.localhost', 'intranet', 'db.corp', 'x.internal', 'metadata.google.internal', '10.0.0.7', '8.8.8.8', '169.254.169.254'].map(placeOfName)
  expect(said).toEqual([null, null, null, 'inside', 'inside', 'inside', 'inside', 'inside', 'never', 'inside', 'outside', 'never'])
  expect(['0x7f.1', '[::1]', 'A.Example.COM.', '2130706433', 'bücher.example:8443'].map(plainHost)).toEqual(['127.0.0.1', '::1', 'a.example.com', '127.0.0.1', 'xn--bcher-kva.example'])
})

describe('whether a host may be called', () => {
  const at = (numbers: string[], known: Partial<{ isNamed: boolean; isOverProxy: boolean }> = {}, name = 'shop.example.com') => judge(name, numbers, { isNamed: false, isOverProxy: false, ...known })

  test('one number that may not is enough, wherever it stands', () => {
    expect([at(['8.8.8.8']), at(['8.8.8.8', '10.0.0.7']), at(['10.0.0.7', '8.8.8.8']), at(['10.0.0.7', '169.254.169.254'])]).toEqual(['open', 'inside', 'inside', 'never'])
  })
  test('a host that the settings name, and what they cannot open', () => {
    expect([at(['10.0.0.7'], { isNamed: true }), at(['169.254.169.254'], { isNamed: true }), at(['8.8.8.8'], { isNamed: true }, 'metadata.google.internal')]).toEqual(['open', 'never', 'never'])
  })
  test('a name that nobody knows here: the proxy may know it, but not what is no name of the internet', () => {
    expect([at([]), at([], { isNamed: true }), at([], { isOverProxy: true }), at([], { isOverProxy: true }, 'wiki.corp'), at([], { isOverProxy: true }, 'intranet'), at([], { isOverProxy: true, isNamed: true }, 'intranet'), at(['10.0.0.7'], { isOverProxy: true })])
      .toEqual(['unknown', 'unknown', 'open', 'inside', 'inside', 'open', 'inside'])
  })
})

test('a list of hosts: a name, all below one, and one with its port', () => {
  const url = new URL('https://erp.acme.test:8443/')
  for (const list of [['erp.acme.test'], ['ERP.acme.test'], ['.acme.test'], ['*.acme.test'], ['erp.acme.test:8443'], ['*']]) expect([list, isNamed(list, url)]).toEqual([list, true])
  for (const list of [[], ['acme.test'], ['erp.acme.test:443'], ['.me.test'], ['*.me.test'], ['*.erp.acme.test'], ['rp.acme.test']]) expect([list, isNamed(list, url)]).toEqual([list, false])
  expect([isNamed(['::1'], new URL('https://[::1]/')), isNamed(['127.0.0.1'], new URL('https://127.1/')), isNamed(['.acme.test'], new URL('https://acme.test./'))]).toEqual([true, true, true])
})

test('which addresses the proxy of the environment finds, as Bun reads it', () => {
  const env = { HTTPS_PROXY: 'http://proxy.example.com:3128', NO_PROXY: 'localhost, .corp.example.com,*.lab.example.com,db.example.com,old.example.com:81' }
  expect(['tools.example.com', 'x-db.example.com', 'localhost', 'corp.example.com', 'a.corp.example.com', 'b.lab.example.com', 'DB.example.com', 'a.db.example.com', 'old.example.com'].map((host) => overHttpsProxy(host, env))).toEqual([true, true, false, false, false, false, false, false, true])
  expect([overHttpsProxy('a.example.com', {}), overHttpsProxy('a.example.com', { https_proxy: 'http://p' }), overHttpsProxy('a.example.com', { HTTPS_PROXY: 'http://p', NO_PROXY: '*' })]).toEqual([false, true, false])
  const plain = new URL('http://a.example.com/')
  expect([overProxy(plain, env), overProxy(plain, { http_proxy: 'http://p' }), overProxy(new URL('http://old.example.com:81/'), { ...env, HTTP_PROXY: 'http://p' })]).toEqual([false, true, false])
})

test('the list for every way holds each kind more than once', () => {
  const count = (is: string) => TRIED_ADDRESSES.filter((one) => one.is === is).length
  expect([count('outside'), count('inside'), count('never')].every((many) => many > 10)).toBe(true)
  expect(TRIED_ADDRESSES.length).toBeGreaterThan(80)
})
