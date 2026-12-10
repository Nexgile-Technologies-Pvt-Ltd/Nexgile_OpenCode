/**
 * OPS-07: the fake GitHub's `DELETE /app/installations/:id`, which the deletion job calls for a deleted organisation's
 * installations. It answers 204 with the App JWT, the installation and its tokens are gone afterwards, and the id is
 * recorded in `state.uninstalled` for tests to read.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { signAppJwt } from '../keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

let gh: FakeGitHub
beforeAll(async () => {
  gh = await startFakeGitHub({ port: 0 })
}, 60_000)
afterAll(async () => {
  await gh.stop()
})

const jwt = () => `Bearer ${signAppJwt(gh.privateKeyPem, { iss: gh.appId })}`
const call = (method: string, path: string, auth: string | null = jwt()) =>
  fetch(`${gh.apiUrl}${path}`, { method, headers: auth ? { authorization: auth } : {}, ...(method === 'POST' ? { body: '{}' } : {}) })

describe('DELETE /app/installations/:id', () => {
  it('needs the App JWT: no token is 401 and an installation token is 401, and nothing is uninstalled', async () => {
    const id = gh.state.fixtures.installations[0]!.id
    expect((await call('DELETE', `/app/installations/${id}`, null)).status).toBe(401)
    const token = ((await (await call('POST', `/app/installations/${id}/access_tokens`)).json()) as { token: string }).token
    expect((await call('DELETE', `/app/installations/${id}`, `token ${token}`)).status).toBe(401)
    expect(gh.state.uninstalled).toEqual([])
    expect(gh.state.installation(id)).toBeDefined()
  })

  it('answers 204, records the id, and the installation and its tokens are gone (404 for a second call)', async () => {
    const id = gh.state.fixtures.installations[0]!.id
    const token = ((await (await call('POST', `/app/installations/${id}/access_tokens`)).json()) as { token: string }).token
    expect((await call('GET', '/installation/repositories', `token ${token}`)).status).toBe(200)
    const res = await call('DELETE', `/app/installations/${id}`)
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(gh.state.uninstalled).toEqual([id])
    expect(gh.state.installation(id)).toBeUndefined()
    expect((await call('GET', `/app/installations/${id}`)).status).toBe(404)
    expect((await call('GET', '/installation/repositories', `token ${token}`)).status).toBe(401)
    expect((await call('DELETE', `/app/installations/${id}`)).status).toBe(404)
    expect(gh.state.uninstalled).toEqual([id])
    // The request log has the call too, as for every route.
    const calls = gh.requests.filter((r) => r.method === 'DELETE' && r.path === `/app/installations/${id}` && r.auth === 'jwt')
    expect(calls.map((r) => r.status)).toEqual([204, 404])
  })

  it('an unknown installation is 404 and is not recorded', async () => {
    expect((await call('DELETE', '/app/installations/999999')).status).toBe(404)
    expect(gh.state.uninstalled).not.toContain(999999)
  })
})
