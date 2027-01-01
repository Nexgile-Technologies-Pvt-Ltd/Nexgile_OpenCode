/** The walls around an agent for people without an account (#2177), as far as they need no database: websites, networks, riddles and spellings. */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { networkOf } from '../network.ts'
import { plainValue } from '../proofs.ts'
import { makeRiddle, solvedRiddle, zerosOf } from '../riddle.ts'
import { isSiteOf, siteOf } from '../sites.ts'

describe('websites', () => {
  test.each([
    ['https://shop.example', 'https://shop.example'], [' shop.example ', 'https://shop.example'], ['HTTPS://Shop.Example/help?a=1#b', 'https://shop.example'], ['https://shop.example:8443', 'https://shop.example:8443'], ['https://shop.example:443', 'https://shop.example'],
    ['http://intranet.shop.example', 'http://intranet.shop.example'], ['https://*.shop.example', 'https://*.shop.example'], ['*.shop.example', 'https://*.shop.example'], ['http://localhost:3000', 'http://localhost:3000'], ['http://127.0.0.1:3000', 'http://127.0.0.1:3000'],
    ['https://lämpchen.example', 'https://xn--lmpchen-5wa.example'],
  ])('%s is %s', (typed, site) => expect(siteOf(typed)).toBe(site))
  test.each(['', ' ', '*', 'https://*', '*.example', 'shop', 'https://', 'ftp://shop.example', 'javascript:alert(1)', 'https://name:word@shop.example', 'https://shop.*.example', 'https://shop.example, https://evil.example', "https://shop.example' 'unsafe-inline"])('%s is none', (typed) =>
    expect(siteOf(typed)).toBeNull())

  test('a whole ending means what stands below it, and nothing that only looks like it', () => {
    const sites = ['https://shop.example', 'https://*.lamps.example', 'https://*.lamps.example:8443']
    for (const yes of ['https://shop.example', 'https://a.lamps.example', 'https://a.b.lamps.example', 'https://a.lamps.example:8443']) expect([yes, isSiteOf(sites, yes)]).toEqual([yes, true])
    for (const no of ['http://shop.example', 'https://shop.example:8443', 'https://evil.shop.example', 'https://shop.example.evil.example', 'https://lamps.example', 'https://.lamps.example', 'https://evil-lamps.example', 'https://evil.example/.lamps.example', 'https://evil.example#.lamps.example', 'http://a.lamps.example', 'null', ''])
      expect([no, isSiteOf(sites, no)]).toEqual([no, false])
  })
})

test('a network is one address of version 4, and the first half of one of version 6, however it is written', () => {
  for (const [address, network] of [
    ['203.0.113.7', '203.0.113.7'], ['::ffff:203.0.113.7', '203.0.113.7'], ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::'], ['2001:0DB8:0001:0002::9', '2001:db8:1:2::'], ['[2001:db8:1:2::1]', '2001:db8:1:2::'], ['fe80::1%eth0', 'fe80:0:0:0::'], ['::1', '0:0:0:0::'],
    // with its port, as some proxies write it: else all visitors behind one of them would be one network
    ['203.0.113.7:51234', '203.0.113.7'], ['[2001:db8:1:2::1]:51234', '2001:db8:1:2::'], ['[::ffff:203.0.113.7]:51234', '203.0.113.7'],
    ['203.0.113.300', 'unknown'], ['nonsense', 'unknown'], ['', 'unknown'], ['1:2:3', 'unknown'], ['1::2::3', 'unknown'],
  ]) expect([address, networkOf(address!)]).toEqual([address, network])
})

test('an address and a number are the same in every way in which people write them', () => {
  expect(plainValue('email', ' Nora@Visitor.TEST ')).toBe(plainValue('email', '\u{200B}nora@visitor.test\u{2060}'))
  for (const typed of ['K-5512', 'k 5512', 'k5512', 'Ｋ-５５１２', 'K.55/12', 'K\u{2011}5512', 'K–55−12', 'K-5512\u{200B}', '\u{FEFF}K-55\u{AD}12\u{A0}']) expect(plainValue('number', typed)).toBe('K5512')
})

describe('a riddle', () => {
  const keys = { current: 'one', keys: new Map([['one', new Uint8Array(32).fill(7)]]) } as unknown as Parameters<typeof makeRiddle>[0]
  const now = new Date('2026-12-31T10:00:00Z')
  const answerOf = (text: string, bits: number): string => {
    for (let n = 0; ; n++) if (zerosOf(createHash('sha256').update(`${text}:${n.toString(36)}`).digest()) >= bits) return n.toString(36)
  }
  const riddle = makeRiddle(keys, { whom: 'area help network', bits: 10, now })
  const answer = answerOf(riddle.text, 10)
  const tries = (more: object = {}) => solvedRiddle(keys, { text: riddle.text, answer, whom: 'area help network', atLeast: 10, now, ...more })

  test('counts for whom it was made, as hard as it has to be now, and for five minutes', () => {
    expect(tries()).toBeString()
    expect(tries({ now: new Date(now.getTime() + 299_000) })).toBeString()
    expect(tries({ now: new Date(now.getTime() + 301_000) })).toBeNull()
    expect(tries({ whom: 'area help other' })).toBeNull()
    expect(tries({ atLeast: 15 })).toBeNull()
  })
  test('nobody makes one for themselves or an easier one', () => {
    const [id, until, bits, seal] = riddle.text.split('.')
    for (const text of [`${id}.${until}.1.${seal}`, `${id}.zzzzzzzz.${bits}.${seal}`, `other.${until}.${bits}.${seal}`, `${id}.${until}.${bits}`, `${riddle.text}.x`, '', '...']) expect([text, tries({ text, answer: answerOf(text, 10) })]).toEqual([text, null])
    for (const wrong of ['', 'zzz', 'ZZ', `${answer} `, 'a'.repeat(20)]) expect([wrong, tries({ answer: wrong })]).toEqual([wrong, null])
  })
  test('each one is another one', () => expect(makeRiddle(keys, { whom: 'a', bits: 10, now }).text).not.toBe(makeRiddle(keys, { whom: 'a', bits: 10, now }).text))
  test('zeros are counted over whole bytes', () => {
    expect([zerosOf(Uint8Array.of(0b10000000)), zerosOf(Uint8Array.of(0, 0b00010000)), zerosOf(Uint8Array.of(0, 0))]).toEqual([0, 11, 16])
  })
})
