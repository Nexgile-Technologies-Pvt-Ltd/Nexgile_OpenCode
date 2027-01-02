/** `nexgile cloud run`: what goes to the platform for what somebody wrote and has in the folder. Real folders and a made-up cloud. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { dirname, join } from 'node:path'
import { UsageError } from '../src/args'
import { parseCloudArgs } from '../src/cloud/args'
import { CloudRefusedError, openCloud, type CloudClient } from '../src/cloud/client'
import { run, type RunAsking } from '../src/cloud/run'
import { FailedError } from '../src/exit-codes'
import { MadeUpThreads, SHOP } from './support/cloud-threads'
import { startMadeUpCloud, type MadeUpCloud } from './support/cloud'
import { makeRepos, type Repos } from './support/repos'

const WORKSPACE = '01936f3c-7a2b-7c4d-8e5f-60718293a4b2'

let cloud: MadeUpCloud
let threads: MadeUpThreads
let client: CloudClient
let repos: Repos
let said: string[]
/** When set, the next answer is lost on its way, after the platform did what was asked */
let losesAnswers = 0
beforeEach(() => {
  cloud = startMadeUpCloud()
  threads = cloud.threads = new MadeUpThreads()
  said = []
  losesAnswers = 0
  client = openCloud({} as never, { NEXGILE_TOKEN: 'ngp_made-up', NEXGILE_API: cloud.url }, (async (input: string | URL | Request, init?: RequestInit) => {
    const answer = await fetch(input, init)
    if (losesAnswers > 0 && (init?.method ?? (input as Request).method) === 'POST') { losesAnswers--; throw new TypeError('socket closed') }
    return answer
  }) as typeof fetch)
  repos = makeRepos({ 'a.ts': 'a\n' })
})
afterEach(async () => { await cloud.close(); repos.end() })

const start = (argv: string[], { input = '', asking = null, folder = repos.mine.path }: { input?: string; asking?: RunAsking | null; folder?: string } = {}) =>
  run({ cloud: client, args: parseCloudArgs(['run', ...argv]), folder, org: undefined, input, asking, say: (line) => { said.push(line) } })
const sentBody = () => threads.asks('threads.start').at(-1)?.body as Record<string, unknown>
const failure = async (going: Promise<unknown>): Promise<Error> => going.then(() => { throw new Error('It went through') }, (error: unknown) => error as Error)
const person = (answer: number | boolean | null): RunAsking & { questions: string[] } => {
  const questions: string[] = []
  return {
    questions,
    choose: async (title, options) => { questions.push([title, ...options].join(' | ')); return answer as number | null },
    confirm: async (fact, question) => { questions.push(`${fact} ${question}`); return answer as boolean | null },
  }
}

describe('what is asked of the platform', () => {
  it('the task, and only what was named', async () => {
    await start(['Repair', 'the test', '--repo', 'acme/shop'])
    expect(sentBody()).toEqual({ task: 'Repair the test', repository: SHOP.id })
    await start(['x', '--repo', 'acme/shop', '--branch', 'release', '--title', 'T', '--mode', 'plan', '--max-cost', '2.5', '--pull-request', '--workspace', WORKSPACE])
    expect(sentBody()).toEqual({ task: 'x', repository: SHOP.id, baseBranch: 'release', title: 'T', permissionMode: 'safe', budgetUsd: 2.5, openPullRequest: true, workspaceId: WORKSPACE })
    await start(['x', '--repo', 'acme/shop', '--no-pull-request'])
    expect(sentBody()).toEqual({ task: 'x', repository: SHOP.id, openPullRequest: false })
    // A workspace alone is enough: it has its repository
    await start(['x', '--workspace', WORKSPACE])
    expect(sentBody()).toEqual({ task: 'x', workspaceId: WORKSPACE })
  })

  it('the pipe is the task where none was written, and otherwise what it is about, with the files of --context', async () => {
    await start(['--repo', 'acme/shop'], { input: 'Do this\n' })
    expect(sentBody()).toMatchObject({ task: 'Do this' })
    repos.mine.write({ 'build.log': `${'x'.repeat(150_000)}the end` })
    await start(['Why?', '--repo', 'acme/shop', '--context', join(repos.mine.path, 'build.log')], { input: 'from the pipe\n' })
    const { task, context } = sentBody() as { task: string; context: Array<{ title: string; text: string }> }
    expect([task, context.map((one) => one.title)]).toEqual(['Why?', ['build.log', 'What came through the pipe']])
    // Of a long text the end is taken, where a log says what went wrong
    expect([context[0]!.text.length, context[0]!.text.endsWith('the end'), context[1]!.text]).toEqual([100_000, true, 'from the pipe\n'])
  })

  it('a cut line starts one thread, not two, and the key of a script does the same over two calls', async () => {
    losesAnswers = 2
    const { thread } = await start(['x', '--repo', 'acme/shop'])
    expect([threads.threads.length, threads.asks('threads.start').length, thread.created]).toEqual([1, 3, false])
    expect(new Set(threads.asks('threads.start').map((one) => one.key)).size).toBe(1)
    // A platform that is being renewed answers nothing for longer than the client itself tries
    const before = threads.asks('threads.start').length
    threads.refusals.set('threads.start', () => (threads.asks('threads.start').length - before < 5 ? 'away' : null))
    await start(['y', '--repo', 'acme/shop'])
    const tries = threads.asks('threads.start').slice(before)
    expect([threads.threads.length, tries.length >= 5, new Set(tries.map((one) => one.key)).size]).toEqual([2, true, 1])
    const ids = [await start(['y', '--repo', 'acme/shop', '--key', 'k1']), await start(['y', '--repo', 'acme/shop', '--key', 'k1']), await start(['y', '--repo', 'acme/shop'])].map((one) => one.thread.id)
    expect([ids[0] === ids[1], ids[0] === ids[2]]).toEqual([true, false])
  }, 20_000)

  it('what cannot be meant is refused before anything goes out', async () => {
    const log = join(repos.mine.path, 'a.ts')
    repos.mine.write({ 'empty.log': ' \n', 'picture.png': Uint8Array.of(137, 80, 0, 0) })
    const cases: Array<[string[], string, string?]> = [
      [['x'], 'Where? --here takes'],
      [['--here'], 'What is the thread to do?'],
      [['x', '--here', '--branch', 'main'], 'Leave out one of --here and --branch'],
      [['x', '--repo', 'acme/shop', '--push'], 'go with --here'],
      [['x', '--repo', 'acme/shop', '--send-changes'], 'go with --here'],
      [['x', '--here', '--without-changes', '--push'], 'goes with neither --push nor --send-changes'],
      [['x'.repeat(50_001), '--repo', 'acme/shop'], 'at most 50,000 are taken'],
      [['x', '--repo', 'acme/shop', '--context', `${log}.not`], 'cannot be read'],
      [['x', '--repo', 'acme/shop', '--context', join(repos.mine.path, 'empty.log')], 'is empty'],
      [['x', '--repo', 'acme/shop', '--context', join(repos.mine.path, 'picture.png')], 'is no text'],
    ]
    for (const [argv, words] of cases) {
      const error = await failure(start(argv))
      expect([argv.join(' ').slice(0, 80), error instanceof UsageError, error.message]).toEqual([argv.join(' ').slice(0, 80), true, expect.stringContaining(words)])
    }
    expect(threads.asks('threads.start')).toEqual([])
  })

  it('a no of the platform stands there as it says it, with the field', async () => {
    threads.refusals.set('threads.start', () => Response.json({ error: { code: 'validation_failed', message: 'the request is not valid', details: [{ path: 'body.title', message: 'must hold at most 200 characters' }], requestId: 'req_1' } }, { status: 422 }))
    const error = await failure(start(['x', '--repo', 'acme/shop']))
    expect(error).toBeInstanceOf(CloudRefusedError)
    expect(error.message).toBe('The request is not valid. title: must hold at most 200 characters')
    // What the program itself sees before it goes out is said the same way, without a word of schemas
    const own = await failure(start(['x', '--repo', 'acme/shop', '--title', 'T'.repeat(300)]))
    expect(own.message).toMatch(/^This cannot be sent\. title: /)
  })

  it('a token without the right: the right is named, and what is no name of one is not repeated', async () => {
    const no = (details: unknown) => threads.refusals.set('threads.start', () => Response.json({ error: { code: 'forbidden', message: 'This token does not have the scope this route needs.', details, requestId: 'req_2' } }, { status: 403 }))
    no({ requiredScopes: ['threads:write'] })
    expect((await failure(start(['x', '--repo', 'acme/shop']))).message).toBe('This token does not have the scope this route needs. It needs threads:write. (req_2)')
    for (const details of [undefined, null, {}, { requiredScopes: [] }, { requiredScopes: 'threads:write' }, { requiredScopes: [7, null] }]) {
      no(details)
      expect((await failure(start(['x', '--repo', 'acme/shop']))).message).toBe('This token does not have the scope this route needs. (req_2)')
    }
  })
})

describe('with the folder', () => {
  it('a clean one: its repository and its branch, without a question', async () => {
    const asking = person(null)
    const { target } = await start(['x', '--here'], { asking })
    expect([sentBody(), asking.questions, target.name]).toEqual([{ task: 'x', repository: SHOP.id, baseBranch: 'main' }, [], 'acme/shop'])
    // A folder inside it is the same repository
    repos.mine.write({ 'src/deep/b.ts': 'b\n' }).commit('B')
    repos.mine.git('push', '-q')
    await start(['x', '--here'], { folder: join(repos.mine.path, 'src', 'deep') })
    expect(sentBody()).toEqual({ task: 'x', repository: SHOP.id, baseBranch: 'main' })
  })

  it('changed files: a person is asked once, sees their names, and each answer does what it says', async () => {
    repos.mine.write({ 'a.ts': 'mine\n', 'new.ts': 'new\n' })
    const yes = person(true)
    await start(['x', '--here'], { asking: yes })
    expect([yes.questions, said[0]]).toEqual([['2 changed files are not pushed. Send them along?'], '  a.ts\n  new.ts'])
    expect(sentBody()).toMatchObject({ baseBranch: 'main', changes: { baseCommit: repos.mine.git('rev-parse', 'HEAD') } })
    await start(['x', '--here'], { asking: person(false) })
    expect(sentBody()).toEqual({ task: 'x', repository: SHOP.id, baseBranch: 'main' })
    expect(said.at(-1)).toBe('The thread begins with main as it is at the host. What is not pushed stays here.')
    const before = threads.asks('threads.start').length
    expect((await failure(start(['x', '--here'], { asking: person(null) }))).message).toBe('Nothing was started.')
    expect(threads.asks('threads.start')).toHaveLength(before)
    expect(repos.mine.status).toEqual([' M a.ts', '?? new.ts'])
  })

  it('commits: pushed first when the person wants it, and never for a branch that was not asked about', async () => {
    repos.mine.git('switch', '-q', '-c', 'feature/x')
    const head = repos.mine.write({ 'a.ts': 'mine\n' }).commit('Mine')
    repos.mine.write({ 'b.ts': 'b\n' })
    const asking = person(1)
    await start(['x', '--here'], { asking })
    expect(asking.questions).toEqual(['1 commit of feature/x and 1 changed file are not pushed. | Send along what is not pushed | Push the commits, and send the changed files along | Start without it'])
    expect(repos.host.git('rev-parse', 'feature/x')).toBe(head)
    expect(repos.host.git('for-each-ref', '--format=%(refname:short)')).toBe('feature/x\nmain')
    expect(sentBody()).toMatchObject({ baseBranch: 'feature/x', changes: { baseCommit: head } })
  })

  it('without a person it says which words there are, and each of them does it', async () => {
    repos.mine.git('switch', '-q', '-c', 'feature/x')
    repos.mine.write({ 'a.ts': 'mine\n' }).commit('Mine')
    const error = await failure(start(['x', '--here']))
    expect([error instanceof UsageError, error.message]).toEqual([true, '1 commit of feature/x is not pushed. Say what becomes of it: --send-changes, --push, or --without-changes.'])
    await start(['x', '--here', '--send-changes'])
    // The host does not know this branch: it begins with the usual one and has the commit in the patch
    expect(sentBody()).toMatchObject({ baseBranch: 'main', changes: { baseCommit: repos.mine.git('rev-parse', 'origin/main') } })
    await start(['x', '--here', '--without-changes'])
    expect(sentBody()).toEqual({ task: 'x', repository: SHOP.id, baseBranch: 'main' })
    expect(repos.host.git('for-each-ref', '--format=%(refname:short)')).toBe('main')
    await start(['x', '--here', '--push'])
    expect([sentBody(), repos.host.git('log', '-1', '--format=%s', 'feature/x')]).toEqual([{ task: 'x', repository: SHOP.id, baseBranch: 'feature/x' }, 'Mine'])
    // With everything pushed the word has nothing left to do
    await start(['x', '--here', '--push'])
    expect(sentBody()).toEqual({ task: 'x', repository: SHOP.id, baseBranch: 'feature/x' })
  })

  it('no branch checked out: the commit goes along, and a push is not offered', async () => {
    repos.mine.git('checkout', '-q', '--detach')
    await start(['x', '--here'])
    expect(sentBody()).toEqual({ task: 'x', repository: SHOP.id, baseBranch: 'main' })
    repos.mine.write({ 'a.ts': 'mine\n' }).commit('On no branch')
    const asking = person(0)
    await start(['x', '--here'], { asking })
    expect(asking.questions).toEqual(['1 commit is not pushed. | Send along what is not pushed | Start without it'])
    expect(sentBody()).toMatchObject({ baseBranch: 'main', changes: { patch: expect.any(String) } })
    const error = await failure(start(['x', '--here', '--push']))
    expect(error).toBeInstanceOf(FailedError)
    expect(threads.asks('threads.start')).toHaveLength(2)
  })

  it('a push that the host refuses starts nothing', async () => {
    repos.mine.write({ 'a.ts': 'mine\n' }).commit('Mine')
    const other = repos.clone('other')
    other.write({ 'a.ts': 'theirs\n' }).commit('Theirs')
    other.git('push', '-q')
    expect(await failure(start(['x', '--here', '--push']))).toBeInstanceOf(FailedError)
    expect([threads.asks('threads.start'), repos.host.git('log', '-1', '--format=%s', 'main')]).toEqual([[], 'Theirs'])
  })

  it('what does not go along is named, and so is a host that has more than this folder', async () => {
    repos.mine.write({ 'a.ts': 'mine\n', '.env': 'SECRET=1\n' })
    await start(['x', '--here', '--send-changes'])
    expect(said).toEqual(['These stay here:\n  .env: it may hold a key'])
    expect(JSON.stringify(sentBody())).not.toContain('SECRET')
    repos.mine.git('checkout', '-q', '--', 'a.ts')
    const other = repos.clone('other')
    other.write({ 'a.ts': 'theirs\n' }).commit('Theirs')
    other.git('push', '-q')
    repos.mine.git('fetch', '-q')
    await start(['x', '--here', '--without-changes'])
    expect(said.at(-1)).toBe('The thread begins with main as it is at the host, which is not what this folder holds.')
  })

  it('a repository that is not connected, one at no host, and no repository at all', async () => {
    threads.places[0]!.remotes = /somewhere-else/
    const unknown = await failure(start(['x', '--here']))
    expect(unknown.message).toContain('is not connected in Acme (acme-dev), or you may not use it there.')
    expect(unknown.message).toContain('name it: --repo owner/name')
    repos.mine.git('remote', 'remove', 'origin')
    expect((await failure(start(['x', '--here']))).message).toContain('This repository is at no Git host yet.')
    const none = await failure(start(['x', '--here'], { folder: dirname(repos.mine.path) }))
    expect(none.message).toBe('This folder belongs to no Git repository. Go into one, or name the repository with --repo owner/name.')
    expect(threads.asks('threads.start')).toEqual([])
  })

  it('a password in the address of the host never leaves the computer, also not in an error', async () => {
    threads.places[0]!.remotes = /nothing/
    repos.mine.git('remote', 'set-url', 'origin', 'https://eddie:hunter2@git.test/acme/shop.git')
    const error = await failure(start(['x', '--here']))
    expect(error.message).not.toContain('hunter2')
    expect(JSON.stringify(threads.asked)).not.toContain('hunter2')
  })
})
