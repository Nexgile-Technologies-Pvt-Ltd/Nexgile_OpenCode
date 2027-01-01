import { BlockList, isIP } from 'node:net'
import { describe, expect, test } from 'bun:test'
import { AddressSet, isPrivateRange, narrowestOf, rangeOf, readAddress, readRange, writeAddress, type Range } from '../src/ip-ranges.ts'

const range = (text: string): Range => {
  const read = readRange(text)
  if (typeof read === 'string') throw new Error(`${text}: ${read}`)
  return read
}
const address = (text: string) => readAddress(text)!

describe('an address', () => {
  test('is read in each way to write it, and written in the shortest', () => {
    for (const [typed, written] of [
      ['192.0.2.31', '192.0.2.31'], ['0.0.0.0', '0.0.0.0'], ['255.255.255.255', '255.255.255.255'],
      ['2001:DB8:0:0:0:0:0:1', '2001:db8::1'], ['2001:db8::1:0:0:1', '2001:db8::1:0:0:1'], ['2001:0db8:0000:0001:0000:0000:0000:0000', '2001:db8:0:1::'],
      ['::', '::'], ['::1', '::1'], ['1::', '1::'], ['2001:db8:0:1:1:1:1:1', '2001:db8:0:1:1:1:1:1'], ['64:ff9b::192.0.2.33', '64:ff9b::c000:221'],
      ['::ffff:192.0.2.31', '192.0.2.31'], ['::FFFF:c000:021f', '192.0.2.31'],
    ] as const) expect([typed, writeAddress(address(typed))]).toEqual([typed, written])
  })

  test('is nothing else', () => {
    for (const typed of ['', ' ', '192.0.2', '192.0.2.256', '192.0.2.1.1', '192.0.2.01', '0x7f.0.0.1', '3221226015', '192.0.2.31 ', 'office.acme.test', '1.2.3.-4', '１.2.3.4',
      ':', ':::', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '1::2::3', '12345::', 'g::', '2001:db8::1%eth0', '[::1]', '::1.2.3', '1:2:3:4:5:6:7::8:9', ':1:2:3:4:5:6:7', 'unknown', `${'0'.repeat(50)}::1`])
      expect([typed, readAddress(typed)]).toEqual([typed, null])
  })

  test('is what the runtime takes for one, over 20,000 made-up ones', () => {
    const some = <T,>(of: readonly T[]): T => of[Math.floor(Math.random() * of.length)]!
    for (let i = 0; i < 20_000; i++) {
      const text = i % 2
        ? Array.from({ length: some([3, 4, 4, 4, 4, 5]) }, () => some(['0', '1', '9', '10', '99', '199', '255', '256', '01', ''])).join('.')
        : Array.from({ length: some([2, 3, 4, 7, 8, 8, 9]) }, () => some(['0', '1', 'ffff', 'db8', 'A', '', '', '12345', '1.2.3.4'])).join(':')
      expect([text, readAddress(text) !== null]).toEqual([text, isIP(text) !== 0])
    }
  })
})

describe('a range', () => {
  test('is an address, or one with its fixed bits; what stands behind them is dropped', () => {
    for (const [typed, written] of [['203.0.113.7', '203.0.113.7/32'], [' 203.0.113.7/24 ', '203.0.113.0/24'], ['203.0.113.128/25', '203.0.113.128/25'], ['128.0.0.0/1', '128.0.0.0/1'],
      ['2001:db8:1:2:3:4:5:6/64', '2001:db8:1:2::/64'], ['2001:db8::1', '2001:db8::1/128'], ['::ffff:203.0.113.7/120', '203.0.113.0/24']] as const) expect([typed, range(typed).text]).toEqual([typed, written])
  })

  test('says what is wrong with it', () => {
    for (const [typed, problem] of [['', 'not_an_address'], ['acme.test', 'not_an_address'], ['203.0.113.0/24/8', 'not_an_address'], ['203.0.113.0 - 203.0.113.9', 'not_an_address'],
      ['203.0.113.0/33', 'prefix'], ['203.0.113.0/', 'prefix'], ['203.0.113.0/-1', 'prefix'], ['203.0.113.0/255.255.255.0', 'prefix'], ['2001:db8::/129', 'prefix'], ['::ffff:203.0.113.7/90', 'prefix'],
      ['0.0.0.0/0', 'everything'], ['::/0', 'everything']] as const) expect([typed, readRange(typed)]).toEqual([typed, problem])
  })

  test('the narrowest one gives the name', () => {
    const entries = ['203.0.113.0/24', '203.0.113.16/28', '2001:db8::/32'].map((text) => ({ name: text, range: range(text) }))
    expect(narrowestOf(entries, address('203.0.113.20'))?.name).toBe('203.0.113.16/28')
    expect(narrowestOf(entries, address('203.0.113.200'))?.name).toBe('203.0.113.0/24')
    expect(narrowestOf(entries, address('2001:db8::20'))?.name).toBe('2001:db8::/32')
    expect(narrowestOf(entries, address('198.51.100.1'))).toBeNull()
  })

  test('an address of version 6 that changes its end stays in its network of 64 bits', () => {
    const home = rangeOf(address('2001:db8:1:2:aaaa:bbbb:cccc:dddd'), 64)
    expect(new AddressSet([home]).has(address('2001:db8:1:2:1111:2222:3333:4444'))).toBe(true)
    expect(new AddressSet([home]).has(address('2001:db8:1:3:1111:2222:3333:4444'))).toBe(false)
  })

  test('nobody on the internet has a private one', () => {
    for (const text of ['10.1.0.0/16', '172.31.0.0/16', '192.168.1.7', '127.0.0.1', 'fd00:1::/48', 'fe80::1']) expect([text, isPrivateRange(range(text))]).toEqual([text, true])
    for (const text of ['11.0.0.0/8', '172.32.0.0/16', '8.0.0.0/6', '2001:db8::/32', '192.0.2.0/24']) expect([text, isPrivateRange(range(text))]).toEqual([text, false])
  })
})

describe('many ranges', () => {
  test('answer as the list of the runtime does, at each end of them and in between', () => {
    const random = (below: number) => Math.floor(Math.random() * below)
    const ranges: Range[] = []
    const known = new BlockList()
    for (let i = 0; i < 1_000; i++) {
      const isFour = i % 2 === 0
      const text = isFour ? `${random(256)}.${random(256)}.${random(256)}.${random(256)}/${8 + random(25)}` : `2001:db8:${random(65536).toString(16)}:${random(65536).toString(16)}::/${40 + random(89)}`
      const one = range(text)
      ranges.push(one)
      known.addSubnet(one.text.split('/')[0]!, one.prefix, isFour ? 'ipv4' : 'ipv6')
    }
    const set = new AddressSet(ranges)
    const asks = ranges.flatMap(({ version, first, last }) => [first - 1n, first, (first + last) / 2n, last, last + 1n].filter((value) => value >= 0n && value < 1n << (version === 4 ? 32n : 128n)).map((value) => ({ version, value })))
    for (const ask of asks) expect([writeAddress(ask), set.has(ask)]).toEqual([writeAddress(ask), known.check(writeAddress(ask), ask.version === 4 ? 'ipv4' : 'ipv6')])
  })

  test('none has nothing in it', () => {
    expect(new AddressSet([]).has(address('192.0.2.1'))).toBe(false)
  })
})
