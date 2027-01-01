/**
 * RPO-4 (#973): what is read of the events of both products ("Event payloads" of Atlassian's documentation): the branches and tags
 * of a push, a pull request, and nothing of an event that is another one or came without its details; the signature of a
 * request; and the whole ids of a pull request's commits. `test/bitbucket-webhooks.integration.ts` has the route and the job.
 */
import { describe, expect, test } from 'bun:test'
import { bitbucketDelivery, bitbucketServerDelivery } from '../../../../../test/fakes/bitbucket-webhook.ts'
import { createFakeBitbucketServer } from '../../../../../test/fakes/fake-bitbucket-server.ts'
import { createFakeBitbucketCloud, type FakeRefChange } from '../../../../../test/fakes/fake-bitbucket-cloud.ts'
import { REFS_MAX, refPushes } from '../../ref-updates.ts'
import { BITBUCKET_CLOUD_EVENTS, BITBUCKET_SERVER_EVENTS, BITBUCKET_STATUS_EVENTS, bitbucketEventOf, bitbucketPullRequestOf, type BitbucketEvent } from '../events.ts'
import { BITBUCKET_WEBHOOKS, checkHubSignature, completeEvent } from '../webhooks.ts'

const [A, B, C] = ['a', 'b', 'c'].map((c) => c.repeat(40)) as [string, string, string]
const bitbucket = createFakeBitbucketCloud()
const repository = bitbucket.workspace('contoso').repository('shop')
const push = (changes: FakeRefChange[]) => bitbucketEventOf('repo:push', repository.event({ changes }))

describe('a push', () => {
  test('its branches and tags with both commits and whether it was forced; the default branch is the one that the platform knows', () => {
    const event = push([
      { name: 'refs/heads/feature/ä b', before: null, after: A },
      { name: 'refs/tags/v1.0', before: null, after: B },
      { name: 'refs/heads/main', before: A, after: B },
      { name: 'refs/heads/rewritten', before: A, after: C, forced: true },
      { name: 'refs/heads/old', before: A, after: null },
    ])!
    expect(event).toEqual({
      repositoryId: repository.id,
      defaultBranch: null,
      fullName: 'contoso/shop',
      refs: [
        { name: 'refs/heads/feature/ä b', before: null, after: A, forced: false },
        { name: 'refs/tags/v1.0', before: null, after: B, forced: false },
        { name: 'refs/heads/main', before: A, after: B, forced: false },
        { name: 'refs/heads/rewritten', before: A, after: C, forced: true },
        { name: 'refs/heads/old', before: A, after: null, forced: false },
      ],
    })
    expect(refPushes(event, 'main').map((p) => [p.branch, p.tag, p.change, p.forced, p.before, p.after, p.files, p.complete, p.defaultBranch])).toEqual([
      ['main', null, 'updated', false, A, B, [], false, null],
      ['feature/ä b', null, 'created', false, null, A, [], false, null],
      [null, 'v1.0', 'created', false, null, B, [], false, null],
      ['rewritten', null, 'updated', true, A, C, [], false, null],
      ['old', null, 'deleted', false, A, null, [], false, null],
    ])
    expect(refPushes(event)[0]!.branch).toBe('feature/ä b')
  })

  test('of very many the default branch is among those that are published, wherever it stood', () => {
    const many = Array.from({ length: 900 }, (_, i) => ({ name: `refs/heads/b-${i}`, before: null, after: A }))
    const pushes = refPushes(push([...many, { name: 'refs/heads/main', before: A, after: B }])!, 'main')
    expect([pushes.length, pushes[0]!.branch]).toEqual([REFS_MAX, 'main'])
    expect(push(Array.from({ length: 5_000 }, (_, i) => ({ name: `refs/heads/b-${i}`, before: null, after: A })))!.refs!.length).toBe(1_000)
  })

  test('what is no branch or tag, or has no commit, is left out; with none left there is no event', () => {
    const body = repository.event({ changes: [{ name: 'refs/heads/main', before: A, after: B }] })
    const target = { hash: A }
    for (const changes of [undefined, null, {}, 'x', [], [null, 3, {}, { new: null, old: null }, { new: { type: 'bookmark', name: 'x', target } }, { new: { type: 'branch', name: '', target } }, { new: { type: 'branch', name: 'x', target: { hash: 'short' } } }, { new: { type: 'branch', target } }]]) {
      expect([changes, bitbucketEventOf('repo:push', { ...body, push: { changes } })]).toEqual([changes, null])
    }
    expect(bitbucketEventOf('repo:push', { ...body, push: undefined })).toBeNull()
  })
})

describe('a build of a commit (AUT-3)', () => {
  const commit = '9fec847784abb10b2fa567ee63b85bd238955d0e'
  /** As the vendor's page of event payloads shows it: the commit stands in an address. */
  const read = (more: object = {}, key = 'repo:commit_status_updated') =>
    bitbucketEventOf(key, {
      ...repository.event({ changes: [] }), push: undefined,
      commit_status: {
        name: 'Unit Tests (Python)', description: 'All tests passed', state: 'SUCCESSFUL', key: 'mybuildtool', url: 'https://my-build-tool.com/builds/MY-PROJECT/BUILD-792', type: 'build',
        links: { commit: { href: `http://api.bitbucket.org/2.0/repositories/tk/test/commit/${commit}` }, self: { href: `http://api.bitbucket.org/2.0/repositories/tk/test/commit/${commit}/statuses/build/mybuildtool` } }, ...more,
      },
    })
  test('is told of with its commit and nothing else, once it is over', () => {
    for (const key of BITBUCKET_STATUS_EVENTS) expect(read({}, key)).toEqual({ repositoryId: repository.id, defaultBranch: null, fullName: 'contoso/shop', commit })
    expect(read({ state: 'FAILED', links: undefined, commit: { hash: commit } })).toMatchObject({ commit })
    for (const more of [{ state: 'INPROGRESS' }, { links: null }, { links: { commit: { href: 'https://example.test/commit/xyz' } } }, { links: { commit: { href: 7 } } }]) expect([more, read(more)]).toEqual([more, null])
  })
})

describe('a pull request', () => {
  repository.write('main', { 'a.txt': 'one\n' })
  const head = repository.write('feature/x', { 'a.txt': 'two\n' })
  const pr = repository.pullRequest({ source: 'feature/x' })
  const read = (key: string, over: Record<string, unknown> = {}) => {
    const body = repository.event({ pullRequest: pr.id }) as { pullrequest: Record<string, unknown> }
    return bitbucketEventOf(key, { ...body, pullrequest: { ...body.pullrequest, ...over } })
  }

  test('its number, state, both branches and the beginning of its commits; the merge commit only once it is merged', () => {
    for (const key of BITBUCKET_CLOUD_EVENTS.filter((k) => k !== 'repo:push' && !(BITBUCKET_STATUS_EVENTS as readonly string[]).includes(k))) {
      expect(read(key)).toEqual({ repositoryId: repository.id, defaultBranch: null, fullName: 'contoso/shop', pullRequest: { number: pr.id, state: 'open', branch: 'feature/x', headSha: head.slice(0, 12), mergeCommitSha: null, target: 'main' } })
    }
    expect(read('pullrequest:updated', { merge_commit: { hash: A.slice(0, 12) } })?.pullRequest?.mergeCommitSha).toBeNull()
    for (const [state, is] of [['DECLINED', 'closed'], ['SUPERSEDED', 'closed']]) expect(read('pullrequest:rejected', { state })?.pullRequest?.state).toBe(is as 'closed')
    repository.merge(pr.id)
    expect(read('pullrequest:fulfilled')?.pullRequest).toEqual({ number: pr.id, state: 'merged', branch: 'feature/x', headSha: head.slice(0, 12), mergeCommitSha: pr.mergeCommit!.slice(0, 12), target: 'main' })
  })

  test('without a number, a source branch or a state that is known there is no event', () => {
    for (const over of [{ id: 0 }, { id: '12' }, { id: 1.5 }, { state: 'NEW' }, { source: null }, { source: { branch: null } }, { source: { branch: { name: '' } } }]) expect([over, read('pullrequest:updated', over)]).toEqual([over, null])
    expect(read('pullrequest:updated', { source: { branch: { name: 'x' }, commit: null } })?.pullRequest?.headSha).toBeNull()
  })

  test('is read from the bus only for this host and these events', () => {
    const payload = read('pullrequest:created') as unknown as Record<string, unknown>
    expect(bitbucketPullRequestOf({ provider: 'bitbucket', event: 'pullrequest:created', payload })?.number).toBe(pr.id)
    expect(bitbucketPullRequestOf({ provider: 'bitbucket', event: 'repo:push', payload })).toBeNull()
    expect(bitbucketPullRequestOf({ provider: 'azure_devops', event: 'pullrequest:created', payload })).toBeNull()
    expect(bitbucketPullRequestOf({ provider: 'bitbucket', event: 'pullrequest:updated', payload: null })).toBeNull()
  })

  test('the whole ids of its commits are asked for, once each, before the event goes on; not for what people say, and the head of one that is over is left', async () => {
    const asked: string[] = []
    const complete = completeEvent(async (_org, _repo, short) => {
      asked.push(short)
      return short === A.slice(0, 12) ? A : null
    })
    const event = (over: object): BitbucketEvent => ({ repositoryId: repository.id, defaultBranch: null, pullRequest: { number: 1, state: 'open', branch: 'x', headSha: A.slice(0, 12), mergeCommitSha: null, ...over } })
    const run = async (key: string, over: object) => ((await complete('org', { id: 'r', installationId: 'i' }, key, event(over))) as BitbucketEvent).pullRequest
    expect(await run('pullrequest:created', {})).toMatchObject({ headSha: A, mergeCommitSha: null })
    expect(await run('pullrequest:fulfilled', { state: 'merged', headSha: B.slice(0, 12), mergeCommitSha: A.slice(0, 12) })).toMatchObject({ headSha: null, mergeCommitSha: A })
    // a commit that is gone
    expect(await run('pullrequest:push', { headSha: C.slice(0, 12) })).toMatchObject({ headSha: null })
    expect(asked).toEqual([A.slice(0, 12), A.slice(0, 12), C.slice(0, 12)])
    expect(await run('pullrequest:comment_created', {})).toMatchObject({ headSha: A.slice(0, 12) })
    expect(await run('pullrequest:created', { headSha: B })).toMatchObject({ headSha: B })
    expect(asked).toHaveLength(3)
  })
})

test('an event of another kind, or without a repository, is not read', () => {
  const body = repository.event({ changes: [{ name: 'refs/heads/main', before: A, after: B }] })
  for (const key of ['repo:fork', 'repo:commit_status_created', 'issue:created', 'pullrequest:comment_deleted', 'REPO:PUSH', '']) expect(bitbucketEventOf(key, body)).toBeNull()
  for (const over of [{ repository: undefined }, { repository: null }, { repository: { uuid: 'x' } }, { repository: { uuid: repository.id } }, { repository: [] }]) for (const key of BITBUCKET_CLOUD_EVENTS) expect(bitbucketEventOf(key, { ...body, ...over })).toBeNull()
})

describe('Bitbucket Data Center', () => {
  const server = createFakeBitbucketServer().repository('SHOP/order-service')
  const head = server.write('main', { 'a.txt': '1' })
  const feature = server.write('feature/x', { 'a.txt': '2' })
  const pr = server.pullRequest({ source: 'feature/x' })
  const read = (key: string, over: object = {}) => {
    const body = server.event({ pullRequest: pr.id, key }) as { pullRequest: Record<string, unknown> }
    return bitbucketEventOf(key, { ...body, pullRequest: { ...body.pullRequest, ...over } })
  }

  test('a push: its branches and tags with both commits; whether it was forced is not known, nor the default branch; nothing of its commits is kept', () => {
    const event = bitbucketEventOf('repo:refs_changed', server.event({ changes: [{ name: 'refs/tags/v1', before: null, after: A }, { name: 'refs/heads/main', before: A, after: B }, { name: 'refs/heads/old', before: B, after: null }] }))!
    expect(event).toEqual({ repositoryId: String(server.id), defaultBranch: null, fullName: 'SHOP/order-service', refs: [{ name: 'refs/tags/v1', before: null, after: A }, { name: 'refs/heads/main', before: A, after: B }, { name: 'refs/heads/old', before: B, after: null }] })
    expect(refPushes(event, 'main').map((p) => [p.branch, p.tag, p.change, p.forced])).toEqual([['main', null, 'updated', null], [null, 'v1', 'created', false], ['old', null, 'deleted', false]])
    expect(JSON.stringify(event)).not.toContain('secret plan')
    const body = server.event({ changes: [{ name: 'refs/heads/main', before: A, after: B }] })
    for (const changes of [undefined, {}, [], [null, 3, {}, { refId: 'refs/notes/x', fromHash: A, toHash: B }, { refId: 'refs/heads/x', fromHash: 'short', toHash: null }]]) expect([changes, bitbucketEventOf('repo:refs_changed', { ...body, changes })]).toEqual([changes, null])
  })

  test('a pull request: its number, state, both branches and whole commits; one that was deleted is closed', () => {
    const open = { number: pr.id, state: 'open' as const, branch: 'feature/x', headSha: feature, mergeCommitSha: null, target: 'main' }
    for (const key of BITBUCKET_SERVER_EVENTS.filter((k) => k.startsWith('pr:') && k !== 'pr:deleted')) expect([key, read(key)]).toEqual([key, { repositoryId: String(server.id), defaultBranch: null, fullName: 'SHOP/order-service', pullRequest: open }])
    expect(read('pr:deleted')?.pullRequest).toEqual({ ...open, state: 'closed' })
    expect(read('pr:declined', { state: 'DECLINED' })?.pullRequest?.state).toBe('closed')
    expect(read('pr:merged', { state: 'MERGED', properties: { mergeCommit: { id: head } } })?.pullRequest).toEqual({ ...open, state: 'merged', mergeCommitSha: head })
    // from a fork: the repository is the one that it goes to
    expect(read('pr:opened', { fromRef: { id: 'refs/heads/feature/x', latestCommit: C, repository: { id: 9 } } })).toMatchObject({ repositoryId: String(server.id), pullRequest: { headSha: C } })
    for (const over of [{ id: 0 }, { id: '1' }, { state: 'NEW' }, { fromRef: null }, { fromRef: { id: 'feature/x' } }, { toRef: null }, { toRef: { repository: { id: 'x' } } }]) expect([over, read('pr:modified', over)]).toEqual([over, null])
    expect(bitbucketPullRequestOf({ provider: 'bitbucket', event: 'pr:opened', payload: read('pr:opened') as unknown as Record<string, unknown> })?.number).toBe(pr.id)
    expect(bitbucketPullRequestOf({ provider: 'bitbucket', event: 'repo:refs_changed', payload: read('pr:opened') as unknown as Record<string, unknown> })).toBeNull()
  })

  test('its request is named by X-Request-Id; the test of a connection, and what is not asked for, is taken and not read', () => {
    const body = server.event({ changes: [{ name: 'refs/heads/main', before: A, after: B }] })
    const of = (key: string, content: Record<string, unknown> = body) => BITBUCKET_WEBHOOKS.read(new Headers(bitbucketServerDelivery('s', key, content, { id: '5f3c0f0e-9b0d-4a51-9c0a-1d2e3f405060' }).headers), content)
    expect(of('repo:refs_changed')).toMatchObject({ id: '5f3c0f0e-9b0d-4a51-9c0a-1d2e3f405060', event: 'repo:refs_changed', content: { repositoryId: String(server.id) } })
    expect(of('diagnostics:ping', { test: true })).toMatchObject({ event: 'diagnostics:ping', content: null })
    for (const key of ['repo:modified', 'repo:forked', 'pr:comment:deleted', 'mirror:repo_synchronized']) expect(of(key)).toMatchObject({ event: key, content: null })
  })
})

describe('the signature', () => {
  const key = (secret: string) => Buffer.from(secret)

  test("Atlassian's own example; the hex in any case", () => {
    const signature = 'sha256=a4771c39fbe90f317c7824e83ddef3caae9cb3d976c214ace1f2937e133263c9'
    for (const header of [signature, signature.toUpperCase(), ` ${signature} `]) expect(checkHubSignature(header, key("It's a Secret to Everybody"), Buffer.from('Hello World!'))).toBe('valid')
  })

  test('of another secret or body, of another kind, cut or empty', () => {
    const { headers, body } = bitbucketDelivery('the-secret', 'repo:push', { a: 'ä' })
    const good = headers['x-hub-signature']!
    const check = (header: string | null, secret = 'the-secret', text = body) => checkHubSignature(header, key(secret), Buffer.from(text))
    expect(check(good)).toBe('valid')
    expect([check(good, 'the-secret '), check(good, 'the-secret', `${body} `)]).toEqual(['mismatch', 'mismatch'])
    for (const header of [good.slice(7), good.slice(0, -1), `sha1=${good.slice(7)}`, `${good}0`, 'the-secret', '%%%']) expect(check(header)).toBe('mismatch')
    for (const header of [null, '']) expect(check(header)).toBe('missing')
  })
})

describe('the request', () => {
  const body = repository.event({ changes: [{ name: 'refs/heads/main', before: A, after: B }] })
  const read = (over: Record<string, string | null>) => {
    const headers = new Headers(bitbucketDelivery('s', 'repo:push', body, { id: 'b7d3ee43-7a2b-4b8b-9c1e-2f1a0c9d8e7f' }).headers)
    for (const [name, value] of Object.entries(over)) value === null ? headers.delete(name) : headers.set(name, value)
    return BITBUCKET_WEBHOOKS.read(headers, body)
  }

  test('is named by its id, with or without braces, and by its event; without either, or with one that is none, it says so', () => {
    expect(read({})).toMatchObject({ id: 'b7d3ee43-7a2b-4b8b-9c1e-2f1a0c9d8e7f', event: 'repo:push', content: { repositoryId: repository.id } })
    expect(read({ 'x-request-uuid': '{b7d3ee43-7a2b-4b8b-9c1e-2f1a0c9d8e7f}' })).toMatchObject({ id: 'b7d3ee43-7a2b-4b8b-9c1e-2f1a0c9d8e7f' })
    for (const id of [null, '../../etc/passwd', 'short', 'x'.repeat(61)]) expect(read({ 'x-request-uuid': id })).toMatchObject({ problem: expect.stringContaining('X-Request-UUID') })
    for (const event of [null, 'repo push', 'x'.repeat(65), '<b>']) expect(read({ 'x-event-key': event })).toMatchObject({ problem: expect.stringContaining('X-Event-Key') })
    expect(read({ 'x-event-key': 'repo:fork' })).toMatchObject({ event: 'repo:fork', content: null })
  })
})
