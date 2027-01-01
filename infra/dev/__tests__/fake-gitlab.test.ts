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

test('PRQ-6: the members of a project sign in with an application of their own', async () => {
  const { dev, gitlab } = started(folder())
  const [redirect, app] = ['http://localhost:5180/api/v1/git/people/callback', { clientId: 'app-of-people', secret: 'made-up-secret' }]
  expect((await dev('sign_in', { ...app, redirect })).status).toBe(200)
  await dev('member', { project: API, username: 'olga', role: 'developer' })
  const asked = (login: string) => gitlab.people.answer('GET', '/oauth/authorize', new URLSearchParams({ client_id: app.clientId, redirect_uri: redirect, response_type: 'code', state: 's', scope: 'api write_repository', login }), new URLSearchParams())
  const back = new URL(asked('olga').headers.get('location')!)
  expect([back.origin + back.pathname, back.searchParams.get('state')]).toEqual([redirect, 's'])
  expect(asked('nobody').headers.get('location')).toBeNull()
  const given = gitlab.people.answer('POST', '/oauth/token', new URLSearchParams(), new URLSearchParams({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: redirect, client_id: app.clientId, client_secret: app.secret }))
  expect(await given.json()).toMatchObject({ token_type: 'Bearer', scope: 'api write_repository' })
})

test('a project that is made after another was taken out begins without its merge requests', async () => {
  const { dev, page } = started(folder())
  const make = async (project: string) => (await dev('project', { project })).body.id
  const gone = await make('acme/platform/gone')
  await dev('commit', { project: 'acme/platform/gone', files: { 'a.txt': 'a' }, branch: 'a' })
  await dev('merge_request', { project: 'acme/platform/gone', source: 'a', title: 'A' })
  await dev('project', { project: 'acme/platform/gone', remove: true })

  const id = await make('acme/platform/new')
  expect(id).not.toBe(gone)
  expect((await page()).body.projects).toContainEqual({ id, path: 'acme/platform/new', defaultBranch: 'main', archived: false, mergeRequests: 0 })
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

test('AUT-3: a pipeline, a release, a deployment, an issue, a label and a comment by a command: the API lists them, and the webhook hears of each', async () => {
  const { dev, api } = started(folder())
  const hook = listener()
  await dev('webhook', { of: API, url: hook.url })
  const news = async (what: object) => (await dev('news', { project: API, ...what })).body
  const run = await news({ what: 'run', result: 'failed', name: 'Nightly' })
  await news({ what: 'release', tag: 'v1.2', title: 'Late trains', text: 'They are late' })
  await news({ what: 'deployment', environment: 'production' })
  const issue = await news({ what: 'issue', title: 'It is slow', labels: ['bug'], by: 'eve' })
  await news({ what: 'label', issue: issue.id, label: 'agent' })
  await news({ what: 'comment', issue: issue.id, text: 'Please have a look' })
  await hook.arrived(6)
  expect(hook.got.map((g) => [g.event, g.body.object_attributes?.status ?? g.body.status])).toEqual([['Pipeline Hook', 'failed'], ['Release Hook', undefined], ['Deployment Hook', 'success'], ['Issue Hook', undefined], ['Issue Hook', undefined], ['Note Hook', undefined]])
  // a hook without what stands in the list: whoever hears it has to look
  expect(JSON.stringify(hook.got)).not.toMatch(/Late trains|It is slow|have a look/)
  const list = async (path: string) => (await api('GET', `/projects/101/${path}`)).body
  expect((await list('pipelines')).find((one: any) => one.id === run.id)).toMatchObject({ status: 'failed', ref: 'main' })
  // the pipeline of a merge request is one of them
  await dev('commit', { project: API, branch: 'a', files: { 'a.txt': 'a' } })
  await dev('merge_request', { project: API, source: 'a', title: 'A' })
  await dev('pipeline', { project: API, iid: 1, jobs: [{ name: 'build', state: 'failed' }] })
  expect((await list('pipelines?scope=finished')).filter((one: any) => one.ref === 'a')).toMatchObject([{ status: 'failed' }])
  expect(await list('releases')).toMatchObject([{ tag_name: 'v1.2', name: 'Late trains' }])
  expect(await list('deployments')).toMatchObject([{ status: 'success', environment: { name: 'production' } }])
  expect(await list('issues')).toMatchObject([{ iid: issue.id, title: 'It is slow', labels: ['bug', 'agent'], author: { username: 'eve' } }])
  expect(await list(`issues/${issue.id}/resource_label_events`)).toMatchObject([{ action: 'add', label: { name: 'agent' } }])
  for (const [what, error] of [[{ what: 'fire' }, 'what is run, release'], [{ what: 'run', branch: 'gone' }, 'the branch gone is missing'], [{ what: 'label', issue: 99, label: 'x' }, 'the issue 99 is missing'], [{ what: 'run', result: 'sad' }, 'result is one of']] as const) {
    expect((await news(what)).error).toStartWith(error)
  }
})
