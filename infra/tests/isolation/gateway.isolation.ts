/**
 * OPS-12 step 4: the runner gateway (PLT-08, `GET /api/v1/orgs/:orgId/workspaces/:workspaceId/rpc`) and runner tokens.
 * The gateway answers every refusal as plain HTTP before the upgrade (docs/cloud/runner-gateway.md, "Checks before the
 * upgrade"), so these cases read the status line of a hand-written upgrade; nothing reaches a runner.
 *
 * With a running runner (OPS-12 M2, `NEXGILE_DEV_RUNNERS=provider`; they skip with "needs a running runner"
 * otherwise), tokens built by hand with the platform's signing key (helpers/sign-token.ts) go straight to each
 * runner's RPC port, as the gateway and `callRunner` send them:
 * - a runner access token for Acme's workspace is refused by Globex's runner, and for another workspace or runner
 *   instance, expired, or used a second time;
 * - a `callRunner` token is refused by the other organisation's runner and when older than 60 s, and the runner
 *   refuses a channel outside its service's `PLATFORM_SERVICES` entry even though the token is signed correctly;
 * - removing a member closes their open gateway connections within 10 s, and they cannot connect again.
 */
import { expect } from 'bun:test'
import { PLATFORM_CALL_MAX_LIFETIME_SECONDS, PLATFORM_CALL_TOKEN_TYP, RUNNER_ACCESS_TOKEN_TYP, RUNNER_TOKEN_MAX_LIFETIME_SECONDS } from '@nexgile/platform-client/internal'
import { GatewayRpc } from '../../load/driver/gateway.ts'
import { recordRoutes, skipCase, suiteCases } from './helpers/cases.ts'
import { call, unknownId, upgradeStatus } from './helpers/http.ts'
import { runnerHandshake, runnerOf, type HandshakeOutcome, type RunnerEndpoint } from './helpers/runners.ts'
import { ensureLocalMember, RUNNER_CASE_TIMEOUT_MS, runningWorkspace, signPlatformToken, workspaceOf, world, type World } from './helpers/world.ts'

const it = suiteCases('gateway')
const RPC = 'GET /api/v1/orgs/:orgId/workspaces/:workspaceId/rpc'
const rpcPath = (orgId: string, workspaceId: string) => `/api/v1/orgs/${orgId}/workspaces/${workspaceId}/rpc`

it("an upgrade with Globex's session to Acme's workspace is refused before any RPC (404, as for a workspace that does not exist)", async () => {
  const w = await world()
  const id = workspaceOf(w.acme)
  const origin = w.target.web
  // Under Acme's organisation, under Globex's own (mixed ids), and the same with a workspace nobody has
  expect(await upgradeStatus(w.target, rpcPath(w.acme.id, id), { cookie: w.globex.owner.cookie, origin })).toBe(404)
  expect(await upgradeStatus(w.target, rpcPath(w.globex.id, id), { cookie: w.globex.owner.cookie, origin })).toBe(404)
  expect(await upgradeStatus(w.target, rpcPath(w.globex.id, unknownId()), { cookie: w.globex.owner.cookie, origin })).toBe(404)
  for (const who of [w.globex.member, w.globex.viewer]) expect(await upgradeStatus(w.target, rpcPath(w.acme.id, id), { cookie: who.cookie, origin })).toBe(404)
  recordRoutes('gateway', [RPC])
})

it('an upgrade with a foreign Origin, or none, is refused (403) even with the owner\'s own session', async () => {
  const w = await world()
  const id = workspaceOf(w.acme)
  for (const origin of ['https://evil.example', 'http://localhost:5181', 'null']) {
    expect([origin, await upgradeStatus(w.target, rpcPath(w.acme.id, id), { cookie: w.acme.owner.cookie, origin })]).toEqual([origin, 403])
  }
  expect(await upgradeStatus(w.target, rpcPath(w.acme.id, id), { cookie: w.acme.owner.cookie, origin: null })).toBe(403)
  recordRoutes('gateway', [RPC])
})

it('an upgrade without a session is refused (401)', async () => {
  const w = await world()
  const id = workspaceOf(w.acme)
  expect(await upgradeStatus(w.target, rpcPath(w.acme.id, id), { cookie: null, origin: w.target.web })).toBe(401)
  // A session cookie of another site's shape is no session either
  expect(await upgradeStatus(w.target, rpcPath(w.acme.id, id), { cookie: 'nx_session=forged-value', origin: w.target.web })).toBe(401)
  recordRoutes('gateway', [RPC])
})

it("Acme's owner passes the same checks (the refusals above are the isolation, not a broken route)", async () => {
  const w = await world()
  const id = workspaceOf(w.acme)
  const status = await upgradeStatus(w.target, rpcPath(w.acme.id, id), { cookie: w.acme.owner.cookie, origin: w.target.web })
  // 101 when a runner answers; otherwise the workspace's own state (409, 503), never a refusal of the person
  expect([401, 403, 404]).not.toContain(status)
})

/** Both organisations' runners, started if needed; skips without the runner provider. */
async function bothRunners(w: World): Promise<{ acme: RunnerEndpoint; globex: RunnerEndpoint }> {
  if (!w.target.local) skipCase('tokens are built by hand only against the local stack (staging: OPS-12 M3)')
  await runningWorkspace(w, w.acme)
  await runningWorkspace(w, w.globex)
  const acme = await runnerOf(w.acme.workspaceId!)
  const globex = await runnerOf(w.globex.workspaceId!)
  if (!acme || !globex) skipCase('needs a running runner: Docker shows no ready runner container for the workspaces')
  return { acme, globex }
}

/** A runner access token as the gateway mints it (PLT-08/PLT-09's claims), with `over` changed. */
function runnerToken(w: World, acme: RunnerEndpoint, over: Record<string, unknown> = {}): string {
  const ws = w.acme.workspaceId!
  return signPlatformToken(w.target, { aud: `nexgile-runner:${ws}`, sub: w.acme.owner.userId, org: w.acme.id, ws, rid: acme.rid, role: 'owner', name: 'Isolation', cid: `iso-${crypto.randomUUID().slice(0, 8)}`, scope: 'rpc', jti: crypto.randomUUID(), ...over }, RUNNER_ACCESS_TOKEN_TYP, RUNNER_TOKEN_MAX_LIFETIME_SECONDS).token
}

/** A platform-call token as `callRunner` mints it (PLT-15's `PlatformCallClaims`) for the `test` service, with `over` changed. */
function platformCallToken(w: World, acme: RunnerEndpoint, over: Record<string, unknown> = {}): string {
  const ws = w.acme.workspaceId!
  return signPlatformToken(w.target, { aud: `nexgile-runner:${ws}`, sub: 'platform:test', act: { sub: w.acme.owner.userId }, org: w.acme.id, ws, rid: acme.rid, scope: 'platform_call', jti: crypto.randomUUID(), ...over }, PLATFORM_CALL_TOKEN_TYP, PLATFORM_CALL_MAX_LIFETIME_SECONDS).token
}

const refusedHow = (o: HandshakeOutcome) => (o.accepted ? 'accepted' : o.how)

it("a runner token minted for Acme's workspace is refused by Globex's runner, for another workspace, expired, and a second time", async () => {
  const w = await world()
  const { acme, globex } = await bothRunners(w)
  const ws = w.acme.workspaceId!
  const now = Math.floor(Date.now() / 1000)
  const other = unknownId()
  const replayed = runnerToken(w, acme)
  const cases: Array<[string, HandshakeOutcome]> = [
    ["Acme's token at Globex's runner", await runnerHandshake(globex, runnerToken(w, acme), ws)],
    ['a token for another workspace', await runnerHandshake(acme, runnerToken(w, acme, { aud: `nexgile-runner:${other}`, ws: other }), ws)],
    ['a token for another runner instance', await runnerHandshake(acme, runnerToken(w, acme, { rid: unknownId() }), ws)],
    ['an expired token', await runnerHandshake(acme, runnerToken(w, acme, { iat: now - 120, exp: now - 60 }), ws)],
  ]
  // The same token twice: the first is the positive control (and answers a call), the second is refused (its jti)
  const first = await runnerHandshake(acme, replayed, ws)
  expect(first.accepted).toBe(true)
  if (first.accepted) {
    expect((await first.session.invoke('server:getStatus')).error).toBeUndefined()
    await first.session.close()
  }
  cases.push(['the same token a second time', await runnerHandshake(acme, replayed, ws)])
  expect(cases.map(([label, o]) => [label, refusedHow(o)])).toEqual(cases.map(([label]) => [label, 'error AUTH_FAILED']))
}, RUNNER_CASE_TIMEOUT_MS)

it("callRunner: a token for Acme's workspace is refused by Globex's runner, outside its service's channels and when older than 60 s", async () => {
  const w = await world()
  const { acme, globex } = await bothRunners(w)
  const ws = w.acme.workspaceId!
  const now = Math.floor(Date.now() / 1000)
  expect(refusedHow(await runnerHandshake(globex, platformCallToken(w, acme), ws))).toBe('error AUTH_FAILED')
  expect(refusedHow(await runnerHandshake(acme, platformCallToken(w, acme, { iat: now - 120, exp: now - 60 }), ws))).toBe('error AUTH_FAILED')
  const own = await runnerHandshake(acme, platformCallToken(w, acme), ws)
  expect(own.accepted).toBe(true)
  if (!own.accepted) return
  try {
    // Its service's channel passes the runner's guard (this runner registers no test handlers, so CHANNEL_NOT_FOUND);
    // any channel outside PLATFORM_SERVICES' entry for the service is refused before a handler is looked up
    expect(await own.session.invoke('test:echo', 'isolation')).toEqual({ error: 'CHANNEL_NOT_FOUND' })
    for (const channel of ['server:getStatus', 'sessions:get', 'settings:setupLlmConnection']) expect([channel, (await own.session.invoke(channel)).error]).toEqual([channel, 'NOT_OFFERED_IN_CLOUD'])
  } finally {
    await own.session.close()
  }
}, RUNNER_CASE_TIMEOUT_MS)

const REMOVED = { email: 'removal@isolation.test', name: 'Isolation Removal' }

it('removing a member from Acme closes their open gateway connections within 10 s, and they cannot connect again', async () => {
  const w = await world()
  if (!w.target.local) skipCase('the removed member is made by the seeds locally (staging: OPS-12 M3)')
  const ws = await runningWorkspace(w, w.acme)
  const person = await ensureLocalMember(w.target, w.acme.slug, REMOVED.email, REMOVED.name, 'editor')
  const access = await call(w.target, w.acme.owner, 'PUT', `/api/v1/orgs/${w.acme.id}/workspaces/${ws}/access/${person.userId}`, { role: 'editor' })
  expect(access.status).toBeLessThan(300)
  const closes: Array<{ ms: number; code: number; reason: string }> = []
  let removedAt = 0
  const tabs: GatewayRpc[] = []
  for (let i = 0; i < 2; i++) {
    tabs.push(await GatewayRpc.open({ base: w.target.web, orgId: w.acme.id, workspaceId: ws, cookie: person.cookie, onUnexpectedClose: (close) => closes.push({ ms: performance.now() - removedAt, code: close.code, reason: close.reason }) }))
  }
  try {
    for (const tab of tabs) expect(await tab.invoke('server:getStatus')).toBeTruthy()
    removedAt = performance.now()
    const removed = await call(w.target, w.acme.owner, 'DELETE', `/api/v1/orgs/${w.acme.id}/members/${person.userId}`)
    expect(removed.status).toBeLessThan(300)
    while (closes.length < tabs.length && performance.now() - removedAt < 15_000) await Bun.sleep(100)
    // PLT-04's `membership_changed` re-checks the person's connections: 4106 `access_removed` (runner-gateway.md)
    expect(closes.map((c) => [c.code, c.reason, c.ms <= 10_000])).toEqual([[4106, 'access_removed', true], [4106, 'access_removed', true]])
    // Signed in still, but no longer a member: the upgrade answers as for a workspace that does not exist
    expect(await upgradeStatus(w.target, rpcPath(w.acme.id, ws), { cookie: person.cookie, origin: w.target.web })).toBe(404)
  } finally {
    for (const tab of tabs) await tab.close()
  }
  recordRoutes('gateway', [RPC, 'DELETE /api/v1/orgs/:orgId/members/:userId', 'PUT /api/v1/orgs/:orgId/workspaces/:workspaceId/access/:userId'])
}, RUNNER_CASE_TIMEOUT_MS)
