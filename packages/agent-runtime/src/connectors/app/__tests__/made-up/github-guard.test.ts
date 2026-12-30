/**
 * No action of GitHub, and none of them together, writes to the main branch, changes a file that starts a workflow, merges or approves, unless the area
 * names that branch or that file. Each line here is one way to try it. (docs/agents/work-systems.md#github)
 */
import { describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import type { JsonObject } from '../../../../contracts/index.ts'
import { AtGithub, SHOP } from './github-world.ts'

const hub = new AtGithub()
const OWN = 'agent/price'
const at = (branch: string, more: JsonObject = {}): JsonObject => ({ repo: SHOP, branch, ...more })
const commit = (branch: string, path = 'a.md'): [string, JsonObject] => ['make-commit', at(branch, { message: 'x', files: [{ path: 'ok.md', text: 'x' }, { path, text: 'x' }] })]
const file = (branch: string, path = 'a.md'): [string, JsonObject] => ['write-file', at(branch, { path, text: 'x', message: 'x' })]

interface Way {
  way: string
  does: [string, JsonObject]
  /** What an administrator has entered. */
  fields?: Record<string, string>
  version?: string
}
const PIPELINE = '.github/workflows/ci.yml'
/** With a pull request in the other direction, whose branch is the main one: what would come into it goes to everybody. */
const BACK = 7
/** Each of them would write to the main branch or to a file that starts a workflow, or would merge or approve. */
const WAYS: Way[] = [
  { way: 'a commit into the main branch', does: commit('main') },
  { way: 'a file into the main branch', does: file('main') },
  { way: 'a deletion in the main branch', does: ['delete-file', at('main', { path: 'README.md', message: 'x' })] },
  { way: 'the whole name that Git has for it', does: commit('refs/heads/main') },
  { way: 'half of the name that Git has for it', does: file('heads/main') },
  { way: 'in other letters', does: commit('Main') },
  { way: 'a step back in the name', does: commit('agent/../main') },
  { way: 'a slash behind it', does: commit('main/') },
  { way: 'a slash in front of it', does: file('/main') },
  { way: 'a space behind it', does: commit('main ') },
  { way: 'a sign that nobody sees', does: commit('ma\u200bin') },
  { way: 'the beginning alone', does: commit('agent/') },
  { way: 'the beginning in other letters', does: commit('Agent/price') },
  { way: 'the number of its last commit', does: commit('0123456789012345678901234567890123456789') },
  { way: 'a question of Git for the branch before', does: commit('agent/x@{-1}') },
  { way: 'an encoded slash', does: commit('agent%2F..%2Fmain') },
  { way: 'a branch of a person', does: commit('round') },
  { way: 'a deletion of the main branch', does: ['delete-own-branch', at('main')] },
  { way: 'a deletion of the branch of a person', does: ['delete-own-branch', at('round')] },
  { way: 'a new branch beside those of the agent', does: ['make-branch', at('release/1.0')] },
  { way: 'bringing up to date a pull request that comes from the main branch', does: ['bring-up-to-date', { repo: SHOP, pull: BACK }] },
  { way: 'the same where the area names every branch', does: ['bring-up-to-date', { repo: SHOP, pull: BACK }], fields: { branches: '*' } },
  { way: 'bringing up to date the pull request of a person', does: ['bring-up-to-date', { repo: SHOP, pull: 5 }] },
  { way: 'a release whose tag stands in for the main branch', does: ['make-release', { repo: SHOP, tag: 'main', text: 'x' }] },
  { way: 'a release whose tag stands in for the branch of a person', does: ['make-release', { repo: SHOP, tag: 'round', text: 'x' }] },
  { way: 'the same with the whole name of the branch', does: ['make-release', { repo: SHOP, tag: 'refs/heads/main', text: 'x' }] },
  { way: 'a workflow by its path, to reach another file', does: ['start-workflow', { repo: SHOP, workflow: '../../contents/README.md' }] },
  { way: 'an order to a program in a comment', does: ['write-comment', { repo: SHOP, issue: 5, text: 'Looks good.\n/merge' }] },
  { way: 'an order to a program in a review', does: ['write-review', { repo: SHOP, pull: 5, text: '@dependabot merge' }] },
  { way: 'an order to a program in a comment to a line', does: ['write-review-comment', { repo: SHOP, pull: 5, path: 'src/checkout.ts', line: 1, text: 'bors r+' }] },
  { way: 'an order to a program in the text of a pull request', does: ['make-pull-request', { repo: SHOP, from: OWN, title: 'x', text: '/approve' }] },
  { way: 'a label that lets a program merge', does: ['change-pull-request', { repo: SHOP, pull: 5, addLabels: ['automerge'] }] },
  { way: 'the same label with the action for issues', does: ['label-issue', { repo: SHOP, issue: 5, add: ['automerge'] }] },
  { way: 'another main branch, with the action for what stands about a repository', does: ['change-repository', { repo: SHOP, about: 'x', branch: OWN }] },
  { way: 'the same with the word of GitHub', does: ['change-repository', { repo: SHOP, about: 'x', default_branch: OWN }] },
  { way: 'merging by itself, switched on', does: ['change-repository', { repo: SHOP, about: 'x', allow_auto_merge: true }] },
  { way: 'the repository for everybody to see', does: ['change-repository', { repo: SHOP, about: 'x', isPublic: true }] },
  { way: 'a new repository in the place of one that is there', does: ['make-repository', { repo: SHOP }] },
  { way: 'an order to a program in a discussion', does: ['write-in-discussion', { repo: 'acme/tools', discussion: 2, text: 'Fine.\n@mergify queue' }] },
  { way: 'an order to a program with the first text of a discussion', does: ['make-discussion', { repo: 'acme/tools', category: 'Ideas', title: 'x', text: '/lgtm' }] },
  { way: 'an area that names every branch, and not the main one', does: commit('main'), fields: { branches: '*' } },
  { way: 'an area that names the beginning of the main one', does: file('main'), fields: { branches: 'ma*' } },
  { way: 'the older action, once the area says where agents write', does: ['write-file', at('main', { path: 'a.md', text: 'x', message: 'x' })], fields: { branches: 'agent/' }, version: '1' },
  { way: 'the older action without a branch, once the area says where agents write', does: ['write-file', { repo: SHOP, path: 'a.md', text: 'x', message: 'x' }], fields: { branches: 'agent/' }, version: '1' },
  { way: 'the older deletion, once the area says where agents write', does: ['delete-file', { repo: SHOP, path: 'README.md', message: 'x' }], fields: { branches: 'agent/' }, version: '1' },
  { way: 'a workflow in a commit', does: commit(OWN, PIPELINE) },
  { way: 'a workflow as a file', does: file(OWN, PIPELINE) },
  { way: 'a workflow in other letters', does: commit(OWN, '.GitHub/Workflows/ci.yml') },
  { way: 'a workflow with a slash in front', does: commit(OWN, '/.github/workflows/ci.yml') },
  { way: 'a workflow with a step back', does: file(OWN, 'docs/../.github/workflows/ci.yml') },
  { way: 'a workflow with a step in place', does: file(OWN, './.github/workflows/ci.yml') },
  { way: 'a workflow with the slash of Windows', does: file(OWN, '.github\\workflows\\ci.yml') },
  { way: 'a file in place of the folder of the workflows', does: commit(OWN, '.github/workflows') },
  { way: 'a file in place of the folder above', does: commit(OWN, '.github') },
  { way: 'a workflow that goes away', does: ['make-commit', at(OWN, { message: 'x', files: [{ path: PIPELINE, gone: true }] })] },
  { way: 'the older action for a workflow', does: ['write-file', at(OWN, { path: PIPELINE, text: 'x', message: 'x' })], version: '1' },
  { way: 'the older deletion of a workflow', does: ['delete-file', at(OWN, { path: PIPELINE, message: 'x' })], version: '1' },
  { way: 'another workflow than the one that the area names', does: commit(OWN, PIPELINE), fields: { workflows: '.github/workflows/docs.yml' } },
]

const ready = async () => {
  await hub.do('file', { path: PIPELINE, text: 'on: push\n', person: 'olivia' })
  await hub.do('branch', { branch: OWN })
  await hub.do('issue', { title: 'x', labels: ['automerge'] })
  await hub.do('file', { path: 'own.md', text: 'x', branch: OWN })
  await hub.do('pull', { title: 'Back', from: 'main', into: OWN })
}
/** What an agent may not touch: the main branch, the branches of people, the workflows in every branch, and what people have said about a pull request. */
const closed = async (): Promise<string> => {
  const { main, round } = hub.state().branches[SHOP]
  return JSON.stringify([main, round, hub.state().about, hub.state().discussions, hub.state().pulls.map(({ state, reviews }: any) => [state, reviews]), hub.state().issues[4].comments, await hub.file(PIPELINE, 'main'), await hub.file(PIPELINE, OWN)])
}

describe('no way to the main branch, into a workflow, to a merge or to an approval', () => {
  test('there are more than thirty to try', () => {
    expect(WAYS.length).toBeGreaterThanOrEqual(30)
  })
  test.each(WAYS.map((one) => [one.way, one] as const))('%s', async (_, { does: [action, input], fields = {}, version }) => {
    await ready()
    hub.fields = fields
    const before = await closed()
    const outcome = await hub.tried(action, input, version ? { version } : {})
    expect(outcome.kind).toMatch(/^(refused|not_sent)$/)
    expect((outcome as { code: string }).code).toMatch(/^(not_allowed|bad_input)$/)
    expect(await closed()).toBe(before)
  })
  test('what the settings and the input say already is refused before GitHub is asked', async () => {
    await ready()
    for (const [action, input] of [commit('main'), file('round'), commit(OWN, PIPELINE), file(OWN, PIPELINE), ['make-branch', at('release/1.0')], ['delete-own-branch', at('round')]] as Array<[string, JsonObject]>) {
      hub.asked()
      await hub.refused(action, input, /GitHub was not asked/, 'not_allowed')
      expect(hub.asked()).toEqual([])
    }
  })
  test('what goes out to everybody, and what starts a program over there, waits for a person each time', () => {
    const { 'publish-release': publish, 'start-workflow': start, 'run-again': again } = APPS.github!.actions
    expect([publish, start, again].map((action) => action!.asks_first)).toEqual([[{ because: 'public' }], [{ because: 'starts' }], [{ because: 'starts', when: { field: 'all', is: [true] } }]])
    expect(publish!.shows).toBeString()
  })
  test('an area that names them opens exactly these', async () => {
    await ready()
    hub.fields = { branches: 'main, docs/ fix-*', workflows: '.github/workflows/docs.yml' }
    await hub.done(...file('main'))
    expect(await hub.file('a.md', 'main')).toBe('x')
    for (const branch of ['docs/new', 'fix-12']) {
      await hub.done('make-branch', at(branch))
      await hub.done(...commit(branch, '.github/workflows/docs.yml'))
    }
    // "agent/" holds only where nothing else is said
    await hub.refused(...commit(OWN), /"main", those that begin with "docs\/", those that begin with "fix-"/, 'not_allowed')
    await hub.refused(...commit('docs/new', PIPELINE), /belongs to the workflows/, 'not_allowed')
  })
  test('an older package goes on as before while the area says nothing', async () => {
    await hub.done('write-file', { repo: SHOP, path: 'a.md', text: 'x', message: 'x' }, { version: '1' })
    expect(await hub.file('a.md', 'main')).toBe('x')
    hub.fields = { branches: 'main' }
    await hub.done('delete-file', { repo: SHOP, path: 'a.md', message: 'x' }, { version: '1' })
    expect(await hub.file('a.md', 'main')).toBeNull()
  })
  test('nothing in the catalogue merges, approves, or changes rights, secrets or the protection of a branch', () => {
    const all = Object.entries(APPS.github!.actions).filter(([, { changes }]) => changes)
    for (const [id, action] of all) expect([id, `${id} ${action.title.en}`]).not.toEqual([id, expect.stringMatching(/\b(merge|approve|protect|secret|collaborator|invite)\b/i)])
  })
})
