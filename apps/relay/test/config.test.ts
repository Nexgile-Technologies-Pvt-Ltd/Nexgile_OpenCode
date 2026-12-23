/** SRC-10 (#913): the relay's own file: what it may hold, and that what is wrong with it is said without a value. */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigProblem, parseConfig, readConfig, secretOf } from '../src/config.ts'

const CONFLUENCE = { ref: 'wiki', name: 'Wiki of the plant', kind: 'confluence', address: 'https://wiki.example.test/wiki', space: 'SHOP', token: { env: 'WIKI_TOKEN' } }
const FILES = { ref: 'share', name: 'Plans', kind: 'files', path: '/mnt/plans', permissions: 'windows', shareReaders: 'everyone', directory: 'ad' }
const DIRECTORY = { address: 'ldaps://dc.example.test', base: 'DC=example,DC=test', account: 'EXAMPLE\\svc-relay', password: 'Made-up-Pass-1' }
const FILE = { server: 'https://app.example.test', hosts: ['wiki.example.test', 'dc.example.test'], sources: [CONFLUENCE, FILES], directories: { ad: DIRECTORY } }
const parsed = (over: object = {}) => parseConfig(JSON.stringify({ ...FILE, ...over }), '/etc/nexgile-relay')
const wrong = (over: object): string => {
  try {
    parsed(over)
  } catch (err) {
    if (err instanceof ConfigProblem) return err.message
    throw err
  }
  return 'nothing'
}

describe('the file', () => {
  test('is taken as it is, with paths beside it', () => {
    expect(parsed()).toMatchObject({ server: 'https://app.example.test', links: false, state: '/etc/nexgile-relay/state', sources: [{ ref: 'wiki' }, { ref: 'share', leaveOut: [] }] })
    expect(parsed({ state: '/var/lib/relay', certificates: 'ca.pem' })).toMatchObject({ state: '/var/lib/relay', certificates: '/etc/nexgile-relay/ca.pem' })
    expect(parsed({ sources: [], directories: undefined, hosts: [] })).toMatchObject({ sources: [], directories: {} })
    // Windows' editor puts a mark in front
    expect(parseConfig(`\uFEFF${JSON.stringify(FILE)}`, '/x').sources).toHaveLength(2)
  })

  test.each<[string, object, string]>([
    ['no address', { server: 'app.example.test' }, 'server: is not an address'],
    ['another way than the web', { server: 'ftp://app.example.test' }, 'server: is not an address'],
    ['a password in an address', { sources: [{ ...CONFLUENCE, address: 'https://ada:hunter2@wiki.example.test' }] }, 'sources.0.address: is not an address'],
    ['something after the address', { server: 'https://app.example.test/?key=hunter2' }, 'server: is not an address'],
    ['a host with stars', { hosts: ['*.example.test'] }, 'hosts.0: is not a host'],
    ['the same ref twice', { sources: [CONFLUENCE, { ...CONFLUENCE, name: 'Other' }] }, 'sources.1.ref: is the ref of another source'],
    ['a ref with a space', { sources: [{ ...CONFLUENCE, ref: 'my wiki' }] }, 'sources.0.ref'],
    ['a kind that there is not', { sources: [{ ...CONFLUENCE, kind: 'notes' }] }, 'sources.0'],
    ['a word that is spelled wrong', { sources: [{ ...CONFLUENCE, tokn: 'hunter2' }] }, 'sources.0'],
    ['Windows permissions without those of the share', { sources: [{ ...FILES, shareReaders: undefined }] }, 'sources.0.shareReaders: is missing'],
    ['Windows permissions without a directory', { sources: [{ ...FILES, directory: undefined }] }, 'sources.0.directory: is missing'],
    ['a directory that is not there', { sources: [{ ...FILES, directory: 'other' }] }, 'sources.0.directory: is not one of "directories"'],
    ['a directory on the web', { directories: { ad: { ...DIRECTORY, address: 'https://dc.example.test' } } }, 'directories.ad.address: is not an address'],
    ['a password in the address of a directory', { directories: { ad: { ...DIRECTORY, address: 'ldaps://ada:hunter2@dc.example.test' } } }, 'directories.ad.address: is not an address'],
    ['an empty secret', { sources: [{ ...CONFLUENCE, token: '' }] }, 'sources.0.token'],
    ['a secret of two kinds', { sources: [{ ...CONFLUENCE, token: { env: 'A', file: 'hunter2' } }] }, 'sources.0.token'],
  ])('with %s', (_, over, said) => {
    const text = wrong(over)
    expect(text).toContain(said)
    expect(text).not.toContain('hunter2')
    expect(text).not.toContain('Made-up-Pass-1')
  })

  test('that is not JSON, or not there', () => {
    expect(() => parseConfig('{ "server": hunter2', '/x')).toThrow(new ConfigProblem('The file is not JSON.'))
    expect(() => readConfig('/not/there.json')).toThrow('/not/there.json cannot be read (ENOENT).')
  })
})

describe('a secret', () => {
  const folder = mkdtempSync(join(tmpdir(), 'relay-config-'))
  afterEach(() => void delete process.env.RELAY_TEST_SECRET)
  test('is the text, a name of the environment, or a file, read when it is needed', () => {
    expect(secretOf('as it is')).toBe('as it is')
    process.env.RELAY_TEST_SECRET = 'from the environment'
    expect(secretOf({ env: 'RELAY_TEST_SECRET' })).toBe('from the environment')
    const file = join(folder, 'secret')
    writeFileSync(file, 'one\n')
    expect(secretOf({ file })).toBe('one')
    writeFileSync(file, ' two \r\n')
    expect(secretOf({ file })).toBe(' two ')
    writeFileSync(file, '\n')
    expect(() => secretOf({ file })).toThrow('A secret is empty.')
    rmSync(folder, { recursive: true })
    expect(() => secretOf({ file })).toThrow()
    expect(() => secretOf({ env: 'RELAY_TEST_NOT_THERE' })).toThrow('A secret is empty.')
  })
})
