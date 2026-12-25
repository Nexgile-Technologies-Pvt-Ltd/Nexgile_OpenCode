/**
 * WEB-04 on the real platform client against a recorded `fetch`: each call of the Agents pages uses PLT-07's and
 * PLT-05's route (method and path), unsafe methods carry the `X-CSRF-Token`, the delete sends `confirmName`, and the
 * answers parse with PLT-13's schemas.
 */
import { describe, expect, test } from 'bun:test'
import { createWebPlatformClient } from '../../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer, type RecordedRequest } from '../../../shell/__tests__/fake-fetch'
import { agentsProblem } from '../agents-errors'
import { installation, workspace } from './fixtures'

function client(handler: (request: RecordedRequest) => Answer) {
  const { fetch, requests } = fakeFetch(handler)
  const c = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  c.setCsrfToken('csrf-token-1')
  return { c, requests }
}

const ws = workspace({ state: 'stopped', desiredState: 'stopped' })
const base = `/api/v1/orgs/${IDS.acme}/workspaces/${ws.id}`

describe('workspace actions', () => {
  test('start and stop: POST …/start and …/stop with the CSRF token, answered with the workspace', async () => {
    const { c, requests } = client(request => ({ status: 200, body: { workspace: { ...ws, state: request.path.endsWith('/start') ? 'pending' : 'stopping' } } }))
    const started = await c.call('workspaces.start', { params: { orgId: IDS.acme, workspaceId: ws.id } })
    const stopped = await c.call('workspaces.stop', { params: { orgId: IDS.acme, workspaceId: ws.id } })
    expect(started.workspace.state).toBe('pending')
    expect(stopped.workspace.state).toBe('stopping')
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual([`POST ${base}/start`, `POST ${base}/stop`])
    for (const r of requests) expect(r.headers['x-csrf-token']).toBe('csrf-token-1')
  })

  test('delete: DELETE with { confirmName } and the CSRF token, 202 with the workspace', async () => {
    const { c, requests } = client(() => ({ status: 202, body: { workspace: { ...ws, state: 'deleting', desiredState: 'deleted' } } }))
    const answer = await c.call('workspaces.delete', { params: { orgId: IDS.acme, workspaceId: ws.id }, body: { confirmName: 'hello-world' } })
    expect(answer.workspace.desiredState).toBe('deleted')
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ method: 'DELETE', path: base, body: { confirmName: 'hello-world' } })
    expect(requests[0]!.headers['x-csrf-token']).toBe('csrf-token-1')
  })

  test('a wrong name: 400 confirm_mismatch, shown as the dialog words', async () => {
    const { c } = client(() => errorAnswer(400, 'confirm_mismatch'))
    const error = await c.call('workspaces.delete', { params: { orgId: IDS.acme, workspaceId: ws.id }, body: { confirmName: 'Hello-world' } }).catch(e => e)
    expect(agentsProblem(error, { onWorkspace: true })).toEqual({ key: 'cloud.workspace.delete.mismatch' })
  })

  test('a workspace deleted meanwhile: 404, gone', async () => {
    const { c } = client(() => errorAnswer(404, 'not_found'))
    const error = await c.call('workspaces.stop', { params: { orgId: IDS.acme, workspaceId: ws.id } }).catch(e => e)
    expect(agentsProblem(error, { onWorkspace: true })).toEqual({ key: 'cloud.workspace.gone', gone: true })
  })

  test('a start refused by the cloud.runner.wake kill switch: web.flags.disabled', async () => {
    const { c } = client(() => errorAnswer(403, 'feature_disabled', { flag: 'cloud.runner.wake' }))
    const error = await c.call('workspaces.start', { params: { orgId: IDS.acme, workspaceId: ws.id } }).catch(e => e)
    expect(agentsProblem(error, { onWorkspace: true }).key).toBe('web.flags.disabled')
  })

  test('a start over the running limit: the quota words with the usage link', async () => {
    const { c } = client(() => errorAnswer(402, 'quota_exceeded', { limitKey: 'runners.running.max', limit: 2, used: 2, resetsAt: null }))
    const error = await c.call('workspaces.start', { params: { orgId: IDS.acme, workspaceId: ws.id } }).catch(e => e)
    expect(agentsProblem(error, { onWorkspace: true })).toEqual({ key: 'cloud.agents.quota.running', values: { limit: 2, used: 2, limitKey: 'runners.running.max' }, usageLink: true })
  })

  test('a start or stop is never sent twice by the client (no retry of an unsafe call without a key)', async () => {
    const { c, requests } = client(() => errorAnswer(503, 'unavailable'))
    await c.call('workspaces.start', { params: { orgId: IDS.acme, workspaceId: ws.id } }).catch(() => {})
    expect(requests).toHaveLength(1)
  })
})

describe('installations', () => {
  test('git.installations.list: GET, items parsed', async () => {
    const items = [installation(), installation({ accountLogin: 'e2e-a1b2c3', suspended: true })]
    const { c, requests } = client(() => ({ status: 200, body: { items } }))
    const answer = await c.call('git.installations.list', { params: { orgId: IDS.acme } })
    expect(answer.items.map(i => [i.accountLogin, i.suspended])).toEqual([['acme-dev', false], ['e2e-a1b2c3', true]])
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual([`GET /api/v1/orgs/${IDS.acme}/git/installations`])
    expect(requests[0]!.headers['x-csrf-token']).toBeUndefined()
  })
})
