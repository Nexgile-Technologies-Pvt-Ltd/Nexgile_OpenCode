/**
 * LST-5 (#2419): the leftovers a member created that outlive their membership — task-start addresses, open
 * invitations, feedback-alarm addresses and handed-over steps of the setup — surfaced so an admin can withdraw them by hand at removal time, with an
 * audit row and never the address itself. Admin-only (the removal permission), org-scoped, and scoped to the one
 * member. Run by `bun run test:platform member-created-access`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type TwoOrgContext } from './helpers/two-orgs.ts'

let w: OrgsWorld
beforeAll(async () => {
  w = await orgsWorld()
})
afterAll(async () => {
  await w?.close()
})

let n = 0
const hex64 = () => createHash('sha256').update(`lst5-${++n}-${Date.now()}`).digest('hex')

/** A task-start address `made_by` the given member, with its workspace and cowork task (rows written directly). */
async function aTaskStart(ctx: TwoOrgContext, orgId: string, madeBy: string): Promise<{ workspaceId: string; taskId: string }> {
  const workspaceId = Bun.randomUUIDv7()
  const taskId = `task-${++n}`
  const owner = ctx.members.A.owner.userId
  await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, provider) values (${workspaceId}, ${orgId}, ${`WS ${n}`}, ${owner}, 'none')`
  await w.t.admin`insert into cowork_tasks (org_id, workspace_id, task_id, name, enabled, runs) values (${orgId}, ${workspaceId}, ${taskId}, ${`Task ${n}`}, true, 'on_message')`
  await w.t.admin`
    insert into cowork_task_starts (id, org_id, workspace_id, task_id, kind, secret_hash, ends, made_by, made_at)
    values (${Bun.randomUUIDv7()}, ${orgId}, ${workspaceId}, ${taskId}, 'address', ${hex64()}, 'ab12', ${madeBy}, now())`
  return { workspaceId, taskId }
}

/** An open invitation `invited_by` the given member. */
async function anInvitation(orgId: string, invitedBy: string): Promise<{ id: string; email: string }> {
  const id = Bun.randomUUIDv7()
  const email = `invited-${++n}@a.test`
  await w.t.admin`
    insert into invitations (id, org_id, email, role, token_hash, invited_by, created_at, expires_at)
    values (${id}, ${orgId}, ${email}, 'viewer', ${Buffer.from(hex64(), 'hex')}, ${invitedBy}, now(), now() + interval '7 days')`
  return { id, email }
}

/** A spec project (with its required owner member, in one transaction so the deferred owner check passes) and an
 * enabled feedback-alarm address `made_by` the given member. */
async function anAlarm(orgId: string, madeBy: string): Promise<{ projectId: string; projectName: string }> {
  const projectId = Bun.randomUUIDv7()
  const projectName = `Alarm Project ${++n}`
  const key = `AL${n}`
  await w.t.admin.begin(async (tx) => {
    await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${projectId}, ${orgId}, ${key}, ${projectName}, 'private', ${madeBy})`
    await tx`insert into spec_project_members (org_id, project_id, user_id, role, added_by) values (${orgId}, ${projectId}, ${madeBy}, 'owner', ${madeBy})`
  })
  await w.t.admin`
    insert into feedback_alarm_addresses (org_id, project_id, secret_hash, ends, made_by, made_at, enabled)
    values (${orgId}, ${projectId}, ${hex64()}, 'cd34', ${madeBy}, now(), true)`
  return { projectId, projectName }
}

/** A step of the setup that the given member handed to somebody; `daysLeft` below 0: its days are over. */
async function aHandover(orgId: string, handedBy: string, step = 'git', daysLeft = 7): Promise<{ id: string; email: string }> {
  const id = Bun.randomUUIDv7()
  const email = `handed-${++n}@outside.test`
  const ends = new Date(Date.now() + daysLeft * 86_400_000)
  await w.t.admin`
    insert into setup_handovers (id, org_id, step, email, token_hash, handed_by, created_at, expires_at)
    values (${id}, ${orgId}, ${step}, ${email}, ${Buffer.from(hex64(), 'hex')}, ${handedBy}, ${new Date(ends.getTime() - 7 * 86_400_000)}, ${ends})`
  return { id, email }
}

async function auditCount(orgId: string, targetId: string): Promise<{ n: number; kinds: string[] }> {
  const rows = (await w.t.admin`
    select details::text as t from audit_events where org_id = ${orgId} and action = 'member.access.withdrawn' and target_id = ${targetId} order by occurred_at, seq`) as Array<{ t: string }>
  return { n: rows.length, kinds: rows.map((r) => JSON.parse(r.t).kind) }
}

describe('a removed member’s leftovers (LST-5 #2419)', () => {
  test('an admin sees the member’s task starts, open invitations and alarms; a viewer and an editor may not; another org cannot', async () => {
    const ctx = await twoOrgs(w, 'lst5-list')
    const leaver = ctx.members.A.editor
    const ts = await aTaskStart(ctx, ctx.orgA.id, leaver.userId)
    const inv = await anInvitation(ctx.orgA.id, leaver.userId)
    const al = await anAlarm(ctx.orgA.id, leaver.userId)
    const path = `/api/v1/orgs/${ctx.orgA.id}/members/${leaver.userId}/created-access`

    const seen = await w.call(ctx.members.A.owner, 'GET', path)
    expect(seen.status).toBe(200)
    expect(seen.body.taskStarts).toEqual([expect.objectContaining({ workspaceId: ts.workspaceId, taskId: ts.taskId })])
    expect(seen.body.invitations).toEqual([expect.objectContaining({ id: inv.id, email: inv.email, role: 'viewer' })])
    expect(seen.body.alarms).toEqual([expect.objectContaining({ projectId: al.projectId, projectName: al.projectName })])
    // No address, secret or token value is ever returned.
    expect(JSON.stringify(seen.body)).not.toContain('secret')

    expect((await w.call(ctx.members.A.viewer, 'GET', path)).status).toBe(403)
    expect((await w.call(ctx.members.A.editor, 'GET', path)).status).toBe(403)
    // Another organisation's owner cannot reach A's member at all.
    expect((await w.call(ctx.members.B.owner, 'GET', path)).status).toBe(404)
  })

  test('withdrawing each kind removes it, writes one audit row, and is scoped to that one member', async () => {
    const ctx = await twoOrgs(w, 'lst5-withdraw')
    const leaver = ctx.members.A.editor
    const other = ctx.members.A.admin
    const ts = await aTaskStart(ctx, ctx.orgA.id, leaver.userId)
    const inv = await anInvitation(ctx.orgA.id, leaver.userId)
    const al = await anAlarm(ctx.orgA.id, leaver.userId)
    // A leftover of a *different* member, to prove the withdraw is scoped to `:userId`.
    const otherTs = await aTaskStart(ctx, ctx.orgA.id, other.userId)
    const base = `/api/v1/orgs/${ctx.orgA.id}/members/${leaver.userId}/created-access`

    // Withdrawing another member's task start under this member's path does nothing (404).
    const wrong = await w.call(ctx.members.A.owner, 'POST', `${base}/withdraw`, { kind: 'task_start', workspaceId: otherTs.workspaceId, taskId: otherTs.taskId })
    expect(wrong.status).toBe(404)

    const r1 = await w.call(ctx.members.A.owner, 'POST', `${base}/withdraw`, { kind: 'task_start', workspaceId: ts.workspaceId, taskId: ts.taskId })
    expect(r1.status).toBe(200)
    expect(r1.body.taskStarts).toEqual([])
    expect(r1.body.invitations.length).toBe(1)
    expect((await w.t.admin<{ n: number }[]>`select count(*)::int as n from cowork_task_starts where org_id = ${ctx.orgA.id} and workspace_id = ${ts.workspaceId} and task_id = ${ts.taskId}`)[0].n).toBe(0)

    const r2 = await w.call(ctx.members.A.owner, 'POST', `${base}/withdraw`, { kind: 'invitation', invitationId: inv.id })
    expect(r2.status).toBe(200)
    expect(r2.body.invitations).toEqual([])
    expect((await w.t.admin<{ revoked: boolean }[]>`select revoked_at is not null as revoked from invitations where id = ${inv.id}`)[0].revoked).toBe(true)

    const r3 = await w.call(ctx.members.A.owner, 'POST', `${base}/withdraw`, { kind: 'alarm', projectId: al.projectId })
    expect(r3.status).toBe(200)
    expect(r3.body.alarms).toEqual([])
    expect((await w.t.admin<{ enabled: boolean }[]>`select enabled from feedback_alarm_addresses where org_id = ${ctx.orgA.id} and project_id = ${al.projectId}`)[0].enabled).toBe(false)

    // Withdrawing the same thing twice is a no-op 404, so nothing is silently re-withdrawn.
    expect((await w.call(ctx.members.A.owner, 'POST', `${base}/withdraw`, { kind: 'invitation', invitationId: inv.id })).status).toBe(404)

    const audit = await auditCount(ctx.orgA.id, leaver.userId)
    expect(audit.n).toBe(3)
    expect(audit.kinds.sort()).toEqual(['alarm', 'invitation', 'task_start'])
    // The other member's task start is untouched.
    expect((await w.t.admin<{ n: number }[]>`select count(*)::int as n from cowork_task_starts where org_id = ${ctx.orgA.id} and task_id = ${otherTs.taskId}`)[0].n).toBe(1)
  })

  test('a step of the setup that they handed to somebody is among them, as long as it is open; withdrawn, what it opened stops at once', async () => {
    const ctx = await twoOrgs(w, 'lst5-handed')
    const { owner, admin } = ctx.members.A
    const base = `/api/v1/orgs/${ctx.orgA.id}/members/${admin.userId}/created-access`
    const outsider = await w.signIn(uniqueEmail('handed', 'outside.test'))
    const open = await aHandover(ctx.orgA.id, admin.userId)
    await aHandover(ctx.orgA.id, admin.userId, 'limits', -1)
    const ownersOwn = await aHandover(ctx.orgA.id, owner.userId, 'limits')
    await w.t.admin`update setup_handovers set accepted_by = ${outsider.userId}, accepted_at = now() where id = ${open.id}`
    const works = () => w.call(outsider, 'GET', `/api/v1/orgs/${ctx.orgA.id}/git/installations`).then((r) => r.status)
    expect(await works()).toBe(200)
    // the person who handed it over goes; the step stays with the other one
    expect((await w.call(owner, 'DELETE', `/api/v1/orgs/${ctx.orgA.id}/members/${admin.userId}`)).status).toBe(204)
    expect(await works()).toBe(200)
    const left = await w.call(owner, 'GET', base)
    expect(left.body.handovers).toEqual([expect.objectContaining({ id: open.id, email: open.email, step: 'git' })])

    expect((await w.call(owner, 'POST', `${base}/withdraw`, { kind: 'handover', handoverId: ownersOwn.id })).status).toBe(404)
    const gone = await w.call(owner, 'POST', `${base}/withdraw`, { kind: 'handover', handoverId: open.id })
    expect(gone).toMatchObject({ status: 200, body: { handovers: [] } })
    expect(await works()).toBe(404)
    expect(await auditCount(ctx.orgA.id, admin.userId)).toEqual({ n: 1, kinds: ['handover'] })
    expect((await w.call(owner, 'GET', base)).status).toBe(404)
  })

  test('somebody who has gone is there as long as something of theirs is; an id of another organisation, or one that nobody has, is not there', async () => {
    const ctx = await twoOrgs(w, 'lst5-gone')
    const { owner, editor } = ctx.members.A
    const read = (userId: string, orgId = ctx.orgA.id, by = owner) => w.call(by, 'GET', `/api/v1/orgs/${orgId}/members/${userId}/created-access`)
    // a member who has made nothing
    expect(await read(editor.userId)).toMatchObject({ status: 200, body: { taskStarts: [], invitations: [], alarms: [], handovers: [] } })
    // members of the other organisation, also when they have made something there, and an id that nobody has
    await anInvitation(ctx.orgA.id, editor.userId)
    const strangers = [await read(editor.userId, ctx.orgB.id, ctx.members.B.owner), await read(ctx.members.B.editor.userId), await read(Bun.randomUUIDv7())]
    expect(strangers.map(({ status, body }) => [status, body.error?.code])).toEqual([[404, 'not_found'], [404, 'not_found'], [404, 'not_found']])
    // after they have gone, the invitation is still theirs, and with it they go
    expect((await w.call(owner, 'DELETE', `/api/v1/orgs/${ctx.orgA.id}/members/${editor.userId}`)).status).toBe(204)
    const left = await read(editor.userId)
    expect(left.body.invitations).toHaveLength(1)
    const last = await w.call(owner, 'POST', `/api/v1/orgs/${ctx.orgA.id}/members/${editor.userId}/created-access/withdraw`, { kind: 'invitation', invitationId: left.body.invitations[0].id })
    expect(last).toMatchObject({ status: 200, body: { taskStarts: [], invitations: [], alarms: [], handovers: [] } })
    expect((await read(editor.userId)).status).toBe(404)
  })

  test('a viewer and an editor cannot withdraw', async () => {
    const ctx = await twoOrgs(w, 'lst5-authz')
    const leaver = ctx.members.A.editor
    const inv = await anInvitation(ctx.orgA.id, leaver.userId)
    const base = `/api/v1/orgs/${ctx.orgA.id}/members/${leaver.userId}/created-access`
    expect((await w.call(ctx.members.A.viewer, 'POST', `${base}/withdraw`, { kind: 'invitation', invitationId: inv.id })).status).toBe(403)
    expect((await w.call(ctx.members.A.editor, 'POST', `${base}/withdraw`, { kind: 'invitation', invitationId: inv.id })).status).toBe(403)
    // Still open after the forbidden attempts.
    expect((await w.t.admin<{ open: boolean }[]>`select revoked_at is null as open from invitations where id = ${inv.id}`)[0].open).toBe(true)
  })
})
