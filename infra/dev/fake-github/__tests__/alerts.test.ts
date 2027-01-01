/** What the made-up GitHub finds itself (SCN-3): the three lists of alerts and the results of a pipeline, with the rights that GitHub wants for each. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { unzipSync } from 'fflate'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

setDefaultTimeout(30_000)

let gh: FakeGitHub
let repository: string
beforeAll(async () => {
  gh = await startFakeGitHub({ port: 0 })
  repository = gh.state.fixtures.installations[0]!.repositories[0]!
})
afterAll(() => gh.stop())

const dev = async (body: object) => (await fetch(`${gh.apiUrl}/_dev/repos/${repository}/alerts`, { method: 'POST', body: JSON.stringify(body) })).json() as Promise<any>
const ask = (path: string, permissions: Record<string, 'read' | 'write'>, init: RequestInit = {}) =>
  fetch(`${gh.apiUrl}/repos/${repository}/${path}`, { redirect: 'manual', ...init, headers: { authorization: `Bearer ${gh.state.createInstallationToken(gh.state.fixtures.installations[0]!.id, [repository], permissions).token}` } })

test('each list wants its right, writing wants more, and a list that is switched off is refused', async () => {
  const rights = { security_events: 'write', secret_scanning_alerts: 'read', vulnerability_alerts: 'read' } as const
  const { alerts } = await dev({ code: [{ path: 'src/a.ts', line: 3 }], secret: [{ path: 'src/b.ts', line: 1 }], package: [{ name: 'lodash' }], permissions: rights })
  expect(Object.values(alerts).map((all: any) => all.length)).toEqual([1, 1, 1])
  for (const path of ['code-scanning', 'secret-scanning', 'dependabot']) {
    expect([path, (await ask(`${path}/alerts`, { metadata: 'read' })).status]).toEqual([path, 403])
    expect([path, (await ask(`${path}/alerts?state=open`, rights)).status]).toEqual([path, 200])
  }
  const [secret] = (await (await ask('secret-scanning/alerts?hide_secret=true', rights)).json()) as any[]
  expect(secret).not.toHaveProperty('secret')
  const say = (path: string, body: object) => ask(path, rights, { method: 'PATCH', body: JSON.stringify(body) })
  expect((await say(`dependabot/alerts/${alerts.package[0].number}`, { state: 'dismissed', dismissed_reason: 'tolerable_risk' })).status).toBe(403)
  expect((await say(`code-scanning/alerts/${alerts.code[0].number}`, { state: 'dismissed', dismissed_reason: 'because' })).status).toBe(422)
  expect((await say(`code-scanning/alerts/${alerts.code[0].number}`, { state: 'dismissed', dismissed_reason: "won't fix" })).status).toBe(200)
  await dev({ off: ['package'] })
  expect((await ask('dependabot/alerts', rights)).status).toBe(403)
})

test('the results of a pipeline come from another place, with an address that needs no key', async () => {
  await dev({ artifact: { name: 'security', files: { 'a.sarif': '{"version":"2.1.0"}' } } })
  expect((await ask('actions/artifacts?name=security', { metadata: 'read' })).status).toBe(403)
  const { artifacts } = (await (await ask('actions/artifacts?name=security', { actions: 'read' })).json()) as any
  const answer = await ask(`actions/artifacts/${artifacts[0].id}/zip`, { actions: 'read' })
  expect(answer.status).toBe(302)
  const files = unzipSync(new Uint8Array(await (await fetch(answer.headers.get('location')!)).arrayBuffer()))
  expect(new TextDecoder().decode(files['a.sarif'])).toBe('{"version":"2.1.0"}')
})
