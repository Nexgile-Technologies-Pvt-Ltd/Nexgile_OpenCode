/**
 * SPC-13 step 11: the fake's Git Data routes read and write its bare repositories as GitHub's do (trees, blobs,
 * commits and refs, a non-fast-forward refused without `force`; BRN-3.2's compare of two commits), `PATCH
 * /pulls/:number` updates a description, and
 * `_dev/pulls/:owner/:repo/:number/merge` leaves the base branch holding the merged files.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { signAppJwt } from '../keys.ts'
import { git } from '../repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

setDefaultTimeout(30_000)

const REPO = 'acme-dev/specs-demo'
const FIXTURE = join(import.meta.dir, '..', '..', 'fixtures', 'specs-demo')
let gh: FakeGitHub
let target: ReturnType<typeof Bun.serve>
let writer: string

beforeAll(async () => {
  target = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('ok', { status: 202 }) })
  gh = await startFakeGitHub({ port: 0, webhookSecret: 'git-data-secret', webhookTarget: `http://127.0.0.1:${target.port}/api/v1/webhooks/github` })
  writer = await token()
})
afterAll(async () => {
  await gh.stop()
  target.stop(true)
})

async function token(permissions?: Record<string, string>): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const res = await fetch(`${gh.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json' }, body: permissions ? JSON.stringify({ permissions }) : undefined })
  expect(res.status).toBe(201)
  return ((await res.json()) as { token: string }).token
}

async function api(path: string, opts: { method?: string; body?: unknown; as?: string } = {}): Promise<{ status: number; body: any }> {
  const res = await fetch(`${gh.apiUrl}/repos/${REPO}${path}`, {
    method: opts.method ?? 'GET',
    headers: { authorization: `token ${opts.as ?? writer}`, accept: 'application/vnd.github+json', ...(opts.body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}

const fileAt = (ref: string, path: string) => git(['show', `${ref}:${path}`], { cwd: gh.state.gitDir(REPO) })

/** One commit on `parent` with `files` (inline text), as GitHubHostClient makes it. */
async function commitOn(parent: string, files: Record<string, string>, message = 'Specs: update') {
  const head = (await api(`/git/commits/${parent}`)).body
  const tree = await api('/git/trees', { method: 'POST', body: { base_tree: head.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) } })
  expect(tree.status).toBe(201)
  const commit = await api('/git/commits', { method: 'POST', body: { message, tree: tree.body.sha, parents: [parent] } })
  expect(commit.status).toBe(201)
  return commit.body.sha as string
}

describe('Git Data routes', () => {
  it('a repository without a commit answers 409, as GitHub does, and its branch is not found', async () => {
    const repo = 'acme-dev/poisoned'
    const dir = gh.state.gitDir(repo)
    const head = git(['rev-parse', 'refs/heads/main'], { cwd: dir }).stdout.trim()
    const get = async (path: string) => {
      const res = await fetch(`${gh.apiUrl}/repos/${repo}${path}`, { headers: { authorization: `token ${writer}` } })
      return [res.status, ((await res.json()) as { message?: string }).message]
    }
    git(['update-ref', '-d', 'refs/heads/main'], { cwd: dir })
    try {
      for (const path of ['/commits', '/git/ref/tags/v1', `/git/trees/${head}`]) expect(await get(path)).toEqual([409, 'Git Repository is empty.'])
      expect((await get('/branches/main'))[0]).toBe(404)
    } finally {
      git(['update-ref', 'refs/heads/main', head], { cwd: dir })
    }
    expect((await get('/commits'))[0]).toBe(200)
  })

  it('reads a branch with its tree, the tree recursively and a blob as base64', async () => {
    const branch = await api('/branches/main')
    expect(branch.status).toBe(200)
    const treeSha = branch.body.commit.commit.tree.sha as string
    expect(treeSha).toMatch(/^[0-9a-f]{40}$/)
    const tree = await api(`/git/trees/${treeSha}?recursive=1`)
    expect(tree.status).toBe(200)
    expect(tree.body.truncated).toBe(false)
    const requirements = tree.body.tree.find((e: { path: string }) => e.path === '.nexgile/specs/demo/requirements.md')
    // explicit checks: bun's toMatchObject with asymmetric matchers can rewrite the object it reads
    expect([requirements.mode, requirements.type, typeof requirements.size]).toEqual(['100644', 'blob', 'number'])
    expect(tree.body.tree.some((e: { path: string; type: string }) => e.path === '.nexgile/specs' && e.type === 'tree')).toBe(true)
    // without recursive: only the top level
    expect((await api(`/git/trees/${treeSha}`)).body.tree.some((e: { path: string }) => e.path.includes('/'))).toBe(false)
    const blob = await api(`/git/blobs/${requirements.sha}`)
    expect(blob.body.encoding).toBe('base64')
    expect(Buffer.from(blob.body.content.replace(/\s+/g, ''), 'base64').toString('utf8')).toBe(readFileSync(join(FIXTURE, '.nexgile/specs/demo/requirements.md'), 'utf8'))
    expect(blob.body.size).toBe(requirements.size)
    // the commit, by sha
    const commit = await api(`/git/commits/${branch.body.commit.sha}`)
    expect(commit.body).toMatchObject({ sha: branch.body.commit.sha, tree: { sha: treeSha }, parents: [] })
    expect((await api(`/git/blobs/${'0'.repeat(40)}`)).status).toBe(404)
    expect((await api(`/git/commits/${requirements.sha}`)).status).toBe(404)
  })

  it('writes blobs, a tree on a base tree, a commit and a branch; a non-fast-forward needs force', async () => {
    const main = (await api('/branches/main')).body.commit.sha as string
    const bytes = Buffer.from([0, 1, 2, 255, 10])
    const blob = await api('/git/blobs', { method: 'POST', body: { content: bytes.toString('base64'), encoding: 'base64' } })
    expect(blob.status).toBe(201)
    const base = (await api(`/git/commits/${main}`)).body.tree.sha
    const tree = await api('/git/trees', {
      method: 'POST',
      body: {
        base_tree: base,
        tree: [
          { path: '.nexgile/specs/demo/requirements.md', mode: '100644', type: 'blob', content: '# Requirements\n\nFrom the export.\n' },
          { path: '.nexgile/specs/demo/workflow.json', mode: '100644', type: 'blob', sha: blob.body.sha },
          { path: 'README.md', mode: '100644', type: 'blob', sha: null },
        ],
      },
    })
    expect(tree.status).toBe(201)
    const commit = await api('/git/commits', { method: 'POST', body: { message: 'Specs: update demo from Nexgile Specs (export e1)', tree: tree.body.sha, parents: [main] } })
    expect(commit.status).toBe(201)
    expect(commit.body).toMatchObject({ message: 'Specs: update demo from Nexgile Specs (export e1)', tree: { sha: tree.body.sha }, parents: [{ sha: main }], author: { name: gh.state.botLogin } })
    const created = await api('/git/refs', { method: 'POST', body: { ref: 'refs/heads/nexgile/specs/nex-20261203-0900', sha: commit.body.sha } })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ ref: 'refs/heads/nexgile/specs/nex-20261203-0900', object: { sha: commit.body.sha, type: 'commit' } })
    expect((await api('/git/refs', { method: 'POST', body: { ref: 'refs/heads/nexgile/specs/nex-20261203-0900', sha: main } })).body.message).toBe('Reference already exists')

    // the branch is in the bare repository a runner clones: files, bytes and the removal
    const ref = 'nexgile/specs/nex-20261203-0900'
    expect(fileAt(ref, '.nexgile/specs/demo/requirements.md').stdout).toBe('# Requirements\n\nFrom the export.\n')
    const stored = await api(`/git/blobs/${blob.body.sha}`)
    expect([...Buffer.from(stored.body.content.replace(/\s+/g, ''), 'base64')]).toEqual([...bytes])
    expect(stored.body.size).toBe(5)
    expect(fileAt(ref, 'README.md').code).not.toBe(0)
    expect(fileAt(ref, '.nexgile/specs/demo/design.md').stdout).toBe(readFileSync(join(FIXTURE, '.nexgile/specs/demo/design.md'), 'utf8'))
    expect((await api(`/branches/${ref}`)).body.commit.commit.tree.sha).toBe(tree.body.sha)

    // a second commit on the branch moves it; one made on main instead is not a fast-forward
    const next = await commitOn(commit.body.sha, { '.nexgile/specs/demo/tasks.md': '# Tasks\n' })
    const moved = await api(`/git/refs/heads/${ref}`, { method: 'PATCH', body: { sha: next, force: false } })
    expect(moved.status).toBe(200)
    expect(moved.body.object.sha).toBe(next)
    const aside = await commitOn(main, { 'other.md': 'x\n' })
    const refused = await api(`/git/refs/heads/${ref}`, { method: 'PATCH', body: { sha: aside, force: false } })
    expect(refused.status).toBe(422)
    expect(refused.body.message).toBe('Update is not a fast forward')
    expect(gh.state.sha(REPO, ref)).toBe(next)
    expect((await api(`/git/refs/heads/${ref}`, { method: 'PATCH', body: { sha: aside, force: true } })).status).toBe(200)
    expect(gh.state.sha(REPO, ref)).toBe(aside)
    expect((await api('/git/refs/heads/no-such-branch', { method: 'PATCH', body: { sha: aside } })).status).toBe(422)
  })

  it('a tree of many new files keeps each one\'s text as given, in its place among blobs by sha and removals', async () => {
    const main = (await api('/branches/main')).body.commit
    const blob = await api('/git/blobs', { method: 'POST', body: { content: 'by sha\n' } })
    const tree: Array<Record<string, unknown>> = []
    const texts: Record<string, string> = { 'odd/crlf.txt': 'one\r\ntwo\r\n', 'odd/empty.txt': '', 'odd/unicode.md': 'Größe — 価格\n', 'odd/no-newline.txt': 'end' }
    for (let i = 0; i < 600; i++) {
      texts[`many/f${i}.ts`] = `export const n = ${i}\n`
      if (i % 100 === 0) tree.push({ path: `many/by-sha-${i}.txt`, mode: '100644', type: 'blob', sha: blob.body.sha })
    }
    for (const [path, content] of Object.entries(texts)) tree.push({ path, mode: path === 'odd/no-newline.txt' ? '100755' : '100644', type: 'blob', content })
    tree.push({ path: 'README.md', mode: '100644', type: 'blob', sha: null })
    const made = await api('/git/trees', { method: 'POST', body: { base_tree: main.commit.tree.sha, tree } })
    expect(made.status).toBe(201)
    const commit = await api('/git/commits', { method: 'POST', body: { message: 'many', tree: made.body.sha, parents: [main.sha] } })
    const cwd = gh.state.gitDir(REPO)
    // Git names a text by its own hash, so one list says that each of the 600 is as given; a program for each would take most of the test's time
    const kept = new Map(git(['ls-tree', '-r', '-z', commit.body.sha], { cwd }).stdout.split('\0').filter(Boolean).map(line => {
      const [entry, path] = line.split('\t')
      return [path!, entry!.split(' ')[2]!]
    }))
    const shaOf = (text: string) => createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex')
    for (const [path, content] of Object.entries(texts)) expect([path, kept.get(path)]).toEqual([path, shaOf(content)])
    expect(git(['cat-file', 'blob', `${commit.body.sha}:many/f300.ts`], { cwd }).stdout).toBe(texts['many/f300.ts']!)
    expect(git(['cat-file', 'blob', `${commit.body.sha}:many/by-sha-300.txt`], { cwd }).stdout).toBe('by sha\n')
    expect(git(['ls-tree', commit.body.sha, 'odd/no-newline.txt'], { cwd }).stdout).toStartWith('100755 blob ')
    expect(fileAt(commit.body.sha, 'README.md').code).not.toBe(0)
  })

  it('refuses unsafe paths, unknown objects and writes without contents write', async () => {
    const main = (await api('/branches/main')).body.commit
    for (const path of ['../outside.md', '.git/config', 'a//b.md', '/abs.md'])
      expect((await api('/git/trees', { method: 'POST', body: { base_tree: main.commit.tree.sha, tree: [{ path, mode: '100644', type: 'blob', content: 'x' }] } })).status).toBe(422)
    expect((await api('/git/trees', { method: 'POST', body: { base_tree: 'f'.repeat(40), tree: [] } })).status).toBe(422)
    expect((await api('/git/commits', { method: 'POST', body: { message: 'm', tree: main.commit.tree.sha, parents: ['f'.repeat(40)] } })).status).toBe(422)
    expect((await api('/git/refs', { method: 'POST', body: { ref: 'refs/heads/../x', sha: main.sha } })).status).toBe(422)

    const reader = await token({ contents: 'read', metadata: 'read' })
    expect((await api(`/git/trees/${main.commit.tree.sha}?recursive=1`, { as: reader })).status).toBe(200)
    expect((await api('/git/blobs', { method: 'POST', body: { content: 'x' }, as: reader })).status).toBe(403)
    expect((await api('/git/refs', { method: 'POST', body: { ref: 'refs/heads/read-only', sha: main.sha }, as: reader })).status).toBe(403)
    expect(gh.state.sha(REPO, 'read-only')).toBeNull()
  })

  it('compares two commits as GitHub does: renames with their old path, removals, the files on the first page only', async () => {
    const main = (await api('/branches/main')).body.commit.sha as string
    const body = Array.from({ length: 20 }, (_, i) => `export const line${i} = ${i}\n`).join('')
    const one = await commitOn(main, { 'src/billing/invoice.ts': body, 'src/billing/tax.ts': 'export const tax = 1\n' })
    // a rename (the same text at a new path), a deletion and an edit, in one tree
    const head = (await api(`/git/commits/${one}`)).body
    const tree = await api('/git/trees', {
      method: 'POST',
      body: {
        base_tree: head.tree.sha,
        tree: [
          { path: 'src/billing/invoice.ts', mode: '100644', type: 'blob', sha: null },
          { path: 'src/billing/invoices.ts', mode: '100644', type: 'blob', content: body },
          { path: 'src/billing/tax.ts', mode: '100644', type: 'blob', sha: null },
          { path: 'README.md', mode: '100644', type: 'blob', content: '# changed\n' },
        ],
      },
    })
    const two = (await api('/git/commits', { method: 'POST', body: { message: 'rename', tree: tree.body.sha, parents: [one] } })).body.sha as string
    const compared = await api(`/compare/${one}...${two}`)
    expect(compared.status).toBe(200)
    expect([compared.body.status, compared.body.ahead_by, compared.body.behind_by, compared.body.merge_base_commit.sha]).toEqual(['ahead', 1, 0, one])
    const files = (compared.body.files as Array<{ filename: string; status: string; previous_filename?: string }>).map((f) => [f.filename, f.status, f.previous_filename ?? null])
    expect(files.sort()).toEqual([
      ['README.md', 'modified', null],
      ['src/billing/invoices.ts', 'renamed', 'src/billing/invoice.ts'],
      ['src/billing/tax.ts', 'removed', null],
    ])
    // over two commits; the other way round is behind; the second page has no files
    expect((await api(`/compare/${main}...${two}`)).body.files.map((f: { filename: string }) => f.filename).sort()).toEqual(['README.md', 'src/billing/invoices.ts'])
    expect((await api(`/compare/${two}...${one}`)).body.status).toBe('behind')
    expect((await api(`/compare/${one}...${two}?page=2`)).body.files).toEqual([])
    expect((await api(`/compare/${one}...${one}`)).body).toMatchObject({ status: 'identical', files: [] })
    // a commit the repository does not have
    const unknown = await api(`/compare/${'f'.repeat(40)}...${two}`)
    expect([unknown.status, unknown.body.message]).toEqual([404, `No commit found for SHA: ${'f'.repeat(40)}`])
    expect((await api(`/compare/${one}`)).status).toBe(404)
  })
})

describe('a file at a commit (RUL-1)', () => {
  it('answers a file with its blob and content, the size alone over 1 MB, a folder as one, and 404 for the rest', async () => {
    const main = (await api('/branches/main')).body.commit.sha as string
    const large = `${'x'.repeat(1023)}\n`.repeat(1100)
    const sha = await commitOn(main, { 'src/preise/Erstattung für Kunden.ts': 'const limit = 500\n', 'big.sql': large })
    const read = (path: string, ref: string) => api(`/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`)
    const file = await read('src/preise/Erstattung für Kunden.ts', sha)
    expect(file.status).toBe(200)
    expect(file.body).toMatchObject({ type: 'file', path: 'src/preise/Erstattung für Kunden.ts', size: 18, encoding: 'base64' })
    expect(Buffer.from(file.body.content, 'base64').toString('utf8')).toBe('const limit = 500\n')
    expect((await api(`/git/blobs/${file.body.sha}`)).body.size).toBe(18)
    expect((await read('big.sql', sha)).body).toMatchObject({ type: 'file', size: large.length, encoding: 'none', content: '' })
    expect((await read('src/preise', sha)).body).toMatchObject({ type: 'dir' })
    expect((await read('big.sql', main)).status).toBe(404)
    const unknown = await read('big.sql', 'f'.repeat(40))
    expect([unknown.status, unknown.body.message]).toEqual([404, `No commit found for the ref ${'f'.repeat(40)}`])
  })
})

describe('pull requests of an export', () => {
  it('finds the open pull request by head and base, updates its description, and a _dev merge moves main', async () => {
    const main = (await api('/branches/main')).body.commit.sha as string
    const head = await commitOn(main, { '.nexgile/specs/demo/requirements.md': '# Requirements\n\nMerged through the export.\n' })
    const branch = 'nexgile/specs/nex-20261203-1000'
    expect((await api('/git/refs', { method: 'POST', body: { ref: `refs/heads/${branch}`, sha: head } })).status).toBe(201)
    const opened = await api('/pulls', { method: 'POST', body: { title: 'Specs: update demo', head: branch, base: 'main', body: 'First' } })
    expect(opened.status).toBe(201)
    const number = opened.body.number as number

    const found = await api(`/pulls?head=${encodeURIComponent(`acme-dev:${branch}`)}&base=main&state=open`)
    expect(found.body.map((p: { number: number }) => p.number)).toEqual([number])
    expect((await api(`/pulls?head=${encodeURIComponent('acme-dev:other')}&base=main&state=open`)).body).toEqual([])

    const edited = await api(`/pulls/${number}`, { method: 'PATCH', body: { body: 'Second' } })
    expect(edited.status).toBe(200)
    expect(edited.body.body).toBe('Second')
    expect(gh.state.pull(REPO, number)!.body).toBe('Second')
    const reader = await token({ contents: 'read', metadata: 'read', pull_requests: 'read' })
    expect((await api(`/pulls/${number}`, { method: 'PATCH', body: { body: 'Third' }, as: reader })).status).toBe(403)
    expect((await api('/pulls/9999', { method: 'PATCH', body: { body: 'x' } })).status).toBe(404)

    // someone else moves main meanwhile: the merge still holds both
    const other = await commitOn(main, { 'NOTES.md': 'meanwhile\n' })
    expect((await api('/git/refs/heads/main', { method: 'PATCH', body: { sha: other } })).status).toBe(200)

    const merged = await fetch(`${gh.apiUrl}/_dev/pulls/${REPO}/${number}/merge`, { method: 'POST' })
    expect(merged.status).toBe(200)
    const p = gh.state.pull(REPO, number)!
    expect(p.merged).toBe(true)
    const newMain = gh.state.sha(REPO, 'main')!
    expect(p.mergeCommitSha).toBe(newMain)
    const mergeCommit = (await api(`/git/commits/${newMain}`)).body
    expect(mergeCommit.parents.map((x: { sha: string }) => x.sha)).toEqual([other, head])
    expect(fileAt('main', '.nexgile/specs/demo/requirements.md').stdout).toBe('# Requirements\n\nMerged through the export.\n')
    expect(fileAt('main', 'NOTES.md').stdout).toBe('meanwhile\n')
    expect((await api(`/pulls/${number}`)).body).toMatchObject({ merged: true, merge_commit_sha: newMain })
  })

  it('one commit for all, and each commit made again: the base holds the files, with the texts of the commits', async () => {
    const ask = async (branch: string, files: Array<Record<string, string>>, meanwhile: Record<string, string>): Promise<{ number: number; main: string }> => {
      let head = gh.state.sha(REPO, 'main')!
      for (const one of files) head = await commitOn(head, one)
      expect((await api('/git/refs', { method: 'POST', body: { ref: `refs/heads/${branch}`, sha: head } })).status).toBe(201)
      const { number } = (await api('/pulls', { method: 'POST', body: { title: `The changes of ${branch}`, head: branch, base: 'main' } })).body
      const main = await commitOn(gh.state.sha(REPO, 'main')!, meanwhile)
      expect((await api('/git/refs/heads/main', { method: 'PATCH', body: { sha: main } })).status).toBe(200)
      return { number, main }
    }
    const merge = async (number: number, method: string): Promise<number> => (await fetch(`${gh.apiUrl}/_dev/pulls/${REPO}/${number}/merge`, { method: 'POST', body: JSON.stringify({ method }) })).status
    const about = async (sha: string): Promise<[string[], string]> => {
      const { parents, message } = (await api(`/git/commits/${sha}`)).body
      return [parents.map((one: { sha: string }) => one.sha), message]
    }

    const squashed = await ask('two', [{ 'a.md': 'a\n' }, { 'b.md': 'b\n' }], { 'NOTES.md': 'once more\n' })
    const text = (await about(gh.state.headSha(gh.state.pull(REPO, squashed.number)!)!))[1]
    expect(await merge(squashed.number, 'squash')).toBe(200)
    const one = gh.state.sha(REPO, 'main')!
    expect(gh.state.pull(REPO, squashed.number)!.mergeCommitSha).toBe(one)
    const [parents, message] = await about(one)
    expect([parents, message.trim()]).toEqual([[squashed.main], `The changes of two (#${squashed.number})\n\n* ${text}\n\n* ${text}`])
    expect(['a.md', 'b.md', 'NOTES.md'].map((path) => fileAt('main', path).stdout)).toEqual(['a\n', 'b\n', 'once more\n'])

    const again = await ask('again', [{ 'a.md': 'a 2\n' }, { 'b.md': 'b 2\n' }], { 'NOTES.md': 'and again\n' })
    const head = gh.state.headSha(gh.state.pull(REPO, again.number)!)!
    expect(await merge(again.number, 'rebase')).toBe(200)
    const last = gh.state.sha(REPO, 'main')!
    const [[before]] = await about(last)
    expect([gh.state.pull(REPO, again.number)!.mergeCommitSha, last === head, (await about(before!))[0]]).toEqual([last, false, [again.main]])
    expect([fileAt(before!, 'a.md').stdout, fileAt(before!, 'b.md').stdout]).toEqual(['a 2\n', 'b\n'])
    expect(['a.md', 'b.md', 'NOTES.md'].map((path) => fileAt('main', path).stdout)).toEqual(['a 2\n', 'b 2\n', 'and again\n'])

    // the branch goes back to what it had, so the two merge; made again, the first commit conflicts
    const both = await ask('there-and-back', [{ 'a.md': 'a 3\n' }, { 'a.md': 'a 2\n', 'c.md': 'c\n' }], { 'a.md': 'a 4\n' })
    expect(await merge(both.number, 'rebase')).toBe(405)
    expect([gh.state.pull(REPO, both.number)!.state, gh.state.sha(REPO, 'main')]).toEqual(['open', both.main])
    expect(await merge(both.number, 'merge')).toBe(200)
    expect(['a.md', 'c.md'].map((path) => fileAt('main', path).stdout)).toEqual(['a 4\n', 'c\n'])
  })
})
