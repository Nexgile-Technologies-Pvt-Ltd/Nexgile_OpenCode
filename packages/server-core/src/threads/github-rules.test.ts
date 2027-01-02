/** #2305: what GitHub's queue and rules say of a pull request, through a GitHub CLI played by the test. The real `gh` against a made-up GitHub: infra/dev/fake-github/__tests__/gh-cli.test.ts. */
import { describe, expect, it } from 'bun:test'
import { ThreadGitHub, type CommandRunner } from './github'

const PR = { number: 7, url: 'https://github.com/acme/shop/pull/7', repo: 'acme/shop' }
const HEAD = 'a'.repeat(40)

/** `gh` as far as these questions go. `said`: what was asked, in order. */
function gh(o: { view?: object; pull?: object; rules?: unknown; fails?: { rules?: string; graph?: string; sets?: string } } = {}) {
  const said: string[] = []
  const run: CommandRunner = async (_command, args, { input }) => {
    const ok = (json: unknown) => ({ code: 0, stdout: JSON.stringify(json), stderr: '' })
    const no = (stderr: string, stdout = '') => ({ code: 1, stdout, stderr })
    if (args[0] === 'pr' && args[1] === 'view') return ok({ number: 7, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }], comments: [], reviews: [], headRefOid: HEAD, baseRefName: 'main', ...o.view })
    if (args[0] === 'pr' && args[1] === 'merge') { said.push(`merge ${args.find(arg => arg.startsWith('--'))}`); return ok({}) }
    if (args[1] === 'graphql' && input) { said.push('enqueue'); return o.fails?.graph ? no(o.fails.graph) : ok({ data: {} }) }
    if (args[1] === 'graphql') {
      said.push('rules')
      const answer = { data: { repository: { pullRequest: { id: 'PR_7', baseRefName: 'main', isMergeQueueEnabled: false, isInMergeQueue: false, reviewThreads: { nodes: [] }, baseRef: null, ...o.pull } } } }
      return o.fails?.rules ? no(o.fails.rules, o.fails.rules.startsWith('partly') ? JSON.stringify({ ...answer, errors: [{ message: o.fails.rules }] }) : '') : ok(answer)
    }
    if (args.some(arg => arg.includes('/rules/branches/'))) { said.push('sets'); return o.fails?.sets ? no(o.fails.sets) : o.rules === undefined ? no('gh: Not Found (HTTP 404)') : ok(o.rules) }
    return no(`not played: ${args.join(' ')}`)
  }
  return { said, github: new ThreadGitHub(run) }
}

describe('prView', () => {
  it('asks the rules only when they can say something that the state does not', async () => {
    for (const view of [{ state: 'MERGED' }, { isDraft: true }, { mergeStateStatus: 'DIRTY' }, { mergeStateStatus: 'BEHIND' }, { mergeStateStatus: 'UNKNOWN' }]) {
      const { said, github } = gh({ view })
      await github.prView('/w', PR)
      expect([view, said]).toEqual([view, []])
    }
    const { said, github } = gh()
    await github.prView('/w', PR)
    await github.prView('/w', PR)
    // those of the branch are kept for a while
    expect(said).toEqual(['rules', 'sets', 'rules'])
  })

  it('names what holds one that is BLOCKED, and not when its checks or its reviews say it', async () => {
    const pull = { reviewThreads: { nodes: [{ isResolved: false }] } }
    const rules = [{ type: 'pull_request', parameters: { required_review_thread_resolution: true } }, { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'e2e' }, { context: 'test' }] } }]
    const wants = async (view: object) => (await gh({ view: { mergeStateStatus: 'BLOCKED', ...view }, pull, rules }).github.prView('/w', PR)).wants
    expect(await wants({})).toEqual([{ what: 'conversations' }, { what: 'checks', names: ['e2e'] }])
    expect(await wants({ reviewDecision: 'REVIEW_REQUIRED' })).toBeUndefined()
    expect(await wants({ statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'IN_PROGRESS' }] })).toBeUndefined()
    expect(await wants({ statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' }] })).toBeUndefined()
    expect(await wants({ mergeStateStatus: 'CLEAN' })).toBeUndefined()
  })

  it('is read as before when GitHub does not say its rules', async () => {
    const view = await gh({ fails: { rules: 'gh: API rate limit exceeded' }, view: { mergeStateStatus: 'BLOCKED' } }).github.prView('/w', PR)
    expect([view.state, view.queue, view.wants]).toEqual(['OPEN', undefined, undefined])
  })

  it('sets of rules that cannot be read take nothing from the rest, and are asked again when GitHub had only no time', async () => {
    for (const [stderr, times] of [['gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)', 1], ['gh: Server Error (HTTP 502)', 2]] as const) {
      const { said, github } = gh({ pull: { isMergeQueueEnabled: true }, fails: { sets: stderr } })
      expect((await github.prView('/w', PR)).queue).toEqual({ isIn: false })
      await github.prView('/w', PR)
      expect([stderr, said.filter(one => one === 'sets').length]).toEqual([stderr, times])
    }
  })

  it('a part that the token may not see is left out, and the rest counts', async () => {
    const view = await gh({ fails: { rules: 'partly: Resource not accessible by integration' }, pull: { isMergeQueueEnabled: true } }).github.prView('/w', PR)
    expect(view.queue).toEqual({ isIn: false })
  })
})

describe('prMerge', () => {
  it('puts it into the queue, and merges where there is none', async () => {
    const queued = gh({ pull: { isMergeQueueEnabled: true }, rules: [] })
    expect(await queued.github.prMerge('/w', PR, { method: 'squash', head: HEAD })).toBe('queued')
    expect(queued.said).toEqual(['rules', 'sets', 'enqueue'])
    const plain = gh({ rules: [] })
    expect(await plain.github.prMerge('/w', PR, { method: 'squash', head: HEAD })).toBeUndefined()
    expect(plain.said).toEqual(['rules', 'sets', 'merge --squash'])
  })

  it('merges as before when GitHub does not say its rules, and says what the queue answered when it takes it not', async () => {
    const silent = gh({ fails: { rules: 'gh: Bad gateway (HTTP 502)' } })
    await silent.github.prMerge('/w', PR, { method: 'merge', head: HEAD })
    expect(silent.said).toEqual(['rules', 'merge --merge'])
    const refused = gh({ pull: { isMergeQueueEnabled: true }, fails: { graph: 'gh: Pull request required checks have not passed' } })
    expect((await refused.github.prMerge('/w', PR, { method: 'merge', head: HEAD }).then(() => null, (error: Error) => error))?.message).toContain('required checks have not passed')
    // somebody else was a moment earlier
    const twice = gh({ pull: { isMergeQueueEnabled: true }, fails: { graph: 'gh: Pull request is already in the queue' } })
    expect(await twice.github.prMerge('/w', PR, { method: 'merge', head: HEAD })).toBe('queued')
  })
})
