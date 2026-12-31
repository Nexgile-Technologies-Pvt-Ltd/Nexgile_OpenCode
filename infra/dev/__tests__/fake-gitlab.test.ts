/** The made-up GitLab of the local stack: its own pages, the webhooks it sends, and what the next start still has (#1113). */
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkSecretToken, secretTokenHash } from '../../../apps/platform-api/src/modules/git/gitlab-webhook-signature.ts'
import { startDevGitLab, type DevGitLab } from '../fake-gitlab/server.ts'

const undo: Array<() => void> = []
afterEach(() => {
  while (undo.length) undo.pop()!()
})

/** A server of its own, and `dev(command, what)` for its pages. */
function started(dataDir: string) {
  const gitlab: DevGitLab = startDevGitLab({ port: 0, dataDir })
  undo.push(() => gitlab.gitlab.stop())
  const tls = { ca: readFileSync(gitlab.certFile, 'utf8') }
  const call = async (path: string, init: RequestInit = {}) => {
    const response = await fetch(`${gitlab.baseUrl}${path}`, { ...init, tls } as RequestInit)
    return { status: response.status, body: (await response.json()) as any }
  }
  const token = readFileSync(gitlab.tokenFile, 'utf8').trim()
  return {
    gitlab: gitlab.gitlab,
    page: () => call('/_dev'),
    dev: (command: string, what: object) => call(`/_dev/${command}`, { method: 'POST', body: JSON.stringify(what) }),
    api: (method: string, path: string, body?: object, as = token) => call(`/api/v4${path}`, { method, headers: { 'private-token': as, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }),
  }
}

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dev-gitlab-'))
  undo.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** What reaches an address of this machine. */
function listener() {
  const got: Array<{ event: string; token: string | null; body: any }> = []
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
    got.push({ event: req.headers.get('x-gitlab-event')!, token: req.headers.get('x-gitlab-token'), body: await req.json() })
    return new Response(null, { status: 202 })
  } })
  undo.push(() => server.stop(true))
  return { url: `http://127.0.0.1:${server.port}/hook`, got, arrived: async (n: number) => {
    for (let i = 0; i < 200 && got.length < n; i++) await Bun.sleep(10)
    return got.map(g => [g.event, g.body.object_attributes?.action ?? g.body.ref])
  } }
}

const API = 'acme/platform/api'

test('a webhook hears of each push and merge request, with its secret, and not of another project', async () => {
  const { dev, api } = started(folder())
  const hook = listener()
  expect((await dev('webhook', { of: API, url: hook.url, secret: 'a-secret-of-the-test' })).status).toBe(200)
  await dev('project', { project: 'acme/platform/other' })
  await dev('commit', { project: 'acme/platform/other', files: { 'a.txt': 'a' } })
  await dev('commit', { project: API, files: { 'src/late.ts': 'export {}\n' }, branch: 'late-trains', message: 'Late trains' })
  const opened = await api('POST', '/projects/101/merge_requests', { source_branch: 'late-trains', target_branch: 'main', title: 'Late trains' })
  expect(opened.status).toBe(201)
  await dev('commit', { project: API, files: { 'src/late.ts': 'export const late = 60\n' }, branch: 'late-trains' })
  expect((await api('PUT', '/projects/101/merge_requests/1/merge', {})).body.state).toBe('merged')

  expect(await hook.arrived(6)).toEqual([
    ['Push Hook', 'refs/heads/late-trains'],
    ['Merge Request Hook', 'open'],
    ['Push Hook', 'refs/heads/late-trains'],
    ['Merge Request Hook', 'update'],
    ['Push Hook', 'refs/heads/main'],
    ['Merge Request Hook', 'merge'],
  ])
  expect(hook.got.every(g => checkSecretToken(g.token, secretTokenHash('a-secret-of-the-test')) === 'valid')).toBe(true)
  expect(hook.got[0]!.body.commits.map((c: any) => [c.message, c.added])).toEqual([['Late trains', ['src/late.ts']]])
  // An update that brought commits names the head before it: a drift check starts for it
  expect(hook.got[3]!.body.object_attributes).toMatchObject({ iid: 1, oldrev: hook.got[0]!.body.after, last_commit: { id: hook.got[2]!.body.after } })
})

test('a token of a project, one that ended, a pipeline, an approval, an ordered failure', async () => {
  const { dev, api } = started(folder())
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  await dev('token', { token: 'glpat-one-project-only', project: API, scopes: ['read_api'], expiresAt: day(3) })
  await dev('token', { token: 'glpat-ended-yesterday', group: 'acme', expiresAt: day(-1) })
  expect((await api('GET', '/personal_access_tokens/self', undefined, 'glpat-one-project-only')).body).toMatchObject({ scopes: ['read_api'], expires_at: day(3) })
  expect((await api('GET', '/user', undefined, 'glpat-ended-yesterday')).status).toBe(401)

  await dev('commit', { project: API, files: { a: 'a' }, branch: 'a' })
  const { body } = await dev('merge_request', { project: API, source: 'a', title: 'A' })
  expect(body.mergeRequests).toHaveLength(1)
  await dev('approval', { project: API, iid: 1, required: 1 })
  await dev('pipeline', { project: API, iid: 1, status: 'failed' })
  expect((await api('GET', '/projects/101/merge_requests/1')).body).toMatchObject({ head_pipeline: { status: 'failed' }, detailed_merge_status: 'not_approved' })
  await dev('approval', { project: API, iid: 1, by: 'ana' })
  expect((await api('GET', '/projects/101/merge_requests/1/approvals')).body).toMatchObject({ approved: true })

  await dev('fail', { status: 503, times: 1 })
  expect((await api('GET', '/user')).status).toBe(503)
  expect((await api('GET', '/user')).status).toBe(200)
  await dev('token', { token: 'glpat-one-project-only', revoke: true })
  expect((await api('GET', '/user', undefined, 'glpat-one-project-only')).status).toBe(401)
})

test('the next start has the projects with their code, the tokens, the webhooks and the merge requests', async () => {
  const dir = folder()
  const first = started(dir)
  const hook = listener()
  const { body: made } = await first.dev('project', { project: 'acme/platform/tickets' })
  await first.dev('commit', { project: 'acme/platform/tickets', files: { 'a.txt': 'a' }, branch: 'a' })
  await first.dev('merge_request', { project: 'acme/platform/tickets', source: 'a', title: 'A' })
  await first.dev('project', { project: 'acme/platform/tickets', rename: 'rail-tickets' })
  await first.dev('token', { token: 'glpat-of-the-test-only', group: 'acme' })
  await first.dev('webhook', { of: 'acme', url: hook.url, secret: 's' })
  first.gitlab.stop()

  const next = started(dir)
  expect((await next.page()).body.projects).toContainEqual({ id: made.id, path: 'acme/platform/rail-tickets', defaultBranch: 'main', archived: false, mergeRequests: 1 })
  const { body } = await next.api('GET', `/projects/${made.id}/merge_requests/1`, undefined, 'glpat-of-the-test-only')
  expect(body).toMatchObject({ title: 'A', state: 'opened', source_branch: 'a' })
  // Nothing is told for what was there before; the next push is
  await next.dev('commit', { project: 'acme/platform/rail-tickets', files: { 'b.txt': 'b' } })
  expect(await hook.arrived(1)).toEqual([['Push Hook', 'refs/heads/main']])
})

test('a person answers below a comment and closes the conversation; the webhook hears of the answer', async () => {
  const { dev } = started(folder())
  const hook = listener()
  await dev('commit', { project: API, files: { 'a.txt': 'a\n' }, branch: 'a' })
  await dev('merge_request', { project: API, source: 'a', title: 'A' })
  await dev('webhook', { of: API, url: hook.url, secret: 's' })
  const { body: first } = await dev('note', { project: API, iid: 1, body: 'Wrong.', path: 'a.txt', line: 1 })
  const { body: answer } = await dev('note', { project: API, iid: 1, answers: first.id, body: '/nexgile fix', author: 'octo-owner' })
  await hook.arrived(2)
  expect(hook.got.map(g => [g.event, g.body.object_attributes.id, g.body.object_attributes.note, g.body.merge_request.iid])).toEqual([['Note Hook', first.id, 'Wrong.', 1], ['Note Hook', answer.id, '/nexgile fix', 1]])
  expect(hook.got[0]!.body.object_attributes.discussion_id).toBe(hook.got[1]!.body.object_attributes.discussion_id)
  const talk = async () => (await dev('merge_request', { project: API })).body.mergeRequests[0].discussions[0].notes
  expect((await talk()).map((n: any) => [n.body, n.author, n.resolved ?? false])).toEqual([['Wrong.', 'a-person', false], ['/nexgile fix', 'octo-owner', false]])
  await dev('note', { project: API, iid: 1, resolve: first.id })
  expect((await talk()).map((n: any) => n.resolved)).toEqual([true, true])
  await dev('note', { project: API, iid: 1, resolve: first.id, open: true })
  expect((await talk()).map((n: any) => n.resolved)).toEqual([false, false])
  expect((await dev('note', { project: API, iid: 1, answers: 99_999, body: 'x' })).body.error).toContain('the comment 99999')
})

test('PRQ-9: who may do what in a project', async () => {
  const { dev, api } = started(folder())
  await dev('merge_request', { project: API, source: 'work', author: 'vera-made-up' })
  const { id } = (await api('GET', '/projects/101/merge_requests/1')).body.author
  expect((await api('GET', `/projects/101/members/all/${id}`)).status).toBe(404)
  await dev('member', { project: API, username: 'vera-made-up', role: 'developer' })
  expect((await api('GET', `/projects/101/members/all/${id}`)).body).toMatchObject({ username: 'vera-made-up', access_level: 30 })
  await dev('member', { project: API, username: 'vera-made-up', role: null })
  expect((await api('GET', `/projects/101/members/all/${id}`)).status).toBe(404)
  expect((await dev('member', { project: API, username: 'vera-made-up', role: 'king' })).body.error).toBe('role is missing')
})

test('a command that cannot be done says what it takes', async () => {
  const { dev, page } = started(folder())
  expect(Object.keys((await page()).body.commands)).toContain('POST /_dev/merge_request')
  for (const [command, what, says] of [['commit', { project: 'acme/none', files: {} }, 'the project acme/none is missing'], ['webhook', { of: API }, 'url is missing'], ['fail', {}, 'status is a number']] as const) {
    const answer = await dev(command, what)
    expect([answer.status, answer.body.error]).toEqual([400, says])
  }
  expect((await dev('nothing', {})).status).toBe(404)
})

test('SCN-3: the vulnerability report and the results of a job, filled and changed by a command', async () => {
  const { dev, api } = started(folder())
  const { body } = await dev('findings', { project: API, entries: [{ title: 'SQL Injection', severity: 'HIGH' }, { title: 'A key in the code', reportType: 'SECRET_DETECTION' }], job: { name: 'scan', files: { 'a.sarif': '{}' } } })
  const [first] = body.vulnerabilities
  expect(body.vulnerabilities.map((one: { title: string; state: string }) => [one.title, one.state])).toEqual([['SQL Injection', 'DETECTED'], ['A key in the code', 'DETECTED']])
  expect((await dev('findings', { project: API, set: { id: first.number, state: 'RESOLVED' } })).body.vulnerabilities[0]).toMatchObject({ number: first.number, state: 'RESOLVED' })
  const jobs = await api('GET', '/projects/101/jobs?scope[]=success')
  expect(jobs.body).toEqual([expect.objectContaining({ name: 'scan', status: 'success' })])
  expect((await dev('findings', { project: API, set: { id: 1, state: 'RESOLVED' } })).body.error).toContain('the vulnerability 1 is missing')
})
