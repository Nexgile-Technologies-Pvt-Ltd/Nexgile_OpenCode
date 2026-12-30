/** What a check takes away at GitHub and no action of the catalogue does: the made-up copy is as strict about it as GitHub. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type FakeApps, githubToken, startFakeApps } from '../../../infra/dev/fake-apps.ts'

let apps: FakeApps
beforeAll(async () => { apps = await startFakeApps({ port: 0 }) })
afterAll(() => apps.stop())
beforeEach(() => apps.reset())
const call = async (person: string, method: string, path: string, body?: unknown) => {
  const answer = await fetch(`${apps.at('api.github.com')}/repos/${path}`, { method, headers: { authorization: `Bearer ${githubToken(person)}`, 'user-agent': 'test', accept: 'application/vnd.github+json' }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  return { status: answer.status, body: answer.status === 204 ? null : await answer.json() as any }
}

test('a label, a milestone and a tag go once, and are gone where they were', async () => {
  await call('olivia', 'POST', 'acme/tools/labels', { name: 'check', color: 'ff0000' })
  const { body: milestone } = await call('olivia', 'POST', 'acme/tools/milestones', { title: 'Check' })
  const { body: issue } = await call('olivia', 'POST', 'acme/tools/issues', { title: 'One', labels: ['check'], milestone: milestone.number })
  expect(issue).toMatchObject({ labels: [{ name: 'check' }], milestone: { title: 'Check' } })
  for (const path of ['labels/check', `milestones/${milestone.number}`]) {
    // whoever may only read hears that it is not there, or that they may not
    expect((await call('victor', 'DELETE', `acme/tools/${path}`)).status).toBeGreaterThanOrEqual(403)
    expect([(await call('olivia', 'DELETE', `acme/tools/${path}`)).status, (await call('olivia', 'DELETE', `acme/tools/${path}`)).status]).toEqual([204, 404])
  }
  expect((await call('olivia', 'GET', `acme/tools/issues/${issue.number}`)).body).toMatchObject({ labels: [], milestone: null })
  expect((await call('olivia', 'DELETE', 'acme/tools/git/refs/tags/nowhere')).status).toBe(422)
})
test('only an administrator deletes a repository', async () => {
  expect((await call('mia', 'DELETE', 'acme/tools')).status).toBeGreaterThanOrEqual(403)
  expect((await call('olivia', 'GET', 'acme/tools')).status).toBe(200)
  expect([(await call('olivia', 'DELETE', 'acme/tools')).status, (await call('olivia', 'GET', 'acme/tools')).status]).toEqual([204, 404])
})
