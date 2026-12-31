/** PRQ-3 (#2317): a comment on a pull request reaches the review only when it asks something of us, on every host, and only its first line. Pure. */
import { describe, expect, test } from 'bun:test'
import { azureCommentEvent } from '../../../../test/fakes/azure-webhook.ts'
import { createFakeBitbucketCloud } from '../../../../test/fakes/fake-bitbucket-cloud.ts'
import { createFakeBitbucketServer } from '../../../../test/fakes/fake-bitbucket-server.ts'
import { AZURE_COMMENT_EVENT, azureEventOf } from '../azure-devops/events.ts'
import { bitbucketEventOf } from '../bitbucket/events.ts'
import { askingNoteOf, GITLAB_NOTE_EVENT } from '../gitlab-note.ts'
import { askedOf } from '../ref-updates.ts'

const ASKS = '/nexgile fix it, please'
const TEXT = `\n  ${ASKS}\r\nThe customer Example Ltd. told us of it.`
const OTHER = ['Looks good', 'please /nexgile fix', '/nexgilefix', '/nexgile-fix', '> /nexgile fix', '`/nexgile fix`', '', 'first\n/nexgile fix', null, undefined, 7, {}, ['/nexgile fix']]

test('the first line of a comment, when it is a command to us', () => {
  expect(askedOf(TEXT)).toBe(ASKS)
  expect(askedOf('/nexgile')).toBe('/nexgile')
  expect(askedOf('/Nexgile FIX')).toBe('/Nexgile FIX')
  expect(askedOf(`/nexgile fix ${'x'.repeat(1_000)}`)).toHaveLength(200)
  for (const text of OTHER) expect([text, askedOf(text)]).toEqual([text, null])
})

describe('GitLab', () => {
  const event = (note: object = {}, more: object = {}) => ({ object_kind: 'note', user: { name: 'Ada' }, object_attributes: { id: 91, note: TEXT, noteable_type: 'MergeRequest', ...note }, merge_request: { iid: 7, title: 'x' }, ...more })
  test('a note of a merge request, and no other', () => {
    expect(askingNoteOf(GITLAB_NOTE_EVENT, event())).toEqual({ id: 91, mergeRequest: 7, asks: ASKS })
    for (const type of ['Commit', 'Issue', 'Snippet', undefined]) expect(askingNoteOf(GITLAB_NOTE_EVENT, event({ noteable_type: type }))).toBeNull()
    for (const text of OTHER) expect(askingNoteOf(GITLAB_NOTE_EVENT, event({ note: text }))).toBeNull()
    for (const id of [0, -1, 1.5, '91', null, 2 ** 60]) expect([id, askingNoteOf(GITLAB_NOTE_EVENT, event({ id })), askingNoteOf(GITLAB_NOTE_EVENT, event({}, { merge_request: { iid: id } }))]).toEqual([id, null, null])
    // of a confidential one nothing is read
    expect(askingNoteOf('Confidential Note Hook', event())).toBeNull()
    for (const payload of [null, 'x', [], {}]) expect(askingNoteOf(GITLAB_NOTE_EVENT, payload)).toBeNull()
  })
})

describe('Azure DevOps', () => {
  const repository = { id: '0f8fad5b-d9cb-469f-a165-70867728950e', name: 'shop', defaultBranch: 'refs/heads/main', projectId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', projectName: 'web', branches: { fix: 'a'.repeat(40) } }
  test('the thread comes from the address of the comment, and nothing of its text but the command', () => {
    const pr = { id: 12, status: 'active', source: 'fix', target: 'main', iterations: [], isDraft: false }
    const body = azureCommentEvent(repository as never, pr as never, 31, { id: 2, content: TEXT } as never) as { resource: { comment: Record<string, unknown> } }
    const read = azureEventOf(AZURE_COMMENT_EVENT, body as never)!
    expect(read).toMatchObject({ repositoryId: repository.id, pullRequest: { number: 12 }, comment: { id: 2, thread: 31, asks: ASKS } })
    expect(JSON.stringify(read)).not.toContain('Example')
    const without = (comment: object) => azureEventOf(AZURE_COMMENT_EVENT, { ...body, resource: { ...body.resource, comment: { ...body.resource.comment, ...comment } } } as never)
    // of any other comment only that there is one (AUT-3)
    const other = { repositoryId: repository.id, defaultBranch: 'refs/heads/main', pullRequest: read.pullRequest }
    for (const text of OTHER) expect([text, without({ content: text })]).toEqual([text, other])
    for (const _links of [undefined, null, {}, { threads: {} }, { threads: { href: 'https://dev.azure.com/contoso/_apis/git/repositories/x/pullRequests/12' } }, { threads: { href: 'https://dev.azure.com/x/threads/0' } }]) expect(without({ _links })).toEqual(other)
    for (const id of [0, null, '2', 1.5]) expect(without({ id })).toEqual(other)
  })
})

describe('Bitbucket', () => {
  test('the comment beside the pull request, in both products; without a command the event says what it said before', () => {
    const cloud = createFakeBitbucketCloud().workspace('contoso').repository('shop')
    cloud.write('main', { 'a.txt': 'a\n' })
    cloud.write('fix', { 'b.txt': 'b\n' })
    const inCloud = (comment: unknown, event = 'pullrequest:comment_created') => bitbucketEventOf(event, { ...cloud.event({ pullRequest: number }), comment } as never)!
    const number = cloud.pullRequest({ source: 'fix' }).id
    expect(inCloud({ id: 5, content: { raw: TEXT, html: '<p>x</p>' } })).toMatchObject({ pullRequest: { number }, comment: { id: 5, asks: ASKS } })

    const server = createFakeBitbucketServer({ host: 'git.contoso.test', basePath: '/code' }).repository('LINE/robot')
    server.write('main', { 'a.txt': 'a\n' })
    server.write('fix', { 'b.txt': 'b\n' })
    const id = server.pullRequest({ source: 'fix' }).id
    const key = 'pr:comment:added'
    const there = (comment: unknown, event = key) => bitbucketEventOf(event, { ...server.event({ pullRequest: id, key }), eventKey: event, comment } as never)
    expect(there({ id: 6, text: TEXT, version: 0 })).toMatchObject({ pullRequest: { number: id }, comment: { id: 6, asks: ASKS } })

    for (const read of [inCloud, there] as const) {
      const asText = (text: unknown) => (read === inCloud ? { id: 5, content: { raw: text } } : { id: 5, text })
      for (const text of OTHER) expect([text, read(asText(text))]).toEqual([text, expect.not.objectContaining({ comment: expect.anything() })])
      for (const wrong of [null, 'x', { ...asText(ASKS), id: '5' }, { ...asText(ASKS), id: 0 }]) expect(read(wrong)).not.toHaveProperty('comment')
    }
    // another event may bring a comment along, which nobody asked anything with
    expect(inCloud({ id: 5, content: { raw: ASKS } }, 'pullrequest:updated')).not.toHaveProperty('comment')
  })
})
