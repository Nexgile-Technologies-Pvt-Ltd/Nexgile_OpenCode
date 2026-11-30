/**
 * PLT-10 M1 against PostgreSQL: AuditSink rows in a real database.
 * - text PostgreSQL would refuse (NUL, unpaired surrogates) still gives a row (T21: an action never goes unrecorded);
 * - an organisation route's success row is part of its transaction: a failed audit write rolls the change back;
 * - in production, details that miss their schema are stored as { invalidDetails: true } and the request succeeds;
 * - auditRunnerEventSink writes a runner row with the event's person.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { defineRoute } from '@nexgile/platform-client'
import { z } from 'zod'
import { auditSinkHook } from '../src/audit/route-hook.ts'
import { auditRunnerEventSink } from '../src/audit/runner-event-sink.ts'
import { auditMetricsFor, AuditDetailsInvalidError, createAuditSink } from '../src/audit/sink.ts'
import { orgScope } from '../src/authz/authorize.ts'
import type { HandlerDef } from '../src/http/bind-routes.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'auditsink')
}, 60_000)
afterAll(async () => w?.close())

/** A rename route that names a route-level audit action, so the binder writes the success row in its transaction. */
const probeRename = defineRoute({
  id: 'probe.rename',
  method: 'POST',
  path: '/api/v1/orgs/:orgId/probe-rename',
  params: z.strictObject({ orgId: z.uuid() }),
  body: z.strictObject({ name: z.string().min(1).max(80), badDetails: z.boolean().optional() }),
  response: z.strictObject({ ok: z.literal(true) }),
  auth: 'session',
  scope: 'org',
})

const probeHandler: HandlerDef = {
  authz: { action: 'org.update', orgFrom: 'params.orgId' },
  rateLimit: { key: 'user', limit: 1000, windowSeconds: 60 },
  audit: 'org.updated',
  handle: async (rctx, input) => {
    const body = input.body as { name: string; badDetails?: boolean }
    const { tx } = orgScope(rctx)
    await tx.sql`update organizations set name = ${body.name} where id = ${tx.orgId}`
    rctx.audit.target = { org_id: tx.orgId }
    rctx.audit.details = body.badDetails ? { fields: ['colour'] } : { fields: ['name'] }
    return { ok: true }
  },
}

async function orgName(id: string): Promise<string> {
  const [row] = await w.t.admin`select name from organizations where id = ${id}`
  return row.name as string
}

async function rows(action: string, orgId: string | null) {
  return orgId
    ? w.t.admin`select actor_type, actor_id, target_type, target_id, outcome, user_agent, details from audit_events where action = ${action} and org_id = ${orgId} order by occurred_at, id`
    : w.t.admin`select actor_type, actor_id, target_type, target_id, outcome, request_id, user_agent, details from audit_events where action = ${action} and org_id is null order by occurred_at, id`
}

describe('AuditSink rows (PostgreSQL)', () => {
  test('NUL and unpaired surrogates in details and text fields still give a row, with U+FFFD in their place', async () => {
    const sink = createAuditSink({ db: w.t.db, env: 'test' })
    const marker = `nul-${Date.now()}`
    await sink.record({
      action: 'user.disabled',
      orgId: null,
      actor: { type: 'operator', id: 'ops\u0000' },
      target: { type: 'user', id: ctx.members.A.viewer.userId },
      outcome: 'success',
      details: { reason: `${marker} Evil\u0000Corp \ud800 👋🏽 مرحبا` },
      requestId: 'req\u0000',
      userAgent: 'agent\udc00',
    })
    const found = (await rows('user.disabled', null)).filter((r: { details: { reason: string } }) => r.details.reason.startsWith(marker))
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ actor_id: 'ops�', request_id: 'req�', user_agent: 'agent�' })
    expect(found[0].details.reason).toBe(`${marker} Evil�Corp � 👋🏽 مرحبا`)
  })

  test("an organisation route's success row is written in its transaction, with the caller's user agent", async () => {
    const app = w.app({ routes: { 'probe.rename': probeRename }, handlers: { 'probe.rename': probeHandler } })
    const before = (await rows('org.updated', ctx.orgA.id)).length
    const res = await app.call(ctx.members.A.admin, 'POST', `/api/v1/orgs/${ctx.orgA.id}/probe-rename`, { name: 'Renamed A' }, { 'user-agent': 'probe-agent/1' })
    expect(res.status).toBe(200)
    expect(await orgName(ctx.orgA.id)).toBe('Renamed A')
    const after = await rows('org.updated', ctx.orgA.id)
    expect(after.length).toBe(before + 1)
    expect(after.at(-1)).toMatchObject({ actor_type: 'user', actor_id: ctx.members.A.admin.userId, target_type: 'organization', target_id: ctx.orgA.id, outcome: 'success', user_agent: 'probe-agent/1', details: { fields: ['name'] } })
  })

  test('a failed audit write rolls the change back: 500, the name unchanged, no success row', async () => {
    const app = w.app({ routes: { 'probe.rename': probeRename }, handlers: { 'probe.rename': probeHandler } })
    const name = await orgName(ctx.orgA.id)
    const before = await rows('org.updated', ctx.orgA.id)
    const res = await app.call(ctx.members.A.admin, 'POST', `/api/v1/orgs/${ctx.orgA.id}/probe-rename`, { name: 'Must Not Stick', badDetails: true })
    expect(res.status).toBe(500)
    expect(await orgName(ctx.orgA.id)).toBe(name)
    expect((await rows('org.updated', ctx.orgA.id)).length).toBe(before.length)
  })

  test('in production, details that miss their schema are stored as { invalidDetails: true }, counted, and the request succeeds', async () => {
    const registry = new MetricsRegistry()
    const logger = createCapturingLogger({ env: 'production', version: 'test' }).logger
    const sink = createAuditSink({ db: w.t.db, env: 'production', registry, logger })
    const app = w.app({ routes: { 'probe.rename': probeRename }, handlers: { 'probe.rename': probeHandler }, deps: { auditSink: sink, audit: auditSinkHook(sink, logger) } })
    const res = await app.call(ctx.members.B.admin, 'POST', `/api/v1/orgs/${ctx.orgB.id}/probe-rename`, { name: 'Renamed B', badDetails: true })
    expect(res.status).toBe(200)
    expect(await orgName(ctx.orgB.id)).toBe('Renamed B')
    expect((await rows('org.updated', ctx.orgB.id)).at(-1)).toMatchObject({ outcome: 'success', details: { invalidDetails: true } })
    expect(auditMetricsFor(registry).detailsInvalid.get({ action: 'org.updated' })).toBe(1)
  })

  test('the same call through a test sink throws and writes nothing', async () => {
    const sink = createAuditSink({ db: w.t.db, env: 'test' })
    const before = (await rows('org.updated', ctx.orgB.id)).length
    const err = await w.t.db
      .withOrg(ctx.orgB.id, (tx) => sink.record({ action: 'org.updated', orgId: ctx.orgB.id, actor: { type: 'system', id: null }, outcome: 'success', details: { fields: ['colour'] } as never }, tx))
      .catch((e) => e)
    expect(err).toBeInstanceOf(AuditDetailsInvalidError)
    expect((await rows('org.updated', ctx.orgB.id)).length).toBe(before)
  })

  test("auditRunnerEventSink stores repository.trusted with actor.type runner and the event's userId", async () => {
    const sink = auditRunnerEventSink(createAuditSink({ db: w.t.db, env: 'test' }))
    const workspaceId = Bun.randomUUIDv7()
    const eventId = Bun.randomUUIDv7()
    await w.t.db.withOrg(ctx.orgA.id, (tx) =>
      sink(
        { id: eventId, type: 'repository.trusted', at: new Date().toISOString(), userId: ctx.members.A.editor.userId, data: { repository: 'acme/app', commit: 'b'.repeat(40) } },
        { orgId: ctx.orgA.id, workspaceId, runnerInstanceId: 'ri_test', tx },
      ),
    )
    const found = (await rows('repository.trusted', ctx.orgA.id)).filter((r: { target_id: string }) => r.target_id === workspaceId)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ actor_type: 'runner', actor_id: ctx.members.A.editor.userId, target_type: 'workspace', details: { runner_event_id: eventId, runner_instance_id: 'ri_test', repository: 'acme/app', commit: 'b'.repeat(40) } })
  })

  test("PLT-04's own rows go through the sink: an invitation is recorded with the address only as its SHA-256", async () => {
    const res = await w.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${ctx.orgA.id}/invitations`, { email: `sink-${Date.now()}@example.com`, role: 'viewer' })
    expect(res.status).toBe(201)
    const found = await rows('invitation.created', ctx.orgA.id)
    expect(found.at(-1)).toMatchObject({ actor_type: 'user', actor_id: ctx.members.A.owner.userId, target_type: 'invitation', details: { role: 'viewer' } })
    expect(JSON.stringify(found.at(-1).details)).not.toContain('@example.com')
  })
})
