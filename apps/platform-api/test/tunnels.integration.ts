/**
 * SSH into a workspace, and its ports, from a person's own computer (CLI-4) on PostgreSQL: two copies of platform-api with real listeners, the program's own line
 * (`openLine` of `apps/terminal`) on one side, and the runner's own end (`RunnerTunnels`) on the other. Only the sandbox is made up: in its place stand programs of
 * this test, one for SSH and one for each port.
 *
 * - Who: every role, a token of a person and of an organisation, a token without the scope, a browser; another organisation; a person who was never added.
 * - What ends a line that is open: each right that can be lost, within five seconds. And what the workspace's runner hears when it asks about somebody who left a
 *   program running there and is not connected any more.
 * - What is not let in: pages, silence, other words, foreign and old tickets, a ticket used twice.
 * - The workspace: asleep, deleted, of an old version, gone in the middle. And: bytes stay whole, and a slow reader fills no memory.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import net from 'node:net'
import { Duplex, PassThrough } from 'node:stream'
import { createLocalJWKSet } from 'jose'
import { useOwnRolesSwitch } from '@nexgile/db'
import { COWORK_RIGHTS, type OpenTunnelResponse, TUNNEL_LIMITS } from '@nexgile/platform-client'
import type { TunnelSignIn } from '@nexgile/platform-client/internal'
import { TUNNEL_LINE, TUNNEL_LINE_PATH, type TunnelNo } from '@nexgile/platform-client/tunnel-line'
import type { JwksCache } from '../../cloud-runner/src/jwks.ts'
import { RunnerTunnels, tunnelTokenVerifier } from '../../cloud-runner/src/tunnels/index.ts'
import type { Entered, PersonShells } from '../../cloud-runner/src/tunnels/shells.ts'
import { RunnerClock } from '../src/modules/keys/runner-clock.ts'
import { insertCredential, newRunnerToken } from '../src/modules/runners/credentials.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig } from '../src/config.ts'
import { worksHere } from '../src/cowork/access.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { refreshTokens, revokeToken } from '../src/modules/oauth/store.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { Tunnels, TUNNELS_FLAG } from '../src/modules/tunnels/index.ts'
import { forgetVisits } from '../src/modules/tunnels/store.ts'
import type { LinesDeps } from '../src/modules/tunnels/line.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { type RunningServers, startServers, WebSocketRouteRegistry } from '../src/server.ts'
import { callWith, mintToken } from './helpers/api-tokens.ts'
import { whileDbAway } from './helpers/db-away.ts'
import { DEFAULT_TEST_LIFETIMES, issueTestGrant } from './helpers/oauth.ts'
import { startTestRunner, type TestRunner } from './helpers/test-runner.ts'
import { addMember, BASE, orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(40_000)

type Open = { about: { hostKey?: string; user?: string; what?: string | null }; carry(stream: Duplex): Promise<string | null> }
type OpenLine = (options: { address: string; ticket: string; look?: boolean; onWaking?: () => void; env?: Record<string, string> }) => Promise<Open | { no: string }>
/** The program's own code. Its sources belong to another program with its own settings of the compiler, so this one does not look into them. */
const program = '../../terminal/src/cloud/line.ts'
const { openLine } = (await import(program)) as { openLine: OpenLine }

interface Copy { app: WorldApp; tunnels: Tunnels; servers: RunningServers; log: ReturnType<typeof createCapturingLogger>; metrics: ReturnType<typeof createHttpMetrics>; url: string; stop(): void }

const KEY = `ssh-ed25519 ${Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'), Buffer.from([0, 0, 0, 32]), randomBytes(32)]).toString('base64')}`
const HOST_KEY = 'ssh-ed25519 AAAAmade-up'
/** Goes through the lines: nothing on the platform may hold it. */
const WORDS = `secret-query-${randomBytes(6).toString('hex')}`
const sum = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

let w: OrgsWorld
let c: TwoOrgContext
let runners: RunnerServices
let provider: FakeRunnerProvider
let runner: TestRunner
let flags: FlagService
const source = staticFlagSource()
const A = { id: '' }
const copies: Copy[] = []
const P = {} as Record<'owner' | 'admin' | 'editor' | 'helper' | 'viewer' | 'stranger' | 'outsider', Person>
let shop = ''

/** What the workspace's side does. */
const there = {
  ports: new Map<number, { at: number; what: 'postgres' | 'program' }>(),
  ssh: [] as Array<{ holder: string; person: string | null; host: string; key: string }>,
  signIns: [] as Array<TunnelSignIn | undefined>,
  asked: [] as Array<{ holder: string; port: number }>,
  isReady: true,
  isLeaving: false,
  isOld: false,
  lines: 0,
  overs: [] as boolean[],
  sockets: new Set<Duplex>(),
  /** Before the shell of somebody is there. */
  onSsh: null as (() => Promise<void>) | null,
}
const servers: net.Server[] = []

async function listens(on: (socket: net.Socket) => void): Promise<number> {
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    socket.on('error', () => {})
    on(socket)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as net.AddressInfo).port
}
const entered = async (at: number, more: Record<string, unknown>): Promise<Entered> => {
  const stream = net.connect({ port: at, host: '127.0.0.1', allowHalfOpen: true })
  stream.on('error', () => {})
  await new Promise((resolve) => stream.once('connect', resolve))
  there.lines += 1
  return { stream, line: { bytes: () => {}, onGone: () => {}, over: (mayNot = false) => { there.lines -= 1; there.overs.push(mayNot) } }, ...more }
}

async function copy(timing: LinesDeps['timing'] = { lookMs: 150, wakePollMs: 30 }): Promise<Copy> {
  const log = createCapturingLogger({ env: 'test', version: 'test' })
  const metrics = createHttpMetrics()
  const config = { ...testConfig(), ...w.config, port: 0, internalPort: 0 }
  const rateLimitStore = new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 })
  const app: WorldApp = w.app({
    config: { port: 0, internalPort: 0 },
    deps: {
      flags, runners, logger: log.logger, metrics, rateLimitStore,
      tunnels: new Tunnels({
        config, db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: log.logger, keys: w.deps.keys, rateLimitStore, runners, registry: metrics.registry, now: () => w.clock.now,
        enabled: (orgId) => flags.isEnabled(TUNNELS_FLAG, { orgId }), isOutside: () => outside.isOn, ...(timing ? { timing } : {}),
      }),
    },
  })
  const { tunnels } = app.deps
  const webSockets = new WebSocketRouteRegistry()
  webSockets.register(tunnels.lines.route)
  const running = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  const made: Copy = {
    app, tunnels, servers: running, log, metrics, url: `http://127.0.0.1:${running.public.port}`,
    stop() {
      tunnels.close()
      running.forceClose()
    },
  }
  copies.push(made)
  return made
}
const outside = { isOn: false }

const settle = async (id: string) => {
  for (let i = 0; i < 20; i++) {
    const at = await runners.reconciler!.reconcileOne(A.id, id)
    if (at === 'settled' || at === 'gone') return
    w.clock.now += 1_000
  }
}
let repository = ''
async function workspace(name: string, by: Person = P.owner): Promise<string> {
  w.clock.now += 400_000
  const made = await copies[0]!.app.call(by, 'POST', `/api/v1/orgs/${A.id}/workspaces`, { name, repositoryIds: [repository] })
  if (made.status !== 201) throw new Error(made.text)
  const { id } = made.body.workspace as { id: string }
  await settle(id)
  return id
}
const gives = async (id: string, person: Person, role: 'editor' | 'viewer') => {
  const put = await copies[0]!.app.call(P.owner, 'PUT', `/api/v1/orgs/${A.id}/workspaces/${id}/access/${person.userId}`, { role })
  if (put.status >= 300) throw new Error(put.text)
}

/** How a person's program is signed in. */
const signedIn = async (person: Person, scopes: Parameters<typeof issueTestGrant>[0]['scopes'] = ['workspaces:connect']) => {
  const { accessToken, refreshToken, grantId } = await issueTestGrant({ db: w.t.db, userId: person.userId, scopes, resources: ['/api'], now: new Date(w.clock.now) })
  return { headers: { authorization: `Bearer ${accessToken}` }, grantId, refreshToken }
}
type Who = { headers: Record<string, string> }
const SSH = { kind: 'ssh', key: KEY }
const asks = (who: Who, to: unknown, { at = shop, org = A.id, through = copies[0]! } = {}) => callWith(through.app, who, 'POST', `/api/v1/orgs/${org}/workspaces/${at}/tunnels`, { to })
const ticketFor = async (who: Who, to: unknown, at?: string): Promise<OpenTunnelResponse> => {
  const answer = await asks(who, to, { ...(at && { at }) })
  if (answer.status !== 200) throw new Error(answer.text)
  return answer.body as unknown as OpenTunnelResponse
}
/** Two streams as one. */
const both = (readable: PassThrough, writable: PassThrough) => Duplex.from({ readable, writable } as never)
/** Lines that nothing went through yet: they end with their test. */
const idle = new Set<Open>()
const line = async (ticket: string, more: { look?: boolean; wake?: boolean; onWaking?: () => void; through?: Copy } = {}) => {
  const { through = copies[0]!, ...rest } = more
  const made = await openLine({ address: through.url, ticket, env: {}, ...rest })
  if ('no' in made) return made
  const it: Open = { about: made.about, carry: (stream) => { idle.delete(it); return made.carry(stream) } }
  idle.add(it)
  return it
}

/** One open line, with what came over it and why it ended. */
const opened: Array<{ near: Duplex }> = []
async function carried(who: Who, to: unknown = SSH, more: { at?: string; through?: Copy } = {}) {
  const { ticket } = await ticketFor(who, to, more.at)
  const made = await line(ticket, more)
  if ('no' in made) throw new Error(`no line: ${made.no}`)
  const [input, output] = [new PassThrough(), new PassThrough()]
  const near = both(input, output)
  near.on('error', () => {})
  const it = { near, ticket, about: made.about, heard: '', why: undefined as string | null | undefined, ended: null as unknown as Promise<string | null>, say: (text: string) => void input.write(text), end: () => void input.end() }
  output.on('data', (data) => { it.heard += String(data) })
  it.ended = made.carry(near).then((why) => (it.why = why))
  opened.push(it)
  return it
}
async function until(holds: () => boolean | Promise<boolean>, ms = 8_000): Promise<void> {
  for (const end = Date.now() + ms; !(await holds());) {
    if (Date.now() > end) throw new Error('it did not happen')
    await Bun.sleep(10)
  }
}
const audits = async (action: string) => (await w.t.admin`select details, actor_type, actor_id, target_id, outcome from audit_events where org_id = ${A.id} and action = ${action} order by id`) as unknown as Array<{ details: Record<string, unknown>; actor_type: string; actor_id: string; target_id: string; outcome: string }>
const rules = (value: unknown, by: Person = P.admin) => copies[0]!.app.call(by, 'PUT', `/api/v1/orgs/${A.id}/tunnel-rules`, value)
/** The workspace's runner asks whether those who came so may still be there. */
const still = async (signIns: unknown[], { at = shop, through = copies[0]! } = {}) => {
  const token = newRunnerToken('session')
  await w.t.db.withOrg(A.id, async (tx) => {
    const [instance] = await tx.named('test.instance')<{ id: string }>`select id from runner_instances where workspace_id = ${at} and stopped_at is null`
    await insertCredential(tx, { workspaceId: at, runnerInstanceId: instance!.id, kind: 'session', token, at: new Date(w.clock.now) })
  }, { name: 'test.credential' })
  const answer = await through.app.request('/internal/v1/runner/tunnels', { listener: 'internal', method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ signIns }) })
  return { status: answer.status, may: ((await answer.json()) as { may?: boolean[] }).may }
}
const switched = async (on: boolean) => {
  source.rows.set(TUNNELS_FLAG, { enabled: on, percent: 100 })
  await flags.reread()
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cli4')
  A.id = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  for (const name of ['helper', 'stranger'] as const) {
    P[name] = await w.signIn(`cli4-${name}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A.id, P[name], 'editor')
  }
  const { rows: _, ...flagSource } = source
  flags = new FlagService({ env: 'test', source: flagSource, logger: createCapturingLogger({ env: 'test', version: 'test' }).logger, now: () => w.clock.now })
  await flags.start()
  await switched(true)

  const verify = async (token: string) => {
    const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString() || '{}') as { ws?: string; rid?: string }
    const set = createLocalJWKSet(await w.deps.keys.signing.jwks())
    const jwks = { keySet: async () => set, refetchForUnknownKid: async () => set } as unknown as JwksCache
    return tunnelTokenVerifier({ jwks, issuer: BASE, workspaceId: claims.ws ?? '', runnerId: claims.rid ?? '', now: () => w.clock.now })(token)
  }
  const sshAt = await listens((socket) => { socket.write('SSH-2.0 '); socket.pipe(socket) })
  const shells = {
    ssh: async ({ holder, person, host, signIn }, key) => {
      there.signIns.push(signIn)
      there.ssh.push({ holder, person, host, key })
      await there.onSsh?.()
      return entered(sshAt, { hostKey: HOST_KEY, user: 'nexgile' })
    },
    port: async ({ holder }, port) => {
      there.asked.push({ holder, port })
      const found = there.ports.get(port)
      return found ? entered(found.at, { what: found.what }) : { no: 'nothing_there' }
    },
  } satisfies Pick<PersonShells, 'ssh' | 'port'>
  const ends = new RunnerTunnels({ verify, shells: () => shells as unknown as PersonShells, isOn: () => true, isReady: () => there.isReady, isLeaving: () => there.isLeaving, now: () => w.clock.now })
  runner = await startTestRunner({ upgrade: (request, socket, head) => {
    if (there.isOld || !ends.upgrade(request, socket, head)) return false
    there.sockets.add(socket)
    socket.once('close', () => there.sockets.delete(socket))
    return true
  } })
  provider = new FakeRunnerProvider({ endpoint: () => runner.endpoint() })
  const config = testConfig()
  runners = createRunnerServices({
    config: { ...config, runners: { ...config.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }, db: w.t.db, logger: w.deps.logger, metrics: createHttpMetrics(),
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider, inProcess: false, activity: { openConnections: async () => 0, runnerBusy: async () => false },
  })
  const at = new Date(w.clock.now)
  const installation = Bun.randomUUIDv7()
  repository = Bun.randomUUIDv7()
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at) values (${installation}, ${A.id}, 'github', '25373', 'cli4', 'organization', 'selected', ${at}, ${at})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${A.id}, ${installation}, 'github', '26373', 'cli4/shop', 'main', true, 'http://127.0.0.1:4110/cli4/shop', 'http://127.0.0.1:4110/cli4/shop.git', ${at})`
  await copy()
  await copy()
  shop = await workspace('Shop Demo')
  await gives(shop, P.helper, 'editor')
  await gives(shop, P.viewer, 'viewer')
  there.ports.set(5432, { at: await listens((socket) => void socket.pipe(socket)), what: 'postgres' })
}, 120_000)

afterEach(async () => {
  for (const { near } of opened.splice(0)) near.destroy()
  for (const one of [...idle]) {
    const nobody = new PassThrough()
    void one.carry(nobody)
    nobody.destroy()
  }
  there.isReady = true
  there.isLeaving = false
  there.isOld = false
  outside.isOn = false
  await until(() => there.lines === 0)
})

afterAll(async () => {
  for (const one of copies) one.stop()
  const all = copies.flatMap(({ log, app }) => [...log.lines, ...app.lines]).join('\n')
  const kept = JSON.stringify(await w.t.admin`select * from audit_events where org_id = ${A.id}`)
  expect(all).toContain('tunnels.opened')
  for (const secret of [WORDS, KEY.split(' ')[1]!, HOST_KEY]) for (const text of [all, kept]) expect(text).not.toContain(secret)
  // a ticket and the runner's token are both of this kind
  expect(all).not.toMatch(/eyJ[\w-]{20,}\.eyJ/)
  for (const server of servers) server.close()
  runner.close()
  provider.close()
  await runners.close()
  await w.close()
}, 60_000)

describe('the whole way', () => {
  test('SSH: a ticket for one connection, the runner hears who it is, and the audit log has an entry', async () => {
    const before = (await audits('workspace.tunnel_opened')).length
    const it = await carried(await signedIn(P.helper))
    expect(it.about).toMatchObject({ hostKey: HOST_KEY, user: 'nexgile' })
    it.say(WORDS)
    await until(() => it.heard === `SSH-2.0 ${WORDS}`)
    expect(there.ssh.at(-1)).toEqual({ holder: P.helper.userId, person: P.helper.userId, host: 'shop-demo', key: KEY })
    it.end()
    expect(await it.ended).toBeNull()
    const entries = await audits('workspace.tunnel_opened')
    expect(entries).toHaveLength(before + 1)
    expect(entries.at(-1)).toMatchObject({ actor_type: 'user', actor_id: P.helper.userId, target_id: shop, outcome: 'success', details: { kind: 'ssh', port: null, is_own: false } })
    // the same ticket opens no second one, here or at the other copy
    for (const through of copies) expect(await line(it.ticket, { through })).toEqual({ no: 'ticket' })
  })

  test('a port: one ticket for all of its connections, at both copies, and one entry', async () => {
    const before = (await audits('workspace.tunnel_opened')).length
    const { ticket, seconds, workspace: about } = await ticketFor(await signedIn(P.owner), { kind: 'port', port: 5432 })
    expect([seconds, about]).toEqual([TUNNEL_LIMITS.portSeconds, { id: shop, name: 'Shop Demo' }])
    expect(await line(ticket, { look: true })).toMatchObject({ about: { what: 'postgres' } })
    await Promise.all(Array.from({ length: 30 }, async (_, i) => {
      const made = await line(ticket, { through: copies[i % 2]! })
      if ('no' in made) throw new Error(made.no)
      const [input, output] = [new PassThrough(), new PassThrough()]
      const ended = made.carry(both(input, output))
      input.end(`n${i} ${WORDS}`)
      expect(Buffer.concat(await output.toArray()).toString()).toBe(`n${i} ${WORDS}`)
      expect(await ended).toBeNull()
    }))
    const entries = await audits('workspace.tunnel_opened')
    expect(entries.slice(before).map(({ details }) => details)).toEqual([{ kind: 'port', port: 5432, is_own: false, connection_id: expect.any(String) }])
    expect(await line((await ticketFor(await signedIn(P.owner), { kind: 'port', port: 9999 })).ticket)).toEqual({ no: 'nothing_there' })
  })

  test('40 MB in both directions at once stay whole, and somebody who does not read fills no memory', async () => {
    const [up, down] = [randomBytes(40 << 20), randomBytes(40 << 20)]
    const got = Promise.withResolvers<Buffer>()
    there.ports.set(6001, { what: 'program', at: await listens((socket) => {
      const parts: Buffer[] = []
      socket.on('data', (data) => parts.push(data as Buffer)).on('end', () => got.resolve(Buffer.concat(parts)))
      socket.end(down)
    }) })
    const who = await signedIn(P.owner)
    const made = (await line((await ticketFor(who, { kind: 'port', port: 6001 })).ticket)) as Open
    const [input, output] = [new PassThrough(), new PassThrough({ highWaterMark: 16 * 1024 })]
    const ended = made.carry(both(input, output))
    input.end(up)
    await Bun.sleep(300)
    const bytes = Buffer.concat(await output.toArray())
    expect([sum(bytes), sum(await got.promise)]).toEqual([sum(down), sum(up)])
    expect(await ended).toBeNull()

    // 300 MB for somebody who reads nothing of it: a window of it is on its way, and the rest was never read there
    let sent = 0
    there.ports.set(6002, { what: 'program', at: await listens((socket) => {
      const more = () => { while (sent < 300 && socket.write(Buffer.alloc(1 << 20))) sent += 1 }
      socket.on('drain', more)
      more()
    }) })
    const lazy = (await line((await ticketFor(who, { kind: 'port', port: 6002 })).ticket)) as Open
    const stuck = new Duplex({ read() {}, write() {} })
    stuck.on('error', () => {})
    void lazy.carry(stuck)
    await Bun.sleep(1_000)
    expect(sent).toBeLessThan(40)
    stuck.destroy()
  })
})

describe('who may', () => {
  test('whoever may change files and use the terminal there, in their own name; nobody else, and each refusal is in the audit log', async () => {
    for (const person of [P.owner, P.helper]) expect((await asks(await signedIn(person), SSH)).status).toBe(200)
    const before = (await audits('authz.denied')).length
    const no = async (person: Person) => {
      const { status, body } = await asks(await signedIn(person), SSH)
      return [status, (body as { error: { message: string } }).error.message]
    }
    // who only looks, and who was never added: also an administrator, whose right it is to manage and not to read
    expect(await no(P.viewer)).toEqual([403, expect.stringContaining('may change files and use the terminal')])
    expect(await no(P.admin)).toEqual([403, expect.stringContaining('not added')])
    expect(await no(P.stranger)).toEqual([403, expect.stringContaining('not added')])
    expect((await audits('authz.denied')).slice(before).map(({ actor_id, details }) => [actor_id, details.action])).toEqual([P.viewer, P.admin, P.stranger].map(({ userId }) => [userId, 'workspace.connect']))
    // another organisation does not hear that it is there
    expect((await asks(await signedIn(P.outsider), SSH)).status).toBe(404)
    expect((await asks(await signedIn(P.outsider), SSH, { org: c.orgB.id })).status).toBe(404)
    expect((await asks(await signedIn(P.owner), SSH, { at: Bun.randomUUIDv7() })).status).toBe(404)
    // a browser cannot do SSH, whoever sits there
    const browser = (person: Person) => copies[0]!.app.call(person, 'POST', `/api/v1/orgs/${A.id}/workspaces/${shop}/tunnels`, { to: SSH })
    const mine = await browser(P.owner)
    expect([mine.status, (mine.body as { error: { details: unknown } }).error.details]).toEqual([403, { reason: 'program_needed' }])
    // whom it does not belong to does not hear that it is there
    expect((await browser(P.outsider)).status).toBe(404)
  })

  test('a role of the organisation\'s own needs both, the terminal and the files', async () => {
    const person = await w.signIn(`cli4-own-${Date.now().toString(36)}@a.test`)
    await addMember(w, A.id, person, 'editor')
    await gives(shop, person, 'editor')
    // as a viewer, so that the own role alone gives them what they have
    await w.t.admin`update memberships set role = 'viewer' where org_id = ${A.id} and user_id = ${person.userId}`
    const who = await signedIn(person)
    const may = async (rights: readonly string[]) => {
      await w.t.admin`delete from org_roles where org_id = ${A.id}`
      const roleId = Bun.randomUUIDv7()
      const list = [...rights]
      await w.t.admin`insert into org_roles (org_id, id, name, rights, known) values (${A.id}, ${roleId}, 'Shell', ${list}, ${list})`
      await w.t.admin`insert into org_role_grants (org_id, id, role_id, user_id) values (${A.id}, gen_random_uuid(), ${roleId}, ${person.userId})`
      return (await asks(who, SSH)).status
    }
    useOwnRolesSwitch((orgId) => orgId === A.id)
    try {
      expect(await may(['cowork.files.change', 'cowork.terminal'])).toBe(200)
      const it = await carried(who)
      for (const missing of ['cowork.files.change', 'cowork.terminal']) expect(await may(COWORK_RIGHTS.filter((right) => right !== missing))).toBe(403)
      expect(await it.ended).toBe('not_allowed')
    } finally {
      useOwnRolesSwitch(() => false)
      await w.t.admin`delete from org_roles where org_id = ${A.id}`
    }
  })

  test('tokens: of a person, of the organisation with a role that may, one that only looks, one that lacks the scope', async () => {
    const own = await mintToken(w, A.id, P.helper, ['workspaces:write'])
    const it = await carried(own)
    expect(there.ssh.at(-1)).toMatchObject({ holder: P.helper.userId, person: P.helper.userId })
    expect((await audits('workspace.tunnel_opened')).at(-1)).toMatchObject({ actor_type: 'api_token', actor_id: own.id })
    it.end()
    await it.ended

    const service = await mintToken(w, A.id, P.owner, ['workspaces:write'], { service: 'editor' })
    const build = await carried(service)
    // nobody's name is there, and it is not in the shells of whoever made it
    expect(there.ssh.at(-1)).toMatchObject({ holder: service.id, person: null })
    build.end()
    await build.ended
    expect((await asks(await mintToken(w, A.id, P.owner, ['workspaces:write'], { service: 'viewer' }), SSH)).status).toBe(403)

    const narrow = await callWith(copies[0]!.app, await mintToken(w, A.id, P.helper, ['workspaces:read']), 'POST', `/api/v1/orgs/${A.id}/workspaces/${shop}/tunnels`, { to: SSH })
    expect([narrow.status, narrow.text]).toEqual([403, expect.stringContaining('workspaces:write')])
    expect((await asks(await mintToken(w, c.orgB.id, P.outsider, ['workspaces:write']), SSH)).status).toBeOneOf([403, 404])
  })

  test('only what can be a key and a port, and a key of the person\'s own only where the organisation allows it', async () => {
    const who = await signedIn(P.owner)
    const rsa = (bits: number) => `ssh-rsa ${Buffer.concat(['ssh-rsa', Buffer.from([1, 0, 1]), randomBytes(bits / 8 + 1)].map((part) => { const data = Buffer.from(part as string); const size = Buffer.alloc(4); size.writeUInt32BE(data.length); return Buffer.concat([size, data]) })).toString('base64')}`
    for (const to of [
      { kind: 'ssh', key: 'ssh-ed25519 AAAA' }, { kind: 'ssh', key: `command="x" ${KEY}` }, { kind: 'ssh', key: `${KEY}\n${KEY}` }, { kind: 'ssh', key: rsa(1024), isOwn: true }, { kind: 'ssh', key: rsa(4096) }, { kind: 'ssh' },
      { kind: 'port', port: 80 }, { kind: 'port', port: 70_000 }, { kind: 'port', port: '5432' }, { kind: 'port', port: 5432, host: '10.0.0.1' }, { kind: 'shell' }, null,
    ]) expect([to, (await asks(who, to)).status]).toEqual([to, 400])
    const own = { kind: 'ssh', key: rsa(4096), isOwn: true }
    const refused = await asks(who, own)
    expect([refused.status, refused.body]).toMatchObject([403, { error: { details: { reason: 'own_keys' } } }])
    expect((await rules({ isOn: true, ownKeys: true })).status).toBe(200)
    const it = await carried(who, own)
    expect((await audits('workspace.tunnel_opened')).at(-1)!.details).toMatchObject({ is_own: true })
    // taken back while it is open
    await rules({ isOn: true, ownKeys: false })
    expect(await it.ended).toBe('off')
  })
})

describe('the rule of the organisation', () => {
  test('is for administrators, knows a change of somebody else, and is in the audit log', async () => {
    const path = `/api/v1/orgs/${A.id}/tunnel-rules`
    const now = await copies[0]!.app.call(P.admin, 'GET', path)
    const { revision, rules: read } = now.body as { revision: number; rules: unknown }
    expect([read, typeof revision]).toEqual([{ isOn: true, ownKeys: false }, 'number'])
    for (const person of [P.editor, P.viewer]) for (const [method, body, status] of [['GET', undefined, 200], ['PUT', { isOn: false, ownKeys: false }, 403]] as const) expect((await copies[0]!.app.call(person, method, path, body)).status).toBe(status)
    expect((await copies[0]!.app.call(P.outsider, 'GET', path)).status).toBe(404)
    for (const body of [{}, { isOn: 'no', ownKeys: false }, { isOn: true, ownKeys: true, more: 1 }]) expect((await rules(body)).status).toBe(400)
    const both = await Promise.all([rules({ isOn: true, ownKeys: true, revision }), rules({ isOn: false, ownKeys: false, revision }, P.owner)])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    await rules({ isOn: false, ownKeys: false })
    expect((await asks(await signedIn(P.owner), { kind: 'port', port: 5432 })).body).toMatchObject({ error: { code: 'forbidden', details: { reason: 'rules' } } })
    await rules({ isOn: true, ownKeys: false })
    expect((await audits('workspace.tunnel_rules_changed')).slice(-2).map(({ details, actor_id }) => [details, actor_id])).toEqual([[{ is_on: false, takes_own: false }, P.admin.userId], [{ is_on: true, takes_own: false }, P.admin.userId]])
  })
})

describe('whoever is there', () => {
  const HOUR = 3_600_000
  const visits = async (at: string) => (await w.t.admin`select user_id as id, last_at as at from tunnel_visits where org_id = ${A.id} and workspace_id = ${at}`) as Array<{ id: string; at: Date }>
  const isThere = (at: string, person: Person) => w.t.db.withOrg(A.id, (tx) => worksHere(tx, at, person.userId, new Date(w.clock.now)))

  test('counts as somebody who works there, from before the runner hears of them until a day after the line: then it gets what is theirs', async () => {
    const desk = await workspace('Desk Demo')
    await gives(desk, P.helper, 'editor')
    expect([await isThere(desk, P.helper), await visits(desk)]).toEqual([false, []])

    // a runner asks for what is theirs while the line still opens
    const atCall: boolean[] = []
    there.onSsh = async () => { atCall.push(await isThere(desk, P.helper)) }
    const it = await carried(await signedIn(P.helper), SSH, { at: desk })
    there.onSsh = null
    expect(atCall).toEqual([true])
    const [first] = await visits(desk)
    expect(first).toEqual({ id: P.helper.userId, at: new Date(w.clock.now) })

    // a line that is open for longer than a day is written down again, and not with each look at it
    w.clock.now += HOUR / 2
    await Bun.sleep(400)
    expect((await visits(desk))[0]!.at).toEqual(first!.at)
    w.clock.now += HOUR
    await until(async () => (await visits(desk))[0]!.at.getTime() === w.clock.now)
    it.end()
    await it.ended
    w.clock.now += 24 * HOUR - 1
    expect(await isThere(desk, P.helper)).toBe(true)
    w.clock.now += 1
    expect(await isThere(desk, P.helper)).toBe(false)

    // the list of the workspace comes first
    await w.t.admin`update tunnel_visits set last_at = ${new Date(w.clock.now)} where workspace_id = ${desk}`
    expect(await isThere(desk, P.helper)).toBe(true)
    await copies[0]!.app.call(P.owner, 'DELETE', `/api/v1/orgs/${A.id}/workspaces/${desk}/access/${P.helper.userId}`)
    expect(await isThere(desk, P.helper)).toBe(false)
  })

  test('at a port counts too; a token of the organisation is nobody, and not whoever made it; whoever is refused was not there', async () => {
    const desk = await workspace('Port Demo')
    await gives(desk, P.editor, 'editor')
    await gives(desk, P.viewer, 'viewer')
    const service = await mintToken(w, A.id, P.owner, ['workspaces:write'], { service: 'editor' })
    const build = await carried(service, SSH, { at: desk })
    expect(there.ssh.at(-1)).toMatchObject({ holder: service.id, person: null })
    expect((await asks(await signedIn(P.viewer), SSH, { at: desk })).status).toBe(403)
    expect(await visits(desk)).toEqual([])
    build.end()
    await build.ended
    const { ticket } = await ticketFor(await signedIn(P.editor), { kind: 'port', port: 5432 }, desk)
    expect(await line(ticket)).toMatchObject({ about: { what: 'postgres' } })
    expect((await visits(desk)).map(({ id }) => id)).toEqual([P.editor.userId])
  })

  test('is forgotten after two days, and with the workspace', async () => {
    const [old, late] = [await workspace('Old Demo'), await workspace('Late Demo')]
    const now = w.clock.now
    for (const [at, hours] of [[old, 48.1], [late, 47.9]] as const) {
      await w.t.admin`insert into tunnel_visits (org_id, workspace_id, user_id, last_at) values (${A.id}, ${at}, ${P.helper.userId}, ${new Date(now - hours * HOUR)})`
    }
    expect(await forgetVisits(w.t.db, new Date(now), 1)).toBeGreaterThanOrEqual(1)
    expect([await visits(old), (await visits(late)).length]).toEqual([[], 1])
    await w.t.admin`delete from workspaces where id = ${late}`
    expect(await visits(late)).toEqual([])
  })
})

describe('a right that is lost ends the line that is open', () => {
  /** One more person who works in the workspace, for a test that takes something from them. */
  const somebody = async () => {
    const person = await w.signIn(`cli4-some-${Bun.randomUUIDv7().slice(-8)}@a.test`)
    await addMember(w, A.id, person, 'editor')
    await gives(shop, person, 'editor')
    return person
  }
  const LOST: Array<[string, TunnelNo, (at: { person: Person; grantId: string; refreshToken: string }) => Promise<unknown>, (() => Promise<unknown>)?]> = [
    ['they only look from now on', 'not_allowed', ({ person }) => gives(shop, person, 'viewer')],
    ['they were taken out of the workspace', 'not_allowed', ({ person }) => copies[0]!.app.call(P.owner, 'DELETE', `/api/v1/orgs/${A.id}/workspaces/${shop}/access/${person.userId}`)],
    ['they left the organisation', 'not_allowed', ({ person }) => copies[0]!.app.call(P.owner, 'DELETE', `/api/v1/orgs/${A.id}/members/${person.userId}`)],
    ['the sign-in of the program was taken back', 'not_allowed', ({ grantId }) => w.t.admin`update oauth_grants set revoked_at = ${new Date(w.clock.now)}, revoked_reason = 'user' where id = ${grantId}`],
    ['they signed out on that computer', 'not_allowed', ({ refreshToken }) => revokeToken(w.t.db, refreshToken, null, new Date(w.clock.now))],
    ['the account was suspended', 'not_allowed', ({ person }) => w.t.admin`update users set suspended_at = ${new Date(w.clock.now)}, suspended_reason = 'test', suspended_by = 'test' where id = ${person.userId}`],
    ['the organisation was suspended', 'not_allowed', () => w.t.admin`update organizations set suspended_at = ${new Date(w.clock.now)}, suspended_reason = 'test', suspended_by = 'test' where id = ${A.id}`, () => w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${A.id}`],
    ['the own key of the organisation was refused', 'not_allowed', () => w.t.admin`update organizations set key_locked_at = ${new Date(w.clock.now)} where id = ${A.id}`, () => w.t.admin`update organizations set key_locked_at = null where id = ${A.id}`],
    ['an administrator switched it off', 'off', () => rules({ isOn: false, ownKeys: false }), () => rules({ isOn: true, ownKeys: false })],
    ['the operator switched it off', 'off', () => switched(false), () => switched(true)],
    ['they are in another network now', 'outside', async () => { outside.isOn = true }],
  ]
  for (const [what, why, take, back] of LOST) {
    test(what, async () => {
      const person = await somebody()
      const who = await signedIn(person)
      // SSH and a port, at both copies, and somebody else, who stays when it is about that person alone
      const lines = [await carried(who), await carried(who, { kind: 'port', port: 5432 }, { through: copies[1]! })]
      const other = await carried(await signedIn(P.helper))
      const overs = there.overs.length
      const unused = await ticketFor(who, { kind: 'port', port: 5432 })
      const [came, otherCame] = there.signIns.slice(-2)
      expect(came).toEqual({ user: person.userId, by: { grant: who.grantId, family: expect.any(String) }, isOwn: false })
      expect(await still([came, otherCame])).toEqual({ status: 200, may: [true, true] })
      await take({ person, grantId: who.grantId, refreshToken: who.refreshToken })
      expect(await Promise.all(lines.map(({ ended }) => ended))).toEqual([why, why])
      // the ticket of before is worth nothing now
      expect(await line(unused.ticket)).toEqual({ no: why })
      // what they left running ends as well when nobody is connected, but not because of where they are
      expect(await still([came, otherCame], { through: copies[1]! })).toEqual({ status: 200, may: why === 'outside' ? [true, true] : [false, !back] })
      if (back) {
        await back()
        expect(await other.ended).toBe(why)
        await until(() => there.overs.length === overs + 3)
        // what they started ends as well, but not for somebody who only went to another network
        expect(there.overs.slice(overs)).toEqual(Array(3).fill(why !== 'outside'))
      } else if (why === 'not_allowed') {
        await Bun.sleep(400)
        expect(other.why).toBeUndefined()
        // and the workspace hears that it was for this, so that their jobs end as well
        expect(there.overs.slice(overs)).toEqual([true, true])
      }
    })
  }

  test('signing out on one computer ends nothing on another one, which renewed its tokens meanwhile', async () => {
    const person = await somebody()
    const [here, elsewhere] = [await signedIn(person), await signedIn(person)]
    const lines = [await carried(here), await carried(elsewhere)]
    const now = new Date(w.clock.now)
    const meta = { ip: '203.0.113.9', userAgent: null, requestId: 'renews' }
    expect(await refreshTokens(w.t.db, { refreshToken: elsewhere.refreshToken, clientId: 'nexgile-desktop-cloud', resource: null, scopes: null, now, lifetimes: DEFAULT_TEST_LIFETIMES, audit: createAuditSink({ db: w.t.db, env: 'test' }), meta })).toMatchObject({ ok: true })
    await revokeToken(w.t.db, here.refreshToken, null, now)
    expect(await lines[0]!.ended).toBe('not_allowed')
    await Bun.sleep(400)
    expect(lines[1]!.why).toBeUndefined()
    lines[1]!.end()
    // a token that is renewed belongs to the same sign-in
    const again = await carried(await signedIn(person))
    again.end()
    expect(await again.ended).toBeNull()
  })

  test('the organisation asks for its own sign-in from now on', async () => {
    const person = await somebody()
    const it = await carried(await signedIn(person))
    const [domain, provider] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const empty = Buffer.alloc(32)
    await w.t.admin`insert into org_domains (id, org_id, domain, token_hash, token_enc, state, verified_at) values (${domain}, ${A.id}, 'a.test', ${empty}, ${empty}, 'verified', now())`
    await w.t.admin`
      insert into org_identity_providers (id, org_id, kind, display_name, state, oidc_issuer, oidc_client_id, oidc_client_secret_enc, tested_at, enforced)
      values (${provider}, ${A.id}, 'oidc', 'Made-up sign-in', 'active', 'https://idp.shop.example', 'nexgile', ${empty}, now(), true)`
    try {
      expect(await it.ended).toBe('not_allowed')
    } finally {
      await w.t.admin`delete from org_identity_providers where id = ${provider}`
      await w.t.admin`delete from org_domains where id = ${domain}`
    }
  })

  test('within five seconds, as the service runs', async () => {
    const through = await copy(undefined)
    const person = await somebody()
    const it = await carried(await signedIn(person), SSH, { through })
    const began = performance.now()
    await gives(shop, person, 'viewer')
    expect(await it.ended).toBe('not_allowed')
    expect(performance.now() - began).toBeLessThan(5_000)
    copies.pop()!.stop()
  })

  test('a token that was revoked, or whose time is over', async () => {
    for (const how of ['revoked', 'over'] as const) {
      const token = await mintToken(w, A.id, P.helper, ['workspaces:write'], { expiresInMs: 3_600_000 })
      const it = await carried(token)
      if (how === 'revoked') await w.t.admin`update api_tokens set revoked_at = ${new Date(w.clock.now)}, revoked_reason = 'revoked' where id = ${token.id}`
      else w.clock.now += 3_700_000
      expect(await it.ended).toBe('not_allowed')
    }
  })

  test('the runner asks for its own workspace alone, and only in words that it got from us', async () => {
    const other = await workspace('Another one')
    await carried(await signedIn(P.helper))
    await carried(await signedIn(P.owner))
    const [helper, owner] = there.signIns.slice(-2)
    expect(await still([helper, owner])).toEqual({ status: 200, may: [true, true] })
    // the helper was never added to the other one
    expect(await still([helper, owner], { at: other })).toEqual({ status: 200, may: [false, true] })
    // somebody else's sign-in under the helper's name
    expect((await still([{ ...helper, by: owner!.by }, { ...owner, user: P.outsider.userId }])).may).toEqual([false, false])
    for (const wrong of [[], [{}], [{ ...helper, more: 1 }], Array(129).fill(helper), ['x']]) expect((await still(wrong)).status).toBe(400)
    const stranger = await copies[0]!.app.request('/internal/v1/runner/tunnels', { listener: 'internal', method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer nrs_wrong' }, body: JSON.stringify({ signIns: [helper] }) })
    expect(stranger.status).toBe(401)
  })

  test('with an own key and with tokens, too', async () => {
    const own = await mintToken(w, A.id, P.helper, ['workspaces:write'])
    const service = await mintToken(w, A.id, P.owner, ['workspaces:write'], { service: 'editor' })
    await rules({ isOn: true, ownKeys: true })
    for (const [who, to] of [[own, { ...SSH, isOwn: true }], [own, SSH], [service, SSH]] as const) await carried(who, to)
    const came = there.signIns.slice(-3)
    expect(came).toEqual([{ user: P.helper.userId, by: { token: own.id }, isOwn: true }, { user: P.helper.userId, by: { token: own.id }, isOwn: false }, { user: P.owner.userId, by: { token: service.id }, isOwn: false }])
    expect((await still(came)).may).toEqual([true, true, true])
    await rules({ isOn: true, ownKeys: false })
    expect((await still(came)).may).toEqual([false, true, true])
    await w.t.admin`update api_tokens set revoked_at = ${new Date(w.clock.now)}, revoked_reason = 'revoked' where id = ${service.id}`
    expect((await still(came)).may).toEqual([false, true, false])
  })

  test('the database away for a moment ends no line', async () => {
    const it = await carried(await signedIn(P.helper))
    const refused = await whileDbAway(w.t.db, (name) => name === 'tunnels.may', async () => { await Bun.sleep(600) })
    expect(refused.length).toBeGreaterThan(1)
    it.say('still here')
    await until(() => it.heard.endsWith('still here'))
    expect(it.why).toBeUndefined()
  })
})

describe('the door', () => {
  const socket = (headers: Record<string, string> = {}, through = copies[0]!) => {
    const ws = new WebSocket(`${through.url.replace('http', 'ws')}${TUNNEL_LINE_PATH}`, { headers } as never)
    ws.binaryType = 'nodebuffer'
    const said: string[] = []
    ws.addEventListener('message', ({ data }) => said.push(String(data)))
    const closed = new Promise<number>((resolve) => ws.addEventListener('close', ({ code }) => resolve(code)))
    const ready = new Promise<void>((resolve) => { ws.addEventListener('open', () => resolve()); ws.addEventListener('close', () => resolve()) })
    return { ws, said, closed, ready }
  }
  const hello = (ticket: string) => JSON.stringify({ t: 'hello', version: 1, ticket })

  test('a page, a plain request and whoever says something else first do not come in', async () => {
    expect((await fetch(`${copies[0]!.url}${TUNNEL_LINE_PATH}`)).status).toBe(426)
    let isIn = false
    const page = socket({ origin: BASE })
    page.ws.addEventListener('open', () => { isIn = true })
    await page.closed
    expect(isIn).toBe(false)
    const { ticket } = await ticketFor(await signedIn(P.owner), { kind: 'port', port: 5432 })
    for (const first of ['', 'hello', '{"t":"hello"}', hello('x'), JSON.stringify({ t: 'hello', version: 2, ticket }), JSON.stringify({ t: 'hello', version: 1, ticket, more: true }), Buffer.from(hello(ticket)), 'x'.repeat(20_000)]) {
      const it = socket()
      await it.ready
      it.ws.send(first as string)
      expect([String(first).slice(0, 40), await it.closed]).toEqual([String(first).slice(0, 40), 4000])
      expect(it.said).toHaveLength(1)
    }
    const before = there.asked.length
    // who talks before the other end is there, and who says what it may not while it is
    for (const next of [Buffer.from('early')]) {
      const it = socket()
      await it.ready
      it.ws.send(hello(ticket))
      it.ws.send(next)
      expect(await it.closed).toBe(4000)
    }
    for (const next of ['{"t":"open"}', 'x', Buffer.alloc(TUNNEL_LINE.frameBytes + 1)]) {
      const it = socket()
      await it.ready
      it.ws.send(hello(ticket))
      await until(() => it.said.some((one) => one.includes('"open"')))
      it.ws.send(next as string)
      expect(await it.closed).toBeOneOf([4000, 1006, 1009])
    }
    expect(there.asked.length).toBeGreaterThan(before)
  })

  test('whoever says nothing is closed after five seconds', async () => {
    const through = await copy({ helloMs: 300 })
    const it = socket({}, through)
    expect(await it.closed).toBe(4000)
    copies.pop()!.stop()
  })

  test('a ticket that is none of ours, was changed, or is over opens nothing', async () => {
    const who = await signedIn(P.owner)
    const { ticket } = await ticketFor(who, { kind: 'port', port: 5432 })
    const [head, body, mark] = ticket.split('.') as [string, string, string]
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>
    const changed = Buffer.from(JSON.stringify({ ...claims, to: { kind: 'port', port: 6001 } })).toString('base64url')
    // signed by the platform for something else
    const iat = Math.floor(w.clock.now / 1_000)
    const other = await w.deps.keys.signing.sign({ ...claims, iss: BASE, aud: `nexgile-runner:${shop}`, iat, exp: iat + 60 }, { typ: 'at+jwt', maxLifetimeSeconds: 60 })
    for (const wrong of [`${head}.${changed}.${mark}`, `${head}.${body}.`, other, who.headers.authorization!.slice(7), 'x'.repeat(50)]) expect(await line(wrong)).toEqual({ no: 'ticket' })
    const ssh = await ticketFor(who, SSH)
    w.clock.now += (TUNNEL_LIMITS.sshSeconds + 10) * 1_000
    expect(await line(ssh.ticket)).toEqual({ no: 'ticket' })
    expect(await line(ticket, { look: true })).toMatchObject({ about: {} })
    w.clock.now += TUNNEL_LIMITS.portSeconds * 1_000
    expect(await line(ticket)).toEqual({ no: 'ticket' })
  })

  test('a copy that stops sends its programs to another one', async () => {
    const through = await copy()
    const who = await signedIn(P.owner)
    const it = await carried(who, SSH, { through })
    through.tunnels.close()
    expect(await it.ended).toBe('moving')
    const { ticket } = await ticketFor(who, SSH)
    expect(await line(ticket, { through })).toEqual({ no: 'unreachable' })
    expect(await line(ticket)).toMatchObject({ about: { user: 'nexgile' } })
    copies.pop()!.stop()
  })
})

describe('the workspace', () => {
  test('that sleeps starts, and whoever waits hears it', async () => {
    const id = await workspace('sleeper')
    expect((await copies[0]!.app.call(P.owner, 'POST', `/api/v1/orgs/${A.id}/workspaces/${id}/stop`)).status).toBeLessThan(300)
    await settle(id)
    const { ticket } = await ticketFor(await signedIn(P.owner), SSH, id)
    // an editor that connects again by itself says so, and leaves it asleep
    expect(await line(ticket, { wake: false })).toEqual({ no: 'asleep' })
    expect((await w.t.admin`select desired_state from workspaces where id = ${id}`)[0]).toEqual({ desired_state: 'stopped' })
    let waking = 0
    const made = line(ticket, { onWaking: () => { waking += 1 } })
    await until(() => waking === 1)
    await settle(id)
    expect(await made).toMatchObject({ about: { hostKey: HOST_KEY } })
    expect(await line((await ticketFor(await signedIn(P.owner), SSH, id)).ticket, { wake: false })).toMatchObject({ about: { hostKey: HOST_KEY } })
  })

  test('that starts at this moment: whoever lost the right meanwhile does not come in', async () => {
    const id = await workspace('slow')
    await gives(id, P.helper, 'editor')
    await copies[0]!.app.call(P.owner, 'POST', `/api/v1/orgs/${A.id}/workspaces/${id}/stop`)
    await settle(id)
    const { ticket } = await ticketFor(await signedIn(P.helper), SSH, id)
    let isWaking = false
    const made = line(ticket, { onWaking: () => { isWaking = true } })
    await until(() => isWaking)
    await gives(id, P.helper, 'viewer')
    await Bun.sleep(1_100)
    const before = there.ssh.length
    await settle(id)
    expect(await made).toEqual({ no: 'not_allowed' })
    expect(there.ssh).toHaveLength(before)
  })

  test('with a runner from before this says so; one that was deleted is gone', async () => {
    there.isOld = true
    expect(await line((await ticketFor(await signedIn(P.owner), SSH)).ticket)).toEqual({ no: 'workspace_outdated' })
    there.isOld = false
    const id = await workspace('short')
    const who = await signedIn(P.owner)
    const { ticket } = await ticketFor(who, SSH, id)
    const it = await carried(who, SSH, { at: id })
    expect((await copies[0]!.app.call(P.owner, 'DELETE', `/api/v1/orgs/${A.id}/workspaces/${id}`, { confirmName: 'short' })).status).toBeLessThan(300)
    await settle(id)
    expect(await it.ended).toBe('workspace_gone')
    expect(await line(ticket)).toEqual({ no: 'workspace_gone' })
  })

  test('is reached, and the machine of one of its threads is not, whoever asks and whatever they have from before', async () => {
    const machine = await workspace('machine')
    const who = await signedIn(P.owner)
    const { ticket } = await ticketFor(who, SSH, machine)
    const it = await carried(who, SSH, { at: machine })
    const came = there.signIns.at(-1)
    await w.t.admin`delete from workspace_access where workspace_id = ${machine}`
    await w.t.admin`update workspaces set kind = 'thread', thread_of = ${shop} where id = ${machine}`
    expect(await it.ended).toBe('not_allowed')
    const no = await asks(who, SSH, { at: machine })
    expect([no.status, no.body]).toMatchObject([409, { error: { code: 'conflict', details: { reason: 'thread_machine' } } }])
    expect((await asks(who, { kind: 'port', port: 5432 }, { at: machine })).status).toBe(409)
    // who is not in the workspace hears no more than about the workspace itself
    expect((await asks(await signedIn(P.stranger), SSH, { at: machine })).status).toBe(403)
    expect((await asks(await signedIn(P.outsider), SSH, { at: machine })).status).toBe(404)
    expect(await line(ticket)).toEqual({ no: 'not_allowed' })
    expect((await still([came], { at: machine })).may).toEqual([false])
  })

  test('whose runner goes away without a word starts again by itself: it was not stopped, and nobody has to ask for it', async () => {
    const id = await workspace('dies')
    const who = await signedIn(P.owner)
    const it = await carried(who, SSH, { at: id })
    for (const socket of there.sockets) socket.destroy()
    expect(await it.ended).toBe('lost')
    // the next container is not there yet: an editor that connects again by itself waits for it
    await w.t.admin`update workspaces set state = 'starting' where id = ${id}`
    let waking = 0
    const again = line((await ticketFor(who, SSH, id)).ticket, { wake: false, onWaking: () => { waking += 1 } })
    await until(() => waking > 0)
    await w.t.admin`update workspaces set state = 'running' where id = ${id}`
    expect(await again).toMatchObject({ about: { user: 'nexgile' } })
  })

  for (const [wanted, why] of [['stopped', 'workspace_stopped'], ['deleted', 'workspace_gone']] as const) {
    test(`that is ${wanted} says so on every line, also when its runner is gone before it can say anything`, async () => {
      const id = await workspace(wanted)
      const it = await carried(await signedIn(P.owner), SSH, { at: id })
      await w.t.admin`update workspaces set desired_state = ${wanted} where id = ${id}`
      for (const socket of there.sockets) socket.destroy()
      expect(await it.ended).toBe(why)
    })
  }

  test('that refuses the program because its clock is wrong is asked again with the time of the database (LST-4)', async () => {
    const right = w.deps.keys.runnerClock
    try {
      for (const offMs of [600_000, -300_000]) {
        w.deps.keys.runnerClock = new RunnerClock(() => w.clock.now + offMs, async () => new Date(w.clock.now))
        expect(await line((await ticketFor(await signedIn(P.owner), SSH)).ticket)).toMatchObject({ about: { hostKey: HOST_KEY } })
      }
    } finally {
      w.deps.keys.runnerClock = right
    }
  })

  test('that is stopping at this moment is waited for, and started again for a person', async () => {
    const id = await workspace('leaves')
    const { ticket } = await ticketFor(await signedIn(P.owner), SSH, id)
    there.isLeaving = true
    let waking = 0
    const made = line(ticket, { onWaking: () => { waking += 1 } })
    await until(() => waking > 0)
    there.isLeaving = false
    expect(await made).toMatchObject({ about: { user: 'nexgile' } })
  })
})
