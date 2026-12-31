/** The made-up Git server of the local stack (TOL-5): who may ask, its pages for people, what somebody can do to it, and what a new start of it still has. */
import { afterEach, expect, test } from 'bun:test'
import { DEV_GIT_TOKEN, type FakeGitHost, startFakeGitHost } from '../fake-git-host.ts'

const undo: FakeGitHost[] = []
afterEach(async () => {
  while (undo.length > 0) await undo.pop()!.stop()
})
const started = (more: Parameters<typeof startFakeGitHost>[0] = {}): FakeGitHost => {
  const one = startFakeGitHost(more)
  undo.push(one)
  return one
}
const signedIn = { authorization: `Bearer ${DEV_GIT_TOKEN}` }
const asGit = { authorization: `Basic ${btoa(`x-access-token:${DEV_GIT_TOKEN}`)}` }
const dev = (git: FakeGitHost, what: string, body: object) => fetch(`${git.url}/_dev/${what}`, { method: 'POST', body: JSON.stringify(body) })
const branches = async (git: FakeGitHost): Promise<string> => (await fetch(`${git.url}/acme/shop.git/info/refs?service=git-upload-pack`, { headers: asGit })).text()

test('whoever does not show the token gets nothing, also with another one', async () => {
  const git = started()
  for (const path of ['/api/v3/repos/acme/shop/issues/214', '/acme/shop.git/info/refs?service=git-receive-pack']) {
    for (const headers of [{}, { authorization: 'Bearer another-one' }, { authorization: `Basic ${btoa('x-access-token:another-one')}` }]) expect((await fetch(`${git.url}${path}`, { headers })).status).toBe(401)
    expect((await fetch(`${git.url}${path}`, { headers: path.startsWith('/api') ? signedIn : asGit })).status).toBe(200)
  }
  expect(git.log).toContain('GET /api/v3/repos/acme/shop/issues/214 401')
})

test('a person opens the page of a repository, an issue and a pull request, and words of others stay words', async () => {
  const git = started()
  const at = git.host.repository('acme/shop')!
  at.git.change('agent/issue-214', { 'note.txt': 'Right now' }, 'A note', new Date(), { by: { name: 'Mia', email: 'mia@example.test' } })
  at.open({ title: 'The <b>price</b>', text: '<script>alert(1)</script>', branch: 'agent/issue-214', into: 'main' })
  const page = async (path: string): Promise<string> => (await fetch(`${git.url}${path}`, { headers: { accept: 'text/html' } })).text()
  expect(await page('/acme/shop')).toContain('/acme/shop/pull/215')
  expect(await page('/acme/shop/issues/214')).toContain('A lamp for 100.00 net costs 190.00 in the shop.')
  const pull = await page('/acme/shop/pull/215')
  expect(pull).toContain('open: agent/issue-214')
  expect(pull).not.toContain('<script>')
  expect(pull).not.toContain('<b>')
})

test('after a new start the same first commits are there, so a run that waited goes on', async () => {
  expect(await branches(started())).toBe(await branches(started()))
})

test('it is away, refuses the token, or does what was asked and says nothing', async () => {
  const git = started()
  const at = git.host.repository('acme/shop')!
  at.git.change('agent/issue-214', { 'note.txt': 'Right now' }, 'A note', new Date(), { by: { name: 'Mia', email: 'mia@example.test' } })
  const open = () => fetch(`${git.url}/api/v3/repos/acme/shop/pulls`, { method: 'POST', headers: signedIn, body: JSON.stringify({ title: 'A note', body: '', head: 'agent/issue-214', base: 'main' }) })
  await dev(git, 'fault', { fault: 'down' })
  expect([(await open()).status, at.pulls.length]).toEqual([503, 0])
  await dev(git, 'fault', { fault: 'refuses_token' })
  expect([(await open()).status, at.pulls.length]).toEqual([401, 0])
  await dev(git, 'fault', { fault: 'loses_answers' })
  expect([(await open()).status, at.pulls.length]).toEqual([502, 1])
  await dev(git, 'fault', { fault: null })
  // the second one says that it is there already
  expect([(await open()).status, at.pulls.length]).toEqual([422, 1])
  await dev(git, 'comment', { repository: 'acme/shop', number: 215, text: 'Why?' })
  await dev(git, 'merge', { repository: 'acme/shop', number: 215 })
  expect(at.pulls.map(({ state, comments }) => [state, comments.map(({ text }) => text)])).toEqual([['merged', ['Why?']]])
  expect(at.tipOf('main')).toBe(at.tipOf('agent/issue-214'))
  expect((await dev(git, 'unknown', {})).status).toBe(404)
})
