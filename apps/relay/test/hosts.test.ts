/** SRC-10 (#913): which systems the relay may call. */
import { describe, expect, test } from 'bun:test'
import { entryFor, hostEntryOf, isListed, serverOfPath } from '../src/hosts.ts'

const hosts = (...entries: string[]) => entries.map((e) => hostEntryOf(e)!)

describe('an entry of the list', () => {
  test.each(['wiki.example.test', 'WIKI.example.test:8443', '10.1.2.3', '[fd00::1]', '[fd00::1]:8443', 'files_01', 'a'])('%s', (text) => expect(hostEntryOf(text)).not.toBeNull())
  test.each(['', '*', '*.example.test', 'https://wiki.example.test', 'wiki.example.test/x', 'wiki.example.test:0', 'wiki.example.test:70000', 'wiki example', 'user@wiki', '-a', 'a.', 'fd00::1', 'wiki.example.test:'])('%p is none', (text) => expect(hostEntryOf(text)).toBeNull())
})

describe('whether a host is in it', () => {
  test('the host and the port, not a part of the name', () => {
    const list = hosts('wiki.example.test', 'sp.example.test:8443', '[fd00::1]', 'dc.example.test')
    for (const yes of ['https://wiki.example.test/x', 'http://WIKI.example.test/', 'https://wiki.example.test:443', 'https://wiki.example.test./', 'https://sp.example.test:8443/', 'https://[fd00::1]/', 'ldaps://dc.example.test', 'ldap://dc.example.test:389']) expect([yes, isListed(list, yes)]).toEqual([yes, true])
    for (const no of ['https://wiki.example.test:8443/', 'https://sp.example.test/', 'https://x.wiki.example.test/', 'https://wiki.example.test.evil.test/', 'https://evilwiki.example.test/', 'https://127.0.0.1/', 'https://[fd00::2]/', 'ldaps://dc.example.test:3269', 'https://wiki.example.test@evil.test/']) expect([no, isListed(list, no)]).toEqual([no, false])
  })
  test('nothing is, when the list is empty, or in another way than the ones it knows', () => {
    expect(isListed([], 'https://wiki.example.test/')).toBe(false)
    for (const other of ['ftp://wiki.example.test/', 'file:///etc/passwd', 'data:text/plain,x', 'no address', '']) expect(isListed(hosts('wiki.example.test'), other)).toBe(false)
  })
  test('another way to write an address of a computer is the same one', () => {
    expect(isListed(hosts('127.0.0.1'), 'http://2130706433/')).toBe(true)
    expect(isListed(hosts('10.0.0.5'), 'http://0x7f.1/')).toBe(false)
  })
})

test('the server of a share', () => {
  expect(serverOfPath('\\\\files01\\plans\\ulm')).toBe('smb://files01/')
  expect(serverOfPath('//files01/plans')).toBe('smb://files01/')
  expect(serverOfPath('\\\\?\\UNC\\files01\\plans')).toBe('smb://files01/')
  for (const here of ['/mnt/plans', 'D:\\Plans', '\\\\?\\D:\\Plans', '\\\\.\\pipe\\x', 'plans']) expect(serverOfPath(here)).toBeNull()
  expect(isListed(hosts('files01'), serverOfPath('\\\\FILES01\\plans\\ulm')!)).toBe(true)
  expect(isListed(hosts('files01'), serverOfPath('\\\\files02\\plans')!)).toBe(false)
})

test('what to write in the list for an address lets exactly this address be called', () => {
  const entries = { 'https://WIKI.example.test/x': 'wiki.example.test', 'https://wiki.example.test:8443/': 'wiki.example.test:8443', 'http://wiki.example.test:8090': 'wiki.example.test:8090', 'https://[fd00::1]:8443': '[fd00::1]:8443', 'ldaps://dc.example.test:636': 'dc.example.test', 'smb://files01/': 'files01' }
  for (const [address, entry] of Object.entries(entries)) expect([address, entryFor(address), isListed([hostEntryOf(entry)!], address)]).toEqual([address, entry, true])
})
