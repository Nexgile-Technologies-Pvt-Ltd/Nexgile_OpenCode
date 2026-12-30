/** Where an address leads that somebody typed into a page (CNX-11, #2019). */
import { describe, expect, test } from 'bun:test'
import { whereItLeads, whyNotOutside } from '../index.ts'

const CLOSED = { hosts: [], isOpen: false }
const at = (address: string, hosts: string[] = []) => whyNotOutside(address, { hosts, isOpen: false })

describe('an address by itself', () => {
  test('a host on the internet with https is fine', () => {
    for (const address of ['https://tools.example.com/mcp', 'https://tools.example.com.:8443/mcp', 'https://8.8.8.8/', 'https://[2606:4700::6810:84e5]/mcp']) expect([address, at(address)]).toEqual([address, null])
  })

  test('without encryption it is not', () => {
    expect(at('http://tools.example.com/mcp')).toBe('not_encrypted')
  })

  test('the machine itself, its neighbours and the keys of a cloud are inside, whatever else is wrong with the address', () => {
    expect(['http://localhost:4155/mcp', 'https://0x7f.0.0.1/', 'http://intranet/', 'https://10.1.2.3/'].map((address) => at(address))).toEqual(['inside', 'inside', 'inside', 'inside'])
    const never = ['http://169.254.169.254/latest/meta-data', 'https://metadata.google.internal/', 'https://0.0.0.0/']
    expect(never.map((address) => at(address))).toEqual(['never', 'never', 'never'])
    // neither the settings file nor a program for development opens these
    for (const address of never) expect([address, at(address, [new URL(address).hostname]), whyNotOutside(address, { hosts: [], isOpen: true })]).toEqual([address, 'never', 'never'])
  })

  test('a host that the settings file names may be inside, and without encryption', () => {
    expect(at('http://tools.corp:8080/mcp', ['tools.corp'])).toBeNull()
    expect(at('https://10.1.2.3/', ['10.1.2.3'])).toBeNull()
    expect(at('https://other.tools.corp/', ['tools.corp'])).toBe('inside')
    // many hosts of one system, for the files to which its answers lead
    expect([at('https://*.tools.corp/', ['tools.corp']), at('https://*.tools.corp/'), at('https://*.other.corp/', ['tools.corp']), at('http://*.files.example.com/')]).toEqual([null, 'inside', 'inside', 'not_encrypted'])
    expect(whyNotOutside('http://127.0.0.1:4155/mcp', { hosts: [], isOpen: true })).toBeNull()
  })
})

describe('where a name leads', () => {
  const leads = (...to: string[]) => whereItLeads('https://tools.example.com/mcp', CLOSED, async () => to)

  test('every address of it has to be outside', async () => {
    expect(await leads('93.184.215.14', '2606:4700::1111')).toBeNull()
    expect(await leads('93.184.215.14', '127.0.0.1')).toBe('inside')
    expect(await leads('::ffff:10.0.0.1')).toBe('inside')
  })

  test('a name that leads nowhere is not taken', async () => {
    expect(await leads()).toBe('unknown')
    expect(await whereItLeads('https://tools.example.com/', CLOSED, () => Promise.reject(new Error('ENOTFOUND')))).toBe('unknown')
  })

  test('nobody can say it of many hosts at once, so that alone is no reason to refuse them', async () => {
    const many = (...to: string[]) => whereItLeads('https://*.files.example.com', CLOSED, async () => to)
    expect([await many(), await many('93.184.215.14')]).toEqual([null, null])
    expect(await whereItLeads('https://*.files.example.com', CLOSED, () => Promise.reject(new Error('ENOTFOUND')))).toBeNull()
    // where every name below it leads inside, it does say something
    expect([await many('10.0.0.1'), await many('169.254.169.254')]).toEqual(['inside', 'never'])
  })

  test('a name that only the proxy of the company knows is taken, and one that leads inside is not', async () => {
    const reach = { ...CLOSED, isOverProxy: (host: string) => host === 'tools.example.com' }
    expect(await whereItLeads('https://tools.example.com/', reach, async () => [])).toBeNull()
    expect(await whereItLeads('https://tools.example.com/', reach, async () => ['10.0.0.1'])).toBe('inside')
    expect(await whereItLeads('https://direct.example.com/', reach, async () => [])).toBe('unknown')
  })

  test('nobody is asked about what the address says already', async () => {
    const never = () => Promise.reject(new Error('asked'))
    const asked: string[] = []
    const ask = async (host: string) => (asked.push(host), ['10.0.0.1'])
    expect(await whereItLeads('https://10.0.0.1/', CLOSED, ask)).toBe('inside')
    expect(await whereItLeads('https://8.8.8.8/', CLOSED, never)).toBeNull()
    expect(await whereItLeads('http://localhost:4155/', { hosts: [], isOpen: true }, ask)).toBeNull()
    expect(asked).toEqual([])
    expect(await whereItLeads('https://Tools.Example.com./x', CLOSED, ask)).toBe('inside')
    expect(asked).toEqual(['tools.example.com'])
  })

  test('a host that the settings file names may lead inside, and be unknown here, but not lead to the keys of a cloud', async () => {
    const named = { hosts: ['tools.corp'], isOpen: false }
    const to = (...numbers: string[]) => whereItLeads('http://tools.corp/', named, async () => numbers)
    expect([await to('10.0.0.1'), await to(), await to('169.254.169.254')]).toEqual([null, null, 'never'])
  })
})
