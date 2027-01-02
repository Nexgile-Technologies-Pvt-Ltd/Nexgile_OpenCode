/** AUT-3 (#2350, #2305): whose work a check at GitHub is, which no list of GitHub says in a word. */
import { expect, test } from 'bun:test'
import type { GitHubClient } from '../../../modules/git/github/client.ts'
import { githubNews } from '../hosts/github.ts'
import { NO_HINTS } from '../shape.ts'

const SHA = 'a'.repeat(40)
const ended = '2027-01-01T12:00:00Z'
/** A made-up GitHub: what it answers below the repository's address. */
function github(answers: Record<string, unknown>) {
  const asked: string[] = []
  const client = {
    request: async ({ path }: { path: string }) => {
      const at = path.replace('/repos/acme/shop', '')
      asked.push(at)
      return { data: answers[at] ?? [] }
    },
  } as unknown as GitHubClient
  return { asked, news: githubNews({ client, repository: 'acme/shop', token: async () => 't' }) }
}

test('a workflow that everybody can begin is told apart from one that only who may write begins', async () => {
  const run = (id: number, event: string | undefined, head = 1) => ({ id, event, name: 'Tests', conclusion: 'failure', updated_at: ended, head_branch: 'main', head_sha: SHA, repository: { id: 1 }, head_repository: { id: head }, actor: { id: 5, login: 'eve', type: 'User' } })
  const events = ['push', 'schedule', 'workflow_dispatch', 'issue_comment', 'issues', 'pull_request', 'pull_request_target', 'discussion_comment', 'workflow_run', undefined]
  const { news } = github({ '/actions/runs': { workflow_runs: [...events.map((event, i) => run(i + 1, event)), run(90, 'pull_request', 2)] } })
  const checks = await news.checks(new Date(0), NO_HINTS)
  expect(checks.map((c) => [c.isOfFork, c.isOfAnybody === true])).toEqual([...events.map((_, i) => [false, i > 2]), [true, true]])
})

test('a check of another program is of a fork when GitHub names no branch, and a status when its commit is the newest one of no branch', async () => {
  const check = (head_branch: string | null) => ({ id: head_branch ? 1 : 2, name: 'build', conclusion: 'failure', completed_at: ended, app: { slug: 'made-up-ci' }, check_suite: { head_branch } })
  const answers = {
    [`/commits/${SHA}/check-runs`]: { check_runs: [check('main'), check(null)] },
    [`/commits/${SHA}/statuses`]: [{ id: 3, context: 'ci/old', state: 'failure', updated_at: ended, creator: { id: 9, login: 'ci', type: 'User' } }],
  }
  const of = async (more: Record<string, unknown>) => (await github({ ...answers, ...more }).news.checks(new Date(0), { commits: [SHA], numbers: [] })).map((c) => [c.name, c.branch, c.isOfFork])
  expect(await of({ [`/commits/${SHA}/branches-where-head`]: [{ name: 'fix/total' }] })).toEqual([['build', 'main', false], ['build', null, true], ['ci/old', 'fix/total', false]])
  expect(await of({})).toEqual([['build', 'main', false], ['build', null, true], ['ci/old', null, true]])
})

test('where no status stands at the commit, nobody asks for its branches', async () => {
  const { asked, news } = github({})
  await news.checks(new Date(0), { commits: [SHA], numbers: [] })
  expect(asked.filter((at) => at.includes('branches-where-head'))).toEqual([])
})
