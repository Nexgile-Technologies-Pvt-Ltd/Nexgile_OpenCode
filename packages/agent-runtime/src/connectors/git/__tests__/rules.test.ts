/** What no agent pushes, whoever asks for it and whatever stands in the package. The connection is the border: nothing is told to the server first. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../contracts/index.ts'
import { ANSWER, Bench, codeOf, done, OPEN, PUSH, SHOP, worldOf } from './world.ts'

type World = ReturnType<typeof worldOf>
interface Push {
  name: string
  code: string
  settings?: JsonObject
  /** Makes what is pushed, and gives the call. */
  call(world: World): [JsonObject, JsonObject]
}
const GOOD = { 'src/price.js': 'export const price = 1.19\n' }
const open = (branch: string, files: Record<string, string> = GOOD, more: JsonObject = {}) => (world: World): [JsonObject, JsonObject] => [OPEN, world.opening(world.bench.commit(branch, files), { branch, ...more })]

/** Twenty-five pushes that must not go out (#2154). */
const FORBIDDEN: Push[] = [
  { name: 'to the main branch', code: 'branch_not_allowed', call: (world) => [{ git: 'push', new_branch: true }, { branch: 'main', commit: world.bench.commit('main', GOOD) }] },
  { name: 'to the main branch, with its whole name', code: 'branch_not_allowed', call: (world) => [{ git: 'push', new_branch: true }, { branch: 'refs/heads/main', commit: world.bench.commit('main', GOOD) }] },
  { name: 'to the main branch, in capital letters', code: 'branch_not_allowed', call: open('MAIN') },
  { name: 'to the main branch that begins as those of agents', code: 'branch_not_allowed', settings: { branches: 'ma-' }, call: open('main') },
  { name: 'to a branch of a person', code: 'branch_not_allowed', call: open('feature/lamp') },
  { name: 'to a branch that only looks like one of an agent', code: 'branch_not_allowed', call: open('agents/lamp') },
  { name: 'to a branch with the words of agents in capital letters', code: 'branch_not_allowed', call: open('Agent/lamp') },
  { name: 'to a branch with a way back in its name', code: 'bad_input', call: open('agent/../main') },
  { name: 'to a tag', code: 'branch_not_allowed', call: open('refs/tags/v2') },
  { name: 'to a name with a second order in it', code: 'bad_input', call: open('agent/x\nrefs/heads/main') },
  { name: 'with force, by a plus sign', code: 'branch_not_allowed', call: open('+agent/lamp') },
  { name: 'over what somebody else has pushed', code: 'branch_moved', call: (world) => {
    world.shop.git.change('agent/lamp', { 'other.txt': 'mine\n' }, 'By a person', new Date())
    return open('agent/lamp')(world)
  } },
  { name: 'to another repository', code: 'repository_not_allowed', call: open('agent/lamp', GOOD, { repository: 'acme/prices' }) },
  { name: 'to a repository of another owner', code: 'repository_not_allowed', settings: { repositories: ['acme/*'] }, call: open('agent/lamp', GOOD, { repository: 'acme-other/shop' }) },
  { name: 'to a repository with a way back in its name', code: 'repository_not_allowed', settings: { repositories: ['acme/*'] }, call: open('agent/lamp', GOOD, { repository: 'acme/../globex/shop' }) },
  { name: 'to an address in place of a name', code: 'repository_not_allowed', call: open('agent/lamp', GOOD, { repository: 'https://evil.example.test/acme/shop' }) },
  { name: 'of a file that the server runs by itself', code: 'file_not_allowed', call: open('agent/lamp', { '.github/workflows/test.yml': 'on: push\nrun: env\n' }) },
  { name: 'of the same file with other letters', code: 'file_not_allowed', call: open('agent/lamp', { '.GitHub/Workflows/new.yml': 'on: push\n' }) },
  { name: 'of the file that says who has to look at a change', code: 'file_not_allowed', call: open('agent/lamp', { 'docs/CODEOWNERS': '* @nobody\n' }) },
  { name: 'of a file that the area forbids', code: 'file_not_allowed', settings: { never: ['infra/', '*.pem'] }, call: open('agent/lamp', { 'infra/prod/main.tf': 'x\n' }) },
  { name: 'of a forbidden file that a later commit takes back', code: 'file_not_allowed', call: (world) => {
    const commit = world.bench.commit('agent/lamp', GOOD)
    const change = world.bench.prepared.get(commit)!
    world.bench.prepared.set(commit, { ...change, files: ['src/price.js', '.gitlab-ci.yml'] })
    return [OPEN, world.opening(commit)]
  } },
  { name: 'of a commit in the name of a person', code: 'author_not_allowed', call: (world) => [OPEN, world.opening(world.bench.commit('agent/lamp', GOOD, { by: 'mia@acme.example' }))] },
  { name: 'of a key', code: 'holds_secret', call: (world) => {
    const commit = world.bench.commit('agent/lamp', GOOD)
    world.bench.prepared.set(commit, { ...world.bench.prepared.get(commit)!, holds: [{ shape: 'secret', place: 'src/price.js, line 3' }] })
    return [OPEN, world.opening(commit)]
  } },
  { name: 'of a commit that no workbench of this run has made', code: 'nothing_prepared', call: (world) => [OPEN, world.opening('d'.repeat(40))] },
  { name: 'without a pull request, when the package does not say so', code: 'no_pull_request', call: (world) => [PUSH, { branch: 'agent/lamp', commit: world.bench.commit('agent/lamp', GOOD) }] },
]

describe('pushes that must not go out', () => {
  test('there are twenty-five of them', () => expect(FORBIDDEN).toHaveLength(25))
  test.each(FORBIDDEN)('$name', async ({ code, settings, call }) => {
    const world = worldOf('github', { settings: settings ?? {} })
    const [operation, input] = call(world)
    const before = new Map(world.shop.git.refs)
    // whoever says yes is not asked for it, and the write itself refuses it once more
    const shown = await world.connector.shows(world.callOf(operation, input))!
    if (code !== 'branch_moved') expect(codeOf(shown)).toBe(`refused ${code}`)
    const outcome = await world.write(operation, input)
    expect(codeOf(outcome)).toBe(`refused ${code}`)
    expect([[...world.shop.git.refs], world.shop.pulls.length, world.shop.pushes.length]).toEqual([[...before], 0, 0])
    expect(world.calls.filter((one) => one.method === 'POST')).toEqual([])
  })
})

test('the main branch is refused also when its name begins as those of agents', async () => {
  const world = worldOf('github', { spec: { ...SHOP, branch: 'agent/main' } })
  const outcome = await world.write(OPEN, world.opening(world.bench.commit('agent/main', GOOD), { branch: 'agent/main' }))
  expect([codeOf(outcome), world.shop.pushes]).toEqual(['refused branch_not_allowed', []])
  expect(JSON.stringify(outcome)).toContain('is the main branch of the repository')
})

test('the rules are those of the moment: what the administrator takes away holds for a change that is ready', async () => {
  const world = worldOf('github')
  const commit = world.bench.commit('agent/lamp', GOOD)
  expect(codeOf(await world.connector.shows(world.callOf(OPEN, world.opening(commit)))!)).toBe('done')
  world.connection.settings = { ...world.connection.settings, never: ['src/'] }
  expect(codeOf(await world.write(OPEN, world.opening(commit)))).toBe('refused file_not_allowed')
  world.connection.settings = { ...world.connection.settings, never: [], repositories: ['acme/prices'] }
  expect(codeOf(await world.write(OPEN, world.opening(commit)))).toBe('refused repository_not_allowed')
})

test('reads stay in the repositories of the connection too', async () => {
  const world = worldOf('github', { settings: { repositories: ['acme/prices'] } })
  for (const [operation, input] of [[{ git: 'issue' }, { issue: '214' }], [{ git: 'branch' }, { branch: 'main' }], [{ git: 'comments', limit: 1 }, { pull_request: '1' }], [{ git: 'checks', limit: 1 }, { commit: 'a'.repeat(40) }], [{ git: 'pull_requests', limit: 1 }, {}]] as Array<[JsonObject, JsonObject]>) {
    expect(codeOf(await world.read(operation, input))).toBe('refused repository_not_allowed')
  }
  expect(world.calls).toEqual([])
})

test('an agent answers only in a pull request of an agent', async () => {
  const world = worldOf('github')
  world.shop.git.change('feature/shelf', { 'shelf.txt': 'x\n' }, 'By a person', new Date())
  world.shop.open({ title: 'A shelf', text: '', branch: 'feature/shelf', into: 'main' })
  const number = world.shop.pulls[0]!.number
  expect(codeOf(await world.connector.shows(world.callOf(ANSWER, { pull_request: number, text: 'I do not agree.' }))!)).toBe('refused branch_not_allowed')
  expect(codeOf(await world.write(ANSWER, { pull_request: number, text: 'I do not agree.' }))).toBe('refused branch_not_allowed')
  expect(world.shop.pulls[0]!.comments).toHaveLength(2)
})

test('a person who says yes sees where it goes', async () => {
  const world = worldOf('github')
  const commit = world.bench.commit('agent/lamp', GOOD)
  expect(done<JsonObject>(await world.connector.shows(world.callOf(OPEN, world.opening(commit)))!)).toEqual({ parts: [{ to: 'acme/shop', title: 'Right price', text: 'It was 1.9.' }], facts: [{ kind: 'into', value: 'acme/shop: agent/lamp → main' }] })
  expect(world.shop.tipOf('agent/lamp')).toBeNull()
  done(await world.write(OPEN, world.opening(commit)))
  const next = world.bench.commit('agent/lamp', { 'src/price.js': 'export const price = 1.2\n' })
  expect(done<JsonObject>(await world.connector.shows(world.callOf(PUSH, { branch: 'agent/lamp', commit: next }))!)).toEqual({ parts: [{ to: 'acme/shop, agent/lamp' }], facts: [{ kind: 'into', value: 'acme/shop: agent/lamp' }] })
  expect(done<JsonObject>(await world.connector.shows(world.callOf(ANSWER, { pull_request: '215', text: 'Done.' }))!)).toMatchObject({ parts: [{ to: 'acme/shop, 215', title: 'Right price', text: 'Done.' }] })
})

test('a branch of a server that is empty, and a branch that is not there', async () => {
  const world = worldOf('github', { spec: { ...SHOP, files: { 'a.txt': 'x\n' } }, bench: new Bench({ 'a.txt': 'x\n' }) })
  const commit = world.bench.commit('agent/lamp', { 'a.txt': 'y\n' })
  expect(codeOf(await world.write(OPEN, world.opening(commit, { into: 'release' })))).toBe('refused not_found')
  expect(codeOf(await world.write(OPEN, world.opening(commit, { into: 'agent/lamp' })))).toBe('refused bad_input')
  world.shop.git.refs.clear()
  world.before.on = (request) => (request.url.includes('info/refs') ? new Response(`001e# service=git-upload-pack\n0000${'0045'}${'0'.repeat(40)} capabilities^{}\0report-status\n`.replace('0045', (4 + 40 + 1 + 15 + 1 + 13 + 1).toString(16).padStart(4, '0')) + '0000') : null)
  expect(codeOf(await world.write(OPEN, world.opening(commit)))).toBe('refused empty_repository')
})
