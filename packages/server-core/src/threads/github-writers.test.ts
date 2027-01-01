/** #2305: whose comment reaches a thread and whose pull request starts a task, where GitHub's word beside the name says too little. */
import { describe, expect, it } from 'bun:test'
import { prFeedback } from '@nexgile/shared/threads/pr-watch'
import { ThreadGitHub, type CommandResult } from './github'
import { GitHubWriters, WRITERS_KNOWN_MS } from './github-writers'

const PR = { number: 7, repo: 'acme/shop', url: 'https://github.com/acme/shop/pull/7' }
const said = (login: string, authorAssociation: string, is_bot = false) => ({ id: `c-${login}`, author: { login, is_bot }, authorAssociation, body: `${login} says it`, state: 'COMMENTED' })
const beside = (login: string, author_association: string, type = 'User') => ({ id: login.length, user: { login, type }, author_association, body: `${login} says it`, path: 'a.ts', line: 1, html_url: 'https://github.com/acme/shop/pull/7#r1' })

/** A made-up `gh`: `rights` is what GitHub says of each person; who is not in it gets an error. */
function gh(rights: Record<string, string>, answers: { view?: unknown; inline?: unknown } = {}) {
  const asked: string[] = []
  const ok = (stdout: string): CommandResult => ({ code: 0, stdout, stderr: '' })
  const run = async (_command: string, args: readonly string[]): Promise<CommandResult> => {
    if (args[0] === 'pr') return ok(JSON.stringify(answers.view))
    const login = args.map(arg => /^repos\/([^/]+\/[^/]+)\/collaborators\/([^/]+)\/permission$/.exec(arg)).find(Boolean)
    if (!login) return ok(JSON.stringify(answers.inline))
    asked.push(`${login[1]} ${login[2]}`)
    const right = rights[login[2]!]
    return right ? ok(`${right}\n`) : { code: 1, stdout: '', stderr: 'gh: Must have push access to view collaborator permission. (HTTP 403)' }
  }
  return { asked, run }
}

describe('who may only read at GitHub', () => {
  it('a comment of somebody of the organisation reaches the thread only when they may write', async () => {
    const people: Array<[string, string]> = [['olivia', 'OWNER'], ['mia', 'MEMBER'], ['rita', 'MEMBER'], ['carl', 'COLLABORATOR'], ['tess', 'COLLABORATOR'], ['eve', 'NONE']]
    const { asked, run } = gh({ mia: 'write', rita: 'read', carl: 'admin', tess: 'none' }, {
      view: { number: 7, state: 'OPEN', comments: people.map(([login, is]) => said(login, is)), reviews: [said('Rita', 'MEMBER'), said('mia', 'MEMBER')] },
      inline: [people.map(([login, is]) => beside(login, is))],
    })
    const github = new ThreadGitHub(run)
    const view = await github.prView('/w', PR)
    const told = prFeedback(view, await github.prInlineComments('/w', PR), 'nexgile[bot]').map(one => one.key)
    expect(told.sort()).toEqual(['comment:c-carl', 'comment:c-mia', 'comment:c-olivia', 'inline:3', 'inline:4', 'inline:6', 'review:c-mia'])
    // each is asked about once, and an owner and a stranger never
    expect(asked.sort()).toEqual(['acme/shop carl', 'acme/shop mia', 'acme/shop rita', 'acme/shop tess'])
  })

  it('where GitHub does not say it, its word beside the comment counts as before', async () => {
    const { run } = gh({}, { view: { number: 7, state: 'OPEN', comments: [said('mia', 'MEMBER'), said('eve', 'NONE')], reviews: [] }, inline: [[]] })
    expect(prFeedback(await new ThreadGitHub(run).prView('/w', PR), [], 'me').map(one => one.author)).toEqual(['mia'])
  })

  it('an answer counts for ten minutes, and nobody asks about a program', async () => {
    const rights: Record<string, string> = { mia: 'read' }
    const { asked, run } = gh(rights)
    let now = 0
    const writers = new GitHubWriters(run, 'gh', () => now)
    const at = { repository: '{owner}/{repo}' }
    expect([await writers.mayOnlyRead('/w', at, 'mia'), await writers.mayOnlyRead('/w', at, 'Mia'), await writers.mayOnlyRead('/w', at, 'bot[bot]')]).toEqual([true, true, false])
    rights.mia = 'write'
    now = WRITERS_KNOWN_MS - 1
    expect(await writers.mayOnlyRead('/w', at, 'mia')).toBe(true)
    now = WRITERS_KNOWN_MS
    expect(await writers.mayOnlyRead('/w', at, 'mia')).toBe(false)
    expect(asked).toEqual(['{owner}/{repo} mia', '{owner}/{repo} mia'])
  })
})
