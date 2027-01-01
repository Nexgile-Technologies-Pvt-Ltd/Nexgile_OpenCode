/** PRQ-9: a token approves a pull request at the made-up hosts and takes it back, and they refuse what the real ones refuse. GitHub's part is in `fake-github/__tests__/reviews.test.ts`. */
import { afterAll, beforeAll, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEV_AZURE_DEVOPS, startFakeAzureDevOps, type FakeAzureDevOpsServer } from '../fake-azure-devops.ts'
import { DEV_BITBUCKET, startFakeBitbucket, type DevBitbucket } from '../fake-bitbucket.ts'
import { startDevGitLab, type DevGitLab } from '../fake-gitlab/server.ts'

const dir = mkdtempSync(join(tmpdir(), 'approvals-gitlab-'))
let azure: FakeAzureDevOpsServer
let bitbucket: DevBitbucket
let gitlab: DevGitLab
beforeAll(async () => {
  azure = await startFakeAzureDevOps({ port: 0 })
  bitbucket = await startFakeBitbucket({ port: 0 })
  gitlab = startDevGitLab({ port: 0, dataDir: dir })
})
afterAll(() => {
  azure.server.stop()
  bitbucket.server.stop()
  gitlab.gitlab.stop()
  rmSync(dir, { recursive: true, force: true })
})

type Answer = { status: number; body: any }
const read = async (answer: Response): Promise<Answer> => {
  const text = await answer.text()
  return { status: answer.status, body: text ? JSON.parse(text) : null }
}
const dev = async (url: string, command: string, body: object) => (await read(await fetch(`${url}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) }))).body

it('GitLab: approve with the head, once; unapprove; the numbers are those of /user', async () => {
  const tls = { ca: readFileSync(gitlab.certFile, 'utf8') }
  const at = async (path: string, body: object | null, method = body ? 'POST' : 'GET') => read(await fetch(`${gitlab.baseUrl}${path}`, { method, headers: { 'private-token': readFileSync(gitlab.tokenFile, 'utf8').trim(), 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), tls } as RequestInit))
  const project = 'acme/platform/api'
  await at('/_dev/commit', { project, files: { 'docs/a.md': 'a\n' }, branch: 'words' })
  const { iid } = (await at('/_dev/merge_request', { project, source: 'words' })).body.mergeRequests[0]
  const mr = `/api/v4/projects/${encodeURIComponent(project)}/merge_requests/${iid}`
  const { sha } = (await at(mr, null)).body
  expect(await at(`${mr}/approve`, { sha: '0'.repeat(40) })).toMatchObject({ status: 409 })
  const me = (await at('/api/v4/user', null)).body
  expect(await at(`${mr}/unapprove`, {})).toMatchObject({ status: 404 })
  expect(await at(`${mr}/approve`, { sha })).toMatchObject({ status: 201, body: { approved_by: [{ user: { id: me.id, username: me.username } }], user_has_approved: true, user_can_approve: false } })
  expect(await at(`${mr}/approve`, { sha })).toMatchObject({ status: 401 })
  expect((await at(`${mr}/approvals`, null)).body.approved_by).toHaveLength(1)
  expect((await at(`${mr}/approvals`, {}, 'POST')).status).toBe(405)
  expect(await at(`${mr}/unapprove`, {})).toMatchObject({ status: 201, body: { approved_by: [], user_has_approved: false } })
  await at('/_dev/merge_request', { project, iid, close: true })
  expect(await at(`${mr}/approve`, { sha })).toMatchObject({ status: 401 })
})

it('Azure DevOps: one votes for oneself only, with one of five numbers', async () => {
  const at = { organisation: 'approvals', project: 'Shop', name: 'web' }
  const token = 'made-up-approver'
  await dev(azure.server.url, 'token', { organisation: at.organisation, token, person: 'nexgile@approvals.test' })
  await dev(azure.server.url, 'user', { organisation: at.organisation, identity: 'nexgile@approvals.test', projects: { Shop: 'contributor' } })
  await dev(azure.server.url, 'commit', { ...at, files: { 'a.md': 'a\n' } })
  await dev(azure.server.url, 'commit', { ...at, branch: 'words', from: 'main', files: { 'a.md': 'b\n' } })
  const { opened } = await dev(azure.server.url, 'pull_request', { ...at, source: 'words' })
  const api = async (path: string, body?: object) => read(await azure.server.ask(`https://dev.azure.com/${at.organisation}/${path}`, { method: body ? 'PUT' : 'GET', headers: { authorization: `Basic ${Buffer.from(`:${token}`).toString('base64')}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }))
  const me = (await api('_apis/connectionData')).body.authenticatedUser.id
  const vote = (vote: unknown, who = me) => api(`Shop/_apis/git/repositories/web/pullRequests/${opened}/reviewers/${who}?api-version=7.1`, { vote })
  expect(await vote(10)).toMatchObject({ status: 200, body: { id: me, vote: 10 } })
  expect((await vote(10, crypto.randomUUID())).status).toBe(403)
  expect((await vote(9)).status).toBe(400)
  expect((await vote(0)).status).toBe(200)
  expect((await api(`Shop/_apis/git/repositories/web/pullRequests/${opened}?api-version=7.1`)).body.reviewers).toEqual([expect.objectContaining({ id: me, vote: 0 })])
  await dev(azure.server.url, 'pull_request', { ...at, complete: opened })
  expect((await vote(10)).status).toBe(409)
})

it('Bitbucket Cloud: an approval says who gave it, and is there once', async () => {
  const at = { workspace: 'approvals', name: 'web' }
  await dev(bitbucket.server.url, 'token', { token: 'may-approve', target: 'approvals' })
  await dev(bitbucket.server.url, 'token', { token: 'may-read', target: 'approvals', scopes: ['pullrequest'] })
  await dev(bitbucket.server.url, 'commit', { ...at, files: { 'a.md': 'a\n' } })
  await dev(bitbucket.server.url, 'commit', { ...at, branch: 'words', files: { 'a.md': 'b\n' } })
  const { opened } = await dev(bitbucket.server.url, 'pull_request', { ...at, source: 'words' })
  const api = async (method: string, path = '/approve', token = 'may-approve') => read(await bitbucket.server.ask(`https://api.bitbucket.org/2.0/repositories/approvals/web/pullrequests/${opened}${path}`, { method, headers: { authorization: `Bearer ${token}` } }))
  expect((await api('POST', '/approve', 'may-read')).status).toBe(403)
  expect((await api('DELETE')).status).toBe(404)
  const given = await api('POST')
  expect(given).toMatchObject({ status: 200, body: { type: 'participant', approved: true, state: 'approved' } })
  expect((await api('POST')).status).toBe(409)
  expect((await api('GET', '')).body.participants).toEqual([expect.objectContaining({ approved: true, user: expect.objectContaining({ uuid: given.body.user.uuid }) })])
  expect((await api('DELETE')).status).toBe(204)
  expect((await api('GET', '')).body.participants).toEqual([])
  await dev(bitbucket.server.url, 'pull_request', { ...at, merge: opened })
  expect((await api('POST')).status).toBe(400)
})

it('Bitbucket Data Center: one\'s own status, at the newest commit, never of one\'s own pull request', async () => {
  const at = { project: DEV_BITBUCKET.server.project, name: 'approvals' }
  await dev(bitbucket.server.url, 'server_commit', { ...at, files: { 'a.md': 'a\n' } })
  const { commit } = await dev(bitbucket.server.url, 'server_commit', { ...at, branch: 'words', files: { 'a.md': 'b\n' } })
  const { opened } = await dev(bitbucket.server.url, 'server_pull_request', { ...at, source: 'words' })
  const { baseUrl } = bitbucket.dataCenter
  const api = async (method: string, path: string, body?: object, token: string = DEV_BITBUCKET.server.tokens.project) => {
    const answer = await bitbucket.server.ask(`${baseUrl}/rest/api/latest/projects/${at.project}/repos/${at.name}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { ...(await read(answer)), me: answer.headers.get('x-ausername')! }
  }
  const pr = `/pull-requests/${opened}`
  const { me } = await api('GET', pr)
  const { slug } = (await api('POST', `${pr}/comments`, { text: 'Read.' })).body.author
  expect(decodeURIComponent(me)).not.toBe('')
  const mine = `${pr}/participants/${slug}`
  expect((await api('PUT', mine, { status: 'APPROVED', lastReviewedCommit: '0'.repeat(40) })).status).toBe(409)
  expect(await api('PUT', mine, { status: 'APPROVED', lastReviewedCommit: commit })).toMatchObject({ status: 200, body: { approved: true, status: 'APPROVED', lastReviewedCommit: commit } })
  expect((await api('PUT', `${pr}/participants/somebody-else`, { status: 'APPROVED' })).status).toBe(400)
  expect((await api('PUT', mine, { status: 'FINE' })).status).toBe(400)
  expect((await api('GET', pr)).body.participants).toEqual([expect.objectContaining({ approved: true })])
  expect((await api('PUT', mine, { status: 'UNAPPROVED' })).body).toMatchObject({ approved: false })
  // its own
  await dev(bitbucket.server.url, 'server_commit', { ...at, branch: 'own', files: { 'a.md': 'c\n' } })
  const own = await api('POST', '/pull-requests', { title: 'Own', fromRef: { id: 'refs/heads/own' }, toRef: { id: 'refs/heads/main' } })
  expect((await api('PUT', `/pull-requests/${own.body.id}/participants/${slug}`, { status: 'APPROVED' })).status).toBe(409)
})
