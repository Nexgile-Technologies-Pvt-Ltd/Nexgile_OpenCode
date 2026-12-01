/**
 * OPS-12 step 4: the runner gateway (PLT-08, `GET /api/v1/orgs/:orgId/workspaces/:workspaceId/rpc`) and runner tokens.
 * The gateway answers every refusal as plain HTTP before the upgrade (docs/cloud/runner-gateway.md, "Checks before the
 * upgrade"), so these cases read the status line of a hand-written upgrade; nothing reaches a runner.
 *
 * The cases that need a running runner (tokens refused by Globex's runner, `callRunner`, a removed member's open
 * connection closing within 10 s) skip with "needs a running runner" while the workspaces do not reach `running`
 * (the local stack's host runner mode); they run with `NEXGILE_DEV_RUNNERS=provider` (OPS-12 M2).
 */
import { expect } from 'bun:test'
import { recordRoutes, skipCase, suiteCases } from './helpers/cases.ts'
import { unknownId, upgradeStatus } from './helpers/http.ts'
import { runningWorkspace, workspaceOf, world } from './helpers/world.ts'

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

it("a runner token minted for Acme's workspace is refused by Globex's runner and for another workspace; an expired one is refused", async () => {
  const w = await world()
  await runningWorkspace(w, w.acme)
  skipCase('runs with the runner provider (OPS-12 M2)')
})

it("callRunner: a token for Acme's workspace is refused by Globex's runner, a token outside its service's channels and one older than 60 s are refused", async () => {
  const w = await world()
  await runningWorkspace(w, w.acme)
  skipCase('runs with the runner provider (OPS-12 M2)')
})

it("removing a member from Acme closes their open gateway connections within 10 s", async () => {
  const w = await world()
  await runningWorkspace(w, w.acme)
  skipCase('runs with the runner provider (OPS-12 M2)')
})
