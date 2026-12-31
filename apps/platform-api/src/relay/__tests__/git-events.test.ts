/** RPO-9 (#983): what a relay passes on of a webhook is enough for everybody here who reads one, and has nothing about people. */
import { describe, expect, test } from 'bun:test'
import { mergeRequestHeadOf } from '../../drift/webhooks.ts'
import { bitbucketEventOf } from '../../modules/git/bitbucket/events.ts'
import { gitlabPush } from '../../modules/git/push.ts'
import type { Obj } from '../../modules/git/ref-updates.ts'
import { pullRequestNumbersOf } from '../../modules/runners/watches.ts'
import { closedMergeRequest } from '../../specs/repo-sync/webhook.ts'
import { urgentPullRequestOf } from '../../specs/urgent-fixes/pull-request.ts'
import { askingNoteOf } from '../../modules/git/gitlab-note.ts'
import { bitbucketPassed, contentFromRelay, gitlabPassed } from '../git-events.ts'

const [A, B, C] = ['a', 'b', 'c'].map((letter) => letter.repeat(40)) as [string, string, string]
const PERSON = { id: 4, name: 'Ada Lovelace', username: 'ada', email: 'ada@example.test', avatar_url: 'https://git.internal/ada.png' }
const PROJECT = { id: 7, name: 'Control', web_url: 'https://git.internal/plant/control', path_with_namespace: 'plant/control', default_branch: 'main', visibility_level: 0, git_http_url: 'https://git.internal/plant/control.git' }
const PUSH = {
  object_kind: 'push', event_name: 'push', ref: 'refs/heads/main', before: A, after: B, checkout_sha: B, user_name: PERSON.name, user_email: PERSON.email, user_avatar: PERSON.avatar_url,
  project_id: 7, project: PROJECT, total_commits_count: 2, repository: { url: 'git@git.internal:plant/control.git' },
  commits: [{ id: B, message: 'A secret plan', url: 'https://git.internal/x', author: { name: PERSON.name, email: PERSON.email }, added: ['src/a.ts'], modified: ['README.md'], removed: [] }, { id: C, message: 'More', author: PERSON, added: [], modified: [], removed: ['old.ts'] }],
}
const MERGE = (action: string, more: object = {}, attributes: object = {}) => ({
  object_kind: 'merge_request', event_type: 'merge_request', user: PERSON, project: PROJECT, repository: { homepage: PROJECT.web_url },
  object_attributes: { id: 90, iid: 12, action, state: 'opened', title: 'A secret plan', description: 'with details', source_branch: 'fix', target_branch: 'main', merge_commit_sha: action === 'merge' ? C : null, squash_commit_sha: null, last_commit: { id: B, message: 'A secret plan', author: PERSON }, url: 'https://git.internal/plant/control/-/merge_requests/12', assignee: PERSON, ...attributes },
  labels: [{ id: 1, title: 'urgent', description: 'A secret plan', color: '#ff0000' }], assignees: [PERSON], reviewers: [PERSON],
  changes: { draft: { previous: true, current: false }, title: { previous: 'A secret plan', current: 'x' } }, ...more,
})

/** What platform-api keeps of what the relay sends of `body`. */
const through = (event: string, body: object): Obj => {
  const passed = gitlabPassed(event, body as Obj)!
  expect(passed.repository).toBe('plant/control')
  return contentFromRelay('gitlab', event, JSON.parse(JSON.stringify(passed.content)) as Obj)!
}

describe("GitLab's messages", () => {
  test.each<[string, string, object]>([
    ['a push', 'Push Hook', PUSH],
    ['a new branch', 'Push Hook', { ...PUSH, before: '0'.repeat(40), ref: 'refs/heads/new' }],
    ['a branch that is gone', 'Push Hook', { ...PUSH, after: '0'.repeat(40), commits: [] }],
    ['a branch that went back', 'Push Hook', { ...PUSH, total_commits_count: 0, commits: [] }],
    ['a tag', 'Tag Push Hook', { ...PUSH, object_kind: 'tag_push', ref: 'refs/tags/v1' }],
  ])('%s makes the same push', (_, event, body) => {
    const push = gitlabPush(body)
    expect(push).not.toBeNull()
    expect(gitlabPush(through(event, body))).toEqual(push)
  })

  test.each<[string, object]>([
    ['opened', MERGE('open')],
    ['with new commits', MERGE('update', {}, { oldrev: A })],
    ['no longer a draft', MERGE('update')],
    ['no longer a draft, as an older GitLab says it', MERGE('update', { changes: { work_in_progress: { previous: true, current: false } } })],
    ['only another title', MERGE('update', { changes: { title: { previous: 'a', current: 'b' } } })],
    ['merged', MERGE('merge')],
    ['merged with a squash', MERGE('merge', {}, { squash_commit_sha: A })],
    ['closed', MERGE('close')],
    ['of a public project', MERGE('open', { project: { ...PROJECT, visibility_level: 20 } })],
    ['without labels', MERGE('open', { labels: [] })],
  ])('a merge request that is %s means the same to everybody who reads it', (_, body) => {
    const action = (body as { object_attributes: { action: string } }).object_attributes.action
    const readings = (payload: unknown) => {
      const e = { provider: 'gitlab' as const, event: 'Merge Request Hook', action, payload }
      return [closedMergeRequest(e), urgentPullRequestOf(e), mergeRequestHeadOf(e), pullRequestNumbersOf(e.event, payload)]
    }
    const direct = readings(body)
    expect(direct[3]).toEqual([12])
    expect(readings(through('Merge Request Hook', body))).toEqual(direct)
  })

  test('have no name, address, message or title in what is passed on', () => {
    for (const [event, body] of [['Push Hook', PUSH], ['Merge Request Hook', MERGE('open')]] as const) {
      const text = JSON.stringify(gitlabPassed(event, body as unknown as Obj)!.content)
      for (const word of ['Ada', 'ada@', 'secret plan', 'git.internal', 'details', 'control']) expect([word, text.includes(word)]).toEqual([word, false])
    }
  })

  test('of a comment are passed on with the line that asks something of us (PRQ-3), and of any other only that there is one (AUT-3)', () => {
    const note = (text: string, over: object = {}) => ({ object_kind: 'note', user: { name: 'Ada', email: 'ada@example.test' }, project: PROJECT, object_attributes: { id: 91, note: text, noteable_type: 'MergeRequest', url: 'https://git.internal/x' }, merge_request: { iid: 12, title: 'A secret plan' }, ...over })
    const body = note('/nexgile fix\nThe secret plan of Ada says so.')
    const passed = through('Note Hook', body)
    expect(askingNoteOf('Note Hook', passed)).toEqual({ id: 91, mergeRequest: 12, asks: '/nexgile fix' })
    expect(askingNoteOf('Note Hook', passed)).toEqual(askingNoteOf('Note Hook', body))
    for (const word of ['Ada', 'ada@', 'secret plan', 'git.internal']) expect(JSON.stringify(passed)).not.toContain(word)
    for (const other of ['A secret plan', 'see /nexgile fix']) expect(through('Note Hook', note(other))).toEqual({ project: { id: 7, default_branch: 'main', visibility_level: 0 } })
    // and of what a relay makes up, only that is taken
    expect(contentFromRelay('gitlab', 'Note Hook', { ...body, more: 1 } as unknown as Obj)).toEqual(passed)
    expect(contentFromRelay('gitlab', 'Note Hook', { ...note('A secret plan'), more: 1 } as unknown as Obj)).toEqual(through('Note Hook', note('A secret plan')))
  })

  test('that are only a sign to look (AUT-3) carry the project, and whether a pipeline or a deployment is over', () => {
    const attributes = { id: 5, iid: 3, status: 'failed', title: 'A secret plan', description: 'with details', url: 'https://git.internal/x', ref: 'main' }
    for (const event of ['Pipeline Hook', 'Release Hook', 'Deployment Hook', 'Issue Hook', 'Work Item Hook']) {
      const body = { object_kind: 'x', user: PERSON, project: PROJECT, status: 'success', name: 'A secret plan', description: 'with details', object_attributes: attributes, commit: { message: 'A secret plan', author: PERSON } }
      expect([event, through(event, body)]).toEqual([event, { object_kind: 'x', status: 'success', project: { id: 7, default_branch: 'main' }, object_attributes: { status: 'failed' } }])
      expect([event, contentFromRelay('gitlab', event, { object_kind: 'x' })]).toEqual([event, null])
    }
  })

  test('of another kind, or without a project, are passed on by nobody', () => {
    for (const event of ['Job Hook', 'Confidential Issue Hook', 'Confidential Note Hook', 'Member Hook']) expect([event, gitlabPassed(event, PUSH as unknown as Obj)]).toEqual([event, null])
    for (const event of ['Push Hook', 'Note Hook', 'Issue Hook']) expect([event, gitlabPassed(event, { ...PUSH, project: undefined } as unknown as Obj)]).toEqual([event, null])
    expect(contentFromRelay('gitlab', 'Note Hook', {})).toBeNull()
  })

  test('that have something else where a field should be lose that field', () => {
    const odd = { ...PUSH, ref: { evil: 1 }, commits: 'none', project: { ...PROJECT, id: [1, { a: 1 }] } }
    expect(gitlabPassed('Push Hook', odd as unknown as Obj)!.content).toEqual({ object_kind: 'push', before: A, after: B, total_commits_count: 2, project: { default_branch: 'main', visibility_level: 0 } })
  })
})

describe("Bitbucket's messages", () => {
  const repository = { id: 21, slug: 'control', name: 'Control', project: { key: 'PLANT', name: 'Plant' } }
  const REFS = { eventKey: 'repo:refs_changed', actor: { name: 'ada', emailAddress: 'ada@example.test', displayName: 'Ada' }, repository, changes: [{ ref: { id: 'refs/heads/main', displayId: 'main', type: 'BRANCH' }, refId: 'refs/heads/main', fromHash: A, toHash: B, type: 'UPDATE' }] }
  const MERGED = { eventKey: 'pr:merged', actor: REFS.actor, pullRequest: { id: 5, title: 'A secret plan', state: 'MERGED', fromRef: { id: 'refs/heads/fix', latestCommit: B, repository }, toRef: { id: 'refs/heads/main', latestCommit: A, repository }, properties: { mergeCommit: { id: C } } } }

  test.each<[string, string, object]>([['a push', 'repo:refs_changed', REFS], ['a merged pull request', 'pr:merged', MERGED]])('%s is what is kept of one from outside', (_, event, body) => {
    const kept = bitbucketEventOf(event, body as Obj)
    expect(kept).not.toBeNull()
    const passed = bitbucketPassed(event, body as Obj)!
    expect(passed.repository).toBe('PLANT/control')
    expect(contentFromRelay('bitbucket', event, JSON.parse(JSON.stringify(passed.content)) as Obj)).toEqual(JSON.parse(JSON.stringify(kept)))
    for (const word of ['Ada', 'ada@', 'secret plan']) expect(JSON.stringify(passed.content)).not.toContain(word)
  })

  test('a pull request of a fork is known as one, and one from a relay of before that said its target is taken too', () => {
    const forked = { ...MERGED, pullRequest: { ...MERGED.pullRequest, fromRef: { ...MERGED.pullRequest.fromRef, repository: { ...repository, id: 22 } } } }
    const { content } = bitbucketPassed('pr:merged', forked as Obj)!
    expect(contentFromRelay('bitbucket', 'pr:merged', content)).toMatchObject({ pullRequest: { number: 5, target: 'main', isFromFork: true } })
    const { target: _target, isFromFork: _fork, ...before } = content.pullRequest as Obj
    expect(contentFromRelay('bitbucket', 'pr:merged', { ...content, pullRequest: before })).toMatchObject({ pullRequest: before })
    expect(contentFromRelay('bitbucket', 'pr:merged', { ...content, pullRequest: { ...before, target: '' } })).toBeNull()
  })

  test('of a comment (PRQ-3) say that there is news, and the command to us when it is one', () => {
    const body = (text: string) => ({ ...MERGED, eventKey: 'pr:comment:added', pullRequest: { ...MERGED.pullRequest, state: 'OPEN' }, comment: { id: 44, version: 0, text, author: REFS.actor }, commentParentId: 43 })
    const asked = bitbucketPassed('pr:comment:added', body('/nexgile fix\nA secret plan') as Obj)!.content
    expect(contentFromRelay('bitbucket', 'pr:comment:added', JSON.parse(JSON.stringify(asked)) as Obj)).toMatchObject({ pullRequest: { number: 5 }, comment: { id: 44, asks: '/nexgile fix' } })
    expect(JSON.stringify(asked)).not.toContain('secret plan')
    const said = bitbucketPassed('pr:comment:added', body('A secret plan') as Obj)!.content
    expect([said.comment, JSON.stringify(said).includes('secret plan')]).toEqual([undefined, false])
    for (const comment of [{ id: 44, asks: 'A secret plan' }, { id: 0, asks: '/nexgile fix' }, { id: 44, asks: `/nexgile ${'x'.repeat(200)}` }, { id: 44, asks: '/nexgile fix', by: 'ada' }]) expect(contentFromRelay('bitbucket', 'pr:comment:added', { ...asked, comment } as Obj)).toBeNull()
  })

  test('that nobody reads, and what a relay makes up, are not taken', () => {
    expect(bitbucketPassed('pr:comment:deleted', MERGED as Obj)).toBeNull()
    const good = bitbucketPassed('repo:refs_changed', REFS as Obj)!.content
    for (const wrong of [{ ...good, more: 1 }, { ...good, refs: [] }, { ...good, refs: [{ name: 'refs/heads/main', before: 'x', after: B }] }, { ...good, repositoryId: '../7' }, {}]) expect(contentFromRelay('bitbucket', 'repo:refs_changed', wrong as Obj)).toBeNull()
    expect(contentFromRelay('bitbucket', 'repo:push', good)).toBeNull()
  })
})
