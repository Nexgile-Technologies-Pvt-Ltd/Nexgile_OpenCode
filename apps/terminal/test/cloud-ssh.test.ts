/** `nexgile cloud ssh`, `ssh-config`, `ssh-line` and `forward` (CLI-4) against a made-up cloud whose lines are real: what a person reads, and what each end answers. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { Duplex, PassThrough } from 'node:stream'
import type { CloudWorkspaceItem } from '@nexgile/shared/cloud/types'
import { UsageError } from '../src/args'
import { type CloudArgs, cloudHelp, parseCloudArgs } from '../src/cloud/args'
import { forward, portsOf } from '../src/cloud/forward'
import { proxyFor } from '../src/cloud/line'
import { QUIET_MS } from '../src/cloud/naps'
import { findPlace, placesIn, placesOf, repositoryOf, tokenWay, wayOf } from '../src/cloud/place'
import { ssh, sshConfig, sshLine, throughThisProgram } from '../src/cloud/ssh'
import type { SshPlace } from '../src/cloud/ssh-files'
import { echo, freePort, MadeUpLines, ORG, paper, SHOP, until } from './support/tunnels'

const base = mkdtempSync(join(tmpdir(), 'nexgile-cloud-ssh-'))
let n = 0
let at: SshPlace
let cloud: MadeUpLines
let db: Awaited<ReturnType<typeof echo>>
const args = (...words: string[]): CloudArgs => parseCloudArgs(words)
const workspace = (name: string, id: string, more: Partial<CloudWorkspaceItem> = {}): CloudWorkspaceItem => ({ id, name, state: 'running', role: 'editor', ...more })
const withWorkspaces = (...workspaces: CloudWorkspaceItem[]) => { cloud.list = { state: 'ok', address: 'https://cloud.shop.test', organisations: [{ id: ORG, slug: 'acme', name: 'Acme', workspaces }] } }

beforeAll(async () => { db = await echo('hello ') })
beforeEach(() => {
  const home = join(base, `${++n}`)
  mkdirSync(home)
  at = { folder: join(home, '.ssh') }
  cloud = new MadeUpLines().start()
  cloud.ports.set(5432, { at: db.port, what: 'postgres' })
})
afterEach(() => cloud.stop())
afterAll(() => {
  db.close()
  rmSync(base, { recursive: true, force: true })
})

describe('which workspace', () => {
  const ids = ['01936f3c-7a2b-7c4d-8e5f-607182000001', '01936f3c-7a2b-7c4d-8e5f-607182000002', '01936f3c-7a2b-7c4d-8e5f-607182000003'] as const

  it('has a name that a computer can have, and none alone when two have the same', async () => {
    withWorkspaces(workspace('Shop Demo (neu)', ids[0]), workspace('Ünïcode & more', ids[1]), workspace('only looking', ids[2], { role: 'viewer' }), workspace('shop demo NEU', SHOP))
    expect((await placesOf(cloud.way)).map(({ host }) => host)).toEqual(['shop-demo-neu-000001', 'shop-demo-neu-93a4b2', 'unicode-more'])
  })

  it('is found by its name in any spelling, its name as a computer, its id; by the repository of the folder; or as the only one', async () => {
    withWorkspaces(workspace('Shop Demo', ids[0], { repositories: ['Acme/Shop'] }), workspace('api', ids[1], { repositories: ['acme/api', 'acme/shop-kit'] }), workspace('docs', ids[2]))
    const all = await placesOf(cloud.way)
    const find = (word?: string, ...remotes: string[]) => findPlace(all, word, () => remotes).id
    for (const word of ['Shop Demo', 'shop demo', 'SHOP-DEMO', 'shop-demo.nexgile', ids[0]]) expect(find(word)).toBe(ids[0])
    expect(find(undefined, 'git@github.com:acme/shop.git')).toBe(ids[0])
    expect(find(undefined, 'https://github.com/other/thing', 'https://user@git.example.com/acme/shop-kit/')).toBe(ids[1])
    expect(() => find()).toThrow(/^Say which workspace, for example nexgile cloud ssh api\. There are:\n {2}api\n {2}docs\n {2}Shop Demo$/)
    expect(() => find('shop')).toThrow(/There is no workspace shop in which you may work\. There are:\n {2}api\n/)
    expect(findPlace([all[0]!], undefined, () => []).id).toBe(all[0]!.id)
    expect(() => findPlace([], undefined, () => [])).toThrow('There is no cloud workspace in which you may change files')
    // of one organisation alone, when somebody named it
    const two = [all[0]!, { ...all[1]!, orgId: crypto.randomUUID(), slug: 'globex', organisation: 'Globex & Co' }]
    for (const org of ['globex', ' Globex & Co', two[1]!.orgId]) expect(placesIn(two, org)).toEqual([two[1]!])
    expect(placesIn(two, undefined)).toEqual(two)
    expect(placesIn([], 'globex')).toEqual([])
    expect(() => placesIn(two, 'initech')).toThrow('There is no workspace of an organisation initech in which you may work. You have some in: acme, globex.')
  })

  it('asks which one of two with the same name, and names both', async () => {
    withWorkspaces(workspace('shop', ids[0]), workspace('Shop', ids[1]))
    const all = await placesOf(cloud.way)
    expect(() => findPlace(all, 'shop', () => [])).toThrow(/Several workspaces are called shop\. Say which one:/)
    expect(findPlace(all, 'shop-000002', () => []).id).toBe(ids[1])
  })

  it('reads the addresses of Git hosts as people have them', () => {
    const same = ['https://github.com/Acme/Shop.git', 'https://github.com/acme/shop', 'git@github.com:acme/shop.git', 'ssh://git@github.com:22/acme/shop.git', 'https://x:y@github.com/acme/shop/']
    expect(new Set(same.map(repositoryOf))).toEqual(new Set(['acme/shop']))
    expect(repositoryOf('git@gitlab.example.com:group/sub/shop.git')).toBe('group/sub/shop')
    expect(['', '/home/x/shop', 'C:\\x\\shop', '../shop', 'https://github.com/'].map(repositoryOf)).toEqual([null, null, null, null, null])
  })

  it('says why there is none: nobody signed in, the cloud away', async () => {
    cloud.list = { state: 'needs_sign_in', address: 'https://cloud.shop.test' }
    await expect(placesOf(cloud.way)).rejects.toThrow('Sign in with: nexgile login cloud')
    cloud.list = { state: 'unreachable', address: 'https://cloud.shop.test', message: 'Could not reach Nexgile Cloud at https://cloud.shop.test.' }
    await expect(placesOf(cloud.way)).rejects.toThrow('Could not reach')
  })
})

describe('with a token of the environment', () => {
  const api = (answers: Record<string, (request: Request) => Response | Promise<Response>>) => {
    const seen: Array<{ path: string; token: string | null; body: string }> = []
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(request) {
      const { pathname } = new URL(request.url)
      seen.push({ path: pathname, token: request.headers.get('authorization'), body: await request.clone().text() })
      return answers[pathname]?.(request) ?? Response.json({ error: { code: 'not_found', message: 'Not found.', requestId: 'r' } }, { status: 404 })
    } })
    return { server, seen, url: `http://127.0.0.1:${server.port}/api/v1` }
  }

  it('asks the platform by itself, without an engine, and says what is wrong with the token', async () => {
    const path = `/api/v1/orgs/${ORG}/workspaces/${SHOP}/tunnels`
    const it = api({ [path]: () => Response.json({ ticket: 't'.repeat(50), seconds: 120, workspace: { id: SHOP, name: 'shop-demo' } }) })
    const way = wayOf({ engine: { open: () => { throw new Error('no engine is needed') }, api: {} as never }, env: { NEXGILE_TOKEN: 'ngp_made-up', NEXGILE_API: it.url, NEXGILE_ORG: ORG } })
    expect(await way.ticket({ orgId: ORG, workspaceId: SHOP }, { kind: 'port', port: 5432 })).toMatchObject({ state: 'open', seconds: 120, address: it.url.replace('/api/v1', '') })
    expect(it.seen).toEqual([{ path, token: 'Bearer ngp_made-up', body: '{"to":{"kind":"port","port":5432}}' }])
    void it.server.stop(true)
    const no = api({
      [path]: () => Response.json({ error: { code: 'forbidden', message: 'The token needs one of these scopes: workspaces:write, workspaces:connect.', requestId: 'r' } }, { status: 403 }),
      '/api/v1/orgs': () => Response.json({ error: { code: 'unauthenticated', message: 'Sign in.', requestId: 'r' } }, { status: 401 }),
    })
    expect(await tokenWay(no.url, 'ngp_x').ticket({ orgId: ORG, workspaceId: SHOP }, { kind: 'port', port: 5432 })).toMatchObject({ state: 'refused', message: 'The token needs one of these scopes: workspaces:write, workspaces:connect.' })
    await expect(placesOf(tokenWay(no.url, 'ngp_x'))).rejects.toThrow('The token in NEXGILE_TOKEN is not known there')
    void no.server.stop(true)
    await expect(placesOf(tokenWay('http://127.0.0.1:1', 'ngp_x'))).rejects.toThrow('does not answer')
    const scopes = (...requiredScopes: string[]) => () => Response.json({ error: { code: 'forbidden', message: 'This token does not have the scope this route needs.', requestId: 'r', details: { requiredScopes } } }, { status: 403 })
    const lacks = api({ [path]: scopes('workspaces:write', 'workspaces:connect'), '/api/v1/orgs': scopes('org:read'), [`/api/v1/orgs/${ORG}/workspaces`]: scopes('workspaces:read') })
    await expect(placesOf(tokenWay(lacks.url, 'ngp_x', 'acme'))).rejects.toThrow('The token in NEXGILE_TOKEN lacks a scope for this: org:read.')
    await expect(placesOf(tokenWay(lacks.url, 'ngp_x', ORG))).rejects.toThrow('lacks a scope for this: workspaces:read.')
    expect(await tokenWay(lacks.url, 'ngp_x').ticket({ orgId: ORG, workspaceId: SHOP }, { kind: 'port', port: 5432 })).toMatchObject({ message: 'The token in NEXGILE_TOKEN lacks a scope for this: workspaces:write or workspaces:connect.' })
    void lacks.server.stop(true)
    // the organisation by its name in the address, which the token has to be for
    const named = api({ '/api/v1/orgs': () => Response.json({ items: [{ id: ORG, slug: 'acme', name: 'Acme', createdAt: '2026-12-01T08:00:00.000Z', role: 'editor' }] }),
      [`/api/v1/orgs/${ORG}/workspaces`]: () => Response.json({ items: [], nextCursor: null }) })
    for (const org of ['acme', 'ACME', ORG, undefined]) expect(await tokenWay(named.url, 'ngp_x', org).workspaces()).toMatchObject({ state: 'ok', organisations: [{ id: ORG, workspaces: [] }] })
    await expect(placesOf(tokenWay(named.url, 'ngp_x', 'globex'))).rejects.toThrow('The token in NEXGILE_TOKEN is not for the organisation globex of NEXGILE_ORG. It is for acme.')
    void named.server.stop(true)
    const blocked = api({ '/api/v1/orgs': () => new Response('Blocked by your company.', { status: 403 }) })
    await expect(placesOf(tokenWay(blocked.url, 'ngp_x'))).rejects.toThrow(`${blocked.url.replace('/api/v1', '')} answered with HTTP 403.`)
    void blocked.server.stop(true)
    expect(() => wayOf({ engine: {} as never, env: { NEXGILE_TOKEN: 'x' } })).toThrow('NEXGILE_API is not')
    expect(() => tokenWay('cloud.shop.test', 'x')).toThrow('no address')
  })
})

describe('the proxy of a company', () => {
  const env = { HTTPS_PROXY: 'http://proxy.corp.test:3128', NO_PROXY: 'internal.test, .local.test,10.0.0.1,other.test:8443' }

  it('is used for the address it is for', () => {
    expect(proxyFor('https://cloud.shop.test', env)).toBe('http://proxy.corp.test:3128')
    expect(proxyFor('https://cloud.shop.test', { https_proxy: 'proxy.corp.test:3128' })).toBe('http://proxy.corp.test:3128')
    expect(proxyFor('https://cloud.shop.test', { ALL_PROXY: 'http://all.test:1' })).toBe('http://all.test:1')
    for (const near of ['https://cloud.internal.test', 'https://internal.test', 'https://a.local.test', 'https://other.test:8443', 'https://localhost:5180', 'https://127.0.0.1', 'http://cloud.shop.test']) expect([near, proxyFor(near, env)]).toEqual([near, undefined])
    expect(proxyFor('https://notinternal.test', env)).toBeDefined()
    expect(proxyFor('https://other.test', env)).toBeDefined()
    expect(proxyFor('https://cloud.shop.test', { ...env, NO_PROXY: '*' })).toBeUndefined()
  })

  it('takes the line through it: a CONNECT, and nothing but that', async () => {
    const asked: string[] = []
    const proxy = net.createServer((socket) => {
      socket.once('data', (head) => {
        asked.push(String(head).split('\r\n')[0]!)
        const inner = net.connect(Number(new URL(cloud.address).port), '127.0.0.1', () => {
          socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
          socket.pipe(inner).pipe(socket)
        })
        for (const one of [socket, inner]) one.on('error', () => { socket.destroy(); inner.destroy() })
      })
    })
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
    cloud.ssh = db.port
    const way = { ...cloud.way, ticket: async (...words: Parameters<typeof cloud.way.ticket>) => ({ ...(await cloud.way.ticket(...words)), address: 'http://cloud.shop.test' }) as never }
    const { near, far } = pair()
    const ends = sshLine({ way, at }, args('ssh-line', `${ORG}/${SHOP}/shop-demo`), paper(), { stream: near, env: { HTTP_PROXY: `http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}` } })
    far.end('there')
    expect(await text(far)).toBe('hello there')
    expect(await ends).toBe(0)
    expect(asked).toEqual(['CONNECT cloud.shop.test:80 HTTP/1.1'])
    proxy.close()
  })
})

/** Two ends of one stream. */
function pair(): { near: Duplex; far: Duplex } {
  const [a, b] = [new PassThrough(), new PassThrough()]
  const both = (readable: PassThrough, writable: PassThrough) => Duplex.from({ readable, writable } as never)
  const ends = { near: both(a, b), far: both(b, a) }
  // ssh at the other end finds its pipe closed, and says so itself
  for (const end of Object.values(ends)) end.on('error', () => {})
  return ends
}
const text = async (stream: Duplex): Promise<string> => {
  let all = ''
  for await (const chunk of stream) all += String(chunk)
  return all
}

describe('nexgile cloud ssh-line', () => {
  const line = `${ORG}/${SHOP}/shop-demo`

  it('asks for the right of this one connection, writes down the key of the workspace, and carries the rest', async () => {
    cloud.ssh = db.port
    cloud.wakesMs = 60
    const { near, far } = pair()
    const said = paper()
    const ends = sshLine({ way: cloud.way, at }, args('ssh-line', line), said, { stream: near })
    far.once('data', () => expect(readFileSync(join(at.folder, 'nexgile', 'known_hosts'), 'utf8')).toBe('shop-demo.nexgile ssh-ed25519 AAAAhost\n'))
    far.end('there')
    expect(await text(far)).toBe('hello there')
    expect(await ends).toBe(0)
    expect(cloud.asked).toEqual([{ kind: 'ssh', key: readFileSync(join(at.folder, 'nexgile', 'key.pub'), 'utf8').trim() }])
    // once, however often the platform says it
    expect(said.said).toEqual(['shop-demo starts. This takes a moment.'])
    expect(cloud.headers[0]!.get('origin')).toBeNull()
  })

  it('leaves a workspace asleep that was stopped while programs connect again by themselves, until a person wants it', async () => {
    cloud.ssh = db.port
    const connect = async () => {
      const { near, far } = pair()
      const said = paper()
      const ends = sshLine({ way: cloud.way, at }, args('ssh-line', line), said, { stream: near })
      ends.catch(() => {})
      return { near, far, said, ends }
    }
    const editor = await connect()
    editor.far.write('there')
    await new Promise((resolve) => editor.far.once('data', resolve))
    cloud.sleeps = true
    cloud.cut('workspace_stopped')
    expect(await editor.ends).toBe(1)
    expect(editor.said.said).toEqual(['The workspace shop-demo was stopped.'])
    for (let i = 0; i < 3; i++) await expect((await connect()).ends).rejects.toThrow('does not start it. Start it in Nexgile Cloud or with nexgile cloud ssh.')
    expect([cloud.sleeps, cloud.hellos.map(({ wake }) => wake)]).toEqual([true, [undefined, false, false, false]])
    // each try begins the time anew; after nobody tried for a while, the next one is a person's
    const file = join(at.folder, 'nexgile', `asleep-${SHOP}`)
    const aWhileAgo = new Date(Date.now() - QUIET_MS - 1_000)
    utimesSync(file, aWhileAgo, aWhileAgo)
    const again = await connect()
    again.far.end('there')
    expect([await text(again.far), cloud.sleeps]).toEqual(['hello there', false])
    // and nexgile cloud ssh starts it at once
    await again.ends
    writeFileSync(file, '')
    await ssh({ way: cloud.way, at, remotes: () => [] }, args('ssh', 'shop-demo'), paper(), () => {}, process.platform === 'win32' ? 'where' : 'true')
    expect(existsSync(file)).toBe(false)
  })

  it('uses a key of the person\'s own, and says that it is one', async () => {
    cloud.ssh = db.port
    const file = join(base, `own-${n}`)
    writeFileSync(`${file}.pub`, 'ssh-ed25519 AAAAmine me@home\n')
    const { near, far } = pair()
    const ends = sshLine({ way: cloud.way, at }, args('ssh-line', line, '-i', file), paper(), { stream: near })
    far.end()
    await text(far)
    expect(await ends).toBe(0)
    expect(cloud.asked).toEqual([{ kind: 'ssh', key: 'ssh-ed25519 AAAAmine me@home', isOwn: true }])
  })

  it('says in one sentence why there is no connection, and why one ended', async () => {
    const go = () => sshLine({ way: cloud.way, at }, args('ssh-line', line), paper(), { stream: pair().near })
    for (const [no, words] of [
      ['not_allowed', 'You may not work in shop-demo any more'], ['off', 'switched SSH into workspaces off'], ['outside', 'from the network of this computer'], ['workspace_gone', 'was deleted'],
      ['workspace_outdated', 'Stop it and start it again'], ['ticket', 'Try again'], ['too_many', 'too many connections'],
    ] as const) {
      cloud.no = no
      await expect(go()).rejects.toThrow(words)
    }
    for (const [code, words] of [['feature_disabled', 'switched off for this organisation'], ['not_found', 'older than the program'], ['forbidden', 'Only somebody who may']] as const) {
      cloud.refuses = { state: 'refused', address: '', code, message: 'Only somebody who may change files.' }
      await expect(go()).rejects.toThrow(words)
    }
    cloud.refuses = { state: 'needs_sign_in', address: '' }
    await expect(go()).rejects.toThrow('nexgile login cloud')
    ;[cloud.refuses, cloud.no, cloud.ssh] = [null, null, db.port]
    for (const [why, words] of [['not_allowed', 'You may not work in shop-demo any more'], [undefined, 'was lost']] as const) {
      const said = paper()
      const { near, far } = pair()
      const ends = sshLine({ way: cloud.way, at }, args('ssh-line', line), said, { stream: near })
      await new Promise((resolve) => far.once('data', resolve))
      cloud.cut(why)
      expect(await ends).toBe(1)
      expect(said.said.join()).toContain(words)
    }
    await expect(sshLine({ way: cloud.way, at }, args('ssh-line'), paper(), { stream: pair().near })).rejects.toThrow(UsageError)
  })

  it('brings 30 MB through the program\'s own input and output, whole, also when nobody reads for a while', async () => {
    const bytes = randomBytes(30 << 20)
    const source = net.createServer((socket) => void socket.end(bytes))
    await new Promise<void>((resolve) => source.listen(0, '127.0.0.1', resolve))
    cloud.ssh = (source.address() as net.AddressInfo).port
    const [input, output] = [new PassThrough(), new PassThrough({ highWaterMark: 16 * 1024 })]
    const ends = sshLine({ way: cloud.way, at }, args('ssh-line', line), paper(), { stream: throughThisProgram(input, output) })
    input.end()
    await Bun.sleep(200)
    const got: Buffer[] = []
    for await (const chunk of output) got.push(chunk as Buffer)
    expect(Buffer.concat(got).equals(bytes)).toBe(true)
    expect(await ends).toBe(0)
    source.close()
  }, 30_000)
})

describe('nexgile cloud ssh-config', () => {
  it('says which names are known, as the picture of the task has it, and takes everything away again', async () => {
    const it = { way: cloud.way, at, remotes: () => [] }
    const said = paper()
    expect(await sshConfig(it, args('ssh-config'), said)).toBe(0)
    expect(said.text()).toBe('✓ ~/.ssh/config knows shop-demo.nexgile')
    expect(readFileSync(join(at.folder, 'nexgile', 'config'), 'utf8')).toContain(`cloud ssh-line ${ORG}/${SHOP}/shop-demo\n`)
    const json = paper()
    await sshConfig(it, args('ssh-config', '--json'), json)
    expect(JSON.parse(json.text())).toEqual({ config: join(at.folder, 'nexgile', 'config'), hosts: [{ host: 'shop-demo.nexgile', workspace: { id: SHOP, name: 'shop-demo' }, organisation: 'Acme' }] })
    const gone = paper()
    expect(await sshConfig(it, args('ssh-config', '--remove'), gone)).toBe(0)
    expect(gone.text()).toStartWith('Taken away')
    expect(existsSync(join(at.folder, 'nexgile'))).toBe(false)
    await expect(sshConfig(it, args('ssh-config', 'shop-demo'), paper())).rejects.toThrow('takes no name')
  })

  it('a thousand workspaces fill no screen, and none is no mistake', async () => {
    withWorkspaces(...Array.from({ length: 1_000 }, (_, i) => workspace(`w ${i}`, `01936f3c-7a2b-7c4d-8e5f-${String(i).padStart(12, '0')}`)))
    const said = paper()
    await sshConfig({ way: cloud.way, at, remotes: () => [] }, args('ssh-config'), said)
    expect(said.written).toHaveLength(21)
    expect(said.written.at(-1)).toBe('  and 980 more')
    withWorkspaces()
    const none = paper()
    expect(await sshConfig({ way: cloud.way, at, remotes: () => [] }, args('ssh-config'), none)).toBe(0)
    expect(none.text()).toContain('There is no cloud workspace yet')
  })
})

describe('nexgile cloud ssh', () => {
  it.skipIf(process.platform === 'win32')('starts the ssh of this computer with the program\'s own file, and ends as it does', async () => {
    const program = join(base, `ssh-${n}`)
    writeFileSync(program, `#!/bin/sh\nprintf '%s\\n' "$@" > ${program}.args\nexit 7\n`)
    chmodSync(program, 0o755)
    let isDone = false
    const it = { way: cloud.way, at, remotes: () => ['git@github.com:acme/shop.git'] }
    expect(await ssh(it, args('ssh', 'Shop-Demo', '--', 'npm', 'test', '--watch'), paper(), () => { isDone = true }, program)).toBe(7 as never)
    expect(isDone).toBe(true)
    expect(readFileSync(`${program}.args`, 'utf8').trim().split('\n')).toEqual(['-F', join(at.folder, 'nexgile', 'config'), 'shop-demo.nexgile', 'npm', 'test', '--watch'])
    // without a name it is the workspace of this folder, and everything behind -- is the command
    await ssh(it, args('ssh', '--', 'echo $DATABASE_URL'), paper(), undefined, program)
    expect(readFileSync(`${program}.args`, 'utf8').trim().split('\n').slice(2)).toEqual(['shop-demo.nexgile', 'echo $DATABASE_URL'])
    // the person's own file is left alone
    expect(existsSync(join(at.folder, 'config'))).toBe(false)
    const said = paper()
    await ssh(it, args('ssh'), said, undefined, program)
    expect(said.said).toEqual(['shop-demo:'])
    await expect(ssh(it, args('ssh'), paper(), undefined, '/nowhere/ssh')).rejects.toThrow('There is no program ssh on this computer')
    await expect(ssh(it, args('ssh', '--json'), paper(), undefined, program)).rejects.toThrow('--json does not go with it')
  })
})

describe('nexgile cloud forward', () => {
  const starts = (words: string[], more: { patienceMs?: number; now?: () => number } = {}) => {
    const said = paper()
    let stop = () => {}
    const ends = forward({ way: cloud.way, remotes: () => [], onStop: (one) => { stop = one; return () => {} }, patienceMs: 3_000, ...more }, args('forward', ...words), said)
    const failed = ends.then(() => null, (error: Error) => error.message)
    return { said, ends, failed, stop: () => stop() }
  }
  const talk = (port: number, words = 'there', host = '127.0.0.1'): Promise<string> => new Promise((resolve) => {
    let all = ''
    const socket = net.connect({ port, host, allowHalfOpen: true })
    socket.on('data', (data) => { all += data }).on('end', () => resolve(all)).on('error', () => resolve(`${all}!`))
    socket.end(words)
  })

  it('brings the port here, names what answers there, and ends with Ctrl+C', async () => {
    const here = await freePort()
    const it = starts([`${here}:5432`])
    await until(() => it.said.written.length === 1)
    expect(it.said.text()).toBe(`✓ localhost:${here} → shop-demo:5432, PostgreSQL. Ends with Ctrl+C`)
    expect(await Promise.all(Array.from({ length: 20 }, (_, i) => talk(here, `n${i}`)))).toEqual(Array.from({ length: 20 }, (_, i) => `hello n${i}`))
    if (Object.values(networkInterfaces()).flat().some((one) => one?.address === '::1')) expect(await talk(here, 'six', '::1')).toBe('hello six')
    // one ticket for all of it
    expect(cloud.asked).toEqual([{ kind: 'port', port: 5432 }])
    it.stop()
    expect(await it.ends).toBe(0)
    expect(await talk(here)).toBe('!')
  })

  it('is as in the picture when the port is the same', async () => {
    const same = await freePort()
    cloud.ports.set(same, { at: db.port, what: 'postgres' })
    const it = starts(['shop-demo', String(same)])
    await until(() => it.said.written.length === 1)
    expect(it.said.text()).toBe(`✓ localhost:${same} → shop-demo, PostgreSQL. Ends with Ctrl+C`)
    it.stop()
    await it.ends
  })

  it('the line to the cloud is away for a while: what was open ends, the port stays and works again', async () => {
    const here = await freePort()
    const it = starts([`${here}:5432`], { patienceMs: 400 })
    await until(() => it.said.written.length === 1)
    const open = net.connect(here, '127.0.0.1')
    await new Promise((resolve) => open.once('data', resolve))
    const closed = new Promise((resolve) => open.once('close', resolve))
    open.on('error', () => {})
    await cloud.stop()
    await closed
    expect(await talk(here)).toBe('!')
    expect(it.said.said.join('\n')).toMatch(/localhost:\d+ works again when it is back\.$/)
    cloud.start()
    expect(await talk(here)).toBe('hello there')
    expect(it.said.said.at(-1)).toBe(`localhost:${here} works again.`)
    // and one that came while it was away waits a moment for it
    await cloud.stop()
    const waits = talk(here, 'later')
    await Bun.sleep(100)
    cloud.start()
    expect(await waits).toBe('hello later')
    it.stop()
    await it.ends
  })

  it('the workspace is stopped: it says so once, does not start it for a program that tries again, and goes on when somebody did', async () => {
    const here = await freePort()
    const it = starts([`${here}:5432`])
    await until(() => it.said.written.length === 1)
    const open = net.connect(here, '127.0.0.1')
    open.on('error', () => {})
    await new Promise((resolve) => open.once('data', resolve))
    const closed = new Promise((resolve) => open.once('close', resolve))
    cloud.sleeps = true
    cloud.cut('workspace_stopped')
    await closed
    for (let i = 0; i < 3; i++) expect(await talk(here)).toBe('!')
    expect(cloud.sleeps).toBe(true)
    expect(it.said.said).toEqual([`The workspace shop-demo was stopped, and a program that connects again by itself does not start it. Start it in Nexgile Cloud or with nexgile cloud ssh. localhost:${here} works again when it is back.`])
    cloud.sleeps = false
    expect(await talk(here)).toBe('hello there')
    expect(it.said.said.at(-1)).toBe(`localhost:${here} works again.`)
    it.stop()
    await it.ends
  })

  it('a program that looks in every few seconds does not start the workspace again either; whoever comes later does', async () => {
    const here = await freePort()
    let now = Date.now()
    const it = starts([`${here}:5432`], { now: () => now })
    await until(() => it.said.written.length === 1)
    expect(await talk(here)).toBe('hello there')
    // nobody is connected at this moment, so nobody is told
    cloud.sleeps = true
    for (let i = 0; i < 3; i++) {
      now += QUIET_MS - 1_000
      expect(await talk(here)).toBe('!')
    }
    expect([cloud.sleeps, it.said.said.length]).toEqual([true, 1])
    now += QUIET_MS + 1_000
    expect(await talk(here)).toBe('hello there')
    expect([cloud.sleeps, it.said.said.at(-1)]).toEqual([false, `localhost:${here} works again.`])
    it.stop()
    await it.ends
  })

  it('asks for a new ticket when the time of the old one is over', async () => {
    const here = await freePort()
    const it = starts([`${here}:5432`])
    await until(() => it.said.written.length === 1)
    cloud.used.add(cloud.hellos[0]!.ticket)
    expect(await talk(here)).toBe('hello there')
    expect(cloud.asked).toHaveLength(2)
    it.stop()
    await it.ends
  })

  it('ends when the person lost the right, while a connection is open or at the next one', async () => {
    for (const isOpen of [true, false]) {
      const here = await freePort()
      const it = starts([`${here}:5432`])
      await until(() => it.said.written.length === 1)
      if (isOpen) {
        const open = net.connect(here, '127.0.0.1')
        open.on('error', () => {})
        await new Promise((resolve) => open.once('data', resolve))
        cloud.cut('not_allowed')
      } else {
        cloud.no = 'not_allowed'
        void talk(here)
      }
      expect(await it.failed).toContain('You may not work in shop-demo any more')
      expect(await talk(here)).toBe('!')
    }
  })

  it('a port where nobody listens yet works as soon as somebody does; a port that is taken here, and words that are no ports, are refused', async () => {
    const here = await freePort()
    const it = starts([`${here}:9000`])
    await until(() => it.said.said.length === 1)
    expect(it.said.text()).toBe(`✓ localhost:${here} → shop-demo:9000. Ends with Ctrl+C\nNothing listens on port 9000 there yet. It works as soon as something does.`)
    expect(await talk(here)).toBe('!')
    cloud.ports.set(9000, { at: db.port })
    expect(await talk(here)).toBe('hello there')
    it.stop()
    await it.ends
    expect(await starts([`${db.port}:5432`]).failed).toBe(`Port ${db.port} of this computer is taken, maybe by a program of your own. Take another one: nexgile cloud forward 15432:5432`)
    for (const [words, no] of [[[], 'Say which port'], [['80'], 'from 1024'], [['5432:80'], 'from 1024'], [['99999'], 'no port'], [['a', 'b', '5432'], 'Only one workspace'], [['5432', '5432'], 'twice'], [['0:5432'], 'no port']] as const) {
      expect(() => portsOf([...words])).toThrow(no)
    }
    expect(portsOf(['15432:5432', 'shop', '3000'])).toEqual({ workspace: 'shop', ports: [{ here: 15432, there: 5432 }, { here: 3000, there: 3000 }] })
  })

  it('says at once what does not work, and speaks JSON for a script', async () => {
    cloud.refuses = { state: 'refused', address: '', code: 'forbidden', reason: 'rules', message: 'This organisation lets nobody reach its workspaces with SSH.' }
    expect(await starts([`${await freePort()}:5432`]).failed).toContain('This organisation lets nobody')
    cloud.refuses = null
    const here = await freePort()
    const it = starts([`${here}:5432`, '--json'])
    await until(() => it.said.written.length === 1)
    expect(JSON.parse(it.said.written[0]!)).toEqual({ event: 'open', port: 5432, local: here, workspace: { id: SHOP, name: 'shop-demo' }, what: 'postgres', answers: true })
    it.stop()
    await it.ends
  })
})

describe('nexgile cloud', () => {
  it('shows its words, and knows a typing mistake', () => {
    for (const word of ['ssh ', 'forward ', 'ssh-config']) expect(cloudHelp()).toContain(`nexgile cloud ${word}`)
    expect(cloudHelp()).not.toContain('ssh-line')
    expect(() => args('forwrad', '5432')).toThrow('Did you mean nexgile cloud forward?')
    expect(() => args('run', 'work', '--identity', 'x')).toThrow('--identity goes with nexgile cloud ssh and ssh-config.')
    // what stands behind -- is the command, also when a word of it is an option of ours
    expect(args('ssh', '--', 'npm', 'test', '--json')).toMatchObject({ rest: ['npm', 'test', '--json'], behind: 3, isJson: false })
    expect(args('--', 'ssh', 'shop', 'ls')).toMatchObject({ rest: ['shop', 'ls'], behind: 0 })
    expect(args('ssh', 'shop', 'ls')).toMatchObject({ rest: ['shop', 'ls'], behind: 0 })
  })
})
