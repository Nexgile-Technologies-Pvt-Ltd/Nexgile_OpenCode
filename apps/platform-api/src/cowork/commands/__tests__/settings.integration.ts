/**
 * What owners and admins set for the commands in the pull requests of a repository (DOR-9), over HTTP on PostgreSQL. Another organisation, a missing right and
 * a token are in the isolation tests too (`test/isolation-fixtures.ts`). Run by `bun run test:platform cowork/commands`.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { CommentCommandRepository } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let editor: Person
let second: Person
const repo = Bun.randomUUIDv7()
const elsewhere = Bun.randomUUIDv7()

const flag = async (key: string, on: boolean) => {
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: on, percent: on ? 100 : 0 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await w.deps.flags.refresh()
}
const base = (org = c.orgA.id) => `/api/v1/orgs/${org}/comment-commands/repositories`
const read = (who: Person, org?: string) => w.call(who, 'GET', base(org))
const change = (who: Person, body: unknown, id = repo) => w.call(who, 'PUT', `${base()}/${id}`, body)
const here = async (): Promise<CommentCommandRepository> => ((await read(c.members.A.owner)).body.repositories as CommentCommandRepository[]).find((r) => r.repositoryId === repo)!
const audits = async () => (await w.t.admin`select actor_id as "actorId", details from audit_events where action = 'comment_command.repository_changed' order by occurred_at, id`) as unknown as Array<{ actorId: string; details: Record<string, unknown> }>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'commands-set')
  editor = await w.signIn(`commands-set-editor-${Date.now()}@a.test`)
  second = await w.signIn(`commands-set-second-${Date.now()}@a.test`)
  await addMember(w, c.orgA.id, editor, 'editor')
  await addMember(w, c.orgA.id, second, 'admin')
  for (const [org, id, owner, provider] of [[c.orgA.id, repo, c.members.A.owner, 'github'], [c.orgB.id, elsewhere, c.members.B.owner, 'github']] as const) {
    const installation = Bun.randomUUIDv7()
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installation}, ${org}, ${provider}, ${`x-${installation}`}, 'octo', 'organization', 'selected', '{}'::jsonb, ${owner.userId}, now(), now())`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${id}, ${org}, ${installation}, ${provider}, ${id}, 'octo/shop', 'main', true, 'https://github.com/octo/shop', 'https://github.com/octo/shop.git', now())`
  }
  await flag('cloud.comment_commands', true)
}, 120_000)
afterAll(() => w?.close())
beforeEach(async () => {
  await w.t.admin`delete from comment_command_repositories`
})

test('everything is on, with the usual budget, until somebody changes it', async () => {
  const res = await read(c.members.A.viewer)
  expect([res.status, res.body]).toEqual([200, { usualBudgetUsd: expect.any(Number), maxBudgetUsd: expect.any(Number), people: [], repositories: [{ repositoryId: repo, isOn: true, budgetUsd: null, actsFor: null, version: 0, changedAt: null }] }])
  // whom an administrator may name: themselves, and who may work here and administers nothing
  const { people } = (await read(c.members.A.owner)).body as { people: Array<{ userId: string }> }
  const ids = people.map((p) => p.userId)
  expect(ids).toContain(c.members.A.owner.userId)
  expect(ids).toContain(editor.userId)
  for (const not of [second, c.members.A.viewer, c.members.B.owner]) expect(ids).not.toContain(not.userId)
})

test('an admin turns them off, sets a budget and names a person; each change is in the audit log', async () => {
  const before = (await audits()).length
  const { admin } = c.members.A
  expect((await change(admin, { isOn: false })).body).toMatchObject({ isOn: false, budgetUsd: null, version: 1 })
  expect((await change(admin, { budgetUsd: 2.5, actsFor: editor.userId })).body).toMatchObject({ isOn: false, budgetUsd: 2.5, actsFor: { userId: editor.userId }, version: 2 })
  expect(await here()).toMatchObject({ isOn: false, budgetUsd: 2.5, version: 2 })
  // the same once more is no change
  expect((await change(admin, { budgetUsd: 2.5 })).body.version).toBe(2)
  expect((await change(admin, { isOn: true, budgetUsd: null, actsFor: null })).body).toMatchObject({ isOn: true, budgetUsd: null, actsFor: null, version: 3 })
  const said = (await audits()).slice(before)
  expect(said.map((a) => [a.actorId, a.details.changed])).toEqual([[admin.userId, ['is_on']], [admin.userId, ['budget_usd', 'acts_for']], [admin.userId, ['is_on', 'budget_usd', 'acts_for']]])
})

test('nobody else changes anything, and nobody sees another organisation', async () => {
  for (const who of [c.members.A.viewer, editor]) expect((await change(who, { isOn: false })).status).toBe(403)
  expect((await change(c.members.B.owner, { isOn: false })).status).toBe(404)
  expect((await read(c.members.B.owner)).status).toBe(404)
  expect((await change(c.members.A.owner, { isOn: false }, elsewhere)).status).toBe(404)
  expect((await change(c.members.A.owner, { isOn: false }, Bun.randomUUIDv7())).status).toBe(404)
  expect(await here()).toMatchObject({ version: 0 })
})

test('a person who may not be named, and one who left', async () => {
  const { owner } = c.members.A
  for (const no of [second.userId, c.members.A.viewer.userId, c.members.B.owner.userId, Bun.randomUUIDv7()]) {
    const res = await change(owner, { actsFor: no })
    expect([res.status, res.body.error?.details?.reason]).toEqual([409, 'person_not_possible'])
  }
  expect((await change(owner, { actsFor: owner.userId })).status).toBe(200)
  // whoever was named by themselves stays when somebody else changes another thing
  expect((await change(second, { budgetUsd: 3 })).body).toMatchObject({ actsFor: { userId: owner.userId }, budgetUsd: 3 })
  await change(owner, { actsFor: editor.userId })
  await w.t.admin`delete from memberships where org_id = ${c.orgA.id} and user_id = ${editor.userId}`
  expect((await here()).actsFor).toBeNull()
  await addMember(w, c.orgA.id, editor, 'editor')
})

test('a body that is none, and a budget that is none', async () => {
  const { owner } = c.members.A
  for (const body of [{ isOn: 'yes' }, { budgetUsd: 0 }, { budgetUsd: -1 }, { budgetUsd: 1.234 }, { budgetUsd: '5' }, { actsFor: 'x' }, { version: -1 }, { isOn: true, more: 1 }, [], null]) {
    const res = await change(owner, body)
    expect([JSON.stringify(body), res.status >= 400 && res.status < 500]).toEqual([JSON.stringify(body), true])
  }
  const { maxBudgetUsd } = (await read(owner)).body as { maxBudgetUsd: number }
  const res = await change(owner, { budgetUsd: maxBudgetUsd + 1 })
  expect([res.status, res.body.error?.code]).toEqual([422, 'budget_invalid'])
  expect((await change(owner, { budgetUsd: 5 }, 'not-an-id')).status).toBe(400)
})

test('two people at once: the later one hears that it was changed', async () => {
  const { owner, admin } = c.members.A
  const both = await Promise.all([change(owner, { isOn: false, version: 0 }), change(admin, { budgetUsd: 4, version: 0 })])
  expect(both.map((r) => r.status).sort()).toEqual([200, 409])
  expect(both.find((r) => r.status === 409)!.body.error.details).toMatchObject({ reason: 'changed_meanwhile', version: 1 })
  expect((await here()).version).toBe(1)
})

test('with the switch off there is no such route', async () => {
  await flag('cloud.comment_commands', false)
  const [seen, changed] = [await read(c.members.A.owner), await change(c.members.A.owner, { isOn: false })]
  await flag('cloud.comment_commands', true)
  expect([seen.status, seen.body.error?.code]).toEqual([changed.status, changed.body.error?.code])
  expect(seen.status).toBeGreaterThanOrEqual(400)
  expect(await here()).toMatchObject({ version: 0 })
})
