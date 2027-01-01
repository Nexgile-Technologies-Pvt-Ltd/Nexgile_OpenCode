/** DOR-4 (#2309): nobody approves in a chat what the chat does not show whole, and never a merge. */
import { describe, expect, it } from 'bun:test'
import { answerOutsideAskRequest, OUTSIDE_ASK_MAX, OUTSIDE_ASKS_MAX, outsideAsks } from '../outside-asks.ts'
import type { ThreadAsk } from '../types.ts'

const AT = '2026-12-31T10:00:00.000Z'
const ask = (over: Partial<ThreadAsk> = {}): ThreadAsk => ({ id: 'req_1', at: AT, kind: 'bash', tool: 'Bash', command: 'npm test', description: 'Run npm test', ...over })
const one = (over: Partial<ThreadAsk> = {}) => outsideAsks([ask(over)])[0]!

describe('what a thread asks to approve, as a chat shows it', () => {
  it('is the whole command, and why it is asked', () => {
    expect(one()).toEqual({ id: 'req_1', action: 'run', what: 'npm test', reason: 'Run npm test' })
    const long = `echo ${'x'.repeat(1_000)}`
    expect(one({ command: long, description: undefined })).toEqual({ id: 'req_1', action: 'run', what: long })
  })

  it('is a tool with everything that it is called with', () => {
    const call = { kind: 'mcp_mutation', tool: 'mcp__linear__create_issue', command: undefined, description: undefined }
    expect(one({ ...call, arguments: [{ name: 'title', value: 'Broken' }, { name: 'team', value: 'shop' }] })).toEqual({ id: 'req_1', action: 'use', what: 'mcp__linear__create_issue\ntitle: Broken\nteam: shop' })
    expect(one({ ...call, arguments: [{ name: 'body', value: 'The first part', more: 900 }] })).toMatchObject({ what: 'mcp__linear__create_issue', inApp: true })
  })

  it.each<[string, Partial<ThreadAsk>]>([
    ['a file', { kind: 'file_write', tool: 'Write', command: 'src/a.ts' }],
    ['an administrator', { kind: 'admin_approval', command: 'sudo true' }],
    ['a review', { kind: 'supervised_review' }],
    ['the commands of a skill', { kind: 'skill_commands' }],
    ['somebody’s own computer', { kind: 'computer_use' }],
    ['a kind that nobody knows', { kind: 'something_new' }],
    ['what asks each time', { alwaysAsk: 'permanent deletion' }],
    ['a long command', { command: 'x'.repeat(OUTSIDE_ASK_MAX + 1) }],
    ['a command with a secret', { command: `curl -H "Authorization: Bearer ghp_${'a1B2'.repeat(9)}" https://api.example.test` }],
    ['a tool that merges', { kind: 'mcp_mutation', tool: 'mcp__github__merge_pull_request' }],
  ])('is only in the app for %s', (_, over) => {
    const { inApp, what } = one(over)
    expect(inApp).toBe(true)
    expect(what).not.toContain('a1B2a1B2')
    expect(what.length).toBeLessThanOrEqual(200)
  })

  /** As the prompt keeps a call of an API source. */
  const api = (method: string, path: string, params?: object): Partial<ThreadAsk> => ({
    kind: 'api_mutation', tool: 'mcp__forge__api_forge', command: `${method} ${path}`,
    arguments: [{ name: 'method', value: method }, { name: 'path', value: path }, ...(params ? [{ name: 'params', value: JSON.stringify(params, null, 2) }] : [])],
  })

  it('says a call of an API whole, and its method and path once', () => {
    expect(one(api('POST', '/repos/a/b/issues', { title: 'Slow start' }))).toMatchObject({ action: 'use', what: 'forge POST /repos/a/b/issues\nparams: {\n  "title": "Slow start"\n}' })
    expect(one(api('POST', '/repos/a/b/issues')).inApp).toBeUndefined()
  })

  it.each<[string, Partial<ThreadAsk>]>([
    ['GitHub', api('PUT', '/repos/a/b/pulls/7/merge')],
    ['GitHub, with percent signs', api('PUT', '/repos/a/b/pulls/7/m%65rge')],
    ['GitHub, GraphQL', api('POST', '/graphql', { query: 'mutation { mergePullRequest(input: {pullRequestId: "x"}) { clientMutationId } }' })],
    ['GitLab', api('PUT', '/api/v4/projects/3/merge_requests/7/merge')],
    ['Azure DevOps', api('PATCH', '/o/p/_apis/git/repositories/r/pullrequests/7?api-version=7.1', { status: 'completed', lastMergeSourceCommit: { commitId: 'c' } })],
    ['a tool that completes', { kind: 'mcp_mutation', tool: 'mcp__forge__update_pull_request', arguments: [{ name: 'status', value: 'completed' }] }],
  ])('is only in the app for a merge through an API: %s', (_, over) => {
    expect(one(over).inApp).toBe(true)
  })

  it.each([
    'git merge main', 'git pull', 'git push --force', 'git push origin +x', 'git push origin --delete x', 'git branch -D x', 'bash -c "git push -f"',
    'git push origin HEAD:main', 'git push origin main', 'gh pr merge 7', 'gh api -X PUT repos/a/b/pulls/7/merge', 'glab mr accept 7',
    'az repos pr update --id 7 --status completed', 'az repos pr update --id 7 --auto-complete true',
  ])('is only in the app for a command that merges, forces or ends a branch: %s', (command) => {
    expect(one({ command }).inApp).toBe(true)
  })

  it.each(['npm test', 'git push -u origin fix-login', 'gh pr create --fill', 'az repos pr create --title "Fix"', 'echo merge'])('takes a yes for %s', (command) => {
    expect(one({ command }).inApp).toBeUndefined()
  })

  it.each<[string, Partial<ThreadAsk>]>([
    ['a tool', { kind: 'mcp_mutation', tool: 'mcp__forge__delete_branch', arguments: [{ name: 'branch', value: 'x' }] }],
    ['a file on the main branch', { kind: 'mcp_mutation', tool: 'mcp__forge__push_files', arguments: [{ name: 'repo', value: 'b' }, { name: 'branch', value: 'main' }] }],
    ['GitHub', api('DELETE', '/repos/a/b/git/refs/heads/x')],
    ['GitHub, by force', api('PATCH', '/repos/a/b/git/refs/heads/x', { sha: 'a', force: true })],
    ['GitLab', api('DELETE', '/api/v4/projects/3/repository/branches/x')],
    ['Azure DevOps', api('POST', '/o/p/_apis/git/repositories/r/refs', [{ name: 'refs/heads/x', oldObjectId: 'a', newObjectId: '0'.repeat(40) }])],
  ])('is only in the app for the end of a branch and a write to the main one: %s', (_, over) => {
    expect(one(over).inApp).toBe(true)
  })

  it('is only in the app for a command that the ask does not say', () => {
    expect(one({ command: undefined, description: 'Something' }).inApp).toBe(true)
  })

  it('is at most so many', () => {
    expect(outsideAsks(Array.from({ length: 30 }, (_, i) => ask({ id: `req_${i}` })))).toHaveLength(OUTSIDE_ASKS_MAX)
  })
})

it('an answer is one of three, for one question of one thread', () => {
  for (const answer of ['approve', 'allow_thread', 'deny']) expect(answerOutsideAskRequest.safeParse({ id: 'o1', askId: 'req_1', answer }).success).toBe(true)
  for (const bad of [{}, { id: 'o1', askId: 'req_1' }, { id: 'o1', askId: 'req_1', answer: 'merge' }, { id: '', askId: 'a', answer: 'deny' }]) expect(answerOutsideAskRequest.safeParse(bad).success).toBe(false)
})
