/**
 * RPO-3.3 (#972): what is read of Azure DevOps' events ("Service hooks events" of Microsoft's documentation): the branches and
 * tags of a push, a pull request, and nothing of an event that is another one or came without its details; and the password of
 * the service hooks, which comes as Basic authentication. `test/azure-webhooks.integration.ts` has the route and the job.
 */
import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { azurePullRequestEvent, azurePushEvent } from '../../../../../test/fakes/azure-webhook.ts'
import { pushOf } from '../../push.ts'
import { REFS_MAX, refPushes } from '../../ref-updates.ts'
import { AZURE_EVENTS, azureEventOf, azurePullRequestOf } from '../events.ts'
import { checkBasicPassword } from '../webhooks.ts'

const [A, B, M] = ['a', 'b', 'c'].map((c) => c.repeat(40)) as [string, string, string]
const ZEROS = '0'.repeat(40)
const repository = { id: '278D5CD2-584D-4B63-824A-2BA458937249', name: 'Web Shop', project: 'Rückgaben & Zahlung', defaultBranch: 'main', branches: { 'feature/x': B } }
const push = (refs: Parameters<typeof azurePushEvent>[1], over: object = {}) => azureEventOf('git.push', { ...azurePushEvent({ ...repository, ...over }, refs) })

describe('a push', () => {
  test('its branches and tags with both commits, the default branch first; the id in lower case and no word of a person or a commit', () => {
    const event = push([
      { name: 'refs/heads/feature/ä b', before: null, after: A },
      { name: 'refs/tags/v1.0', before: null, after: B },
      { name: 'refs/heads/main', before: A, after: B },
      { name: 'refs/heads/old', before: A, after: null },
    ])!
    expect(event).toEqual({
      repositoryId: '278d5cd2-584d-4b63-824a-2ba458937249',
      defaultBranch: 'main',
      refs: [
        { name: 'refs/heads/main', before: A, after: B },
        { name: 'refs/heads/feature/ä b', before: null, after: A },
        { name: 'refs/tags/v1.0', before: null, after: B },
        { name: 'refs/heads/old', before: A, after: null },
      ],
    })
    expect(refPushes(event).map((p) => [p.branch, p.tag, p.change, p.forced, p.before, p.after, p.files, p.complete, p.defaultBranch])).toEqual([
      ['main', null, 'updated', null, A, B, [], false, 'main'],
      ['feature/ä b', null, 'created', false, null, A, [], false, 'main'],
      [null, 'v1.0', 'created', false, null, B, [], false, 'main'],
      ['old', null, 'deleted', false, A, null, [], false, 'main'],
    ])
  })

  test('refs that are neither (pull requests, notes), that moved from nothing to nothing or have no name are left out; with none left there is no event', () => {
    expect(push([{ name: 'refs/pull/7/merge', before: A, after: B }, { name: 'refs/notes/x', before: null, after: B }])).toBeNull()
    expect(push([{ name: 'refs/heads/main', before: null, after: null }])).toBeNull()
    const body = azurePushEvent(repository, [])
    for (const refUpdates of [undefined, null, {}, 'x', [null, 3, {}, { name: 5, newObjectId: A }, { name: 'refs/heads/x', oldObjectId: 'short', newObjectId: 'also short' }]]) {
      expect(azureEventOf('git.push', { ...body, resource: { ...body.resource, refUpdates } })).toBeNull()
    }
  })

  test(`of very many refs the first ${REFS_MAX} count, and the default branch is among them wherever it stood`, () => {
    const many = Array.from({ length: 5_000 }, (_, i) => ({ name: `refs/heads/b-${i}`, before: null, after: A }))
    const event = push([...many, { name: 'refs/heads/main', before: A, after: B }])!
    expect([event.refs!.length, event.refs![0]!.name]).toEqual([REFS_MAX, 'refs/heads/main'])
  })

  test('a repository without a default branch, commit ids in capitals and the zeros of "no commit"', () => {
    const event = push([{ name: 'refs/heads/main', before: ZEROS, after: A.toUpperCase() }], { defaultBranch: null })!
    expect(event).toMatchObject({ defaultBranch: null, refs: [{ name: 'refs/heads/main', before: null, after: A }] })
  })
})

describe('a pull request', () => {
  const pr = { id: 12, source: 'feature/x', target: 'main', status: 'active' as const, iterations: [{ head: A, base: M }], mergeCommit: null }

  test('its number, state, both branches and head; the merge commit only once it is completed', () => {
    const base = { repositoryId: '278d5cd2-584d-4b63-824a-2ba458937249', defaultBranch: 'main' }
    expect(azureEventOf('git.pullrequest.created', azurePullRequestEvent('created', repository, pr))).toEqual({ ...base, pullRequest: { number: 12, state: 'active', branch: 'feature/x', headSha: B, mergeCommitSha: null, target: 'main' } })
    expect(azureEventOf('git.pullrequest.updated', azurePullRequestEvent('updated', repository, { ...pr, status: 'completed', mergeCommit: M }))).toEqual({ ...base, pullRequest: { number: 12, state: 'completed', branch: 'feature/x', headSha: A, mergeCommitSha: M, target: 'main' } })
    // Azure DevOps makes a merge commit to try the merge while the pull request is open: that is not on the target branch
    expect(azureEventOf('git.pullrequest.updated', azurePullRequestEvent('updated', repository, { ...pr, mergeCommit: M }))?.pullRequest?.mergeCommitSha).toBeNull()
  })

  test('without a number, a source branch or a state that is known there is no event', () => {
    const body = azurePullRequestEvent('updated', repository, pr)
    for (const over of [{ pullRequestId: 0 }, { pullRequestId: '12' }, { pullRequestId: 1.5 }, { status: 'notSet' }, { sourceRefName: 'refs/pull/1/merge' }, { sourceRefName: 'refs/heads/' }, { repository: undefined }, { repository: { id: 'not-an-id' } }]) {
      expect([over, azureEventOf('git.pullrequest.updated', { ...body, resource: { ...body.resource, ...over } })]).toEqual([over, null])
    }
  })

  test('is read from the bus only for this host and these events', () => {
    const payload = azureEventOf('git.pullrequest.created', azurePullRequestEvent('created', repository, pr)) as unknown as Record<string, unknown>
    expect(azurePullRequestOf({ provider: 'azure_devops', event: 'git.pullrequest.created', payload })?.number).toBe(12)
    expect(azurePullRequestOf({ provider: 'azure_devops', event: 'git.push', payload })).toBeNull()
    expect(azurePullRequestOf({ provider: 'gitlab', event: 'git.pullrequest.created', payload })).toBeNull()
    expect(azurePullRequestOf({ provider: 'azure_devops', event: 'git.pullrequest.updated', payload: null })).toBeNull()
  })
})

test('an event of another kind, or one that was sent without its details ("Resource details to send: None"), is not read', () => {
  const body = azurePushEvent(repository, [{ name: 'refs/heads/main', before: A, after: B }])
  expect(AZURE_EVENTS as readonly string[]).toEqual(['git.push', 'git.pullrequest.created', 'git.pullrequest.updated', 'ms.vss-code.git-pullrequest-comment-event'])
  for (const type of ['git.pullrequest.merged', 'git.repo.created', 'workitem.created', 'build.complete', 'GIT.PUSH', '']) expect(azureEventOf(type, body)).toBeNull()
  for (const resource of [undefined, null, [], 'x', { repository: null }]) for (const type of AZURE_EVENTS) expect(azureEventOf(type, { ...body, resource })).toBeNull()
})

test('a push of the bus comes with its own shape, whatever its payload says', () => {
  const [own] = refPushes(push([{ name: 'refs/heads/main', before: A, after: B }])!)
  const event = { provider: 'azure_devops' as const, event: 'git.push', payload: null, push: own }
  expect(pushOf(event)).toEqual(own!)
})

describe('checkBasicPassword', () => {
  const hash = createHash('sha256').update('the-password').digest()
  const basic = (text: string) => `Basic ${Buffer.from(text).toString('base64')}`

  test('the password after the first colon, with any user name; the scheme in any case', () => {
    for (const user of ['nexgile', '', 'Ümit', 'a b']) expect(checkBasicPassword(basic(`${user}:the-password`), hash)).toBe('valid')
    expect(checkBasicPassword(basic('x:the-password').replace('Basic', 'basic'), hash)).toBe('valid')
    // a password may hold a colon itself
    expect(checkBasicPassword(basic('x:a:b'), createHash('sha256').update('a:b').digest())).toBe('valid')
  })

  test('no header and an empty password are told from a wrong one', () => {
    for (const none of [null, '', basic('nexgile:')]) expect(checkBasicPassword(none, hash)).toBe('missing')
    for (const header of [basic('nexgile:other'), basic('the-password'), basic('nexgile:the-password '), 'Bearer the-password', 'Basic', 'Basic !!!', `Basic ${'A'.repeat(4_000)}`]) {
      expect([header.slice(0, 30), checkBasicPassword(header, hash)]).toEqual([header.slice(0, 30), 'mismatch'])
    }
  })
})
