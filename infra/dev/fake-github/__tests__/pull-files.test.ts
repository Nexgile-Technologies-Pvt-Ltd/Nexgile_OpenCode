/**
 * WEB-05's nightly journey on the fake: `GET /repos/:owner/:repo/pulls/:n/files` lists what a pull request changes, as
 * GitHub does, from where its head left its base: added, modified, removed and renamed files with their line counts,
 * the head's blob, and nothing the base gained after the head left it.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { join } from 'node:path'
import { signAppJwt } from '../keys.ts'
import { git } from '../repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

setDefaultTimeout(30_000)

const REPO = 'acme-dev/specs-demo'
let target: ReturnType<typeof Bun.serve>
let gh: FakeGitHub

beforeAll(async () => {
  target = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('ok', { status: 202 }) })
  gh = await startFakeGitHub({ port: 0, webhookSecret: 'pull-files-secret', webhookTarget: `http://127.0.0.1:${target.port}/api/v1/webhooks/github` })
})
afterAll(async () => {
  await gh.stop()
  target.stop(true)
})

const post = async (path: string, body?: unknown) => {
  const res = await fetch(`${gh.apiUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  expect(res.status, await res.clone().text()).toBe(200)
  return (await res.json()) as Record<string, any>
}

async function token(): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const res = await fetch(`${gh.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json' } })
  expect(res.status).toBe(201)
  return ((await res.json()) as { token: string }).token
}

const files = async (n: number | string) => {
  const res = await fetch(`${gh.apiUrl}/repos/${REPO}/pulls/${n}/files`, { headers: { authorization: `token ${await token()}`, accept: 'application/vnd.github+json' } })
  return { status: res.status, body: (await res.json()) as any }
}
const blob = (ref: string, path: string) => git(['rev-parse', `${ref}:${path}`], { cwd: join(gh.gitRoot, `${REPO}.git`) }).stdout.trim()

describe('GET /repos/:owner/:repo/pulls/:n/files', () => {
  it('the pull request itself says how much it changes, by REST and by GraphQL, and a review has its words', async () => {
    const { number } = await post(`/_dev/pulls/${REPO}`, { title: 'Counts', head: 'pull-counts' })
    await post(`/_dev/pulls/${REPO}/${number}/push`, { files: { 'src/one.ts': 'export const a = 1\n', 'src/two.ts': 'export const b = 2\nexport const c = 3\n' }, message: 'Two files' })
    await post(`/_dev/pulls/${REPO}/${number}/reviews`, { state: 'CHANGES_REQUESTED', body: 'Name them better' })
    const headers = { authorization: `token ${await token()}`, accept: 'application/vnd.github+json' }
    const pull = (await (await fetch(`${gh.apiUrl}/repos/${REPO}/pulls/${number}`, { headers })).json()) as Record<string, number>
    expect([pull.changed_files, pull.additions, pull.deletions]).toEqual([2, 3, 0])
    expect(pull.commits).toBeGreaterThan(0)
    const [owner, name] = REPO.split('/')
    const query = 'query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { changedFiles additions deletions reviews(first: 5) { nodes { body state } } } } }'
    const asked = await fetch(`${gh.apiUrl}/graphql`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ query, variables: { owner, name, number } }) })
    expect(((await asked.json()) as any).data.repository.pullRequest).toEqual({ changedFiles: 2, additions: 3, deletions: 0, reviews: { nodes: [{ body: 'Name them better', state: 'CHANGES_REQUESTED' }] } })
  })

  it('lists added, modified, removed and renamed files with their line counts and blobs', async () => {
    const { number } = await post(`/_dev/pulls/${REPO}`, { title: 'Files', head: 'pull-files-1' })
    await post(`/_dev/pulls/${REPO}/${number}/push`, {
      files: { 'src/added.ts': 'export const a = 1\nexport const b = 2\n', 'README.md': null, 'package.json': '{ "name": "changed" }\n' },
      message: 'Add, change and remove',
    })
    const list = await files(number)
    expect(list.status).toBe(200)
    const byName = Object.fromEntries((list.body as Array<{ filename: string }>).map(f => [f.filename, f]))
    expect(Object.keys(byName).sort()).toEqual(['README.md', 'package.json', 'src/added.ts'])
    const head = (await (await fetch(`${gh.apiUrl}/repos/${REPO}/pulls/${number}`, { headers: { authorization: `token ${await token()}` } })).json() as { head: { sha: string } }).head.sha
    expect(byName['src/added.ts']).toMatchObject({ status: 'added', additions: 2, deletions: 0, changes: 2, sha: blob(head, 'src/added.ts') })
    expect(byName['package.json']).toMatchObject({ status: 'modified', additions: 1, sha: blob(head, 'package.json') })
    expect((byName['package.json'] as { deletions: number }).deletions).toBeGreaterThan(0)
    expect(byName['README.md']).toMatchObject({ status: 'removed', additions: 0 })
    expect((byName['README.md'] as { deletions: number }).deletions).toBeGreaterThan(0)
    expect(byName['src/added.ts']).toMatchObject({ blob_url: expect.stringContaining(`/${REPO}/blob/${head}/src/added.ts`) })
    expect(byName['src/added.ts']).not.toHaveProperty('previous_filename')
  })

  it('finds a rename, and counts nothing the base gained after the head left it', async () => {
    const { number } = await post(`/_dev/pulls/${REPO}`, { title: 'Rename', head: 'pull-files-2' })
    const original = git(['show', `main:src/todo.ts`], { cwd: join(gh.gitRoot, `${REPO}.git`) }).stdout
    await post(`/_dev/pulls/${REPO}/${number}/push`, { files: { 'src/todo.ts': null, 'src/tasks.ts': original } })
    // Another pull request merged into main after this head branch left it
    const other = await post(`/_dev/pulls/${REPO}`, { title: 'Elsewhere', head: 'pull-files-3' })
    await post(`/_dev/pulls/${REPO}/${other.number}/push`, { files: { 'docs/elsewhere.md': 'later\n' } })
    await post(`/_dev/pulls/${REPO}/${other.number}/merge`)
    const list = await files(number)
    expect(list.status).toBe(200)
    expect(list.body).toEqual([expect.objectContaining({ filename: 'src/tasks.ts', previous_filename: 'src/todo.ts', status: 'renamed', additions: 0, deletions: 0 })])
  })

  it('lists nothing for a pull request that changes nothing, and answers 404 for one that does not exist', async () => {
    const { number } = await post(`/_dev/pulls/${REPO}`, { title: 'Empty', head: 'pull-files-4' })
    // The head was made from the base with one empty commit
    expect((await files(number)).body).toEqual([])
    expect((await files(9999)).status).toBe(404)
    expect((await files('x')).status).toBe(404)
  })
})
