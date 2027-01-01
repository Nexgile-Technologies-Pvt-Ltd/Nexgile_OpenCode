/** Which events of the code hosts bring a command, and which end what commands started (DOR-9). */
import { describe, expect, test } from 'bun:test'
import { azureEventOf, AZURE_COMMENT_EVENT } from '../../../modules/git/azure-devops/events.ts'
import { azureCommentId } from '../../../review/hosts/azure-devops.ts'
import { saidThen } from '../read.ts'
import { closedIn, saidIn } from '../webhooks.ts'

type Event = Parameters<typeof saidIn>[0]
const person = { login: 'octo-lea', id: 7, type: 'User' }
const BODY = '/nexgile fix the total'
const gitHub = (event: string, action: string, payload: object): Event => ({ provider: 'github', event, action, payload })
const issue = { number: 12, pull_request: { url: 'https://api.github.test/x' } }

describe('saidIn', () => {
  // others than its writer may change a comment there
  const said = saidThen(BODY, true)!
  test('GitHub: a new comment below, beside a line or in a review', () => {
    expect(saidIn(gitHub('issue_comment', 'created', { issue, comment: { id: 5, body: BODY, user: person } }))).toEqual({ number: 12, place: 'talk', id: 5, said })
    expect(saidIn(gitHub('pull_request_review_comment', 'created', { pull_request: { number: 12 }, comment: { id: 6, body: BODY, user: person } }))).toEqual({ number: 12, place: 'line', id: 6, said })
    expect(saidIn(gitHub('pull_request_review', 'submitted', { pull_request: { number: 12 }, review: { id: 7, body: BODY, user: person } }))).toEqual({ number: 12, place: 'review', id: 7, said })
  })
  test.each([
    ['of an issue', gitHub('issue_comment', 'created', { issue: { number: 12 }, comment: { id: 5, body: BODY, user: person } })],
    ['changed later', gitHub('issue_comment', 'edited', { issue, comment: { id: 5, body: BODY, user: person } })],
    ['taken away', gitHub('issue_comment', 'deleted', { issue, comment: { id: 5, body: BODY, user: person } })],
    ['of a program', gitHub('issue_comment', 'created', { issue, comment: { id: 5, body: BODY, user: { login: 'nexgile[bot]', id: 9, type: 'Bot' } } })],
    ['of nobody', gitHub('issue_comment', 'created', { issue, comment: { id: 5, body: BODY, user: null } })],
    ['no command', gitHub('issue_comment', 'created', { issue, comment: { id: 5, body: `> ${BODY}`, user: person } })],
    ['no number', gitHub('issue_comment', 'created', { issue, comment: { id: '5', body: BODY, user: person } })],
    ['a review without words', gitHub('pull_request_review', 'submitted', { pull_request: { number: 12 }, review: { id: 7, body: null, user: person } })],
    ['a review that was edited', gitHub('pull_request_review', 'edited', { pull_request: { number: 12 }, review: { id: 7, body: BODY, user: person } })],
    ['another event', gitHub('push', 'created', { comment: { id: 5, body: BODY, user: person } })],
    ['a name of the language', gitHub('constructor', 'created', {})],
    ['nothing in it', gitHub('issue_comment', 'created', null as never)],
  ])('GitHub: %s is none', (_what, e) => expect(saidIn(e)).toBeNull())

  const note = (more: object = {}, mr: object = { iid: 4 }): Event => ({ provider: 'gitlab', event: 'Note Hook', action: null, payload: { object_attributes: { id: 88, note: BODY, noteable_type: 'MergeRequest', action: 'create', ...more }, merge_request: mr } })
  test('GitLab: a new comment on a merge request, also from a server that does not say whether it is new', () => {
    // without its writer it came through a relay, which passes on the first line alone
    const first = saidThen(BODY, false)!
    expect([said.startsWith('all:'), first.startsWith('first:')]).toEqual([true, true])
    expect(saidIn(note())).toEqual({ number: 4, place: 'talk', id: 88, said: first })
    expect(saidIn(note({ action: undefined, author_id: 7 }))).toEqual({ number: 4, place: 'talk', id: 88, said })
    for (const wrong of [note({ action: 'update' }), note({ noteable_type: 'Issue' }), note({ note: 'thank you' }), note({}, {}), { ...note(), event: 'Push Hook' }]) expect(saidIn(wrong)).toBeNull()
  })

  const azure = (changed: string | null): Event => ({
    provider: 'azure_devops', event: AZURE_COMMENT_EVENT, action: null,
    payload: azureEventOf(AZURE_COMMENT_EVENT, {
      resource: {
        comment: { id: 2, content: BODY, publishedDate: '2026-12-31T10:00:00Z', ...(changed ? { lastContentUpdatedDate: changed } : {}), _links: { threads: { href: 'https://dev.azure.test/x/pullRequests/3/threads/9' } } },
        pullRequest: { pullRequestId: 3, status: 'active', repository: { id: '3b8b1b5e-0000-4000-8000-000000000001' }, sourceRefName: 'refs/heads/a', targetRefName: 'refs/heads/main', lastMergeSourceCommit: { commitId: 'a'.repeat(40) } },
      },
    }),
  })
  test('Azure DevOps: a comment of a thread, unless its times say that it was changed', () => {
    expect(saidIn(azure('2026-12-31T10:00:00Z'))).toEqual({ number: 3, place: 'talk', id: azureCommentId(9, 2) })
    expect(saidIn(azure(null))).toEqual({ number: 3, place: 'talk', id: azureCommentId(9, 2) })
    expect(saidIn(azure('2026-12-31T10:05:00Z'))).toBeNull()
  })
  test('Bitbucket has an event for new comments alone', () => {
    const payload = { repositoryId: 'x', defaultBranch: 'main', pullRequest: { number: 8, state: 'OPEN' }, comment: { id: 70, asks: BODY } }
    for (const event of ['pullrequest:comment_created', 'pr:comment:added']) expect(saidIn({ provider: 'bitbucket', event, action: null, payload })).toEqual({ number: 8, place: 'talk', id: 70 })
    for (const event of ['pullrequest:comment_updated', 'pr:comment:edited', 'pullrequest:updated']) expect(saidIn({ provider: 'bitbucket', event, action: null, payload })).toBeNull()
    expect(saidIn({ provider: 'bitbucket', event: 'pr:comment:added', action: null, payload: { ...payload, comment: undefined } })).toBeNull()
  })
})

test('closedIn: a pull request that is closed or merged, at GitHub and GitLab', () => {
  expect(closedIn(gitHub('pull_request', 'closed', { pull_request: { number: 12, merged: true } }))).toBe(12)
  for (const action of ['opened', 'synchronize', 'reopened']) expect(closedIn(gitHub('pull_request', action, { pull_request: { number: 12 } }))).toBeNull()
  const mr = (state: string): Event => ({ provider: 'gitlab', event: 'Merge Request Hook', action: null, payload: { object_attributes: { iid: 4, state } } })
  expect([mr('closed'), mr('merged'), mr('opened'), mr('locked')].map(closedIn)).toEqual([4, 4, null, null])
  expect(closedIn({ provider: 'gitlab', event: 'Merge Request Hook', action: null, payload: null })).toBeNull()
})
