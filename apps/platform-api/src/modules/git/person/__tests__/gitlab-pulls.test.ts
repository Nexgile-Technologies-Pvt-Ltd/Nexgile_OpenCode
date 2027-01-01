/** PRQ-6 at GitLab: what an agent wrote is opened in a person's name, with the person's rights. */
import { afterAll, describe, expect, test } from 'bun:test'
import { createFakeGitLab } from '../../../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../../../test/fakes/fake-network.ts'
import { gitLabWork } from '../gitlab.ts'

const gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
const net = createFakeNetwork()
afterAll(() => gitlab.stop())
net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
gitlab.addGroup({ id: 77, fullPath: 'acme' })
gitlab.addProject({ id: 7, path: 'shop', groupId: 77 })
gitlab.seedRepository(7, { 'README.md': '# Shop\n' })
gitlab.people.add({ id: 31, login: 'mia', name: 'Mia Member', email: 'mia@acme.test', roles: { 7: 'maintainer' } })

/** The access that Mia allowed our application. */
function accessOfMia(): string {
  const { oauth } = gitlab.people
  const back = 'https://app.nexgile.test/back'
  oauth.register({ clientId: 'app', secret: 'made-up', redirectUris: [back], scopes: ['api'] })
  const page = oauth.authorize(new URLSearchParams({ client_id: 'app', redirect_uri: back, response_type: 'code', login: 'mia' }))
  const code = 'location' in page ? new URL(page.location).searchParams.get('code')! : ''
  const given = oauth.token(new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: back }), { id: 'app', secret: 'made-up' })
  if ('error' in given) throw new Error(given.error)
  return given.access
}

describe("a merge request in a person's name", () => {
  test("has the agent's words, and none of them is an order that GitLab would follow with the person's rights", async () => {
    const token = accessOfMia()
    const as = { repository: { baseUrl: 'https://gitlab.test', fullName: 'acme/shop' }, token, login: 'mia', signal: AbortSignal.timeout(20_000) }
    await fetch(`http://127.0.0.1:${gitlab.port}/api/v4/projects/7/repository/branches?branch=feature&ref=main`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })
    const said = 'Done.\n/merge\n/approve\n/label ~shop'
    const made = await gitLabWork({ resolve: net.resolve, fetch: net.fetch }).openPull(as as never, { title: 'The cart', body: said, head: 'feature', base: 'main', draft: false })
    const there = gitlab.mergeRequest(7, made.number)
    expect(there).toMatchObject({ state: 'opened', approvedBy: [] })
    expect(there.description.replaceAll('\u200b', '')).toBe(said)
    expect(there.description.split('\n').filter((line) => /^\s*\/[a-z]/.test(line))).toEqual(['/label ~shop'])
  })
})
