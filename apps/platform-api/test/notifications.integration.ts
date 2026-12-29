/**
 * Notifications against PostgreSQL (PLT-12 M1): the producer (recipients: members only, never the actor, only people
 * allowed the type's resource through PLT-07's real `workspace` resolver; preferences; the outbox, encrypted for an
 * invitation; dedupe keys; `pg_notify` only on commit), the adapters (runner thread events, the invitation and its
 * acceptance through the routes, a failed workspace) and the in-app routes (list, unread count, read, archive,
 * preferences with their audit rows, other people's ids, leaving an organisation, signed out).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { NotificationItem } from '@nexgile/platform-client'
import { dbAuthorizer, ResourceGrantRegistry } from '../src/authz/authorize.ts'
import { workspaceGrantResolver } from '../src/modules/runners/access.ts'
import { insertWorkspace, type WorkspaceRow } from '../src/modules/runners/store.ts'
import { unpackEncrypted } from '../src/notifications/email-data.ts'
import { createNotifier, type Notifier } from '../src/notifications/notify.ts'
import { notificationRunnerSink, notifyWorkspaceFailed } from '../src/notifications/producers.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let notifier: Notifier
beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'notify')
  // PLT-07's real workspace rule (workspace_access rows), not the world's owner-only stand-in.
  const grants = new ResourceGrantRegistry()
  grants.register(workspaceGrantResolver)
  notifier = createNotifier({ authorizer: dbAuthorizer(w.t.db, { grants }), encryptForOrg: (tx, c, p) => w.deps.keys.encryptForOrg(tx, c, p), now: () => w.clock.now })
})
afterAll(async () => {
  await w?.close()
})

const A = () => ctx.orgA.id
let n = 0

/** A workspace of A owned by `owner`, with editors and viewers in workspace_access (as PLT-07 adds them). */
async function workspace(owner: Person, others: Array<{ who: Person; role: 'editor' | 'viewer' }> = [], kind: 'interactive' | 'specs_agent' = 'interactive'): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.db.withOrg(A(), async (tx) => {
    await insertWorkspace(tx, {
      id,
      name: `notify-${++n}`,
      ownerUserId: owner.userId,
      kind,
      specProjectId: kind === 'specs_agent' ? Bun.randomUUIDv7() : null,
      resourceClass: 'small',
      idleStopMinutes: 30,
      timeZone: 'UTC',
      provider: 'fake',
      repositoryIds: [],
      ownerAccess: kind !== 'specs_agent',
      desiredReason: 'created',
      at: new Date(w.clock.now),
    })
    for (const o of others) {
      await tx.sql`insert into workspace_access (workspace_id, org_id, user_id, role, added_by) values (${id}, ${A()}, ${o.who.userId}, ${o.role}, ${owner.userId})`
    }
  })
  return id
}

const rowsOf = async (dedupeKey: string) =>
  (await w.t.admin`select user_id, type, payload, actor_id, actor_name, resource_type, resource_id from notifications where dedupe_key = ${dedupeKey} order by user_id`) as Array<Record<string, unknown>>
const outboxOf = async (dedupeKey: string) =>
  (await w.t.admin`select user_id, to_address::text as to_address, template, data, data_encrypted, cardinality(notification_ids) as ids, send_after, digest, status from email_outbox where dedupe_key = ${dedupeKey} order by to_address`) as Array<Record<string, unknown>>

/** A runner's thread event through the sink, as PLT-15 delivers it (in the event's transaction). */
async function runnerEvent(workspaceId: string, type: 'thread.needs_you' | 'thread.finished' | 'thread.failed' | 'thread.reminder', o: { id?: string; userId?: string | null; title?: string; projectSlug?: string } = {}) {
  const id = o.id ?? Bun.randomUUIDv7()
  await w.t.db.withOrg(A(), (tx) =>
    notificationRunnerSink(notifier)(
      { id, type, at: new Date(w.clock.now).toISOString(), threadId: 't-1', ...(o.projectSlug ? { projectSlug: o.projectSlug } : {}), userId: o.userId ?? null, title: o.title ?? 'Fix the login page', data: {} },
      { orgId: A(), workspaceId, runnerInstanceId: 'r-1', tx },
    ),
  )
  return `runner-event:${id}`
}

describe('the producer', () => {
  test('a thread event reaches everyone with workspace.connect: the owner, editors and viewers; not the actor, not a member without access', async () => {
    const m = ctx.members.A
    const ws = await workspace(m.owner, [
      { who: m.editor, role: 'editor' },
      { who: m.viewer, role: 'viewer' },
    ])
    const key = await runnerEvent(ws, 'thread.failed', { userId: m.editor.userId })
    const rows = await rowsOf(key)
    expect(rows.map((r) => r.user_id).sort()).toEqual([m.owner.userId, m.viewer.userId].sort())
    for (const r of rows) {
      expect(r).toMatchObject({ type: 'thread.failed', resource_type: 'workspace', resource_id: ws, actor_id: m.editor.userId })
      expect(r.payload).toEqual({ workspaceId: ws, projectSlug: null, threadId: 't-1', title: 'Fix the login page' })
    }
    // the admin of A has no workspace_access row: nothing
    expect(rows.map((r) => r.user_id)).not.toContain(m.admin.userId)
    // emails: thread.failed sends email by default, to the verified addresses of the same people
    const mail = await outboxOf(key)
    expect(mail.map((e) => e.user_id).sort()).toEqual([m.owner.userId, m.viewer.userId].sort())
    for (const e of mail) {
      expect(e).toMatchObject({ template: 'thread.failed', status: 'pending', data_encrypted: null, digest: false })
      expect(e.ids).toBe(1)
      expect(e.to_address).toMatch(/@a\.test$/)
    }
  })

  test('"a thread needs you" goes to the people who can answer the agent: not to a viewer of the workspace, nor to an editor there who only views in the organisation', async () => {
    const m = ctx.members.A
    const ws = await workspace(m.owner, [
      { who: m.editor, role: 'editor' },
      { who: m.viewer, role: 'viewer' },
    ])
    // and so does what reminds of it later
    for (const type of ['thread.needs_you', 'thread.reminder'] as const) {
      const key = await runnerEvent(ws, type)
      expect((await rowsOf(key)).map((r) => r.user_id).sort()).toEqual([m.owner.userId, m.editor.userId].sort())
      expect((await outboxOf(key)).map((r) => r.user_id).sort()).toEqual([m.owner.userId, m.editor.userId].sort())
    }
    const capped = await workspace(m.owner, [{ who: m.viewer, role: 'editor' }])
    expect((await rowsOf(await runnerEvent(capped, 'thread.needs_you'))).map((r) => r.user_id)).toEqual([m.owner.userId])
  })

  test('a thread event that names its project opens that project, not the first one of the workspace', async () => {
    const ws = await workspace(ctx.members.A.owner)
    const rows = await rowsOf(await runnerEvent(ws, 'thread.finished', { projectSlug: 'deathstar-bench' }))
    expect(rows.map((r) => (r.payload as { projectSlug: string | null }).projectSlug)).toEqual(['deathstar-bench'])
  })

  test('the same event twice (a retried runner) notifies nobody again; a specs_agent workspace notifies nobody', async () => {
    const m = ctx.members.A
    const ws = await workspace(m.owner, [{ who: m.viewer, role: 'viewer' }])
    const id = Bun.randomUUIDv7()
    const key = await runnerEvent(ws, 'thread.failed', { id })
    await runnerEvent(ws, 'thread.failed', { id })
    expect(await rowsOf(key)).toHaveLength(2)
    expect(await outboxOf(key)).toHaveLength(2)
    const agent = await workspace(m.owner, [], 'specs_agent')
    expect(await rowsOf(await runnerEvent(agent, 'thread.failed'))).toHaveLength(0)
  })

  test('batched types wait 10 minutes for their digest; preferences: the organisation row, then the person’s global row, then the default', async () => {
    const m = ctx.members.A
    const ws = await workspace(m.owner, [
      { who: m.editor, role: 'editor' },
      { who: m.viewer, role: 'viewer' },
    ])
    // owner: email of thread.finished on everywhere; viewer: on everywhere but off for A; editor: default (off)
    await w.t.admin`insert into notification_preferences (user_id, org_id, type, channel, enabled) values
      (${m.owner.userId}, null, 'thread.finished', 'email', true),
      (${m.viewer.userId}, null, 'thread.finished', 'email', true),
      (${m.viewer.userId}, ${A()}, 'thread.finished', 'email', false),
      (${m.editor.userId}, ${A()}, 'thread.finished', 'in_app', false)`
    const key = await runnerEvent(ws, 'thread.finished')
    expect((await rowsOf(key)).map((r) => r.user_id).sort()).toEqual([m.owner.userId, m.viewer.userId].sort())
    const mail = await outboxOf(key)
    expect(mail.map((e) => e.user_id)).toEqual([m.owner.userId])
    expect((mail[0]!.send_after as Date).getTime() - w.clock.now).toBe(10 * 60_000)
    expect(mail[0]!.digest).toBe(true)
  })

  test('pg_notify on the notifications channel carries user and notification ids, and only when the transaction commits', async () => {
    const m = ctx.members.A
    const got: string[] = []
    const sub = await w.t.db.listen('notifications', (p) => got.push(p))
    try {
      const ws = await workspace(m.owner)
      const key = await runnerEvent(ws, 'thread.needs_you')
      const [row] = (await w.t.admin`select id from notifications where dedupe_key = ${key}`) as Array<{ id: string }>
      for (let i = 0; i < 50 && got.length === 0; i++) await Bun.sleep(20)
      expect(got).toContain(`${m.owner.userId}:${row!.id}`)
      // a rolled-back event sends nothing
      const before = got.length
      await w.t.db
        .withOrg(A(), async (tx) => {
          await notificationRunnerSink(notifier)({ id: Bun.randomUUIDv7(), type: 'thread.needs_you', at: new Date().toISOString(), data: {} }, { orgId: A(), workspaceId: ws, runnerInstanceId: 'r-1', tx })
          throw new Error('roll back')
        })
        .catch(() => undefined)
      await Bun.sleep(200)
      expect(got.length).toBe(before)
    } finally {
      await sub.unlisten()
    }
  })

  const withoutJoined = async () => {
    for (const table of ['notification_preferences', 'notifications']) await w.t.admin.unsafe(`delete from ${table} where type = 'member.joined'`)
    await w.t.admin`delete from email_outbox where template = 'member.joined'`
  }
  test('a message that renews the one before with its key takes its place in the app: unread, at the top, one in the list, and no second email', async () => {
    const [m, B] = [ctx.members.A, ctx.members.B]
    const key = `renews-${Bun.randomUUIDv7()}`
    const joined = (name: string | null, recipients: Person[], renews?: boolean) =>
      w.t.db.withOrg(A(), (tx) =>
        notifier.notify(tx, { type: 'member.joined', orgId: A(), recipients: recipients.map((p) => p.userId), payload: { memberId: m.editor.userId, memberName: name, role: 'editor' }, dedupeKey: key, ...(renews === undefined ? {} : { renews }) }),
      )
    const kept = async (person: Person) => [
      ...((await w.t.admin`select id::text, payload->>'memberName' as name, dedupe_key is not null as "hasKey", read_at is not null as "isRead", archived_at is not null as "isArchived" from notifications
        where user_id = ${person.userId} and type = 'member.joined' and payload->>'memberName' like 'renews %' order by created_at, id`) as Array<{ id: string; name: string; hasKey: boolean; isRead: boolean; isArchived: boolean }>),
    ]
    await w.t.admin`insert into notification_preferences (org_id, user_id, type, channel, enabled) select ${A()}, u, 'member.joined', 'email', true from unnest(${`{${m.owner.userId},${m.admin.userId}}`}::uuid[]) u`
    expect(await joined('renews 1', [m.owner, m.admin])).toEqual({ created: 2, queuedEmails: 2 })
    // the same again without it notifies nobody
    expect(await joined('renews 2', [m.owner, m.admin])).toEqual({ created: 0, queuedEmails: 0 })
    const [first] = await kept(m.owner)
    await w.t.admin`update notifications set read_at = now() - interval '1 hour' where id = ${first!.id}`
    const [{ readAt }] = (await w.t.admin`select read_at as "readAt" from notifications where id = ${first!.id}`) as [{ readAt: Date }]
    w.clock.now += 60_000
    expect(await joined('renews 3', [m.owner], true)).toEqual({ created: 1, queuedEmails: 0 })
    const rows = await kept(m.owner)
    expect(rows).toMatchObject([
      { name: 'renews 1', hasKey: false, isRead: true, isArchived: true },
      { name: 'renews 3', hasKey: true, isRead: false, isArchived: false },
    ])
    expect(rows[1]!.id > rows[0]!.id).toBe(true)
    // it keeps the time at which it was read, and nobody else's is touched
    expect(await w.t.admin`select read_at as "readAt" from notifications where id = ${first!.id}`).toEqual([{ readAt }] as never)
    expect(await kept(m.admin)).toMatchObject([{ name: 'renews 1', hasKey: true, isRead: false, isArchived: false }])
    expect(await outboxOf(key)).toHaveLength(2)
    // once more: still one of them in the list. The first message of a key may ask for it as well, and one of another organisation reaches nobody.
    expect(await joined('renews 4', [m.owner], true)).toEqual({ created: 1, queuedEmails: 0 })
    expect((await kept(m.owner)).filter((r) => !r.isArchived).map((r) => r.name)).toEqual(['renews 4'])
    expect(await joined('renews 5', [B.owner], true)).toEqual({ created: 0, queuedEmails: 0 })
    await withoutJoined()
  })

  test('renewed for somebody who has no messages in the app: nothing, and no second email', async () => {
    const m = ctx.members.A
    const key = `renews-${Bun.randomUUIDv7()}`
    await w.t.admin`insert into notification_preferences (org_id, user_id, type, channel, enabled) values (${A()}, ${m.owner.userId}, 'member.joined', 'in_app', false), (${A()}, ${m.owner.userId}, 'member.joined', 'email', true)`
    try {
      const joined = (renews: boolean) =>
        w.t.db.withOrg(A(), (tx) => notifier.notify(tx, { type: 'member.joined', orgId: A(), recipients: [m.owner.userId], payload: { memberId: m.editor.userId, memberName: null, role: 'editor' }, dedupeKey: key, renews }))
      expect(await joined(false)).toEqual({ created: 0, queuedEmails: 1 })
      expect(await joined(true)).toEqual({ created: 0, queuedEmails: 0 })
      expect([await rowsOf(key), (await outboxOf(key)).length]).toEqual([[], 1])
    } finally {
      await withoutJoined()
    }
  })

  test('a failed workspace tells its owner and the organisation’s owners and admins', async () => {
    const m = ctx.members.A
    const ws = await workspace(m.editor)
    const at = new Date(w.clock.now)
    await w.t.db.withOrg(A(), (tx) => notifyWorkspaceFailed(notifier, tx, { id: ws, name: 'Broken one', ownerUserId: m.editor.userId } as WorkspaceRow, 'crash_loop', at))
    const rows = await rowsOf(`workspace.failed:${ws}:${at.toISOString()}`)
    expect(rows.map((r) => r.user_id).sort()).toEqual([m.owner.userId, m.admin.userId, m.editor.userId].sort())
    expect(rows[0]!.payload).toEqual({ workspaceId: ws, workspaceName: 'Broken one', reason: 'crash_loop' })
    // a workspace of the organisation's owner: the owner once, not as owner and again as an admin of the list
    const mine = await workspace(m.owner)
    await w.t.db.withOrg(A(), (tx) => notifyWorkspaceFailed(notifier, tx, { id: mine, name: 'Mine', ownerUserId: m.owner.userId } as WorkspaceRow, 'start_timeout', at))
    expect((await rowsOf(`workspace.failed:${mine}:${at.toISOString()}`)).map((r) => r.user_id).sort()).toEqual([m.owner.userId, m.admin.userId].sort())
  })

  test('a runner reminder becomes one thread.reminder notification and one email for each person who can answer', async () => {
    const m = ctx.members.A
    const ws = await workspace(m.owner, [{ who: m.editor, role: 'editor' }])
    const key = await runnerEvent(ws, 'thread.reminder', { title: 'Waiting on you' })
    const people = [m.owner.userId, m.editor.userId].sort()
    expect((await rowsOf(key)).map((r) => [r.user_id, r.type])).toEqual(people.map((u) => [u, 'thread.reminder']))
    const mail = await outboxOf(key)
    expect(mail.map((e) => e.user_id).sort()).toEqual(people)
    expect(mail.every((e) => e.template === 'thread.reminder' && e.digest === false && e.status === 'pending')).toBe(true)
  })

  test('refuses what a type does not allow: an address for a member type, a resource for a type without a resource rule', async () => {
    await expect(w.t.db.withOrg(A(), (tx) => notifier.notify(tx, { type: 'member.joined', orgId: A(), recipients: { email: 'x@a.test' }, payload: { memberId: ctx.members.A.editor.userId, memberName: null, role: 'editor' } }))).rejects.toThrow(
      'not sent to an email address',
    )
    await expect(
      w.t.db.withOrg(A(), (tx) =>
        notifier.notify(tx, { type: 'workspace.failed', orgId: A(), recipients: { resource: { type: 'workspace', id: Bun.randomUUIDv7(), orgId: A() } }, payload: { workspaceId: Bun.randomUUIDv7(), workspaceName: 'x', reason: 'crash_loop' } }),
      ),
    ).rejects.toThrow('no resource rule')
    // a recipient of another organisation is not a member: dropped
    const r = await w.t.db.withOrg(A(), (tx) =>
      notifier.notify(tx, { type: 'member.joined', orgId: A(), recipients: [ctx.members.B.owner.userId], payload: { memberId: ctx.members.A.editor.userId, memberName: null, role: 'editor' }, dedupeKey: `x-${Bun.randomUUIDv7()}` }),
    )
    expect(r).toEqual({ created: 0, queuedEmails: 0 })
  })
})

describe('invitations through the routes', () => {
  test('creating and resending an invitation queues one encrypted email each; accepting it tells owners and admins, not the new member', async () => {
    const owner = ctx.members.A.owner
    const email = uniqueEmail('invitee', 'a.test')
    const created = await w.call(owner, 'POST', `/api/v1/orgs/${A()}/invitations`, { email, role: 'editor' })
    expect(created.status).toBe(201)
    const mail = (await w.t.admin`select id, org_id, to_address::text as to_address, template, data, data_encrypted, user_id, digest from email_outbox where to_address = ${email}`) as Array<Record<string, unknown>>
    expect(mail).toHaveLength(1)
    expect(mail[0]).toMatchObject({ template: 'invitation.received', data: null, user_id: null, digest: false })
    // the token is only in the encrypted data, which decrypts to the payload with the same link the route answered
    const sealed = unpackEncrypted(new Uint8Array(mail[0]!.data_encrypted as Uint8Array))
    const payload = JSON.parse(
      new TextDecoder().decode(await w.t.db.withOrg(A(), (tx) => w.deps.keys.decryptForOrg(tx, { label: 'email-outbox', id: mail[0]!.id as string }, sealed))),
    ) as Record<string, unknown>
    expect(payload).toMatchObject({ orgName: ctx.orgA.name, role: 'editor', acceptUrl: created.body.acceptUrl })
    expect(JSON.stringify(await w.t.admin`select * from email_outbox where to_address = ${email}`)).not.toContain(String(created.body.acceptUrl).split('#token=')[1])

    const resent = await w.call(owner, 'POST', `/api/v1/orgs/${A()}/invitations/${created.body.invitation.id}/resend`)
    expect(resent.status).toBe(200)
    expect((await w.t.admin`select count(*)::int as n from email_outbox where to_address = ${email}`)[0]!.n).toBe(2)

    const invitee = await w.signIn(email)
    const token = String(resent.body.acceptUrl).split('#token=')[1]
    const accepted = await w.call(invitee, 'POST', '/api/v1/invitations/accept', { token })
    expect(accepted.status).toBe(200)
    const joined = (await w.t.admin`select user_id, payload from notifications where type = 'member.joined' and org_id = ${A()} and payload->>'memberId' = ${invitee.userId}`) as Array<Record<string, unknown>>
    expect(joined.map((r) => r.user_id).sort()).toEqual([ctx.members.A.owner.userId, ctx.members.A.admin.userId].sort())
    // member.joined sends no email by default
    expect((await w.t.admin`select count(*)::int as n from email_outbox where template = 'member.joined' and org_id = ${A()}`)[0]!.n).toBe(0)
  })
})

describe('the in-app routes', () => {
  /** A fresh person, member of A as `role`, with `count` notifications. */
  async function person(count: number, role: 'editor' | 'viewer' = 'viewer'): Promise<{ who: Person; ids: string[] }> {
    const who = await w.signIn(uniqueEmail('inbox', 'a.test'))
    await addMember(w, A(), who, role)
    const ids: string[] = []
    for (let i = 0; i < count; i++) {
      const id = Bun.randomUUIDv7()
      w.clock.now += 1000
      await w.t.admin`insert into notifications (id, org_id, user_id, type, payload, created_at) values
        (${id}, ${A()}, ${who.userId}, 'workspace.failed', ${{ workspaceId: Bun.randomUUIDv7(), workspaceName: `w${i}`, reason: 'crash_loop' }}::jsonb, ${new Date(w.clock.now)})`
      ids.push(id)
    }
    return { who, ids }
  }

  test('list: newest first, in pages, only the person’s own; unreadOnly; leaving the organisation hides them', async () => {
    const { who, ids } = await person(5)
    const first = await w.call(who, 'GET', `/api/v1/me/notifications?limit=3`)
    expect(first.status).toBe(200)
    expect(first.body.items.map((i: { id: string }) => i.id)).toEqual([...ids].reverse().slice(0, 3))
    for (const i of first.body.items) NotificationItem.parse(i)
    const second = await w.call(who, 'GET', `/api/v1/me/notifications?limit=3&cursor=${first.body.nextCursor}`)
    expect(second.body.items.map((i: { id: string }) => i.id)).toEqual([...ids].reverse().slice(3))
    expect(second.body.nextCursor).toBeNull()
    expect((await w.call(who, 'GET', '/api/v1/me/notifications/unread-count')).body).toEqual({ count: 5 })
    // other people's lists hold none of these
    const other = await w.call(ctx.members.A.owner, 'GET', `/api/v1/me/notifications?limit=100`)
    for (const id of ids) expect(other.text).not.toContain(id)
    // read two, then unreadOnly and the count
    expect((await w.call(who, 'POST', '/api/v1/me/notifications/read', { ids: ids.slice(0, 2) })).body).toEqual({ updated: 2 })
    expect((await w.call(who, 'GET', '/api/v1/me/notifications?unreadOnly=true')).body.items).toHaveLength(3)
    expect((await w.call(who, 'GET', '/api/v1/me/notifications/unread-count')).body).toEqual({ count: 3 })
    expect((await w.call(who, 'POST', '/api/v1/me/notifications/read', { all: true, orgId: A() })).body).toEqual({ updated: 3 })
    // leave the organisation: nothing is listed, archive answers 404
    await w.t.admin`delete from memberships where org_id = ${A()} and user_id = ${who.userId}`
    expect((await w.call(who, 'GET', '/api/v1/me/notifications')).body.items).toEqual([])
    expect((await w.call(who, 'POST', `/api/v1/me/notifications/${ids[0]}/archive`)).status).toBe(404)
  })

  test('QAL-2: who has no role on a private project any more has no notices of it, only those that are for people without one; with a role they are back', async () => {
    const at = `/api/v1/orgs/${A()}/spec-projects`
    const owner = ctx.members.A.owner
    const project = async (name: string, key: string) => (await w.call(owner, 'POST', at, { name, key, visibility: 'private' })).body as { id: string; key: string }
    const [shop, other] = [await project('Left shop', 'LEFT'), await project('Other shop', 'OTHR')]
    const { who } = await person(0, 'editor')
    // a private project of the same key in another organisation of theirs, on which they have a role
    await addMember(w, ctx.orgB.id, who, 'editor')
    const twin = (await w.call(ctx.members.B.owner, 'POST', `/api/v1/orgs/${ctx.orgB.id}/spec-projects`, { name: 'Twin', key: shop.key, visibility: 'private' })).body as { id: string; key: string }
    expect(twin.key).toBe(shop.key)
    await w.call(ctx.members.B.owner, 'PUT', `/api/v1/orgs/${ctx.orgB.id}/spec-projects/${twin.id}/members/${who.userId}`, { role: 'editor' })
    await w.t.admin`delete from notifications where user_id = ${who.userId}`
    const told = async (type: string, payload: Record<string, unknown>, orgId = A()) => {
      w.clock.now += 1000
      await w.t.admin`insert into notifications (id, org_id, user_id, type, payload, created_at) values (${Bun.randomUUIDv7()}, ${orgId}, ${who.userId}, ${type}, ${payload}::jsonb, ${new Date(w.clock.now)})`
    }
    // by its id, by its key alone, and one that a guest's work makes
    await told('specs.work_item.assigned', { projectId: shop.id, projectKey: shop.key, itemKey: `${shop.key}-1` })
    await told('specs.comment.mentioned', { projectKey: shop.key, documentKind: 'product', docName: 'product' })
    await told('guest.project_added', { projectId: shop.id, projectKey: shop.key })
    // for people without a role too, of no project, of another one of theirs, and of the twin
    await told('specs.question_set.sent', { setId: Bun.randomUUIDv7(), count: 1 })
    await told('specs.deputy.changed', { projectKey: shop.key, kind: 'named' })
    await told('member.joined', {})
    await told('specs.knowledge_source.failing', { sourceName: 'Handbook' })
    await told('specs.work_item.assigned', { projectId: other.id, projectKey: other.key, itemKey: `${other.key}-1` })
    await told('specs.comment.mentioned', { projectKey: twin.key, documentKind: 'product', docName: 'product' }, ctx.orgB.id)
    const ALWAYS = ['specs.comment.mentioned', 'specs.work_item.assigned', 'specs.knowledge_source.failing', 'member.joined', 'specs.deputy.changed', 'specs.question_set.sent']
    const OF_THE_SHOP = ['guest.project_added', 'specs.comment.mentioned', 'specs.work_item.assigned']
    const listed = async () => {
      const { items } = (await w.call(who, 'GET', '/api/v1/me/notifications?limit=50')).body as { items: Array<{ id: string; type: string }> }
      const unread = (await w.call(who, 'GET', '/api/v1/me/notifications?limit=50&unreadOnly=true')).body.items as unknown[]
      expect([unread.length, (await w.call(who, 'GET', '/api/v1/me/notifications/unread-count')).body]).toEqual([items.length, { count: items.length }])
      return items
    }
    const types = async () => (await listed()).map((i) => i.type)
    const role = (id: string, method: 'PUT' | 'DELETE') => w.call(owner, method, `${at}/${id}/members/${who.userId}`, method === 'PUT' ? { role: 'viewer' } : undefined)
    expect((await role(other.id, 'PUT')).status).toBeLessThan(300)
    expect((await role(shop.id, 'PUT')).status).toBeLessThan(300)
    await w.t.admin`delete from notifications where user_id = ${who.userId} and type = 'specs.member.added'`
    expect(await types()).toEqual([...ALWAYS, ...OF_THE_SHOP])
    const assigned = (await listed()).at(-1)!

    // out of the team
    expect((await role(shop.id, 'DELETE')).status).toBe(204)
    expect(await types()).toEqual(ALWAYS)
    expect((await w.call(who, 'POST', `/api/v1/me/notifications/${assigned.id}/archive`)).status).toBe(404)
    // with a part of it, as an Admin of the organisation, once everybody reads the project, and with the role again: as before
    const feature = (await w.call(owner, 'POST', `${at}/${shop.id}/documents`, { kind: 'feature', name: 'parcels', title: 'Parcels' })).body as { id: string }
    expect((await w.call(owner, 'PUT', `${at}/${shop.id}/area-members/${who.userId}`, { role: 'viewer', documentIds: [feature.id] })).status).toBeLessThan(300)
    const again = async () => expect((await types()).filter((type) => type !== 'specs.member.added')).toEqual([...ALWAYS, ...OF_THE_SHOP])
    await again()
    await w.call(owner, 'DELETE', `${at}/${shop.id}/area-members/${who.userId}`)
    expect((await types()).slice(-ALWAYS.length)).toEqual(ALWAYS)
    await w.t.admin`update memberships set role = 'admin' where org_id = ${A()} and user_id = ${who.userId}`
    await again()
    await w.t.admin`update memberships set role = 'editor' where org_id = ${A()} and user_id = ${who.userId}`
    expect((await types()).slice(-ALWAYS.length)).toEqual(ALWAYS)
    expect((await w.call(owner, 'PATCH', `${at}/${shop.id}`, { visibility: 'organisation' })).status).toBe(200)
    await again()
    expect((await w.call(owner, 'PATCH', `${at}/${shop.id}`, { visibility: 'private' })).status).toBe(200)
    expect((await types()).slice(-ALWAYS.length)).toEqual(ALWAYS)
    await role(shop.id, 'PUT')
    await again()
  })

  test('archive: the person’s own only (another person’s id is 404); an archived one leaves the list', async () => {
    const { who, ids } = await person(2)
    const { ids: theirs } = await person(1)
    expect((await w.call(who, 'POST', `/api/v1/me/notifications/${theirs[0]}/archive`)).status).toBe(404)
    expect((await w.call(who, 'POST', `/api/v1/me/notifications/${ids[0]}/archive`)).body).toEqual({ archived: true })
    expect((await w.call(who, 'GET', '/api/v1/me/notifications')).body.items.map((i: { id: string }) => i.id)).toEqual([ids[1]])
    expect((await w.call(who, 'POST', '/api/v1/me/notifications/read', { ids: theirs })).body).toEqual({ updated: 0 })
  })

  test('read: more than 100 ids answer 400 validation_failed and change nothing', async () => {
    const r = await w.call(ctx.members.A.owner, 'POST', '/api/v1/me/notifications/read', { ids: Array.from({ length: 101 }, () => Bun.randomUUIDv7()) })
    expect([r.status, r.body.error.code]).toEqual([400, 'validation_failed'])
    const neither = await w.call(ctx.members.A.owner, 'POST', '/api/v1/me/notifications/read', {})
    expect([neither.status, neither.body.error.code]).toEqual([400, 'validation_failed'])
  })

  test('the unread count stops at 1000', async () => {
    const { who } = await person(0)
    await w.t.admin`insert into notifications (id, org_id, user_id, type, payload)
      select gen_random_uuid(), ${A()}, ${who.userId}, 'member.joined', '{}'::jsonb from generate_series(1, 1005)`
    expect((await w.call(who, 'GET', '/api/v1/me/notifications/unread-count')).body).toEqual({ count: 1000 })
  })

  test('preferences: set for one organisation and for every one, audited in the right chain; email of a mandatory type stays on; another organisation is 404', async () => {
    const { who } = await person(0, 'editor')
    const put = await w.call(who, 'PUT', '/api/v1/me/notification-preferences', {
      items: [
        { orgId: A(), type: 'thread.finished', channel: 'email', enabled: true },
        { orgId: null, type: 'thread.needs_you', channel: 'email', enabled: false },
      ],
    })
    expect(put.status).toBe(200)
    expect(put.body.items).toEqual([
      { orgId: null, type: 'thread.needs_you', channel: 'email', enabled: false },
      { orgId: A(), type: 'thread.finished', channel: 'email', enabled: true },
    ])
    expect((await w.call(who, 'GET', '/api/v1/me/notification-preferences')).body).toEqual(put.body)
    const audit = (await w.t.admin`select org_id, details from audit_events where action = 'notification.preferences_changed' and actor_id = ${who.userId} order by org_id nulls first`) as Array<Record<string, unknown>>
    expect(audit).toEqual([
      { org_id: null, details: { changes: [{ type: 'thread.needs_you', channel: 'email', enabled: false }] } },
      { org_id: A(), details: { changes: [{ type: 'thread.finished', channel: 'email', enabled: true }] } },
    ])
    // the same again changes nothing and writes no audit row
    await w.call(who, 'PUT', '/api/v1/me/notification-preferences', { items: [{ orgId: A(), type: 'thread.finished', channel: 'email', enabled: true }] })
    expect((await w.t.admin`select count(*)::int as n from audit_events where action = 'notification.preferences_changed' and actor_id = ${who.userId}`)[0]!.n).toBe(2)

    const mandatory = await w.call(who, 'PUT', '/api/v1/me/notification-preferences', { items: [{ orgId: null, type: 'invitation.received', channel: 'email', enabled: false }] })
    expect([mandatory.status, mandatory.body.error.code]).toEqual([400, 'validation_failed'])
    const unknown = await w.call(who, 'PUT', '/api/v1/me/notification-preferences', { items: [{ orgId: null, type: 'no.such_type', channel: 'email', enabled: false }] })
    expect(unknown.status).toBe(400)
    const elsewhere = await w.call(who, 'PUT', '/api/v1/me/notification-preferences', { items: [{ orgId: ctx.orgB.id, type: 'thread.finished', channel: 'email', enabled: true }] })
    expect(elsewhere.status).toBe(404)
    expect((await w.t.admin`select count(*)::int as n from notification_preferences where user_id = ${who.userId} and org_id = ${ctx.orgB.id}`)[0]!.n).toBe(0)
  })

  test('reset (WEB-15): the organisation\'s rows go, the global ones stay; audited with the values now in force; nothing to remove writes no audit row; another organisation is 404', async () => {
    const { who } = await person(0, 'editor')
    await w.call(who, 'PUT', '/api/v1/me/notification-preferences', {
      items: [
        { orgId: null, type: 'thread.failed', channel: 'email', enabled: false },
        { orgId: A(), type: 'thread.failed', channel: 'email', enabled: true },
        { orgId: A(), type: 'thread.finished', channel: 'in_app', enabled: false },
      ],
    })
    const before = (await w.t.admin`select count(*)::int as n from audit_events where action = 'notification.preferences_changed' and actor_id = ${who.userId}`)[0]!.n as number
    const reset = await w.call(who, 'DELETE', `/api/v1/me/notification-preferences?orgId=${A()}`)
    expect(reset.status).toBe(200)
    expect(reset.body.items).toEqual([{ orgId: null, type: 'thread.failed', channel: 'email', enabled: false }])
    const audit = (await w.t.admin`select org_id, details from audit_events where action = 'notification.preferences_changed' and actor_id = ${who.userId}`) as Array<Record<string, unknown>>
    // thread.failed email follows the global row (off); thread.finished in-app follows the default (on)
    expect(audit).toHaveLength(before + 1)
    expect(audit).toContainEqual({ org_id: A(), details: { changes: [{ type: 'thread.failed', channel: 'email', enabled: false }, { type: 'thread.finished', channel: 'in_app', enabled: true }] } })
    const again = await w.call(who, 'DELETE', `/api/v1/me/notification-preferences?orgId=${A()}`)
    expect(again.status).toBe(200)
    expect((await w.t.admin`select count(*)::int as n from audit_events where action = 'notification.preferences_changed' and actor_id = ${who.userId}`)[0]!.n).toBe(before + 1)
    const elsewhere = await w.call(who, 'DELETE', `/api/v1/me/notification-preferences?orgId=${ctx.orgB.id}`)
    expect(elsewhere.status).toBe(404)
    expect((await w.call(null, 'DELETE', `/api/v1/me/notification-preferences?orgId=${A()}`)).status).toBe(401)
  })

  test('signed out, every route answers 401', async () => {
    const id = Bun.randomUUIDv7()
    for (const [method, path, body] of [
      ['GET', '/api/v1/me/notifications', undefined],
      ['GET', '/api/v1/me/notifications/unread-count', undefined],
      ['POST', '/api/v1/me/notifications/read', { all: true }],
      ['POST', `/api/v1/me/notifications/${id}/archive`, undefined],
      ['GET', '/api/v1/me/notification-preferences', undefined],
      ['PUT', '/api/v1/me/notification-preferences', { items: [{ orgId: null, type: 'thread.finished', channel: 'email', enabled: true }] }],
    ] as const) {
      expect([method, path, (await w.call(null, method, path, body)).status]).toEqual([method, path, 401])
    }
  })
})
