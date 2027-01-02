/** PRQ-1: the fake's reviews with comments beside the lines refuse what GitHub refuses, and its people answer, close and delete them. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { signAppJwt } from '../keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

setDefaultTimeout(30_000)

const REPO = 'acme-dev/specs-demo'
const TEXT = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`)
let received: Array<{ event: string; body: Record<string, any> }> = []
let target: ReturnType<typeof Bun.serve>
let gh: FakeGitHub
let number = 0
let auth = ''

beforeAll(async () => {
  target = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
    received.push({ event: req.headers.get('x-github-event') ?? '', body: (await req.json()) as Record<string, any> })
    return new Response('ok', { status: 202 })
  } })
  gh = await startFakeGitHub({ port: 0, webhookSecret: 'reviews-webhook-secret', webhookTarget: `http://127.0.0.1:${target.port}/hook` })
  auth = await token({ pull_requests: 'write', contents: 'write' })
  // the base has the file, so that a change of it has lines around it
  const first = await dev(REPO, { title: 'Base', head: 'reviews-base', files: { 'src/a.txt': `${TEXT.join('\n')}\n`, 'src/old name.txt': 'one\ntwo\nthree\nfour\nfive\nsix\n' } })
  await dev(`${REPO}/${first.body.number}/merge`)
})
afterAll(async () => {
  await gh.stop()
  target.stop(true)
})
let n = 0
beforeEach(async () => {
  const changed = [...TEXT]
  changed[9] = 'line ten'
  changed.splice(29, 1)
  number = (await dev(REPO, { title: 'Change', head: `reviews-${++n}`, files: { 'src/a.txt': `${changed.join('\n')}\n` } })).body.number
  received = []
})

const dev = async (path: string, body: unknown = {}) => {
  const res = await fetch(`${gh.apiUrl}/_dev/pulls/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}
async function token(permissions: Record<string, string>): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const res = await fetch(`${gh.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` }, body: JSON.stringify({ permissions }) })
  return ((await res.json()) as { token: string }).token
}
const api = async (method: string, path: string, body?: unknown, by = auth) => {
  const res = await fetch(`${gh.apiUrl}/repos/${REPO}/${path}`, { method, headers: { authorization: `Bearer ${by}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: res.status, body: (res.status === 204 ? null : await res.json()) as any }
}
const graphql = async (query: string, by = auth) => {
  const res = await fetch(`${gh.apiUrl}/graphql`, { method: 'POST', headers: { authorization: `Bearer ${by}` }, body: JSON.stringify({ query }) })
  return (await res.json()) as { data?: any; errors?: Array<{ type?: string; message: string }> }
}
const headOf = () => gh.state.headSha(gh.state.pull(REPO, number)!)!
const review = (comments: unknown[], more: Record<string, unknown> = {}, by?: string) => api('POST', `pulls/${number}/reviews`, { commit_id: headOf(), event: 'COMMENT', body: 'Read.', comments, ...more }, by)
/** What GitHub told of a pull request, without what it told of others. */
const toldOf = async (of: number, want: number) => {
  for (let i = 0; i < 100 && received.filter((r) => r.body.pull_request?.number === of).length < want; i++) await Bun.sleep(20)
  return received.filter((r) => r.body.pull_request?.number === of).map((r) => `${r.event} ${r.body.action} ${r.body.pull_request.head.sha === gh.state.headSha(gh.state.pull(REPO, of)!)}`)
}

describe('a branch that moves (#2296)', () => {
  const into = async (method: 'rest' | 'graphql') => {
    const branch = gh.state.pull(REPO, number)!.head
    const part = (await api('POST', 'pulls', { title: 'A repair', head: await branchWith(`repair-${method}-${n}`, branch), base: branch })).body
    // that it was opened comes after the answer
    expect(await toldOf(part.number, 1)).toEqual(['pull_request opened true'])
    received = []
    const was = headOf()
    if (method === 'rest') expect((await api('PUT', `pulls/${part.number}/merge`, { merge_method: 'squash' })).status).toBe(200)
    else expect((await graphql(`mutation { mergePullRequest(input: { pullRequestId: "${part.node_id}" }) { pullRequest { state } } }`)).errors).toBeUndefined()
    expect(headOf()).not.toBe(was)
    expect(await toldOf(number, 1)).toEqual(['pull_request synchronize true'])
    expect(await toldOf(part.number, 1)).toEqual(['pull_request closed true'])
    expect(received).toHaveLength(2)
  }
  /** A branch on top of another one, with one commit more. */
  const branchWith = async (name: string, on: string) => {
    await push(on, { 'src/repair.txt': `${name}\n` }, name)
    return name
  }
  /** As somebody at a machine does it: clone, commit, push. */
  const push = async (branch: string, files: Record<string, string>, to = branch) => {
    const dir = mkdtempSync(join(tmpdir(), 'fake-github-push-'))
    const git = async (...args: string[]) => {
      const child = Bun.spawn(['git', '-c', 'user.name=Mia', '-c', 'user.email=mia@acme.test', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' } })
      if (await child.exited !== 0) throw new Error(`git ${args[0]}: ${await new Response(child.stderr).text()}`)
    }
    try {
      await git('clone', '-q', '--branch', branch, `${gh.apiUrl.replace('://', `://x-access-token:${auth}@`)}/${REPO}.git`, '.')
      for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text) }
      await git('add', '-A')
      await git('commit', '-q', '-m', 'One more')
      await git('push', '-q', 'origin', `HEAD:refs/heads/${to}`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it('by a merge through the REST API: its open pull request is told of', () => into('rest'))
  it('by a merge through GraphQL, as `gh` does it', () => into('graphql'))
  it('by a `git push`, once, and a push to another branch tells nothing of it', async () => {
    await push(gh.state.pull(REPO, number)!.head, { 'src/b.txt': 'b\n' })
    expect(await toldOf(number, 1)).toEqual(['pull_request synchronize true'])
    await push('main', { 'src/c.txt': `${n}\n` })
    await api('POST', `issues/${number}/comments`, { body: 'Nothing moved' })
    await Bun.sleep(100)
    expect((await toldOf(number, 1)).filter((one) => one.startsWith('pull_request'))).toEqual(['pull_request synchronize true'])
  })
})

const threads = async () =>
  (await graphql(`{ repository(owner: "acme-dev", name: "specs-demo") { pullRequest(number: ${number}) { isCrossRepository reviewThreads(first: 100) { nodes { id isResolved isOutdated line resolvedBy { login } comments(first: 10) { nodes { databaseId body author { login } } } } } } } }`)).data.repository.pullRequest.reviewThreads.nodes as any[]

describe('PUT pulls/:n/reviews/:id/dismissals (PRQ-9)', () => {
  it('takes an approval away with a reason; a comment has nothing to take away; a protected branch may refuse it', async () => {
    const approval = await review([], { event: 'APPROVE', body: undefined })
    expect(approval).toMatchObject({ status: 200, body: { state: 'APPROVED' } })
    const at = (id: number) => `pulls/${number}/reviews/${id}/dismissals`
    expect((await api('PUT', at(approval.body.id), { message: ' ' })).status).toBe(422)
    expect((await api('PUT', at(approval.body.id), { message: 'x' }, await token({ pull_requests: 'read' }))).status).toBe(403)
    const rule = (allowed: boolean) => fetch(`${gh.apiUrl}/_dev/repos/${REPO}/dismissals`, { method: 'POST', body: JSON.stringify({ allowed }) })
    await rule(false)
    expect((await api('PUT', at(approval.body.id), { message: 'A new commit.' })).status).toBe(403)
    await rule(true)
    expect(await api('PUT', at(approval.body.id), { message: 'A new commit.' })).toMatchObject({ status: 200, body: { id: approval.body.id, state: 'DISMISSED' } })
    expect((await api('PUT', at(approval.body.id), { message: 'Again.' })).status).toBe(422)
    expect((await api('PUT', at(1), { message: 'x' })).status).toBe(404)
    const { body: comment } = await review([])
    expect((await api('PUT', at(comment.id), { message: 'x' })).status).toBe(422)
    const { data } = await graphql(`{ repository(owner: "acme-dev", name: "specs-demo") { pullRequest(number: ${number}) { reviewDecision } } }`)
    expect(data.repository.pullRequest.reviewDecision).toBeNull()
  })
})

describe('POST pulls/:n/reviews', () => {
  it('writes the comments at their lines, on either side, and lists those of the review', async () => {
    const res = await review([{ path: 'src/a.txt', line: 10, body: 'new' }, { path: 'src/a.txt', line: 30, side: 'LEFT', body: 'gone' }, { path: 'src/a.txt', start_line: 8, start_side: 'RIGHT', line: 10, side: 'RIGHT', body: 'three lines' }])
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ state: 'COMMENTED', body: 'Read.', commit_id: headOf(), user: { login: gh.state.botLogin } })
    const list = await api('GET', `pulls/${number}/reviews/${res.body.id}/comments`)
    expect(list.body.map((c: any) => [c.body, c.line, c.side, c.start_line, c.pull_request_review_id === res.body.id])).toEqual([
      ['new', 10, 'RIGHT', null, true],
      ['gone', 30, 'LEFT', null, true],
      ['three lines', 10, 'RIGHT', 8, true],
    ])
    expect((await api('GET', `pulls/${number}/reviews`)).body).toHaveLength(1)
    expect((await api('GET', `pulls/${number}/reviews/1/comments`)).status).toBe(404)
  })

  it.each([
    ['a line outside the difference', { path: 'src/a.txt', line: 20, body: 'x' }, 'Line could not be resolved'],
    ['a new line on the old side that is no line there', { path: 'src/a.txt', line: 400, side: 'LEFT', body: 'x' }, 'Line could not be resolved'],
    ['a file that did not change', { path: 'README.md', line: 1, body: 'x' }, 'Path could not be resolved'],
    ['a range over two parts', { path: 'src/a.txt', start_line: 10, line: 30, body: 'x' }, 'start_line must be part of the same hunk as the line.'],
    ['a range that ends before it begins', { path: 'src/a.txt', start_line: 11, line: 10, body: 'x' }, 'start_line must precede the end line.'],
    ['a comment without a text', { path: 'src/a.txt', line: 10, body: '' }, 'Body cannot be blank'],
  ])('refuses the whole review for %s', async (_, wrong, message) => {
    const res = await review([{ path: 'src/a.txt', line: 10, body: 'good' }, wrong])
    expect(res.status).toBe(422)
    expect(res.body.errors).toEqual([message])
    expect((await api('GET', `pulls/${number}/comments`)).body).toEqual([])
    expect((await api('GET', `pulls/${number}/reviews`)).body).toEqual([])
  })

  it('refuses a review without a text, an unknown event, a foreign commit, and a token that may not write', async () => {
    expect((await review([], { body: '' })).status).toBe(422)
    expect((await review([], { event: 'SHOUT' })).status).toBe(422)
    expect((await review([], { commit_id: '0'.repeat(40) })).status).toBe(422)
    expect((await review([], {}, await token({ pull_requests: 'read' }))).status).toBe(403)
    expect((await api('POST', 'pulls/99999/reviews', { event: 'COMMENT', body: 'x' })).status).toBe(404)
  })
})

describe('one comment', () => {
  it('stands at a line or at the whole file, is changed by who wrote it, and is refused elsewhere', async () => {
    const sha = headOf()
    const one = await api('POST', `pulls/${number}/comments`, { commit_id: sha, path: 'src/a.txt', line: 10, side: 'RIGHT', body: 'here' })
    expect([one.status, one.body.line, one.body.subject_type]).toEqual([201, 10, 'line'])
    const file = await api('POST', `pulls/${number}/comments`, { commit_id: sha, path: 'src/a.txt', body: 'the file', subject_type: 'file' })
    expect([file.status, file.body.line, file.body.subject_type]).toEqual([201, null, 'file'])
    expect((await api('POST', `pulls/${number}/comments`, { commit_id: sha, path: 'src/a.txt', line: 20, body: 'x' })).status).toBe(422)
    expect((await api('POST', `pulls/${number}/comments`, { commit_id: sha, path: 'other.txt', body: 'x', subject_type: 'file' })).status).toBe(422)
    expect((await api('PATCH', `pulls/comments/${one.body.id}`, { body: 'changed' })).body.body).toBe('changed')
    expect((await api('GET', `pulls/comments/${one.body.id}`)).body.body).toBe('changed')
    expect((await api('PATCH', 'pulls/comments/1', { body: 'x' })).status).toBe(404)
    const answer = await dev(`${REPO}/${number}/answer`, { comment: one.body.id, body: 'I see', login: 'acme-editor' })
    expect(answer.status).toBe(200)
    const theirs = gh.state.pull(REPO, number)!.reviewComments.find((c) => c.author === 'acme-editor')!
    expect((await api('PATCH', `pulls/comments/${theirs.id}`, { body: 'x' })).status).toBe(403)
  })

  it('is outdated once its line changed, and has no line then', async () => {
    const { body } = await review([{ path: 'src/a.txt', line: 10, body: 'here' }])
    await dev(`${REPO}/${number}/push`, { files: { 'src/a.txt': `${TEXT.map((l, i) => (i === 9 ? 'line zehn' : l)).join('\n')}\n` } })
    const [c] = (await api('GET', `pulls/${number}/reviews/${body.id}/comments`)).body
    expect([c.line, c.original_line]).toEqual([null, 10])
    expect((await threads())[0]).toMatchObject({ isOutdated: true, line: null })
  })

  it('may still be written at a commit that a force push took away', async () => {
    const before = headOf()
    await dev(`${REPO}/${number}/push`, { files: { 'src/b.txt': 'other\n' }, force: true })
    expect(received.at(-1)).toMatchObject({ event: 'pull_request', body: { action: 'synchronize' } })
    expect((await api('GET', `pulls/${number}/files`)).body.map((f: any) => f.filename)).toEqual(['src/b.txt'])
    expect((await review([{ path: 'src/a.txt', line: 10, body: 'late' }], { commit_id: before })).status).toBe(200)
    expect((await review([{ path: 'src/a.txt', line: 10, body: 'late' }])).status).toBe(422)
  })
})

describe('answers of a program', () => {
  it('stand under the first comment of a conversation, and only there', async () => {
    const sha = headOf()
    const { body: root } = await api('POST', `pulls/${number}/comments`, { commit_id: sha, path: 'src/a.txt', line: 10, side: 'RIGHT', body: 'here' })
    const reply = await api('POST', `pulls/${number}/comments/${root.id}/replies`, { body: 'It works' })
    expect([reply.status, reply.body.in_reply_to_id, reply.body.user.login]).toEqual([201, root.id, gh.state.botLogin])
    expect((await api('POST', `pulls/${number}/comments/${reply.body.id}/replies`, { body: 'x' })).status).toBe(404)
    expect((await api('POST', `pulls/${number}/comments/1/replies`, { body: 'x' })).status).toBe(404)
    expect((await api('POST', `pulls/${number}/comments/${root.id}/replies`, { body: '' })).status).toBe(422)
    expect((await api('POST', `pulls/${number}/comments/${root.id}/replies`, { body: 'x' }, await token({ pull_requests: 'read' }))).status).toBe(403)
    const ids = async (query: string) => (await api('GET', `pulls/${number}/comments${query}`)).body.map((c: any) => c.id)
    expect(await ids('?sort=created&direction=desc')).toEqual([reply.body.id, root.id])
    expect(await ids('?direction=desc')).toEqual([root.id, reply.body.id])
  })

  it('a mark at a comment is there once for each account, and is one of eight', async () => {
    const { body: c } = await api('POST', `pulls/${number}/comments`, { commit_id: headOf(), path: 'src/a.txt', line: 10, side: 'RIGHT', body: 'here' })
    const mark = (content: string, by?: string) => api('POST', `pulls/comments/${c.id}/reactions`, { content }, by)
    expect([(await mark('eyes')).status, (await mark('eyes')).status, (await mark('ok')).status]).toEqual([201, 200, 422])
    expect((await mark('eyes', await token({ pull_requests: 'read' }))).status).toBe(403)
    expect((await api('POST', 'pulls/comments/1/reactions', { content: 'eyes' })).status).toBe(404)
    expect(gh.state.pull(REPO, number)!.reviewComments[0]!.reactions).toHaveLength(1)
    expect((await api('GET', `pulls/${number}/comments`)).body[0].reactions).toMatchObject({ total_count: 1, eyes: 1, '+1': 0 })
  })

  it('DOR-9: a comment below the pull request is read alone, and has the same marks', async () => {
    const { body: c } = await api('POST', `issues/${number}/comments`, { body: 'below' })
    expect(await api('GET', `issues/comments/${c.id}`)).toMatchObject({ status: 200, body: { id: c.id, body: 'below' } })
    expect((await api('GET', 'issues/comments/1')).status).toBe(404)
    const mark = (content: string, by?: string) => api('POST', `issues/comments/${c.id}/reactions`, { content }, by)
    expect([(await mark('eyes')).status, (await mark('eyes')).status, (await mark('ok')).status]).toEqual([201, 200, 422])
    expect((await mark('eyes', await token({ pull_requests: 'read' }))).status).toBe(403)
    expect((await api('GET', `issues/${number}/comments?since=${encodeURIComponent('2999-01-01T00:00:00Z')}`)).body).toEqual([])
    expect((await api('GET', `issues/${number}/comments`)).body.map((x: { id: number }) => x.id)).toContain(c.id)
    expect((await api('GET', `issues/comments/${c.id}`)).body.reactions).toMatchObject({ url: `${c.url}/reactions`, total_count: 1, eyes: 1, heart: 0 })
  })

  it('DOR-9: a review is read alone, and marked through GraphQL, for which the REST API has no route', async () => {
    const { body: r } = await review([])
    expect(await api('GET', `pulls/${number}/reviews/${r.id}`)).toMatchObject({ status: 200, body: { id: r.id, body: 'Read.', state: 'COMMENTED' } })
    expect((await api('GET', `pulls/${number}/reviews/1`)).status).toBe(404)
    expect((await api('POST', `pulls/${number}/reviews/${r.id}/reactions`, { content: 'eyes' })).status).toBe(404)
    const mark = (id: string, content = 'EYES', by?: string) => graphql(`mutation { addReaction(input: { subjectId: "${id}", content: ${content} }) { reaction { content } } }`, by)
    expect((await mark(r.node_id)).data.addReaction.reaction.content).toBe('EYES')
    await mark(r.node_id)
    expect(gh.state.pull(REPO, number)!.reviews.find((x) => x.id === r.id)!.reactions).toHaveLength(1)
    expect((await mark(r.node_id, 'EYES', await token({ pull_requests: 'read' }))).errors?.[0]?.type).toBe('FORBIDDEN')
    expect((await mark('PRR_none')).errors?.[0]?.type).toBe('NOT_FOUND')
    expect((await mark(r.node_id, 'WAVE')).errors).toHaveLength(1)
  })
})

describe('conversations', () => {
  it('are closed and opened with Contents write besides Pull requests write, and say by whom', async () => {
    await review([{ path: 'src/a.txt', line: 10, body: 'here' }])
    const [t] = await threads()
    expect(t).toMatchObject({ isResolved: false, resolvedBy: null, isOutdated: false, line: 10 })
    const resolve = (what: string, by?: string) => graphql(`mutation { ${what}(input: { threadId: "${t.id}" }) { thread { id isResolved } } }`, by)
    expect((await resolve('resolveReviewThread', await token({ pull_requests: 'write', contents: 'read' }))).errors?.[0]?.type).toBe('FORBIDDEN')
    expect((await resolve('resolveReviewThread')).data.resolveReviewThread.thread).toEqual({ id: t.id, isResolved: true })
    // GraphQL names an App without "[bot]", as GitHub does
    expect((await threads())[0].resolvedBy.login).toBe(gh.state.app.slug)
    expect((await resolve('unresolveReviewThread')).data.unresolveReviewThread.thread.isResolved).toBe(false)
    expect((await graphql('mutation { resolveReviewThread(input: { threadId: "PRRT_none" }) { thread { id } } }')).errors?.[0]?.type).toBe('NOT_FOUND')
  })

  it('DOR-9: a person writes beside a line, or in the text of a review, and the webhook brings it', async () => {
    const beside = await dev(`${REPO}/${number}/beside`, { path: 'src/a.txt', line: 10, body: '/nexgile help', login: 'acme-editor' })
    expect(beside.status).toBe(200)
    expect(received.at(-1)).toMatchObject({ event: 'pull_request_review_comment', body: { action: 'created', comment: { path: 'src/a.txt', line: 10, body: '/nexgile help', user: { login: 'acme-editor' } }, sender: { login: 'acme-editor' }, pull_request: { number }, installation: { id: 1001 } } })
    expect(received.at(-1)!.body.comment.in_reply_to_id).toBeUndefined()
    expect((await dev(`${REPO}/${number}/beside`, { path: 'src/a.txt', line: 400, body: 'x' })).status).toBe(422)
    expect((await dev(`${REPO}/${number}/beside`, { path: 'src/none.txt', line: 1, body: 'x' })).status).toBe(422)
    expect(received).toHaveLength(1)
    await dev(`${REPO}/${number}/reviews`, { state: 'COMMENTED', body: '/nexgile help', login: 'acme-editor' })
    expect(received.at(-1)).toMatchObject({ event: 'pull_request_review', body: { action: 'submitted', review: { state: 'commented', body: '/nexgile help', user: { login: 'acme-editor' } } } })
  })

  it('people answer in them, close them and delete comments, each with its webhook', async () => {
    const { body } = await review([{ path: 'src/a.txt', line: 10, body: 'here' }])
    const [c] = (await api('GET', `pulls/${number}/reviews/${body.id}/comments`)).body
    await dev(`${REPO}/${number}/answer`, { comment: c.id, body: 'Why?', login: 'acme-editor' })
    expect(received.at(-1)).toMatchObject({ event: 'pull_request_review_comment', body: { action: 'created', comment: { body: 'Why?', in_reply_to_id: c.id, user: { login: 'acme-editor' } }, pull_request: { number }, repository: { full_name: REPO }, installation: { id: 1001 } } })
    await dev(`${REPO}/${number}/resolve`, { comment: c.id, login: 'acme-editor' })
    expect(received.at(-1)).toMatchObject({ event: 'pull_request_review_thread', body: { action: 'resolved' } })
    const [t] = await threads()
    expect([t.isResolved, t.resolvedBy.login, t.comments.nodes.map((x: any) => x.body)]).toEqual([true, 'acme-editor', ['here', 'Why?']])
    await dev(`${REPO}/${number}/resolve`, { comment: c.id, resolved: false })
    expect(received.at(-1)).toMatchObject({ body: { action: 'unresolved' } })
    await dev(`${REPO}/${number}/delete-comment`, { comment: c.id })
    expect(received.at(-1)).toMatchObject({ event: 'pull_request_review_comment', body: { action: 'deleted' } })
    expect((await threads()).map((x) => x.comments.nodes.map((y: any) => y.body))).toEqual([['Why?']])
    expect((await dev(`${REPO}/${number}/resolve`, { comment: c.id })).status).toBe(404)
  })
})

describe('_dev/pulls', () => {
  it('opens one from a fork, and makes one a draft again', async () => {
    const opened = await dev(REPO, { title: 'From outside', head: 'reviews-fork', files: { 'x.txt': 'x\n' }, fork: 'somebody' })
    expect(received.at(-1)!.body.pull_request.head).toMatchObject({ label: 'somebody:reviews-fork', repo: { fork: true, full_name: 'somebody/specs-demo' } })
    expect(received.at(-1)!.body.pull_request.head.repo.id).not.toBe(received.at(-1)!.body.pull_request.base.repo.id)
    await dev(`${REPO}/${opened.body.number}/draft`)
    expect(received.at(-1)).toMatchObject({ body: { action: 'converted_to_draft', pull_request: { draft: true } } })
    expect((await dev(REPO, { title: 'x', head: 'reviews-bad', files: { '../x': 'x' } })).status).toBe(400)
  })
})
