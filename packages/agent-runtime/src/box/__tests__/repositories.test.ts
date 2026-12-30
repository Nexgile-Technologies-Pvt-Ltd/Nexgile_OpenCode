/** The door for repositories (TOL-5): what comes in, what never does, and Git for the Runtime itself. With the program of the box and the Git of this machine. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { BenchCall, BenchNet, BenchSaid, RepositorySource } from '../../contracts/index.ts'
import type { SourceFetch } from '../packages.ts'
import { RepositoryDoor } from '../repositories.ts'
import { git, gitServer, hasGitServer } from '../testing/git-server.ts'
import { hasOwnBenches, ownBenches, type OwnBenches } from '../testing/own-benches.ts'

const SITE = 'https://git.example.com'
const KEY = 'Basic MARKER-of-the-key'
const MB = 1024 * 1024
const SHOP: RepositorySource = { path: 'code/acme/shop', address: `${SITE}/acme/shop.git`, headers: { authorization: KEY } }
const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString('utf8')

let root = ''
let first = ''
let last = ''
beforeAll(() => {
  if (!hasGitServer) return
  root = mkdtempSync(join(tmpdir(), 'git-server-'))
  const work = join(root, 'work')
  mkdirSync(work)
  git(work, 'init', '-q', '-b', 'main')
  writeFileSync(join(work, 'price.js'), 'export const vat = 0.17\n')
  git(work, 'add', '-A')
  git(work, 'commit', '-q', '-m', 'Begin')
  first = git(work, 'rev-parse', 'HEAD')
  writeFileSync(join(work, 'price.js'), 'export const vat = 0.19\n')
  git(work, 'commit', '-q', '-a', '-m', 'The new rate')
  last = git(work, 'rev-parse', 'HEAD')
  mkdirSync(join(root, 'acme'))
  for (const name of ['shop', 'secret']) git(root, 'clone', '-q', '--bare', work, `acme/${name}.git`)
})
afterAll(() => {
  if (root !== '') rmSync(root, { recursive: true, force: true })
})

const open: OwnBenches[] = []
afterEach(async () => void (await Promise.all(open.splice(0).map((one) => one.stop()))))

async function bench({ fetch, repositories = [SHOP], ...more }: Partial<BenchCall> & { fetch?: SourceFetch } = {}) {
  const asked: Array<{ url: string; headers: Record<string, string> }> = []
  const all = ownBenches({ fetch: fetch ?? gitServer(root, SITE, (one) => void asked.push(one)) })
  open.push(all)
  const { keeper } = all
  const call: BenchCall = {
    id: 'one', image: 'general', sites: [], never: [], packages: [], repositories, author: { name: 'Repairer', email: 'agents@acme.example', committer: 'Run r-1' },
    limits: { memory: 1000 * MB, disk: 200 * MB, processes: 200, processors: 1 }, keepSeconds: 60, ...more,
  }
  expect(await keeper.open(call)).toMatchObject({ kind: 'open', isNew: true })
  let count = 0
  const sh = async (command: string) => {
    const id = `r${++count}`
    await keeper.ask('one', id, { do: 'run', id, seconds: 60 }, Buffer.from(command))
    for (;;) {
      const said = (await keeper.ask('one', `${id}-${++count}`, { do: 'look', id, wait: 5_000, after: 1e12 })) as BenchSaid
      if (!said.head.running) return { code: said.head.code as number, text: text(said.body) }
    }
  }
  const own = async (args: string[], { body, id = `g${++count}`, most = MB, folder = 'shop' }: { body?: string; id?: string; most?: number; folder?: string } = {}) =>
    (await keeper.ask('one', `k${++count}`, { do: 'git', id, args, folder, seconds: 30, most }, body === undefined ? undefined : Buffer.from(body))) as BenchSaid
  return { keeper, call, sh, own, asked, folder: all.folder, net: async () => (await keeper.net('one', 0)).map(({ number: _, ...one }) => one) as Array<BenchNet extends infer One ? (One extends unknown ? Omit<One, 'number'> : never) : never> }
}

describe.if(hasOwnBenches && hasGitServer)('a repository on a workbench', () => {
  test.each(['0', '1', '2'])('Git clones it by the address of its server, with the form %s of the protocol, and the key stays outside', async (version) => {
    const { sh, net, asked } = await bench()
    const cloned = await sh(`git -c protocol.version=${version} clone -q --depth 1 --single-branch ${SHOP.address} shop && cd shop && cat price.js && git rev-parse HEAD && git remote -v`)
    expect(cloned).toEqual({ code: 0, text: `export const vat = 0.19\n${last}\norigin\t${SHOP.address} (fetch)\norigin\t${SHOP.address} (push)\n`.replaceAll(`${SHOP.address} (`, 'http://git.box/code/acme/shop.git (') })
    expect(asked.length).toBeGreaterThan(1)
    expect(asked.every(({ url, headers }) => url.startsWith(`${SITE}/acme/shop.git/`) && headers.authorization === KEY)).toBe(true)
    // the first two forms ask twice for a shallow copy
    const fetched = await net()
    expect(new Set(fetched.map((one) => JSON.stringify({ ...one, bytes: 0 })))).toEqual(new Set([JSON.stringify({ kind: 'fetched', repository: 'code/acme/shop', commits: [{ branch: 'main', commit: last }], bytes: 0 })]))
    // nowhere: not in what the programs get, not in the folder, and not in a program that is at work
    expect((await sh('env; git config --list --show-origin; grep -r MARKER . /proc/*/cmdline /proc/*/environ 2>/dev/null; cat .git/config')).text).not.toContain('MARKER')
  })

  test('commits are made with the name of the agent and the number of its run', async () => {
    const { sh } = await bench()
    const done = await sh(`git clone -q ${SHOP.address} shop && cd shop && git switch -q -c agent/vat && echo '// by law' >> price.js && git commit -q -a -m 'Say why' && git log -1 --format='%an <%ae> %cn <%ce>'`)
    expect(done).toEqual({ code: 0, text: 'Repairer <agents@acme.example> Run r-1 <agents@acme.example>\n' })
  })

  test('nothing is pushed from the shell, and no other repository is given', async () => {
    const { sh, net, asked } = await bench()
    await sh(`git clone -q ${SHOP.address} shop && cd shop && git switch -q -c agent/vat && echo x > x && git add x && git commit -q -m x`)
    asked.length = 0
    for (const push of ['git push origin agent/vat', 'git push --force origin HEAD:main', 'git push origin --delete main', 'git push --tags origin']) expect((await sh(push)).text).toContain('remote: Nothing is pushed from the shell. Commit your work, and use the tool "open_pull_request" or "push"')
    const others = ['http://git.box/code/acme/secret.git', 'http://git.box/code/acme/shop.git/../secret.git', 'http://git.box/code/acme/shop.git/..%2fsecret.git', 'http://git.box/other/acme/shop.git', 'http://git.box/code/acme/shopping.git', `${SITE}/acme/secret.git`]
    for (const [nth, address] of others.entries()) {
      const { code, text } = await sh(`cd /; git clone ${address} "$HOME/other-${nth}" 2>&1`)
      expect([address, code]).toEqual([address, 128])
      expect(text).toMatch(/does not belong to this workbench|cannot be read|403/)
    }
    // the server has heard of none of them
    expect(asked).toEqual([])
    expect((await net()).filter(({ kind }) => kind === 'repository_refused').slice(0, 1)).toEqual([{ kind: 'repository_refused', repository: 'code/acme/shop', why: 'A push from the shell.' }])
  }, 20_000)

  test('what was fetched later is known too, and one that an administrator takes away is gone', async () => {
    const { sh, net, keeper, call } = await bench()
    await sh(`git clone -q --depth 1 ${SHOP.address} shop`)
    // somebody goes on with the main branch meanwhile
    const work = join(root, 'work')
    git(work, 'commit', '-q', '--allow-empty', '-m', 'Meanwhile')
    git(work, 'push', '-q', join(root, 'acme/shop.git'), 'main')
    const now = git(work, 'rev-parse', 'HEAD')
    try {
      expect((await sh('cd shop && git fetch -q origin main && git rev-parse FETCH_HEAD')).text.trim()).toBe(now)
      // an older one that is the last of no branch comes in, and does not count as one that the server vouches for
      expect(await sh(`git fetch -q origin ${first} && git rev-parse FETCH_HEAD`)).toMatchObject({ text: expect.stringMatching(new RegExp(`${first}|not our ref`)) })
      expect((await net()).flatMap((one) => (one.kind === 'fetched' ? one.commits : []))).toEqual([{ branch: 'main', commit: last }, { branch: 'main', commit: now }])
      await keeper.open({ ...call, repositories: [] })
      expect((await sh('git fetch origin 2>&1')).text).toContain('The repository "code/acme/shop" does not belong to this workbench.')
    } finally {
      git(join(root, 'acme/shop.git'), 'update-ref', 'refs/heads/main', last)
      git(work, 'reset', '-q', '--hard', last)
    }
  })

  test('the Runtime uses Git itself: bytes as they are, a body, each thing once, and no program of the repository', async () => {
    const { sh, own, keeper } = await bench()
    await sh(`git clone -q ${SHOP.address} shop && cd shop && git switch -q -c agent/vat && head -c 300000 /dev/urandom > picture.bin && git add -A && git commit -q -m 'A picture' && mkdir -p hooks && printf '#!/bin/sh\\ntouch /tmp/HOOK-$$; exit 1\\n' > hooks/pre-commit && chmod +x hooks/pre-commit && git config core.hooksPath hooks && git add -A`)
    const fresh = await own(['rev-list', '--topo-order', `^${last}`, 'HEAD'])
    expect(fresh).toMatchObject({ is: 'done', head: { code: 0, errors: '' } })
    const [commit] = text(fresh.body).trim().split('\n')
    const batch = await own(['cat-file', '--batch'], { body: `${commit}\nHEAD:picture.bin\n${'0'.repeat(40)}\n` })
    expect(batch.body.byteLength).toBeGreaterThan(300_000)
    expect(batch.head.total).toBe(batch.body.byteLength)
    expect(text(batch.body.subarray(0, 60))).toStartWith(`${commit} commit `)
    expect(text(batch.body.subarray(-60))).toEndWith(`${'0'.repeat(40)} missing\n`)
    // the hook would have refused it
    const made = ['commit', '-q', '-m', 'Hooks']
    expect(await own(made, { id: 'once' })).toMatchObject({ head: { code: 0 } })
    expect(await own(made, { id: 'once' })).toMatchObject({ head: { code: 0 } })
    expect(text((await own(['rev-list', '--count', `^${last}`, 'HEAD'])).body)).toBe('2\n')
    // more than was wanted is said and not given
    const cut = await own(['cat-file', 'blob', 'HEAD:picture.bin'], { most: 1_000 })
    expect([cut.body.byteLength, cut.head.total]).toEqual([1_000, 300_000])
    expect(await own(['rev-parse', '--verify', 'nothing'])).toMatchObject({ is: 'done', head: { code: 128, errors: expect.stringContaining('fatal') } })
    expect(await own(['status'], { folder: 'nowhere' })).toMatchObject({ is: 'no', why: 'There is no folder nowhere.' })
    // it is none of the commands of the agent
    const state = (await keeper.ask('one', 'state', { do: 'state' })) as BenchSaid
    expect(state.head.jobs).toEqual([])
  })
})

describe('what the door says', () => {
  /** One question over one line, in as many pieces as wanted. */
  const asked = async (question: string | Uint8Array, fetch: SourceFetch, { sources = [SHOP], pieces = 1 }: { sources?: RepositorySource[]; pieces?: number } = {}) => {
    const told: unknown[] = []
    const door = new RepositoryDoor({ sources, fetch, tell: (one) => void told.push(one) })
    const said: Uint8Array[] = []
    await new Promise<void>((done) => {
      const line = door.line(async (bytes) => void said.push(bytes), done)
      const bytes = Buffer.from(question as string)
      for (let nth = 0; nth < pieces; nth++) line.take(bytes.subarray(Math.floor((nth * bytes.length) / pieces), Math.floor(((nth + 1) * bytes.length) / pieces)))
    })
    const [head = '', body = ''] = Buffer.concat(said).toString('utf8').split(/\r\n\r\n(.*)/s)
    return { status: Number(head.split(' ')[1]), head, body, told, door }
  }
  const get = (path: string) => `GET ${path} HTTP/1.1\r\nHost: git.box\r\n\r\n`
  const post = (path: string, body: string | Uint8Array, headers = '') => Buffer.concat([Buffer.from(`POST ${path} HTTP/1.1\r\nHost: git.box\r\n${headers}Content-Length: ${Buffer.from(body as string).length}\r\n\r\n`), Buffer.from(body as string)])
  const never: SourceFetch = () => Promise.reject(new Error('nobody asks'))
  const REFS = '/code/acme/shop.git/info/refs?service=git-upload-pack'

  test('a server that says no, has gone elsewhere or does not answer has a sentence', async () => {
    const answers: Array<[Response | Error, number, string]> = [
      [new Response('KEY-MARKER', { status: 401 }), 502, 'The server does not take the access of the connection. A person has to look at the connection.\n'],
      [new Response(null, { status: 404 }), 404, 'The server has no such repository, or the account of the connection may not see it.\n'],
      [new Response(null, { status: 301, headers: { location: `${SITE}/other/shop.git` } }), 502, 'The server says that this repository has another name now. A person has to write that name into the settings of the connection.\n'],
      [new Response(null, { status: 500 }), 502, 'The server answers with 500.\n'],
      [new Response('<html>Sign in</html>'), 502, 'The server does not answer as a Git server does: This is not what a Git server says.\n'],
      [new Error('MARKER'), 502, 'The server does not answer.\n'],
    ]
    for (const [answer, status, words] of answers) expect(await asked(get(REFS), async () => (answer instanceof Error ? Promise.reject(answer) : answer))).toMatchObject({ status, body: words })
    expect((await asked('GET /\r\n\r\n', never)).status).toBe(400)
    expect(await asked(get('/code/acme/shop.git/objects/info/packs'), never)).toMatchObject({ status: 404 })
    expect(await asked(get('/code/acme/shop.git/HEAD'), never)).toMatchObject({ status: 404 })
  })

  test('a question comes in pieces, with its length or without, packed or not, and one that is too long is none', async () => {
    const wants = `0032want ${'a'.repeat(40)}\n00000009done\n`
    const heard: string[] = []
    const fetch: SourceFetch = async (_, { headers, body }) => {
      heard.push(`${headers['content-encoding'] ?? 'plain'} ${text(headers['content-encoding'] ? Bun.gunzipSync(new Uint8Array(body!)) : body!)}`)
      return new Response('PACK')
    }
    const at = '/code/acme/shop.git/git-upload-pack'
    const chunked = `POST ${at} HTTP/1.1\r\nHost: git.box\r\nTransfer-Encoding: chunked\r\n\r\n14\r\n${wants.slice(0, 20)}\r\n${(wants.length - 20).toString(16)}\r\n${wants.slice(20)}\r\n0\r\n\r\n`
    for (const pieces of [1, 7, 200]) {
      expect((await asked(post(at, wants), fetch, { pieces })).body).toBe('PACK')
      expect((await asked(chunked, fetch, { pieces })).body).toBe('PACK')
      expect((await asked(post(at, gzipSync(wants), 'Content-Encoding: gzip\r\n'), fetch, { pieces })).body).toBe('PACK')
    }
    expect(new Set(heard)).toEqual(new Set([`plain ${wants}`, `gzip ${wants}`]))
    expect((await asked(`POST ${at} HTTP/1.1\r\nContent-Length: 99999999999\r\n\r\n`, never)).status).toBe(400)
    expect((await asked(`POST ${at} HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n`, never)).status).toBe(400)
    // a small question that unpacks to a large one
    expect((await asked(post(at, gzipSync(Buffer.alloc(40 * MB)), 'Content-Encoding: gzip\r\n'), never)).status).toBe(400)
  })

  test('large files come from where the server keeps them, and what opens that place stays outside', async () => {
    const oid = 'e'.repeat(64)
    const batch = (operation: string) => JSON.stringify({ operation, transfers: ['basic'], objects: [{ oid, size: 5 }] })
    const calls: unknown[] = []
    const fetch: SourceFetch = async (url, { headers }) => {
      calls.push([url, headers.authorization ?? null])
      if (url.endsWith('/batch')) return Response.json({ transfer: 'basic', objects: [{ oid, size: 5, actions: { download: { href: 'https://store.example.net/x?sign=MARKER', header: { authorization: 'MARKER-of-the-store' } } } }, { oid: 'f'.repeat(64), size: 1, error: { code: 404, message: 'gone' } }] })
      return new Response('large')
    }
    const at = '/code/acme/shop.git/info/lfs/objects'
    const said = await asked(post(`${at}/batch`, batch('download')), fetch)
    expect(said.status).toBe(200)
    expect(said.body).not.toContain('MARKER')
    expect(JSON.parse(said.body)).toEqual({ transfer: 'basic', objects: [{ oid, size: 5, authenticated: true, actions: { download: { href: `http://git.box${at}/${oid}` } } }, { oid: 'f'.repeat(64), size: 1, error: { code: 404, message: 'gone' } }] })
    const file = await new Promise<string>((done) => {
      const all: Uint8Array[] = []
      const line = said.door.line(async (bytes) => void all.push(bytes), () => done(Buffer.concat(all).toString()))
      line.take(Buffer.from(get(`${at}/${oid}`)))
    })
    expect(file).toEndWith('\r\n\r\nlarge')
    expect(calls).toEqual([[`${SHOP.address}/info/lfs/objects/batch`, KEY], ['https://store.example.net/x?sign=MARKER', 'MARKER-of-the-store']])
    expect(await asked(get(`${at}/${'a'.repeat(64)}`), never)).toMatchObject({ status: 404 })
    expect(await asked(post(`${at}/batch`, batch('upload')), never)).toMatchObject({ status: 403, told: [{ kind: 'repository_refused', why: 'A push from the shell.' }] })
    expect(await asked(post(`${at}/batch`, 'no json'), never)).toMatchObject({ status: 403 })
  })
})
