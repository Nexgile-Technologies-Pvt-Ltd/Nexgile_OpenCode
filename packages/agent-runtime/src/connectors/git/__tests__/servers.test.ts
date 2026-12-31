/** One walk over each kind of server: an issue, a push, a pull request, its checks, a word of a person, and the answer. */
import { describe, expect, test } from 'bun:test'
import type { FoundWrite, JsonObject } from '../../../contracts/index.ts'
import type { GitServer } from '../settings.ts'
import { ANSWER, codeOf, done, OPEN, PUSH, TOKEN, worldOf } from './world.ts'

const WITH_REQUESTS: GitServer[] = ['github', 'gitlab', 'bitbucket', 'bitbucket_server', 'azure_devops']
type Row = Record<string, unknown>

describe.each(WITH_REQUESTS)('%s', (server) => {
  test('from an issue to a pull request, its checks and an answer', async () => {
    const world = worldOf(server)
    const { bench, shop } = world
    const issue = await world.read({ git: 'issue' }, { issue: '214' })
    if (server === 'bitbucket' || server === 'bitbucket_server') expect(codeOf(issue)).toBe('refused no_issues')
    else expect(done<Row>(issue)).toMatchObject({ number: '214', title: 'A lamp costs too much', text: '190 in place of 119' })
    expect(done<Row>(await world.read({ git: 'branch' }, { branch: 'agent/lamp' }))).toEqual({ name: 'agent/lamp', is_there: false, commit: '', has_commit: false })
    expect(done<Row[]>(await world.read({ git: 'pull_requests', limit: 5 }, { branch: 'agent/lamp' }))).toEqual([])

    const first = bench.commit('agent/lamp', { 'src/price.js': 'export const price = 1.119\n' })
    const opened = done<Row>(await world.write(OPEN, world.opening(first)))
    expect(opened).toMatchObject({ number: '215', commit: first, is_new: true })
    expect(String(opened.address)).toStartWith('https://git.example.test/')
    expect([shop.tipOf('agent/lamp'), shop.tipOf('main') === first, shop.pulls.map((one) => [one.title, one.text, one.into])]).toEqual([first, false, [['Right price', 'It was 1.9.', 'main']]])
    expect(done<Row[]>(await world.read({ git: 'pull_requests', limit: 5 }, { branch: 'agent/lamp' }))).toMatchObject([{ number: '215', state: 'open', branch: 'agent/lamp', into: 'main', is_draft: false }])

    // the checks are at work, then one is red and says why
    const checks = async (commit: string) => done<Row[]>(await world.read({ git: 'checks', limit: 10 }, { commit, pull_request: '215', branch: 'agent/lamp' }))
    expect(await checks(first)).toMatchObject([{ name: 'tests', state: 'running' }])
    world.pass(61_000)
    const red = await checks(first)
    expect(red).toMatchObject([{ name: 'tests', state: 'red' }])
    expect(String(red[0]!.words)).toContain('119 was expected')

    // a second commit goes to the same one, and is green after a while
    const second = bench.commit('agent/lamp', { 'src/price.js': 'export const price = 1.19\n' })
    expect(done<Row>(await world.write(PUSH, { branch: 'agent/lamp', commit: second }))).toEqual({ commit: second, branch: 'agent/lamp', is_new: false })
    world.pass(61_000)
    expect(await checks(second)).toMatchObject([{ name: 'tests', state: 'green' }])
    expect(done<Row>(await world.read({ git: 'branch' }, { branch: 'agent/lamp', commit: first }))).toMatchObject({ is_there: true, commit: second, has_commit: true })
    expect(done<Row>(await world.read({ git: 'branch' }, { branch: 'main', commit: second }))).toMatchObject({ is_there: true, has_commit: false })

    // what people have said, and an answer to the first of them
    const said = done<Row[]>(await world.read({ git: 'comments', limit: 20 }, { pull_request: '215' }))
    expect(said.map((one) => [one.author, one.text, one.file, one.line])).toEqual([['mia', 'Why not 1.19 in one place?', 'src/price.js', 1], ['tom', 'Thank you.', '', undefined]])
    const answer = done<Row>(await world.write(ANSWER, { pull_request: '215', comment: String(said[0]!.id), text: 'Done in the last commit.' }))
    expect(shop.pulls[0]!.comments.at(-1)).toMatchObject({ text: 'Done in the last commit.', answers: 1 })
    expect(String(answer.address)).toContain('git.example.test')
    done(await world.write(ANSWER, { pull_request: '215', text: 'All done.' }))
    expect(shop.pulls[0]!.comments.at(-1)).toMatchObject({ text: 'All done.', answers: null })

    // the account of the connection was there each time, and nobody has heard its token
    expect(world.calls.every((one) => one.authorization !== null)).toBe(true)
    expect(JSON.stringify([issue, opened, red, said, answer])).not.toContain(TOKEN)
  })

  test('what was done is found again, and nothing else', async () => {
    const world = worldOf(server)
    const commit = world.bench.commit('agent/lamp', { 'src/price.js': 'export const price = 1.19\n' })
    const find = (operation: { git: string }, input: Record<string, string>): Promise<FoundWrite | null> => world.connector.findWrite(world.callOf(operation, input))
    const opening = world.opening(commit) as Record<string, string>
    expect(await find(OPEN, opening)).toEqual({ kind: 'not_found' })
    expect(await find(PUSH, { branch: 'agent/lamp', commit })).toEqual({ kind: 'not_found' })
    done(await world.write(OPEN, opening))
    expect(await find(OPEN, opening)).toMatchObject({ kind: 'found', times: 1, output: { number: '215', commit } })
    expect(await find(PUSH, { branch: 'agent/lamp', commit })).toMatchObject({ kind: 'found', times: 1 })
    expect(await find(PUSH, { branch: 'agent/lamp', commit: 'c'.repeat(40) })).toEqual({ kind: 'not_found' })
    // also after a person has merged it
    world.shop.pulls[0]!.state = 'merged'
    expect(await find(OPEN, opening)).toMatchObject({ kind: 'found', output: { number: '215' } })
    expect(await find(ANSWER, { pull_request: '215', text: 'Done.' })).toEqual({ kind: 'not_found' })
    done(await world.write(ANSWER, { pull_request: '215', text: 'Done.' }))
    expect(await find(ANSWER, { pull_request: '215', text: 'Done.' })).toMatchObject({ kind: 'found', times: 1 })
  })

  test('the same call twice opens one pull request, also when somebody has opened it in between', async () => {
    const world = worldOf(server)
    const commit = world.bench.commit('agent/lamp', { 'src/price.js': 'export const price = 1.19\n' })
    const all = await Promise.all([world.write(OPEN, world.opening(commit)), world.write(OPEN, world.opening(commit)), world.write(OPEN, world.opening(commit))])
    // the server takes one push, and tells the others that the branch has moved, or finds it there
    const good = all.filter((one) => one.kind === 'done').map((one) => done<Row>(one))
    expect(good.length).toBeGreaterThanOrEqual(1)
    expect(done<Row>(await world.write(OPEN, world.opening(commit)))).toMatchObject({ number: '215', is_new: false })
    expect([world.shop.pulls.length, world.shop.pushes.length, new Set(good.map((one) => one.number)).size]).toEqual([1, 1, 1])
  })

  test('the same call after a person has merged or closed the pull request opens no second one, and brings no deleted branch back', async () => {
    for (const state of ['merged', 'closed'] as const) {
      const world = worldOf(server)
      const commit = world.bench.commit('agent/lamp', { 'src/price.js': 'export const price = 1.19\n' })
      done(await world.write(OPEN, world.opening(commit)))
      world.shop.pulls[0]!.state = state
      world.shop.git.refs.delete('refs/heads/agent/lamp')
      expect(done<Row>(await world.write(OPEN, world.opening(commit)))).toMatchObject({ number: '215', is_new: false })
      expect([world.shop.pulls.length, world.shop.pushes.length, world.shop.tipOf('agent/lamp')]).toEqual([1, 1, null])
      // the next commit on this branch is another thing, and gets another one
      const next = world.bench.commit('agent/lamp', { 'src/price.js': 'export const price = 1.2\n' })
      expect(done<Row>(await world.write(OPEN, world.opening(next)))).toMatchObject({ number: '216', is_new: true })
    }
  })
})

test('a server that only keeps repositories: branches and pushes to new ones, and nothing more', async () => {
  const world = worldOf('other')
  const commit = world.bench.commit('agent/lamp', { 'src/price.js': 'export const price = 1.19\n' })
  expect(codeOf(await world.write(PUSH, { branch: 'agent/lamp', commit }))).toBe('refused no_pull_request')
  expect(done<Row>(await world.write({ git: 'push', new_branch: true }, { branch: 'agent/lamp', commit }))).toEqual({ commit, branch: 'agent/lamp', is_new: true })
  expect(world.shop.tipOf('agent/lamp')).toBe(commit)
  expect(done<Row>(await world.read({ git: 'branch' }, { branch: 'agent/lamp', commit }))).toMatchObject({ is_there: true, has_commit: true })
  for (const operation of [{ git: 'issue' }, { git: 'checks', limit: 1 }, { git: 'comments', limit: 1 }, { git: 'pull_requests', limit: 1 }] as JsonObject[]) expect(codeOf(await world.read(operation, { issue: '1', commit, pull_request: '1' }))).toBe('refused not_there')
  expect(codeOf(await world.write(OPEN, world.opening(commit)))).toBe('refused not_there')
})
