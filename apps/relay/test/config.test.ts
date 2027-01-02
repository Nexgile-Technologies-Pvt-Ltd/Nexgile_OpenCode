/** SRC-10 (#913): the relay's own file: what it may hold, and that what is wrong with it is said without a value. */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ConfigProblem, parseConfig, readConfig, secretOf } from '../src/config.ts'

const CONFLUENCE = { ref: 'wiki', name: 'Wiki of the plant', kind: 'confluence', address: 'https://wiki.example.test/wiki', space: 'SHOP', token: { env: 'WIKI_TOKEN' } }
const FILES = { ref: 'share', name: 'Plans', kind: 'files', path: '/mnt/plans', permissions: 'windows', shareReaders: 'everyone', directory: 'ad' }
const DIRECTORY = { address: 'ldaps://dc.example.test', base: 'DC=example,DC=test', account: 'EXAMPLE\\svc-relay', password: 'Made-up-Pass-1' }
const FILE = { server: 'https://app.example.test', hosts: ['wiki.example.test', 'dc.example.test'], sources: [CONFLUENCE, FILES], directories: { ad: DIRECTORY } }
const FOLDER = '/etc/nexgile-relay'
const parsed = (over: object = {}) => parseConfig(JSON.stringify({ ...FILE, ...over }), FOLDER)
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
    expect(parsed()).toMatchObject({ server: 'https://app.example.test', links: false, state: resolve(FOLDER, 'state'), sources: [{ ref: 'wiki' }, { ref: 'share', leaveOut: [] }] })
    expect(parsed({ state: '/var/lib/relay', certificates: 'ca.pem' })).toMatchObject({ state: '/var/lib/relay', certificates: resolve(FOLDER, 'ca.pem') })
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
    ['a ref with a space', { sources: [{ ...CONFLUENCE, ref: 'my wiki' }] }, 'sources.0.ref: is not a short word of small letters, digits and "-"'],
    ['a directory with a capital', { sources: [CONFLUENCE], directories: { Corp: { address: 'ldaps://dc1.example.test', base: 'DC=example,DC=test', account: 'relay', password: 'made-up' } } }, 'directories.Corp: is not a short word of small letters, digits and "-"'],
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

describe('RPO-9: the Git servers of the file', () => {
  const GITLAB = { ref: 'gitlab', name: 'GitLab of the plant', kind: 'gitlab', address: 'https://git.example.test', token: 'glpat-made-up-0001', repositories: [{ path: 'plant/control', push: true }, { path: 'shop/*' }], webhook: { secret: 'made-up-hook-secret' } }
  const PLAIN = { ref: 'gitea', name: 'Gitea', kind: 'generic', address: 'https://gitea.example.test/code', account: 'relay', token: { env: 'GITEA_TOKEN' }, repositories: [{ path: 'team/app.git' }] }
  const own = { listen: '127.0.0.1:8480' }

  test('are taken as they are; pushing is off where it is not turned on', () => {
    const read = parsed({ sources: undefined, git: [GITLAB, PLAIN], webhooks: { listen: ':8443', certificate: 'hook.pem', key: '/keys/hook.key' } })
    expect(read).toMatchObject({ sources: [], git: [{ ref: 'gitlab', repositories: [{ path: 'plant/control', push: true }, { path: 'shop/*', push: false }] }, { ref: 'gitea', account: 'relay' }] })
    expect(read.webhooks).toEqual({ host: null, port: 8443, tls: { certificate: resolve(FOLDER, 'hook.pem'), key: '/keys/hook.key' } })
    expect(parsed({ git: [PLAIN] })).toMatchObject({ webhooks: null })
    expect(parsed({ webhooks: { listen: '[::1]:8480' } }).webhooks).toEqual({ host: '::1', port: 8480, tls: null })
  })

  test.each<[string, object, string]>([
    ['an address without encryption', { git: [{ ...PLAIN, address: 'http://gitea.example.test' }] }, 'git.0.address: is not an address that begins with https://'],
    ['a token in the address', { git: [{ ...PLAIN, address: 'https://me:hunter2@gitea.example.test' }] }, 'git.0.address: is not an address'],
    ['no repository', { git: [{ ...PLAIN, repositories: [] }] }, 'git.0.repositories'],
    ['a repository that leads out', { git: [{ ...PLAIN, repositories: [{ path: 'team/../other.git' }] }] }, 'git.0.repositories.0.path: is not a repository'],
    ['a repository with a slash in front', { git: [{ ...PLAIN, repositories: [{ path: '/team/app.git' }] }] }, 'git.0.repositories.0.path: is not a repository'],
    ['a star in the middle', { git: [{ ...GITLAB, webhook: undefined, repositories: [{ path: 'plant/*/control' }] }] }, 'git.0.repositories.0.path: is not a repository'],
    ['every repository of a server', { git: [{ ...GITLAB, webhook: undefined, repositories: [{ path: '*' }] }] }, 'git.0.repositories.0.path: is not a repository'],
    ['a group of a server without a list', { git: [{ ...PLAIN, repositories: [{ path: 'team/*' }] }] }, 'git.0.repositories.0.path: names no repository'],
    ['a project of GitLab without its group', { git: [{ ...GITLAB, webhook: undefined, repositories: [{ path: 'control' }] }] }, 'git.0.repositories.0.path: has no group'],
    ['three parts for Bitbucket', { git: [{ ...GITLAB, kind: 'bitbucket', webhook: undefined, repositories: [{ path: 'A/b/c' }] }] }, 'git.0.repositories.0.path: is not PROJECT/repository'],
    ['a repository twice, in other letters', { git: [{ ...GITLAB, webhook: undefined, repositories: [{ path: 'plant/control' }, { path: 'Plant/Control', push: true }] }] }, 'git.0.repositories.1.path: is there twice'],
    ['the ref of a source', { git: [{ ...PLAIN, ref: 'wiki' }] }, 'git.0.ref: is the ref of another source or Git server'],
    ['a webhook of a server that has none', { git: [{ ...PLAIN, webhook: { secret: 'hunter2' } }], webhooks: own }, 'git.0.webhook: is for a GitLab or a Bitbucket'],
    ['a webhook, and no port for it', { git: [GITLAB] }, 'git.0.webhook: needs "webhooks"'],
    ['a port that anybody can call without encryption', { webhooks: { listen: ':8443' } }, 'webhooks.certificate: is missing: only a program of this computer'],
    ['a name that only begins like this computer', { webhooks: { listen: '127.0.0.1.example.test:8443' } }, 'webhooks.certificate: is missing'],
    ['a certificate without its key', { webhooks: { listen: ':8443', certificate: 'a.pem' } }, 'webhooks.key: is missing'],
    ['no port', { webhooks: { listen: '127.0.0.1' } }, 'webhooks.listen: is not an address with a port'],
    ['a port that there is not', { webhooks: { listen: ':70000' } }, 'webhooks.listen: is not an address with a port'],
    ['an account that ends where the token begins', { git: [{ ...PLAIN, account: 'me:hunter2' }] }, 'git.0.account: is not a user name'],
  ])('with %s', (_, over, said) => {
    const text = wrong(over)
    expect(text).toContain(said)
    for (const secret of ['hunter2', 'glpat-made-up-0001', 'made-up-hook-secret']) expect(text).not.toContain(secret)
  })
})

describe('the Jiras of the file', () => {
  const JIRA = { ref: 'jira', name: 'Jira of the plant', address: 'https://jira.example.test/jira', token: { env: 'JIRA_TOKEN' }, writeToken: 'made-up-write-token', projects: [{ key: 'SHOP', write: true }, { key: 'LAB' }] }

  test('are taken as they are; nothing is changed where it is not turned on', () => {
    expect(parsed({ jira: [JIRA] })).toMatchObject({ jira: [{ ref: 'jira', address: 'https://jira.example.test/jira', projects: [{ key: 'SHOP', write: true }, { key: 'LAB', write: false }] }] })
    expect(parsed().jira).toEqual([])
    expect(parsed({ jira: [{ ...JIRA, writeToken: undefined, projects: [{ key: '*' }] }] }).jira[0]!.projects).toEqual([{ key: '*', write: false }])
  })

  test.each<[string, object, string]>([
    ['an address without encryption', { address: 'http://jira.example.test' }, 'jira.0.address: is not an address that begins with https://'],
    ['a token in the address', { address: 'https://me:hunter2@jira.example.test' }, 'jira.0.address: is not an address'],
    ['no project', { projects: [] }, 'jira.0.projects'],
    ['the name of a project for its key', { projects: [{ key: 'Our shop' }] }, 'jira.0.projects.0.key: is not the key of a project, such as SHOP'],
    ['a project twice, in other letters', { projects: [{ key: 'SHOP', write: true }, { key: 'shop' }] }, 'jira.0.projects.1.key: is there twice'],
    ['a token to write with, and no project for it', { projects: [{ key: 'SHOP' }] }, 'jira.0.writeToken: is of no use'],
    ['the ref of a source', { ref: 'wiki' }, 'jira.0.ref: is the ref of another source, Git server or Jira'],
    ['a word that there is not', { kind: 'cloud' }, 'jira.0'],
  ])('with %s', (_, over, said) => {
    const text = wrong({ jira: [{ ...JIRA, ...over }] })
    expect(text).toContain(said)
    for (const secret of ['hunter2', 'made-up-write-token']) expect(text).not.toContain(secret)
  })
})

describe('the spaces of the file that approved specs are published to', () => {
  const SPACE = { ref: 'specs', name: 'Wiki of the plant', address: 'https://wiki.example.test/wiki', space: 'SPECS', token: 'made-up-write-token' }

  test('are taken as they are, also a space that is a source of the relay too', () => {
    expect(parsed({ publish: [SPACE] }).publish).toEqual([SPACE])
    expect(parsed().publish).toEqual([])
    expect(parsed({ publish: [SPACE, { ...SPACE, ref: 'home', space: '~ada' }] }).publish.map((one) => one.space)).toEqual(['SPECS', '~ada'])
  })

  test.each<[string, object, string]>([
    ['an address without encryption', { address: 'http://wiki.example.test' }, 'publish.0.address: is not an address that begins with https://'],
    ['a token in the address', { address: 'https://me:hunter2@wiki.example.test' }, 'publish.0.address: is not an address'],
    ['the name of a space for its key', { space: 'Our specs' }, 'publish.0.space: is not the key of a space, such as SPECS'],
    ['a space that leads out', { space: 'SPECS/../HR' }, 'publish.0.space: is not the key of a space, such as SPECS'],
    ['no token', { token: undefined }, 'publish.0.token'],
    ['the ref of a source', { ref: 'wiki' }, 'publish.0.ref: is the ref of another source, Git server, Jira or space'],
    ['a word that there is not', { write: true }, 'publish.0'],
  ])('with %s', (_, over, said) => {
    const text = wrong({ publish: [{ ...SPACE, ...over }] })
    expect(text).toContain(said)
    for (const secret of ['hunter2', 'made-up-write-token']) expect(text).not.toContain(secret)
  })

  test('more than there can be, together with the Jiras', () => {
    const many = (count: number, one: { ref: string }) => Array.from({ length: count }, (_, i) => ({ ...one, ref: `${one.ref}-${i}` }))
    const jira = { ref: 'jira', name: 'Jira', address: 'https://jira.example.test', token: 'made-up-write-token', projects: [{ key: 'SHOP' }] }
    expect(parsed({ jira: many(10, jira), publish: many(10, SPACE) }).publish).toHaveLength(10)
    expect(wrong({ jira: many(10, jira), publish: many(11, SPACE) })).toContain('publish: has too many: "jira" and "publish" have at most 20 together')
  })
})
