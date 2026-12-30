/**
 * BLD-7 (#2206): repositories that are open to everybody, read over Git without a sign-in (`open-git.ts`), against real repositories behind
 * `git http-backend` that behave as the large hosts do, and one behind a server that leaves nothing out.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createFakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { OPEN_HOSTS, OpenRepositories } from '../../../../test/fakes/open-repositories.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import type { FetchRules } from '../../../modules/git/gitlab.ts'
import { GitFetchError } from '../git-fetch.ts'
import { AS_AZURE, AS_THE_LARGE_HOSTS, helloIn, OpenGit } from '../open-git.ts'

setDefaultTimeout(60_000)

const OLD = 'git.old.test'
const AZURE = 'https://dev.azure.com/contoso/tools/_git/skills'
const net = createFakeNetwork()
const rules: FetchRules = { resolve: net.resolve, fetch: net.fetch }
const hosts = new OpenRepositories()
const old = new OpenRepositories([OLD], { leavesOut: false })
let server: SourceServer
beforeAll(async () => {
  server = await serveSources([old, hosts])
  for (const host of [...OPEN_HOSTS, OLD]) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
})
afterAll(async () => {
  expect(server.seen.every(({ signIn }) => signIn === 'none')).toBe(true)
  await server.stop()
  hosts.clean()
  old.clean()
})
const reasonOf = (p: Promise<unknown>) => p.then(() => 'none', (err: unknown) => (err instanceof GitFetchError ? err.reason : String(err)))
const words = (bytes: Uint8Array | null | undefined) => (bytes ? new TextDecoder().decode(bytes) : null)
const day = (n: number) => new Date(Date.UTC(2026, 10, n, 9))
const FILES = { 'README.md': 'All skills\n', 'LICENSE': 'MIT License\n', 'skills/letters/SKILL.md': 'Letters\n', 'skills/letters/a b/ä.txt': 'x\n', 'skills/costs/SKILL.md': 'Costs\n', 'other/deep/er/file.txt': 'y\n' }

const KINDS = [
  { kind: 'GitHub', host: 'github.com', name: 'acme/skills', url: 'https://github.com/acme/skills.git', can: AS_THE_LARGE_HOSTS, from: hosts },
  { kind: 'GitLab, not known yet', host: 'gitlab.com', name: 'acme/more/skills', url: 'https://gitlab.com/acme/more/skills.git', can: null, from: hosts },
  { kind: 'Azure DevOps', host: 'dev.azure.com', name: 'contoso/tools/_git/skills', url: AZURE, can: AS_AZURE, from: hosts },
  { kind: 'a server that leaves nothing out', host: OLD, name: 'acme/skills', url: `https://${OLD}/acme/skills.git`, can: null, from: old },
] as const

describe.each([...KINDS])('$kind', ({ host, name, url, can, from }) => {
  const git = () => new OpenGit(url, rules, can)
  let [first, second, third, side] = ['', '', '', '']
  beforeAll(() => {
    const repo = from.add(host, name, FILES, { at: day(1) }).git
    first = repo.head('main')!
    second = repo.write('main', { 'skills/letters/SKILL.md': 'Better letters\n' }, { at: day(2) })!
    third = repo.write('main', { 'README.md': 'All of our skills\n' }, { at: day(3) })!
    side = repo.write('feature/new-costs', { 'skills/costs/SKILL.md': 'New costs\n' }, { parent: first, at: day(4) })!
    repo.tag('v1', first)
    repo.tag('v2', second, 'The second one')
  })

  test('its branches and tags, an annotated one as its commit, and which branch is the default one', async () => {
    const refs = await git().refs(['HEAD', 'refs/heads/', 'refs/tags/'])
    expect(refs.map(({ name: ref, sha }) => [ref, sha]).sort()).toEqual([['HEAD', third], ['refs/heads/feature/new-costs', side], ['refs/heads/main', third], ['refs/tags/v1', first], ['refs/tags/v2', second]].sort())
    expect(refs.find(({ name: ref }) => ref === 'HEAD')!.target).toBe('refs/heads/main')
    expect((await git().refs(['refs/tags/v1'])).map(({ name: ref }) => ref)).toEqual(['refs/tags/v1'])
    expect(await git().refs(['refs/heads/none'])).toEqual([])
  })

  test('all of a commit, one folder of it with what stands above, and a file', async () => {
    const all = await ready(git()).then((one) => one.tree(third, ''))
    expect(all.entries.filter(({ type }) => type === 'blob').map(({ path }) => path).sort()).toEqual(Object.keys(FILES).sort())
    const folder = await ready(git()).then((one) => one.tree(first, 'skills/letters'))
    expect(folder.entries.map(({ path, type }) => `${type} ${path}`)).toEqual(['blob skills/letters/SKILL.md', 'tree skills/letters/a b', 'blob skills/letters/a b/ä.txt'])
    expect(folder.above.map((level) => level.map(({ path }) => path))).toEqual([['LICENSE', 'README.md', 'other', 'skills'], ['skills/costs', 'skills/letters']])
    expect(folder.tree).toMatch(/^[0-9a-f]{40}$/)
    expect(await ready(git()).then((one) => one.tree(first, 'skills/letters/SKILL.md'))).toMatchObject({ entries: [], tree: null, isFile: true })
    expect(await ready(git()).then((one) => one.tree(first, 'skills/none'))).toMatchObject({ entries: [], tree: null, isFile: false })
    expect(await reasonOf(ready(git()).then((one) => one.tree('0123456789'.repeat(4), '')))).toBe('no_object')
  })

  test('files by their ids in one request, without the ones that are too large', async () => {
    const own = await ready(git())
    const { entries } = await own.tree(second, 'skills')
    const ids = entries.filter(({ type }) => type === 'blob').map(({ sha }) => sha)
    server.forget()
    const read = await own.files(second, [...ids, ids[0]!], { each: 1_000, all: 1_000_000 })
    expect([...read.values()].map(words).sort()).toEqual(['Better letters\n', 'Costs\n', 'x\n'])
    // a server that leaves nothing out was read before
    expect(server.requests).toBe(host === OLD ? 0 : 1)
    expect(await reasonOf(own.files(second, ['0123456789'.repeat(4)], { each: 10, all: 100 }))).not.toBe('none')
  })

  test('one file that is larger than all others may be is found, and the rest is still read', async () => {
    const big = new Uint8Array(200_000).map((_, i) => (i * 7919) >> 3)
    const at = from.find(host, name)!.git.write('large', { 'a.txt': 'a\n', 'b.bin': big, 'c.txt': 'c\n', 'd.txt': 'd\n' }, { parent: first })!
    const own = await ready(git())
    const { entries } = await own.tree(at, '')
    const idOf = (path: string) => entries.find((one) => one.path === path)!.sha
    const read = await own.files(at, [idOf('a.txt'), idOf('b.bin'), idOf('c.txt'), idOf('d.txt')], { each: 10_000, all: 60_000 })
    expect(read.get(idOf('b.bin'))).toBeNull()
    expect(['a.txt', 'c.txt', 'd.txt'].map((path) => words(read.get(idOf(path))))).toEqual(['a\n', 'c\n', 'd\n'])
  })

  test('when a folder changed last, and whether a commit still belongs to the history', async () => {
    const own = await ready(git())
    const changes = await own.lastChanges(third, ['skills/letters', 'skills/costs', '', 'skills/none'])
    if (host === OLD) return expect(changes.size).toBe(0)
    expect(changes.get('skills/letters')).toEqual({ at: day(2), isOlder: false })
    expect(changes.get('skills/costs')).toEqual({ at: day(1), isOlder: false })
    expect(changes.get('')).toEqual({ at: day(3), isOlder: false })
    expect(await own.isAbove(first, third)).toBe('yes')
    expect(await own.isAbove(third, third)).toBe('yes')
    // the branch does not have what was made on another one
    expect(await own.isAbove(side, third)).toBe('gone')
    expect(await own.isAbove('0123456789'.repeat(4), third)).toBe('gone')
  })
})
/** What a server can do is known once its refs were read. */
async function ready(one: OpenGit): Promise<OpenGit> {
  if (one.abilities === null) await one.refs(['HEAD'])
  return one
}

describe('what is not the usual way', () => {
  test('what a server can do is asked for once, and kept', async () => {
    const own = new OpenGit('https://gitlab.com/acme/more/skills.git', rules)
    expect(own.abilities).toBeNull()
    await own.refs(['HEAD'])
    expect(own.abilities).toEqual(AS_THE_LARGE_HOSTS)
    server.forget()
    await own.refs(['HEAD'])
    expect(server.requests).toBe(1)
    const none = new OpenGit(`https://${OLD}/acme/skills.git`, rules)
    await none.refs(['HEAD'])
    expect(none.abilities).toEqual({ version: 2, picks: false })
    const azure = new OpenGit(AZURE, rules)
    await azure.refs(['HEAD'])
    expect(azure.abilities).toEqual(AS_AZURE)
  })

  test('a repository with thousands of folders is walked down to the one that is meant', async () => {
    const files: Record<string, string> = {}
    // names that do not become small when they are packed
    const long = () => [...crypto.getRandomValues(new Uint8Array(100))].map((one) => one.toString(16).padStart(2, '0')).join('')
    for (let folder = 0; folder < 1_500; folder++) for (let n = 0; n < 40; n++) files[`many/${folder}/${long()}`] = 'x'
    const at = hosts.add('github.com', 'acme/large', { ...files, 'near/letters/SKILL.md': 'Here\n' }).git.head('main')!
    const own = new OpenGit('https://github.com/acme/large.git', rules, AS_THE_LARGE_HOSTS)
    const { entries, above, tree } = await own.tree(at, 'near/letters')
    expect(entries.map(({ path }) => path)).toEqual(['near/letters/SKILL.md'])
    expect(above.map((level) => level.map(({ path }) => path))).toEqual([['many', 'near'], ['near/letters']])
    expect(tree).toMatch(/^[0-9a-f]{40}$/)
    expect(await own.tree(at, 'near/none')).toMatchObject({ tree: null, isFile: false })
    expect(await own.tree(at, 'near/letters/SKILL.md')).toMatchObject({ tree: null, isFile: true })
  })

  test('a history that is longer than what is read says that it is older', async () => {
    const git = hosts.add('github.com', 'acme/long', { 'a/SKILL.md': 'a\n' }, { at: day(1) }).git
    for (let n = 0; n < 110; n++) git.write('main', { 'b.txt': `${n}\n` }, { at: new Date(day(2).getTime() + n * 60_000) })
    const own = new OpenGit('https://github.com/acme/long.git', rules, AS_THE_LARGE_HOSTS)
    const changes = await own.lastChanges(git.head('main')!, ['a', ''])
    expect(changes.get('a')!.isOlder).toBe(true)
    expect(changes.get('a')!.at.getTime()).toBeGreaterThan(day(2).getTime())
    expect(changes.get('')).toEqual({ at: new Date(day(2).getTime() + 109 * 60_000), isOlder: false })
  })

  test('private, not there, too busy, away and an address of the own network are told apart', async () => {
    hosts.add('github.com', 'acme/closed', { 'SKILL.md': 'x' }, { isPrivate: true })
    const of = (url: string) => new OpenGit(url, rules).refs(['HEAD'])
    const why = async (p: Promise<unknown>) => p.then(() => null, (err: unknown) => (err instanceof GitFetchError ? { reason: err.reason, retry: err.headers?.get('retry-after') ?? null, network: err.network ?? null } : String(err)))
    expect(await why(of('https://github.com/acme/closed.git'))).toMatchObject({ reason: 'refused' })
    expect(await why(of('https://github.com/acme/none.git'))).toMatchObject({ reason: 'refused' })
    expect(await why(of('https://dev.azure.com/acme/none/_git/none'))).toMatchObject({ reason: 'not_found' })
    server.fail({ host: 'github.com' }, { kind: 'status', status: 429, retryAfter: 90 })
    expect(await why(of('https://github.com/acme/skills.git'))).toMatchObject({ reason: 'busy', retry: '90' })
    server.fail({ host: 'github.com' }, { kind: 'status', status: 500 })
    expect(await why(of('https://github.com/acme/skills.git'))).toMatchObject({ reason: 'unavailable' })
    server.fail({ host: 'github.com' }, { kind: 'cut' })
    expect(await why(of('https://github.com/acme/skills.git'))).toMatchObject({ reason: 'unavailable', network: 'network' })
    net.route('git.own.test', { addresses: ['10.0.0.8'], port: server.port })
    server.forget()
    expect(await why(of('https://git.own.test/a/b.git'))).toMatchObject({ reason: 'bad_answer', network: 'address_blocked' })
    net.route('meta.own.test', { addresses: ['169.254.169.254'], port: server.port })
    expect(await why(of('https://meta.own.test/a/b.git'))).toMatchObject({ network: 'address_blocked' })
    expect(server.requests).toBe(0)
  })

  test('a first answer that nobody can use is refused', () => {
    const line = (text: string) => `${(text.length + 4).toString(16).padStart(4, '0')}${text}`
    const said = (...lines: string[]) => () => helloIn(Buffer.from(lines.map(line).join('')))
    expect(said('ERR access denied')).toThrow()
    expect(said(`${'a'.repeat(40)} HEAD\0filter`, 'nonsense')).toThrow('without its commit')
    expect(said('version 2', 'agent=x', 'fetch=shallow wait-for-done filter')()).toEqual({ can: { version: 2, picks: true }, refs: null })
    expect(said('version 2', 'fetch=shallow')()).toEqual({ can: { version: 2, picks: false }, refs: null })
    expect(said(`${'0'.repeat(40)} capabilities^{}\0filter allow-any-sha1-in-want`)()).toEqual({ can: { version: 0, picks: true }, refs: [] })
  })
})
