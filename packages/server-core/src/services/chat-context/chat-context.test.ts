/**
 * `#folder`, `#git diff`, `#url` and `#repository` resolvers (issue #56: KR-53, KR-54, KR-57, KR-59).
 * Real temp folders, a real git repository and a local HTTP server.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { folderBase, htmlToMarkdown, resolveChatContext, resolveFolderContext, resolveGitDiffContext, resolveRepositoryContext, resolveUrlContext } from './index'

// Each of these starts dozens of programs, and Windows needs long to start one
setDefaultTimeout(30_000)

let base: string
let repo: string
let plain: string
let server: Server
let origin: string

function gitIn(dir: string, ...args: string[]): void {
  execFileSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
}

beforeAll(async () => {
  // The real path, as git reports a repository's top folder: on Windows TEMP is often an 8.3 short
  // name (ADMINI~1), on macOS a link (/var -> /private/var)
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'chat-context-')))

  repo = join(base, 'demo-repo')
  mkdirSync(join(repo, 'src', 'lib'), { recursive: true })
  writeFileSync(join(repo, 'README.md'), '# Demo\n\nA demo repository.\n')
  writeFileSync(join(repo, 'package.json'), '{ "name": "demo", "version": "1.0.0" }\n')
  writeFileSync(join(repo, '.gitignore'), 'secret.txt\n')
  writeFileSync(join(repo, 'src', 'index.ts'), 'export const answer = 41\n')
  writeFileSync(join(repo, 'src', 'lib', 'util.ts'), 'export function add(a: number, b: number) { return a + b }\n')
  writeFileSync(join(repo, 'src', 'logo.bin'), Buffer.from([0, 1, 2, 3, 0, 5]))
  gitIn(repo, 'init', '-q', '-b', 'main')
  gitIn(repo, 'remote', 'add', 'origin', 'https://user:token123@github.com/acme/demo.git')
  gitIn(repo, 'add', '.')
  gitIn(repo, 'commit', '-q', '-m', 'Initial commit')
  // Uncommitted work: an edit, a staged new file, an untracked file and an ignored one.
  writeFileSync(join(repo, 'src', 'index.ts'), 'export const answer = 42\n')
  writeFileSync(join(repo, 'src', 'staged.ts'), 'export const staged = true\n')
  gitIn(repo, 'add', 'src/staged.ts')
  writeFileSync(join(repo, 'notes.md'), 'todo: ship it\n')
  writeFileSync(join(repo, 'secret.txt'), 'do not share\n')

  plain = join(base, 'plain folder')
  mkdirSync(join(plain, 'node_modules', 'dep'), { recursive: true })
  writeFileSync(join(plain, 'a.txt'), 'alpha\n')
  writeFileSync(join(plain, 'node_modules', 'dep', 'index.js'), 'module.exports = 1\n')

  server = createServer((req, res) => {
    if (req.url === '/page') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(`<!doctype html><html><head><title>Widget Guide</title><style>.x{}</style></head><body>
        <nav>Home | Docs</nav>
        <main><h1>Widget Guide</h1><p>Widgets need a <a href="https://example.com/frame">frame</a> &amp; a <code>spring</code>.</p>
        <ul><li>Step one</li><li>Step two</li></ul><pre>npm install widget\n</pre></main>
        <script>alert('x')</script></body></html>`)
    } else if (req.url === '/data.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"a":1}')
    } else if (req.url === '/image.png') {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(Buffer.from([1, 2, 3]))
    } else {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('nope')
    }
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server?.close()
  rmSync(base, { recursive: true, force: true })
})

describe('#folder', () => {
  it('lists the folder and includes text files, leaving out ignored and binary files', async () => {
    const item = await resolveFolderContext('src', repo)
    expect(item.label).toBe('src/ (4 files)')
    expect(item.attrs?.path).toBe(join(repo, 'src'))
    expect(item.body).toContain('lib/util.ts')
    expect(item.body).toContain('--- index.ts ---\nexport const answer = 42')
    expect(item.body).toContain('--- lib/util.ts ---')
    expect(item.body).toContain('logo.bin') // listed…
    expect(item.body).not.toContain('--- logo.bin') // …but not read
  })

  it('respects .gitignore inside a repository and skips dependency folders elsewhere', async () => {
    const inRepo = await resolveFolderContext(repo, undefined)
    expect(inRepo.body).toContain('notes.md')
    expect(inRepo.body).not.toContain('do not share')
    expect(inRepo.body).toContain('Files: 8 (ignored files left out)')
    const outside = await resolveFolderContext(`"${plain}"`.slice(1, -1), undefined)
    expect(outside.body).toContain('a.txt')
    expect(outside.body).not.toContain('node_modules')
  })

  it('keeps file contents within the budget', async () => {
    const item = await resolveFolderContext('.', repo, { maxContentChars: 30 })
    expect(item.body).toContain('more file(s) left out')
  })

  it('explains a missing argument or folder', async () => {
    await expect(resolveFolderContext(undefined, repo)).rejects.toThrow('Add a folder after #folder')
    await expect(resolveFolderContext('nope', repo)).rejects.toThrow('Folder not found')
  })
})

describe('#git diff', () => {
  it('adds staged and unstaged changes plus untracked files', async () => {
    const item = await resolveGitDiffContext('diff', join(repo, 'src'))
    expect(item.label).toBe('git diff (3 files)')
    expect(item.attrs?.language).toBe('diff')
    expect(item.body).toContain('Repository: ')
    expect(item.body).toContain('(branch main)')
    expect(item.body).toContain('-export const answer = 41')
    expect(item.body).toContain('+export const answer = 42')
    expect(item.body).toContain('src/staged.ts')
    expect(item.body).toContain('+++ notes.md\n+todo: ship it')
    expect(item.body).not.toContain('secret.txt')
  })

  it('#git staged shows only staged changes', async () => {
    const item = await resolveGitDiffContext('staged', repo)
    expect(item.label).toBe('git staged (1 file)')
    expect(item.body).toContain('src/staged.ts')
    expect(item.body).not.toContain('answer = 42')
  })

  it('explains when there is nothing to add', async () => {
    await expect(resolveGitDiffContext(undefined, plain)).rejects.toThrow('Not a git repository')
    await expect(resolveGitDiffContext(undefined, undefined)).rejects.toThrow('no working folder')
    await expect(resolveGitDiffContext('log', repo)).rejects.toThrow('Unknown #git option')
    const clean = join(base, 'clean')
    mkdirSync(clean)
    gitIn(clean, 'init', '-q')
    await expect(resolveGitDiffContext('diff', clean)).rejects.toThrow('No uncommitted changes')
  })
})

describe('#repository', () => {
  it('summarizes the repository with branch, remotes (credentials hidden), commits, files, README and manifests', async () => {
    const item = await resolveRepositoryContext(join(repo, 'src'))
    expect(item.label).toBe('demo-repo repository')
    expect(item.body).toContain(`Repository: ${repo}`)
    expect(item.body).toContain('Branch: main')
    expect(item.body).toContain('https://***@github.com/acme/demo.git')
    expect(item.body).not.toContain('token123')
    expect(item.body).toContain('Initial commit')
    expect(item.body).toContain('Uncommitted changes: 3 file(s)')
    expect(item.body).toContain('src/lib/util.ts')
    expect(item.body).toContain('--- README.md ---\n# Demo')
    expect(item.body).toContain('--- package.json ---')
    expect(item.body).not.toContain('secret.txt')
  })

  it('summarizes big trees by folder and works outside git', async () => {
    const big = await resolveRepositoryContext(repo, { maxTreeFiles: 2 })
    expect(big.body).toContain('src/ (4 files)')
    const outside = await resolveRepositoryContext(plain)
    expect(outside.body).toContain('(not a git repository)')
    expect(outside.body).toContain('a.txt')
  })
})

describe('#url', () => {
  it('fetches a page and converts it to readable text without scripts or navigation', async () => {
    const item = await resolveUrlContext(`${origin}/page`)
    expect(item.label).toBe('Widget Guide')
    expect(item.attrs).toEqual({ url: `${origin}/page`, title: 'Widget Guide' })
    expect(item.body).toContain(`Source: ${origin}/page`)
    expect(item.body).toContain('Widgets need a [frame](https://example.com/frame) & a `spring`.')
    expect(item.body).toContain('- Step one')
    expect(item.body).toContain('```\nnpm install widget\n```')
    expect(item.body).not.toContain('alert(')
    expect(item.body).not.toContain('Home | Docs')
  })

  it('pretty-prints JSON and refuses non-text and failed responses', async () => {
    expect((await resolveUrlContext(`${origin}/data.json`)).body).toContain('"a": 1')
    await expect(resolveUrlContext(`${origin}/image.png`)).rejects.toThrow('not a web page (image/png)')
    await expect(resolveUrlContext(`${origin}/missing`)).rejects.toThrow('answered 404')
    await expect(resolveUrlContext('ftp://example.com')).rejects.toThrow('Only http and https')
    await expect(resolveUrlContext(undefined)).rejects.toThrow('Add a link after #url')
  })

  it('converts headings, emphasis and tables', () => {
    const { title, markdown } = htmlToMarkdown('<h2>Usage</h2><p><strong>Bold</strong> and <em>it</em></p><table><tr><td>a</td><td>b</td></tr></table>')
    expect(title).toBe(undefined)
    expect(markdown).toContain('## Usage')
    expect(markdown).toContain('**Bold** and *it*')
    expect(markdown).toContain('| a | b |')
  })
})

describe('resolveChatContext', () => {
  it('routes to the provider and returns failures as results, not exceptions', async () => {
    const ok = await resolveChatContext({ provider: 'repository' }, { workingDirectory: repo })
    expect(ok.ok).toBe(true)
    const failed = await resolveChatContext({ provider: 'url' }, { workingDirectory: repo })
    expect(failed).toEqual({ ok: false, error: 'Add a link after #url, for example #url https://example.com/docs' })
    const unknown = await resolveChatContext({ provider: 'nope' as never }, {})
    expect(unknown.ok).toBe(false)
  })
})

describe('multi-root sessions (E2-10)', () => {
  let second: string
  beforeAll(() => {
    second = join(base, 'second-repo')
    mkdirSync(join(second, 'lib'), { recursive: true })
    writeFileSync(join(second, 'lib', 'b.ts'), 'export const b = 1\n')
    gitIn(second, 'init', '-q', '-b', 'main')
    gitIn(second, 'add', '.')
    gitIn(second, 'commit', '-q', '-m', 'Second')
    writeFileSync(join(second, 'lib', 'b.ts'), 'export const b = 2\n')
  })

  it('#folder finds a folder in any session folder, or by the folder\'s name', async () => {
    const env = { workingDirectory: plain, additionalDirectories: [repo, second] }
    const lib = await resolveChatContext({ provider: 'folder', argument: 'src/lib' }, env)
    expect(lib.ok && lib.item.attrs?.path).toBe(join(repo, 'src', 'lib'))
    const named = await resolveChatContext({ provider: 'folder', argument: 'second-repo/lib' }, env)
    expect(named.ok && named.item.attrs?.path).toBe(join(second, 'lib'))
    // The working directory still comes first
    expect(await folderBase('.', env)).toBe(plain)
  })

  it('in a folder that only holds repositories, as a cloud workspace\'s does, both take the repositories below it', async () => {
    const workspace = join(base, 'workspace')
    for (const [name, value] of [['timetable', 5], ['tickets', 7]] as const) {
      const dir = join(workspace, 'acme', 'platform', name)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'a.ts'), 'export const a = 1\n')
      gitIn(dir, 'init', '-q', '-b', 'main')
      gitIn(dir, 'add', '.')
      gitIn(dir, 'commit', '-q', '-m', 'First')
      writeFileSync(join(dir, 'a.ts'), `export const a = ${value}\n`)
    }
    const env = { workingDirectory: workspace }
    const diff = await resolveChatContext({ provider: 'git', argument: 'diff' }, env)
    if (!diff.ok) throw new Error(diff.error)
    expect(diff.item.label).toBe('git diff (2 repositories)')
    expect(diff.item.body).toContain('a = 5')
    expect(diff.item.body).toContain('a = 7')
    const overview = await resolveChatContext({ provider: 'repository' }, env)
    expect(overview.ok && overview.item.body).toContain(`Repository: ${join(workspace, 'acme', 'platform', 'tickets')} `.trimEnd())

    // Changes in one of them only: that one, as in a chat of its own
    gitIn(join(workspace, 'acme', 'platform', 'tickets'), 'checkout', '-q', '--', 'a.ts')
    const one = await resolveChatContext({ provider: 'git', argument: 'diff' }, env)
    expect(one.ok && one.item.label).toBe('git diff (1 file)')
    gitIn(join(workspace, 'acme', 'platform', 'timetable'), 'checkout', '-q', '--', 'a.ts')
    expect(await resolveChatContext({ provider: 'git', argument: 'diff' }, env)).toEqual({ ok: false, error: 'No uncommitted changes' })

    // A folder without any keeps its own words
    const none = await resolveChatContext({ provider: 'git', argument: 'diff' }, { workingDirectory: plain })
    expect(none).toEqual({ ok: false, error: `Not a git repository: ${plain}` })
  })

  it('#git diff and #repository cover every repository of the session', async () => {
    const env = { workingDirectory: repo, additionalDirectories: [plain, second] }
    const diff = await resolveChatContext({ provider: 'git', argument: 'diff' }, env)
    if (!diff.ok) throw new Error(diff.error)
    expect(diff.item.label).toBe('git diff (2 repositories)')
    expect(diff.item.body).toContain('answer = 42')
    expect(diff.item.body).toContain('b = 2')
    expect(diff.item.attrs?.repositories).toContain(second)

    const overview = await resolveChatContext({ provider: 'repository' }, env)
    if (!overview.ok) throw new Error(overview.error)
    // The plain folder has no repository, but it is still a folder the session works in
    expect(overview.item.label).toBe('3 folders')
    expect(overview.item.body).toContain(`Repository: ${second}`)

    // One folder: unchanged
    const single = await resolveChatContext({ provider: 'git', argument: 'diff' }, { workingDirectory: second })
    expect(single.ok && single.item.label).toBe('git diff (1 file)')
  })
})
