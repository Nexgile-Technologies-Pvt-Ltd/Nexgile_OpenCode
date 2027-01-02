/**
 * RPO-11: a file kept in Git LFS is fetched when the agent asks: into a checkout, a thread's worktree and a submodule, with
 * the connection's token for the storage and without it for the content; what is refused; and Git, which goes on seeing the
 * pointer. The storage is a server of the test in front of real Git repositories.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { RunnerRepository } from '@nexgile/platform-client/internal'
import { putPointersBack } from '@nexgile/server-core/services/coding-repos/large-files'
import { setGitIsBoxed } from '@nexgile/shared/git/own-programs'
import { LARGE_FILE_MAX_BYTES } from '@nexgile/shared/large-files'
import { setLogWriters } from '../../log.ts'
import { Checkouts } from '../checkouts.ts'
import { readGitHubHost } from '../host.ts'
import { batchUrl, downloadOf, LargeFiles, type LargeFilesOptions } from '../large-files.ts'
import { moduleName, MODULES_FOLDER } from '../submodules.ts'

const HOST = 'http://127.0.0.1:4110'
// without the settings of the computer: GitHub’s Mac has Git LFS in them, which would fetch the made-up files itself
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@acme.test', ...args], { env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const pointer = (oid: string, size: number) => `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${size}\n`

const CSV = `id,amount\n${'1,2.50\n'.repeat(400)}`
let dir: string
let checkout: string
let checkouts: Checkouts
let restore: () => void
const lines: string[] = []

/** The storage: what it holds by its SHA-256, how it answers, and what it was asked. */
let content: Map<string, string>
let asked: Array<{ url: string; authorization: string | null; signed: string | null; body: string }>
let batch: ((oid: string) => Response) | null
let served: ((request: Request) => Response) | null
let server: ReturnType<typeof Bun.serve>

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      asked.push({ url: url.pathname, authorization: request.headers.get('authorization'), signed: request.headers.get('x-signed'), body: await request.text() })
      if (url.pathname.endsWith('/objects/batch')) {
        const oid = (JSON.parse(asked.at(-1)!.body) as { objects: Array<{ oid: string }> }).objects[0]!.oid
        if (batch) return batch(oid)
        return Response.json({ transfer: 'basic', objects: [{ oid, actions: { download: { href: `${HOST}/storage/${oid}`, header: { 'X-Signed': 'yes', Host: 'elsewhere.test' } } } }] })
      }
      if (served) return served(request)
      const body = content.get(url.pathname.split('/').at(-1)!)
      return body === undefined ? new Response('gone', { status: 404 }) : new Response(body)
    },
  })
})
afterAll(() => server.stop(true))

/** The runner's requests to the clone host arrive at the server above. */
const fetchImpl = ((input: URL, init?: RequestInit) => fetch(input.href.replace(HOST, `http://127.0.0.1:${server.port}`), init)) as unknown as typeof fetch

beforeEach(() => {
  // as the runner says at its start: the test's own Git settings are ones that a folder brings along
  setGitIsBoxed(true)
  lines.length = 0
  asked = []
  content = new Map([[sha(CSV), CSV]])
  batch = null
  served = null
  restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'large-files-')))
  const root = join(dir, 'workspace')
  checkout = join(root, 'acme-dev/shop')
  mkdirSync(join(checkout, 'data'), { recursive: true })
  git(checkout, 'init', '-q', '-b', 'main')
  git(checkout, 'config', 'core.autocrlf', 'false')
  const files: Record<string, string> = {
    '.gitattributes': '*.csv filter=lfs diff=lfs merge=lfs -text\n',
    'data/orders ü.csv': pointer(sha(CSV), CSV.length),
    'data/gone.csv': pointer('b'.repeat(64), 10),
    'data/huge.pdf': pointer('c'.repeat(64), LARGE_FILE_MAX_BYTES + 1),
    'data/film.mp4': pointer('d'.repeat(64), 10),
    'app.ts': 'export {}\n',
  }
  for (const [path, text] of Object.entries(files)) writeFileSync(join(checkout, path), text)
  git(checkout, 'add', '-A')
  git(checkout, 'commit', '-q', '-m', 'files')
  const access = { token: 'token-of-the-connection', expiresAt: Date.now() + 1e6, repositories: [], installations: [], botLogin: 'b', commitIdentity: { name: 'b', email: 'b@x' } }
  checkouts = new Checkouts({
    workspaceRoot: root,
    runnerId: 'runner-1',
    host: readGitHubHost(n => ({ GITHUB_API_URL: HOST, GITHUB_WEB_URL: HOST } as Record<string, string>)[n], 'test', []).github,
    broker: { get: async () => access, current: () => access },
    stateFile: join(dir, 'state.json'),
    helpersDir: '/nowhere',
    allowHttp: true,
  })
  checkouts.setRepositories([repo('shop'), repo('core')], '1')
})
afterEach(() => {
  setGitIsBoxed(false)
  restore()
  rmSync(dir, { recursive: true, force: true })
})

const repo = (name: string): RunnerRepository => ({ id: `r-${name}`, fullName: `acme-dev/${name}`, cloneUrl: `${HOST}/acme-dev/${name}.git`, defaultBranch: 'main', mountPath: join(dir, 'workspace', 'acme-dev', name) })
const make = (over: Partial<LargeFilesOptions> = {}) =>
  new LargeFiles({ offered: () => true, repositoryAt: f => checkouts.repositoryAt(f), credentials: r => checkouts.credentialsOf(r), fetchImpl, env: () => ({}), free: () => null, ...over })
const ORDERS = 'data/orders ü.csv'

// A disk that becomes full in the middle, as a limit for the size of a file does it: the first 4 KB are taken, the rest is refused
test.skipIf(process.platform === 'win32')('a file is not taken as whole when the disk did not take its last bytes', async () => {
  const to = join(dir, 'half')
  const program = `
    const { keep } = await import(${JSON.stringify(join(import.meta.dir, '../large-files.ts'))})
    const text = 'x'.repeat(12_000)
    const pointer = { oid: new Bun.CryptoHasher('sha256').update(text).digest('hex'), size: text.length }
    await keep(new Response(text).body, pointer, process.env.TO).then(() => console.log('whole'), (error) => console.log('refused', error.code ?? error.reason))`
  const run = async (limit: string) => {
    rmSync(to, { force: true })
    const child = Bun.spawn(['bash', '-c', `trap '' XFSZ; ${limit} exec "$0" -e "$1"`, process.execPath, program], { env: { ...process.env, TO: to }, stdout: 'pipe', stderr: 'inherit' })
    return (await new Response(child.stdout).text()).trim()
  }
  expect(await run('')).toBe('whole')
  expect(await run('ulimit -f 4;')).toBe('refused EFBIG')
})

describe('fetch_large_file on the runner', () => {
  test('puts the content in the place of the pointer, and Git goes on seeing the pointer', async () => {
    expect(await make().fetch({ folder: checkout, path: ORDERS })).toEqual({ ok: true, path: join(checkout, ORDERS), bytes: CSV.length })
    expect(readFileSync(join(checkout, ORDERS), 'utf8')).toBe(CSV)
    // The token goes to the repository's own storage, and not to where the content is
    expect(asked.map(a => [a.url, a.authorization, a.signed])).toEqual([
      ['/acme-dev/shop.git/info/lfs/objects/batch', `Basic ${Buffer.from('x-access-token:token-of-the-connection').toString('base64')}`, null],
      [`/storage/${sha(CSV)}`, null, 'yes'],
    ])
    expect(git(checkout, 'status', '--porcelain')).toBe('')
    git(checkout, 'commit', '-q', '--allow-empty', '-a', '-m', 'all')
    expect(git(checkout, 'show', `HEAD:${ORDERS}`)).toBe(pointer(sha(CSV), CSV.length).trim())
    expect(readdirSync(join(checkout, '.git')).filter(n => n.endsWith('.partial'))).toEqual([])
    const line = lines.find(l => l.includes('github.large_file'))!
    expect(JSON.parse(line.slice(line.indexOf('{')))).toMatchObject({ repository: 'acme-dev/shop', result: 'ok' })
    expect(lines.join('\n')).not.toMatch(/orders|storage|token-of/)

    // A second time it is no pointer any more
    expect(await make().fetch({ folder: checkout, path: ORDERS })).toEqual({ ok: false, reason: 'not_a_pointer' })
    // Before the app moves the checkout on, the pointer comes back
    await putPointersBack(checkout)
    expect(readFileSync(join(checkout, ORDERS), 'utf8')).toBe(pointer(sha(CSV), CSV.length))
    expect(git(checkout, 'status', '--porcelain')).toBe('')
  })

  test('the pointer comes back on a machine whose Git LFS cannot fetch', async () => {
    for (const [key, value] of [['process', ''], ['smudge', 'false'], ['required', 'true']] as const) git(checkout, 'config', `filter.lfs.${key}`, value)
    expect(await make().fetch({ folder: checkout, path: ORDERS })).toMatchObject({ ok: true })
    await putPointersBack(checkout)
    expect(readFileSync(join(checkout, ORDERS), 'utf8')).toBe(pointer(sha(CSV), CSV.length))
  })

  test('a fetched file that someone changed is a change again, and stays', async () => {
    await make().fetch({ folder: checkout, path: ORDERS })
    writeFileSync(join(checkout, ORDERS), 'mine\n')
    await putPointersBack(checkout)
    expect(readFileSync(join(checkout, ORDERS), 'utf8')).toBe('mine\n')
    expect(git(checkout, '-c', 'core.quotePath=false', 'status', '--porcelain')).toBe(`M "${ORDERS}"`)
  })

  test("in a thread's worktree, and in a submodule from the submodule's own repository", async () => {
    const worktree = join(dir, 'threads', 't1')
    git(checkout, 'worktree', 'add', '-q', '-b', 't1', worktree)
    expect(await make().fetch({ folder: worktree, path: ORDERS })).toMatchObject({ ok: true })
    // Only there: the checkout still has its pointer
    expect(readFileSync(join(checkout, ORDERS), 'utf8')).toContain('git-lfs')
    expect(git(worktree, 'status', '--porcelain')).toBe('')

    const module = join(checkout, '.git', MODULES_FOLDER, moduleName(repo('core')))
    mkdirSync(dirname(module))
    git(dir, 'clone', '-q', '--bare', checkout, module)
    git(module, 'worktree', 'add', '-q', '--detach', join(checkout, 'libs/core'), 'main')
    asked = []
    expect(await make().fetch({ folder: dir, path: join(checkout, 'libs/core', ORDERS) })).toMatchObject({ ok: true })
    expect(asked[0]!.url).toBe('/acme-dev/core.git/info/lfs/objects/batch')
  })

  test('refuses what is no file of a connected repository, no pointer, too large or neither source nor document, without asking anyone', async () => {
    const other = join(dir, 'other')
    mkdirSync(other)
    git(other, 'init', '-q')
    writeFileSync(join(other, 'a.csv'), pointer(sha(CSV), CSV.length))
    symlinkSync(join(other, 'a.csv'), join(checkout, 'link.csv'))
    symlinkSync(other, join(checkout, 'linked'))
    writeFileSync(join(checkout, '.git', 'a.csv'), pointer(sha(CSV), CSV.length))
    const files = make()
    const reason = async (path: string) => {
      const answer = await files.fetch({ folder: checkout, path })
      return answer.ok ? 'ok' : answer.reason
    }
    expect(await reason('app.ts')).toBe('not_a_pointer')
    expect(await reason('nothing.csv')).toBe('not_found')
    expect(await reason('data')).toBe('not_found')
    expect(await reason('link.csv')).toBe('not_found')
    expect(await reason('linked/a.csv')).toBe('not_in_repository')
    expect(await reason('../../../other/a.csv')).toBe('not_in_repository')
    expect(await reason('.git/a.csv')).toBe('not_in_repository')
    expect(await reason('data/film.mp4')).toBe('type')
    expect(await files.fetch({ folder: checkout, path: 'data/huge.pdf' })).toEqual({ ok: false, reason: 'too_large', bytes: LARGE_FILE_MAX_BYTES + 1 })
    const orders = { folder: checkout, path: ORDERS }
    expect(await make({ offered: () => false }).fetch(orders)).toEqual({ ok: false, reason: 'off' })
    expect(await make({ free: () => 1024 ** 3 }).fetch(orders)).toEqual({ ok: false, reason: 'no_space' })
    expect(await make({ credentials: async () => null }).fetch(orders)).toEqual({ ok: false, reason: 'no_access' })
    expect(asked).toEqual([])
    // Git does not know this one: it is not fetched into the place of someone's own file
    writeFileSync(join(checkout, 'data/new.csv'), pointer(sha(CSV), CSV.length))
    expect(await reason('data/new.csv')).toBe('not_in_repository')
    expect(readFileSync(join(checkout, 'data/new.csv'), 'utf8')).toContain('git-lfs')
  })

  test('says why the host gave nothing, and keeps the pointer', async () => {
    const orders = { folder: checkout, path: ORDERS }
    const with_ = async (b: typeof batch, s: typeof served = null) => {
      batch = b
      served = s
      const answer = await make().fetch(orders)
      expect(readFileSync(join(checkout, ORDERS), 'utf8')).toBe(pointer(sha(CSV), CSV.length))
      return answer.ok ? 'ok' : answer.reason
    }
    const to = (href: string) => (oid: string) => Response.json({ objects: [{ oid, actions: { download: { href } } }] })
    expect(await with_(() => new Response('', { status: 401 }))).toBe('no_access')
    expect(await with_(() => new Response('', { status: 404 }))).toBe('missing')
    expect(await with_(() => new Response('', { status: 500 }))).toBe('failed')
    expect(await with_(() => new Response('<html>'))).toBe('failed')
    expect(await with_(oid => Response.json({ objects: [{ oid, error: { code: 404, message: 'x' } }] }))).toBe('missing')
    expect(await with_(oid => Response.json({ objects: [{ oid }] }))).toBe('missing')
    expect(await with_(null, () => new Response('', { status: 403 }))).toBe('no_access')
    expect(await with_(null, () => new Response(CSV.replace('2.50', '9.99')))).toBe('wrong_content')
    expect(await with_(null, () => new Response(`${CSV}more`))).toBe('wrong_content')
    expect(await with_(null, () => new Response(CSV.slice(1)))).toBe('wrong_content')
    // Content on another server only over HTTPS and on a public address
    for (const href of ['http://storage.example.test/x', 'https://127.0.0.1/x', 'https://169.254.169.254/latest', 'https://localhost/x', 'file:///etc/passwd']) {
      asked = []
      expect(await with_(to(href))).toBe('blocked_host')
      expect(asked).toHaveLength(1)
    }
    expect(await with_(null, () => new Response('', { status: 302, headers: { location: 'https://10.0.0.1/x' } }))).toBe('blocked_host')
    expect(await with_(null, () => new Response('', { status: 302, headers: { location: `${HOST}/again` } }))).toBe('failed')
  })
})

describe('the storage of a clone address', () => {
  test('is found as Git LFS finds it, and an answer is read for the one file', () => {
    expect(batchUrl('https://github.com/acme/shop.git')).toBe('https://github.com/acme/shop.git/info/lfs/objects/batch')
    expect(batchUrl('https://dev.azure.com/acme/p/_git/shop/')).toBe('https://dev.azure.com/acme/p/_git/shop.git/info/lfs/objects/batch')
    const p = { oid: 'a'.repeat(64), size: 1 }
    expect(downloadOf({ objects: [null, { oid: 'x' }, { oid: p.oid, actions: { download: { href: 'https://s.example.test/a', header: { A: 'b', 'Bad Name': 'c', Host: 'd', N: 1 } } } }] }, p)).toEqual({ url: new URL('https://s.example.test/a'), headers: { A: 'b' } })
    for (const bad of [null, {}, { objects: {} }, { objects: [{ oid: 'other' }] }]) expect(() => downloadOf(bad, p)).toThrow('failed')
  })
})
