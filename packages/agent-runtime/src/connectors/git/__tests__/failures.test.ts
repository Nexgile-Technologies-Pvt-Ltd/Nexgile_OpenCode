/** What an agent and the ledger hear when a server is away, slow, or says no, and that a push goes through the real program of Git. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gitHttpBackend } from '../../../../../../infra/dev/fake-github/git-http.ts'
import { MadeUpRepository } from '../../../git/__tests__/made-up-repository.ts'
import type { JsonObject } from '../../../contracts/index.ts'
import { createGitConnector } from '../connector.ts'
import { ANSWER, codeOf, done, NOW, OPEN, PUSH, SHOP, TOKEN, worldOf } from './world.ts'

const GOOD = { 'src/price.js': 'export const price = 1.19\n' }

describe('a server that fails', () => {
  test('is away: nothing was sent', async () => {
    const world = worldOf('github')
    world.before.on = () => { throw Object.assign(new Error('nobody there'), { code: 'ECONNREFUSED' }) }
    expect(codeOf(await world.read({ git: 'issue' }, { issue: '214' }))).toBe('not_sent not_reachable')
    expect(codeOf(await world.write(OPEN, world.opening(world.bench.commit('agent/lamp', GOOD))))).toBe('not_sent not_reachable')
  })

  test('takes the push and its answer is lost: the branch says it, and the pull request is opened all the same', async () => {
    const world = worldOf('github')
    world.before.on = (request) => (request.method === 'POST' ? 'lose' : null)
    expect(done<JsonObject>(await world.write(OPEN, world.opening(world.bench.commit('agent/lamp', GOOD))))).toMatchObject({ number: '215' })
    expect(done<JsonObject>(await world.write(PUSH, { branch: 'agent/lamp', commit: world.bench.commit('agent/lamp', { 'README.md': 'more' }) }))).toMatchObject({ branch: 'agent/lamp' })
    expect([world.shop.pushes.length, world.shop.pulls.length]).toEqual([2, 1])
  })

  test('takes the push and then says nothing more: nobody knows, and the same call goes on from there', async () => {
    const world = worldOf('github')
    const commit = world.bench.commit('agent/lamp', GOOD)
    let isGone = false
    world.before.on = (request) => {
      isGone ||= request.url.endsWith('git-receive-pack') && request.method === 'POST'
      return isGone ? 'lose' : null
    }
    expect(codeOf(await world.write(OPEN, world.opening(commit)))).toBe('not_known connection_lost')
    world.before.on = null
    expect(world.shop.tipOf('agent/lamp')).toBe(commit)
    // there is no pull request yet, so the action has not happened, and the same call goes on from there
    expect(await world.connector.findWrite(world.callOf(OPEN, world.opening(commit)))).toEqual({ kind: 'not_found' })
    expect(done<JsonObject>(await world.write(OPEN, world.opening(commit)))).toMatchObject({ number: '215', is_new: true })
    expect(world.shop.pushes).toHaveLength(1)
  })

  test('opens the pull request and then says nothing more: it is found later, and the same call opens no second one', async () => {
    const world = worldOf('gitlab')
    const commit = world.bench.commit('agent/lamp', GOOD)
    let isGone = false
    world.before.on = (request) => {
      isGone ||= request.method === 'POST' && request.url.endsWith('/merge_requests')
      return isGone ? 'lose' : null
    }
    expect(codeOf(await world.write(OPEN, world.opening(commit)))).toBe('not_known connection_lost')
    world.before.on = null
    expect(await world.connector.findWrite(world.callOf(OPEN, world.opening(commit)))).toMatchObject({ kind: 'found', output: { number: '215' } })
    expect(done<JsonObject>(await world.write(OPEN, world.opening(commit)))).toMatchObject({ number: '215', is_new: false })
    expect(world.shop.pulls).toHaveLength(1)
  })

  test('refuses the pull request: the sentence says that the branch is there', async () => {
    const world = worldOf('github')
    world.before.on = (request) => (request.method === 'POST' && request.url.endsWith('/pulls') ? Response.json({ message: 'Validation Failed', errors: [{ message: 'Draft pull requests are not supported' }] }, { status: 422 }) : null)
    const outcome = await world.write(OPEN, world.opening(world.bench.commit('agent/lamp', GOOD)))
    expect(outcome).toMatchObject({ kind: 'refused', code: 'server_refused' })
    expect('message' in outcome && outcome.message).toStartWith('The branch "agent/lamp" is pushed, and there is no pull request for it.')
  })

  test('has a rule of its own against the push: its words come back', async () => {
    const world = worldOf('github')
    world.shop.git.receivePack = () => ({ answer: Buffer.from(`000eunpack ok\n${(4 + 'ng refs/heads/agent/lamp protected branch hook declined\n'.length).toString(16).padStart(4, '0')}ng refs/heads/agent/lamp protected branch hook declined\n0000`), changed: [] })
    const outcome = await world.write(OPEN, world.opening(world.bench.commit('agent/lamp', GOOD)))
    expect(outcome).toMatchObject({ kind: 'refused', code: 'server_refused' })
    expect('message' in outcome && outcome.message).toContain('protected branch hook declined')
  })

  test('does not answer: the call ends in its time', async () => {
    const world = worldOf('github')
    world.before.on = (request) => new Promise<null>((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason as Error)))
    const outcome = await world.connector.read(world.callOf({ git: 'issue' }, { issue: '214' }, { timeoutMs: 300 }))
    expect(codeOf(outcome)).toBe('not_known timeout')
  })

  test('takes the token no more, or shows the repository to nobody', async () => {
    const world = worldOf('github')
    world.before.on = () => new Response(`Bad credentials ${TOKEN}`, { status: 401 })
    for (const outcome of [await world.read({ git: 'branch' }, { branch: 'main' }), await world.read({ git: 'issue' }, { issue: '214' }), await world.write(ANSWER, { pull_request: '1', text: 'x' })]) {
      expect(codeOf(outcome)).toBe('refused sign_in_needed')
      expect(JSON.stringify(outcome)).not.toContain(TOKEN)
    }
    world.before.on = () => new Response('Repository not found.', { status: 404 })
    const outcome = await world.read({ git: 'branch' }, { branch: 'main' })
    expect('message' in outcome && outcome.message).toBe('The system "code" has no repository "acme/shop", or the account of the connection may not see it.')
  })

  test('is no Git server at all', async () => {
    const world = worldOf('other')
    world.before.on = () => new Response('<html>Welcome</html>', { headers: { 'content-type': 'text/html' } })
    expect(codeOf(await world.read({ git: 'branch' }, { branch: 'main' }))).toBe('refused bad_answer')
  })
})

describe('the input of a call', () => {
  test.each([
    ['a number', '214'], ['with a sign', '#214'], ['the address of its page', 'https://git.example.test/acme/shop/issues/214'], ['an address with more behind it', 'https://git.example.test/acme/shop/issues/214#comment-3'],
  ])('an issue by %s', async (_, issue) => {
    expect(done<JsonObject>(await worldOf('github').read({ git: 'issue' }, { issue }))).toMatchObject({ number: '214' })
  })
  test.each(['', '214 or 1', 'https://evil.example.test/acme/shop/issues/214', '../214', 'https://git.example.test/acme/shop/issues/x'])('is no issue: "%s"', async (issue) => {
    expect(codeOf(await worldOf('github').read({ git: 'issue' }, { issue }))).toBe('refused bad_input')
  })
  test('a commit has its whole name', async () => {
    const world = worldOf('github')
    expect(codeOf(await world.read({ git: 'checks', limit: 1 }, { commit: 'abc1234' }))).toBe('refused bad_input')
    expect(codeOf(await world.write(PUSH, { branch: 'agent/x', commit: 'HEAD' }))).toBe('refused bad_input')
  })
  test('an operation of another kind rejects', async () => {
    const world = worldOf('github')
    await expect(async () => world.read({ method: 'GET', path: '/x' })).toThrow('no read of a Git server')
    await expect(async () => world.write({ git: 'merge' })).toThrow('no action at a Git server')
  })
  test('the output is the one that the package names', async () => {
    const world = worldOf('github')
    const schema = { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } as unknown as JsonObject
    expect(done<JsonObject>(await world.connector.read(world.callOf({ git: 'issue' }, { issue: '214' }, { outputSchema: schema })))).toEqual({ title: 'A lamp costs too much' })
  })
})

describe('the test of a connection', () => {
  const lines = async (world: ReturnType<typeof worldOf>) => {
    const { steps, warnings } = await world.connector.test({ areaId: 'shop', connection: 'code', forPerson: null })
    return { ...Object.fromEntries(steps.map((one) => [one.question, `${one.state}${one.code ? ` ${one.code}` : ''}`])), warnings }
  }
  test('says that the token is taken and the repository is there', async () => {
    expect(await lines(worldOf('github'))).toMatchObject({ reached: 'yes', certificate: 'yes', sign_in: 'yes', can_read: 'yes', warnings: [] })
  })
  test('says what a wrong token is, and a repository that nobody sees', async () => {
    const wrong = worldOf('github')
    wrong.before.on = () => new Response('Bad credentials', { status: 401 })
    expect(await lines(wrong)).toMatchObject({ reached: 'yes', sign_in: 'no sign_in_needed' })
    expect(await lines(worldOf('github', { settings: { repositories: ['acme/shop', 'acme/gone'] } }))).toMatchObject({ sign_in: 'yes', can_read: 'no not_found' })
  })
  test('warns when the account may only read', async () => {
    const world = worldOf('github')
    world.before.on = (request) => (request.url.endsWith('service=git-receive-pack') ? new Response('Write access to repository not granted.', { status: request.headers.has('authorization') ? 403 : 401 }) : null)
    const found = await lines(world)
    expect(found).toMatchObject({ sign_in: 'yes', can_read: 'yes' })
    expect(found.warnings).toEqual(['The account of the connection may not push to "acme/shop". Give it the right to write there.'])
  })
  test('cannot look at a repository when only an owner is allowed', async () => {
    expect(await lines(worldOf('github', { settings: { repositories: ['acme/*'] } }))).toMatchObject({ reached: 'yes', sign_in: 'not_tested', can_read: 'not_tested' })
  })
})

describe('the real program of Git', () => {
  const root = mkdtempSync(join(tmpdir(), 'git-root-'))
  const box = new MadeUpRepository()
  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
    box.end()
  })
  test('takes a push of the connector with side bands, refuses a second one behind its back, and holds what was pushed', async () => {
    const base = box.commit('Begin', { 'a.txt': 'one\n', 'deep/b.txt': 'two\n' })
    mkdirSync(join(root, 'acme'))
    const there = join(root, 'acme/shop.git')
    box.git('clone', '-q', '--bare', '.', there)
    writeFileSync(join(there, 'config'), '[core]\n\trepositoryformatversion = 0\n\tbare = true\n[http]\n\treceivepack = true\n[receive]\n\tfsckObjects = true\n')
    box.git('switch', '-q', '-c', 'agent/lamp')
    const prepare = (commit: string, before: string) => ({
      commits: box.git('rev-list', `${before}..${commit}`).split('\n'), rests: [before], authors: ['agent@runtime.invalid'], files: ['a.txt'], holds: [],
      objects: async () => [...(await box.objects(box.git('rev-list', '--objects', '--no-object-names', `${before}..${commit}`).split('\n'))).values()].map((one) => one!),
    })
    const prepared = new Map<string, ReturnType<typeof prepare>>()
    const connector = createGitConnector({
      connectionOf: () => Promise.resolve({ settings: { server: 'other', url: 'https://git.example.test', repositories: ['acme/shop'], sign_in: { basic: { user: 'agent' } } }, secret: TOKEN }), now: () => NOW,
      fetch: (input, init) => gitHttpBackend(new Request(input as string, init as RequestInit), { gitRoot: root, pathInfo: new URL(input as string).pathname, remoteUser: 'agent' }),
      changes: { of: ({ commit }) => Promise.resolve(prepared.get(commit) ?? null) },
    })
    const world = worldOf('other', { spec: SHOP })
    const push = (commit: string) => connector.write(world.callOf({ git: 'push', new_branch: true }, { branch: 'agent/lamp', commit }, { attemptId: 'a' }))
    const first = box.commit('Repair', { 'a.txt': 'one and more\n' })
    prepared.set(first, prepare(first, base))
    expect(done<JsonObject>(await push(first))).toEqual({ commit: first, branch: 'agent/lamp', is_new: true })
    const second = box.commit('Repair it well', { 'a.txt': 'three\n', 'deep/c.txt': 'new\n' })
    prepared.set(second, prepare(second, base))
    expect(done<JsonObject>(await push(second))).toEqual({ commit: second, branch: 'agent/lamp', is_new: false })
    const there2 = new MadeUpRepository()
    try {
      expect(there2.run(['-C', there, 'rev-parse', 'agent/lamp']).out.toString().trim()).toBe(second)
      expect(there2.run(['-C', there, 'fsck', '--strict', '--full']).code).toBe(0)
      expect(there2.run(['-C', there, 'show', 'agent/lamp:deep/c.txt']).out.toString()).toBe('new\n')
    } finally {
      there2.end()
    }
    // begun anew from main while the branch has gone on
    box.git('switch', '-q', '-C', 'agent/lamp', base)
    const other = box.commit('Another way', { 'a.txt': 'four\n' })
    prepared.set(other, prepare(other, base))
    expect(codeOf(await push(other))).toBe('refused branch_moved')
  })
})
