/**
 * SYNC-1.1 on the fake: `GET /repos/:owner/:repo/compare/:base...:head` compares two commits as GitHub does (status,
 * commits, files from the merge base with their patches, a binary file without one, renames, 404 for an unknown
 * commit), and a push webhook's commits list their `added`, `removed` and `modified` files.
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
const received: unknown[] = []

beforeAll(async () => {
  target = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (req) => {
      received.push(await req.json())
      return new Response('ok', { status: 202 })
    },
  })
  gh = await startFakeGitHub({ port: 0, webhookSecret: 'compare-secret', webhookTarget: `http://127.0.0.1:${target.port}/api/v1/webhooks/github` })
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

const compare = async (basehead: string) => {
  const res = await fetch(`${gh.apiUrl}/repos/${REPO}/compare/${basehead}`, { headers: { authorization: `token ${await token()}`, accept: 'application/vnd.github+json' } })
  return { status: res.status, body: (await res.json()) as any }
}
const sha = (ref: string) => git(['rev-parse', ref], { cwd: join(gh.gitRoot, `${REPO}.git`) }).stdout.trim()

describe('GET /repos/:owner/:repo/compare/:base...:head', () => {
  it('compares a branch with main: ahead, its commits, each file with its status, line counts and patch', async () => {
    const { number } = await post(`/_dev/pulls/${REPO}`, { title: 'Compare', head: 'compare-1' })
    const original = git(['show', 'main:src/todo.ts'], { cwd: join(gh.gitRoot, `${REPO}.git`) }).stdout
    await post(`/_dev/pulls/${REPO}/${number}/push`, { files: { 'src/limits.ts': 'export const RATE = 100\n', 'README.md': null } })
    await post(`/_dev/pulls/${REPO}/${number}/push`, { files: { 'src/todo.ts': null, 'src/tasks.ts': original, 'src/limits.ts': 'export const RATE = 200\n' } })
    const base = sha('main')
    const head = sha('compare-1')
    const out = await compare(`${base}...${head}`)
    expect(out.status).toBe(200)
    expect(out.body).toMatchObject({ status: 'ahead', ahead_by: 3, behind_by: 0, total_commits: 3, merge_base_commit: { sha: base } })
    expect(out.body.commits.at(-1).sha).toBe(head)
    const byName = Object.fromEntries((out.body.files as Array<{ filename: string }>).map((f) => [f.filename, f]))
    expect(Object.keys(byName).sort()).toEqual(['README.md', 'src/limits.ts', 'src/tasks.ts'])
    expect(byName['src/limits.ts']).toMatchObject({ status: 'added', additions: 1, deletions: 0, patch: '@@ -0,0 +1 @@\n+export const RATE = 200' })
    expect(byName['README.md']).toMatchObject({ status: 'removed', additions: 0 })
    expect((byName['README.md'] as { patch: string }).patch).toStartWith('@@ -1')
    expect(byName['src/tasks.ts']).toMatchObject({ status: 'renamed', previous_filename: 'src/todo.ts', additions: 0, deletions: 0 })
    // a rename without a change has no hunk, so GitHub gives no patch
    expect(byName['src/tasks.ts']).not.toHaveProperty('patch')
  })

  it('a file whose name has a space and other letters in it has its patch', async () => {
    const { number } = await post(`/_dev/pulls/${REPO}`, { title: 'Names', head: 'compare-names' })
    await post(`/_dev/pulls/${REPO}/${number}/push`, { files: { 'docs/große Liste.md': 'one\n' } })
    const out = await compare(`${sha('main')}...${sha('compare-names')}`)
    expect((out.body.files as Array<{ filename: string }>).find((f) => f.filename === 'docs/große Liste.md')).toMatchObject({ status: 'added', patch: '@@ -0,0 +1 @@\n+one' })
  })

  it('a binary file has no patch; identical and behind are told apart; an unknown commit or a bad range is 404', async () => {
    const { number } = await post(`/_dev/pulls/${REPO}`, { title: 'Binary', head: 'compare-2' })
    await post(`/_dev/pulls/${REPO}/${number}/push`, { files: { 'assets/logo.bin': 'GIF89a\u0000\u0001\u0002binary' } })
    const head = sha('compare-2')
    const base = sha('main')
    const out = await compare(`${base}...${head}`)
    expect(out.body.files).toEqual([expect.objectContaining({ filename: 'assets/logo.bin', status: 'added' })])
    expect(out.body.files[0]).not.toHaveProperty('patch')
    expect((await compare(`${head}...${head}`)).body).toMatchObject({ status: 'identical', total_commits: 0, files: [] })
    // the branch is an empty first commit and the push: main is two behind it
    expect((await compare(`${head}...${base}`)).body).toMatchObject({ status: 'behind', behind_by: 2, ahead_by: 0, files: [] })
    expect((await compare(`${base}...${'f'.repeat(40)}`)).status).toBe(404)
    expect((await compare(`${base}..${head}`)).status).toBe(404)
  })

  it('with per_page or page the commits come a page at a time, the files on the first page only (as BRN-3.2 and get_push_changes ask)', async () => {
    const head = sha('compare-2')
    const base = sha('main')
    const whole = (await compare(`${base}...${head}`)).body
    expect(whole.commits).toHaveLength(2)
    const first = (await compare(`${base}...${head}?per_page=1`)).body
    expect(first).toMatchObject({ status: 'ahead', total_commits: 2 })
    expect(first.commits.map((c: { sha: string }) => c.sha)).toEqual([whole.commits[0].sha])
    expect(first.files).toEqual(whole.files)
    const second = (await compare(`${base}...${head}?per_page=1&page=2`)).body
    expect(second.commits.map((c: { sha: string }) => c.sha)).toEqual([whole.commits[1].sha])
    expect(second.files).toEqual([])
    expect((await compare(`${base}...${head}?page=3&per_page=1`)).body.commits).toEqual([])
  })
})

describe('GET /repos/:owner/:repo/commits', () => {
  it('lists the commits that changed a path, newest first; none for a path nothing changed; 404 for an unknown ref', async () => {
    const { number } = await post(`/_dev/pulls/${REPO}`, { title: 'Commits', head: 'commits-1' })
    await post(`/_dev/pulls/${REPO}/${number}/push`, { files: { 'src/billing/[v2].ts': 'export const a = 1\n' } })
    const first = sha('commits-1')
    await post(`/_dev/pulls/${REPO}/${number}/push`, { files: { 'README.md': '# Changed\n' } })
    const second = sha('commits-1')
    const list = async (query: string) => {
      const res = await fetch(`${gh.apiUrl}/repos/${REPO}/commits?${query}`, { headers: { authorization: `token ${await token()}`, accept: 'application/vnd.github+json' } })
      return { status: res.status, body: (await res.json()) as any }
    }
    const folder = await list('sha=commits-1&path=src/billing&per_page=1')
    expect(folder.status).toBe(200)
    expect(folder.body).toMatchObject([{ sha: first, commit: { committer: { date: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) } } }])
    // a path is itself, never a pattern
    expect((await list(`sha=commits-1&path=${encodeURIComponent('src/billing/[v2].ts')}`)).body.map((c: { sha: string }) => c.sha)).toEqual([first])
    expect((await list('sha=commits-1&path=src/nothing')).body).toEqual([])
    expect((await list('sha=commits-1&per_page=2')).body.map((c: { sha: string }) => c.sha)).toEqual([second, expect.any(String)])
    expect((await list('sha=no-such-branch')).status).toBe(404)
  })
})

describe('a push webhook', () => {
  it("lists each commit's added, removed and modified files (no rename detection, as GitHub)", async () => {
    const { number } = await post(`/_dev/pulls/${REPO}`, { title: 'Push files', head: 'push-files-1' })
    const original = git(['show', 'main:src/todo.ts'], { cwd: join(gh.gitRoot, `${REPO}.git`) }).stdout
    await post(`/_dev/pulls/${REPO}/${number}/push`, { files: { 'src/todo.ts': null, 'src/tasks.ts': original, 'package.json': '{ "name": "pushed" }\n' } })
    await post(`/_dev/pulls/${REPO}/${number}/merge`)
    received.length = 0
    await post('/_dev/webhooks/push', { repo: REPO })
    const payload = received.at(-1) as { commits: Array<{ added: string[]; removed: string[]; modified: string[] }>; head_commit: { added: string[] } }
    const [commit] = payload.commits
    // the merge commit's own changes against its first parent (main before the merge)
    expect(commit!.added).toEqual(['src/tasks.ts'])
    expect(commit!.removed).toEqual(['src/todo.ts'])
    expect(commit!.modified).toEqual(['package.json'])
    expect(payload.head_commit.added).toEqual(['src/tasks.ts'])
  })
})
