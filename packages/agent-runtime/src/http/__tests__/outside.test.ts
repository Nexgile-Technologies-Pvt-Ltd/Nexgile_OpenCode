/** Where an address leads that somebody typed into a page (CNX-11, #2019). */
import { describe, expect, test } from 'bun:test'
import { isOutside, overProxy, whereItLeads, whyNotOutside } from '../index.ts'

const CLOSED = { hosts: [], isOpen: false }
const at = (address: string, hosts: string[] = []) => whyNotOutside(address, { hosts, isOpen: false })

describe('an address by itself', () => {
  test('a host on the internet with https is fine', () => {
    for (const address of ['https://tools.example.com/mcp', 'https://tools.example.com.:8443/mcp', 'https://8.8.8.8/', 'https://[2606:4700::6810:84e5]/mcp']) expect([address, at(address)]).toEqual([address, null])
  })

  test('without encryption it is not', () => {
    expect(at('http://tools.example.com/mcp')).toBe('not_encrypted')
  })

  test('the machine itself, its neighbours and the keys of a cloud are inside, however they are written', () => {
    const inside = [
      'https://localhost/', 'https://LOCALHOST./', 'https://a.localhost/', 'https://127.0.0.1/', 'https://127.1/', 'https://0x7f.0.0.1/', 'https://2130706433/', 'https://017700000001/', 'https://0.0.0.0/',
      'https://10.1.2.3/', 'https://172.31.0.1/', 'https://192.168.1.1/', 'https://100.100.100.200/', 'https://169.254.169.254/latest/meta-data', 'https://metadata.google.internal/', 'https://224.0.0.1/', 'https://255.255.255.255/',
      'https://[::1]/', 'https://[::]/', 'https://[::ffff:127.0.0.1]/', 'https://[::ffff:8.8.8.8]/', 'https://[fe80::1]/', 'https://[fd00:ec2::254]/', 'https://[64:ff9b::a9fe:a9fe]/', 'https://[2002:7f00:1::]/', 'https://[2001:db8::1]/',
      'https://intranet/', 'https://files.corp/', 'https://printer.local/', 'https://db.prod.internal/', 'https://router.home.arpa/', 'http://localhost:4155/mcp',
    ]
    for (const address of inside) expect([address, at(address)]).toEqual([address, 'inside'])
  })

  test('a host that the settings file names may be inside, and without encryption', () => {
    expect(at('http://tools.corp:8080/mcp', ['tools.corp'])).toBeNull()
    expect(at('https://10.1.2.3/', ['10.1.2.3'])).toBeNull()
    expect(at('https://other.tools.corp/', ['tools.corp'])).toBe('inside')
    expect(whyNotOutside('http://127.0.0.1:4155/mcp', { hosts: [], isOpen: true })).toBeNull()
  })

  test('a network that writes the old addresses in the new form reaches the internet', () => {
    expect([isOutside('64:ff9b::808:808'), isOutside('64:ff9b::a00:1'), isOutside('no address'), isOutside('fe80::1%eth0')]).toEqual([true, false, false, false])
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

  test('a name that only the proxy of the company knows is taken, and one that leads inside is not', async () => {
    const reach = { ...CLOSED, isOverProxy: (host: string) => host === 'tools.example.com' }
    expect(await whereItLeads('https://tools.example.com/', reach, async () => [])).toBeNull()
    expect(await whereItLeads('https://tools.example.com/', reach, async () => ['10.0.0.1'])).toBe('inside')
    expect(await whereItLeads('https://direct.example.com/', reach, async () => [])).toBe('unknown')
  })

  test('which hosts the proxy finds', () => {
    const env = { HTTPS_PROXY: 'http://proxy.example.com:3128', NO_PROXY: 'localhost, .corp.example.com,*.lab.example.com,db.example.com' }
    const over = (host: string) => overProxy(host, env)
    expect(['tools.example.com', 'x-db.example.com', 'localhost', 'a.corp.example.com', 'b.lab.example.com', 'db.example.com', 'a.db.example.com'].map(over)).toEqual([true, true, false, false, false, false, false])
    expect([overProxy('a.example.com', {}), overProxy('a.example.com', { https_proxy: 'http://p' }), overProxy('a.example.com', { HTTPS_PROXY: 'http://p', NO_PROXY: '*' })]).toEqual([false, true, false])
  })

  test('nobody is asked about what the address or the settings file say already', async () => {
    const never = () => Promise.reject(new Error('asked'))
    const asked: string[] = []
    const ask = async (host: string) => (asked.push(host), ['10.0.0.1'])
    expect(await whereItLeads('https://10.0.0.1/', CLOSED, ask)).toBe('inside')
    expect(await whereItLeads('https://8.8.8.8/', CLOSED, never)).toBeNull()
    expect(await whereItLeads('http://tools.corp/', { hosts: ['tools.corp'], isOpen: false }, ask)).toBeNull()
    expect(await whereItLeads('http://localhost:4155/', { hosts: [], isOpen: true }, ask)).toBeNull()
    expect(asked).toEqual([])
    expect(await whereItLeads('https://Tools.Example.com./x', CLOSED, ask)).toBe('inside')
    expect(asked).toEqual(['tools.example.com'])
  })
})
