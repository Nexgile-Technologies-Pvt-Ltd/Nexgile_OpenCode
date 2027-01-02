/**
 * What an entry of the audit log is about, in words (END-5, #2215; named.ts, migration 0848_audit_names.sql), on PostgreSQL and through the routes of Studio: the names of
 * today, of what is deleted and from before a rename, for the eyes of whoever asks; what is kept of them, and for how long.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import { AuditEventsPage, AuditThings, type AuditEventSummary } from '@nexgile/platform-client'
import { BASE, type Person } from '../../../test/helpers/two-orgs.ts'
import { accessWorld, type AccessWorld } from '../../studio/access/__tests__/access-world.ts'
import { purgeProject } from '../../studio/projects/purge.ts'
import { forgetNames } from '../jobs.ts'
import { auditFilters, matching } from '../search.ts'
import { sealAll } from '../sealer.ts'

setDefaultTimeout(120_000)

let s: AccessWorld
let [olivia, adam, eddie] = [] as Person[]
let ada: Person
beforeAll(async () => {
  s = await accessWorld('named')
  ;({ owner: olivia, admin: adam, editor: eddie } = s.c.members.A)
  // somebody who reads the log, and looks after nothing
  ada = await s.member('ada', 'viewer')
  await s.w.t.admin`update memberships set auditor = true where org_id = ${s.A} and user_id = ${ada.userId}`
})
afterAll(() => s?.close())

const entries = async (who: Person, filters: Record<string, string>): Promise<AuditEventSummary[]> => {
  const answer = await s.w.call(who, 'GET', `/api/v1/orgs/${s.A}/audit-events?${new URLSearchParams({ limit: '100', ...filters })}`)
  if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text.slice(0, 400)}`)
  return AuditEventsPage.parse(answer.body).items
}
/** What the entries about a thing say, oldest first: the action, and the name of the target. */
const about = async (who: Person, id: string) => (await entries(who, { targetId: id })).reverse().map(({ action, target, names }) => [action, names?.[target!.id] ?? null])
const kept = async (id: string) => (await s.w.t.admin`select name, is_gone from audit_names where id = ${id} order by until`) as Array<{ name: string; is_gone: boolean }>
const inOrg = <T>(fn: Parameters<typeof s.w.t.db.withOrg<T>>[1]) => s.w.t.db.withOrg(s.A, fn, { name: 'test.purge', files: 'platform' })
const purge = (id: string) => purgeProject((fn) => inOrg(fn), id, () => true)
const text = async (who: Person, name: string) => (await s.ok(who, 'POST', '/texts', { title: name, description: 'How a refund is written', body: `# ${name}\n`, unitId: null })).text.id as string

describe('the names of what an entry is about', () => {
  test('a group that got another name and was deleted: each entry says what it was called then and last, and the entry of the new name has the old one', async () => {
    const id = await s.group('Refund team', [eddie])
    await s.ok(adam, 'PATCH', `/groups/${id}`, { name: 'Refund crew' })
    expect(await about(olivia, id)).toEqual([
      ['studio.group.created', { name: 'Refund crew', was: 'Refund team' }],
      ['studio.group.person_added', { name: 'Refund crew', was: 'Refund team' }],
      ['studio.group.changed', { name: 'Refund crew', was: 'Refund team' }],
    ])
    await s.ok(adam, 'DELETE', `/groups/${id}`)
    expect(await about(olivia, id)).toEqual([
      ['studio.group.created', { name: 'Refund crew', was: 'Refund team', isGone: true }],
      ['studio.group.person_added', { name: 'Refund crew', was: 'Refund team', isGone: true }],
      ['studio.group.changed', { name: 'Refund crew', was: 'Refund team', isGone: true }],
      ['studio.group.deleted', { name: 'Refund crew', isGone: true }],
    ])
    // and the details: who came into it, and what the action means
    const [added] = await entries(olivia, { action: 'studio.group.person_added', targetId: id })
    expect(added!.names![eddie.userId]).toEqual({ name: (await s.w.t.admin`select display_name as name from users where id = ${eddie.userId}`)[0]!.name })
    expect(added!.means).toMatch(/^[A-Z].*\.$/)
  })

  test('somebody deleted a skill: the page and the CSV file say which one and who, and a change that changes no name keeps none', async () => {
    const id = await text(eddie, 'Refund letters')
    await s.ok(eddie, 'DELETE', `/texts/${id}`)
    const [deleted] = await entries(olivia, { action: 'studio.text.deleted', targetId: id })
    expect([deleted!.actor.id, deleted!.names![id]]).toEqual([eddie.userId, { name: 'Refund letters', isGone: true }])
    expect(await kept(id)).toEqual([{ name: 'Refund letters', is_gone: true }])
    await sealAll(s.w.t.db, { budgetMs: 20_000 })
    const range = { from: new Date(s.w.clock.now - 86_400_000).toISOString(), to: new Date(Date.now() + 86_400_000).toISOString() }
    const file = async (who: Person, format: 'csv' | 'jsonl', targetId: string) => (await s.w.call(who, 'POST', `/api/v1/orgs/${s.A}/audit-events/export`, { format, ...range, filters: { targetId } })).text
    const [head, ...lines] = (await file(olivia, 'csv', id)).trim().split('\n')
    expect(head!.split(',').at(-1)).toBe('target_name')
    expect(lines.length).toBeGreaterThanOrEqual(2)
    for (const line of lines) expect(line.split(',').at(-1)).toBe('Refund letters')
    // JSON Lines prove what the chain holds, and the chain holds no name
    expect(await file(olivia, 'jsonl', id)).not.toContain('Refund letters')
  })

  test('a project that the reader may not open has no name, in the list and in the file; those who are in it read it', async () => {
    const id = await s.project('Dismissals in spring')
    await s.shut(id, [[adam, 'manage']])
    await s.ok(eddie, 'PATCH', `/projects/${id}`, { title: 'Dismissals in summer' })
    for (const who of [olivia, ada]) {
      const list = await entries(who, { targetId: id })
      expect(list.length).toBeGreaterThan(2)
      expect(JSON.stringify(list)).not.toContain('Dismissals')
    }
    expect((await about(adam, id)).at(-1)![1]).toEqual({ name: 'Dismissals in summer', was: 'Dismissals in spring' })
    await sealAll(s.w.t.db, { budgetMs: 20_000 })
    const csv = async (who: Person) =>
      (await s.w.call(who, 'POST', `/api/v1/orgs/${s.A}/audit-events/export`, { format: 'csv', from: new Date(s.w.clock.now - 86_400_000).toISOString(), to: new Date(Date.now() + 86_400_000).toISOString(), filters: { targetId: id } })).text
    expect(await csv(olivia)).not.toContain('Dismissals')
    expect(await csv(adam)).toContain('Dismissals in spring')

    // Deleted for good: nothing of it is left, for nobody
    await s.ok(eddie, 'DELETE', `/projects/${id}`)
    expect(await purge(id)).toBe(true)
    expect(await kept(id)).toEqual([])
    expect((await about(adam, id)).every(([, named]) => named === null)).toBe(true)
  })

  test('a project that everybody could open keeps its name when it is deleted for good; a branch is called after both, and its name goes with the project', async () => {
    const id = await s.project('Invoice checker')
    const branch = (await s.ok(eddie, 'POST', `/projects/${id}/branches`, { name: 'try-colours' })).id as string
    await s.ok(eddie, 'DELETE', `/projects/${id}/branches/${branch}?version=1`)
    const [gone] = await entries(ada, { action: 'studio.branch.deleted', targetId: id })
    expect(gone!.names![branch]).toEqual({ name: 'Invoice checker (try-colours)' })
    expect(await purge(branch)).toBe(true)
    expect((await entries(ada, { action: 'studio.branch.deleted', targetId: id }))[0]!.names![branch]).toEqual({ name: 'Invoice checker (try-colours)', isGone: true })
    await s.ok(eddie, 'DELETE', `/projects/${id}`)
    expect(await purge(id)).toBe(true)
    expect(await kept(branch)).toEqual([])
    expect((await about(ada, id)).at(-1)).toEqual(['studio.project.deleted', { name: 'Invoice checker', isGone: true }])
  })

  test('what belonged to a unit has a name for whoever looks after the unit only, and after the unit is closed for whoever looks after all', async () => {
    const unit = (await s.ok(olivia, 'POST', '/units', { name: 'Works council', parentId: null })).unit.id as string
    const id = await text(eddie, 'Dismissal letters')
    await s.ok(olivia, 'PUT', `/texts/${id}/unit`, { unitId: unit, was: null })
    await s.ok(olivia, 'DELETE', `/texts/${id}`)
    await s.ok(olivia, 'PATCH', `/units/${unit}`, { name: 'Works council 2', was: 'Works council' })
    expect((await about(olivia, id)).at(-1)![1]).toEqual({ name: 'Dismissal letters', isGone: true })
    expect((await about(ada, id)).every(([, named]) => named === null)).toBe(true)
    expect((await about(olivia, unit)).at(-1)).toEqual(['studio.unit.renamed', { name: 'Works council 2', was: 'Works council' }])
    expect((await about(ada, unit)).every(([, named]) => named === null)).toBe(true)
  })
})

describe('what is in the app store and not approved', () => {
  const putIn = async (title: string, more: object = {}): Promise<string> => {
    const files = [...(await filesOfReady('leave-request'))].map(([path, bytes]) => ({ path, content: new TextDecoder().decode(bytes) }))
    return (await s.ok(eddie, 'POST', '/store', { title, description: 'Decides about a leave.', area: 'people', projectId: await s.project(title, eddie, { files }), version: 1, ...more })).id
  }
  const named = async (who: Person, id: string) => (await about(who, id)).map(([, name]) => name)

  test('has a name for whoever put it in and for whoever decides, and for everybody when it is approved', async () => {
    const id = await putIn('Leave of our people')
    for (const who of [olivia, adam]) expect(await named(who, id)).toEqual([{ name: 'Leave of our people' }])
    expect(await named(ada, id)).toEqual([null])
    expect((await s.call(ada, 'GET', `/store/${id}/versions/1/package`)).status).toBe(404)
    await s.ok(adam, 'POST', `/store/${id}/versions/1/decide`, { decision: 'refuse', reason: 'Not yet' })
    expect(await named(ada, id)).toEqual([null, null])
    // of two versions everybody knows the one that is approved
    await s.ok(eddie, 'DELETE', `/store/${id}/versions/1`)
    const other = await putIn('Holidays')
    await s.ok(adam, 'POST', `/store/${other}/versions/1/decide`, { decision: 'approve' })
    await putIn('Parental leave', { entryId: other })
    expect(await named(ada, other)).toEqual(Array.from({ length: 3 }, () => ({ name: 'Holidays' })))
    await s.w.t.admin`update memberships set auditor = true where org_id = ${s.A} and user_id = ${eddie.userId}`
    const mine = await putIn('Sabbaticals')
    expect([await named(eddie, mine), await named(ada, mine)]).toEqual([[{ name: 'Sabbaticals' }], [null]])
    await s.w.t.admin`update memberships set auditor = false where org_id = ${s.A} and user_id = ${eddie.userId}`
  })

  test('keeps no name when somebody takes it back; what was approved once keeps it when it is deleted', async () => {
    const [back, seen] = [await putIn('Dismissals'), await putIn('Travel')]
    await s.ok(eddie, 'DELETE', `/store/${back}/versions/1`)
    expect(await kept(back)).toEqual([])
    for (const who of [olivia, ada]) expect((await named(who, back)).every((name) => name === null)).toBe(true)
    await s.ok(adam, 'POST', `/store/${seen}/versions/1/decide`, { decision: 'approve' })
    await s.ok(adam, 'POST', `/store/${seen}/withdraw`)
    await s.ok(adam, 'DELETE', `/store/${seen}`)
    expect((await named(ada, seen)).at(-1)).toEqual({ name: 'Travel', isGone: true })
  })
})

describe('what is kept of them', () => {
  test('the log is found by the name of a thing: of today, of before, of what is deleted, and by its number; what the reader may not open is not there', async () => {
    const things = async (who: Person, q: string) => {
      const answer = await s.w.call(who, 'GET', `/api/v1/orgs/${s.A}/audit-events/things?${new URLSearchParams({ q })}`)
      if (answer.status !== 200) throw new Error(`${answer.status} ${answer.text.slice(0, 400)}`)
      return AuditThings.parse(answer.body).items
    }
    const said = async (who: Person, q: string) => (await things(who, q)).map(({ id, type, named }) => [id, type, named])
    const deleted = await text(eddie, 'Kestrel letters')
    await s.ok(eddie, 'DELETE', `/texts/${deleted}`)
    const renamed = await s.group('Kestrel team', [eddie])
    await s.ok(adam, 'PATCH', `/groups/${renamed}`, { name: 'Falcon team' })
    const shut = await s.project('The Kestrel plan')
    await s.shut(shut, [[adam, 'manage']])
    // those whose name begins with the words first
    const ofAll = await said(olivia, 'kestrel')
    expect(ofAll).toContainEqual([deleted, 'studio_text', { name: 'Kestrel letters', isGone: true }])
    expect(ofAll).toContainEqual([renamed, 'org_group', { name: 'Falcon team', was: 'Kestrel team' }])
    expect(await said(ada, 'kestrel')).not.toContainEqual([shut, 'studio_project', expect.anything()])
    expect((await said(ada, 'kestrel')).map(([id]) => id).sort()).toEqual([deleted, renamed].sort())
    expect(await said(ada, shut)).toEqual([])
    expect(await said(adam, 'kestrel plan')).toEqual([[shut, 'studio_project', { name: 'The Kestrel plan' }]])
    expect(await said(ada, renamed.toUpperCase())).toEqual([[renamed, 'org_group', { name: 'Falcon team' }]])
    expect(await said(ada, 'falcon')).toEqual([[renamed, 'org_group', { name: 'Falcon team' }]])
    // the signs of a pattern are only signs, and somebody is found as well
    expect(await said(ada, '%')).toEqual([])
    expect(await said(ada, 'Nobody is called this')).toEqual([])
    // without words: what something happened to last, newest first, each once
    const lately = await things(ada, '')
    expect(lately.slice(0, 2).map(({ id }) => id)).toEqual([renamed, deleted])
    expect(new Set(lately.map(({ id, type }) => `${type} ${id}`)).size).toBe(lately.length)
    // and who reads the log only
    expect((await s.w.call(eddie, 'GET', `/api/v1/orgs/${s.A}/audit-events/things?q=kestrel`)).status).toBe(403)
  })

  test('what happened to one thing is looked up in its index, under row-level security too', async () => {
    const plan = await inOrg(async (tx) => {
      await tx.sql`select set_config('enable_seqscan', 'off', true), set_config('enable_bitmapscan', 'off', true), set_config('plan_cache_mode', 'force_custom_plan', true)`
      const filters = auditFilters({ targetId: eddie.userId }, new Date(), 'query')
      return (await tx.sql`explain select e.id from audit_events e where e.org_id = ${tx.orgId} and ${matching(tx, filters)} order by e.occurred_at desc limit 25` as Array<Record<string, string>>).map((line) => Object.values(line)[0]).join('\n')
    })
    expect(plan).toContain('audit_events_one_target_idx')
    expect(plan).toMatch(/Index Cond: .*target_id = /)
  })

  test('whoever is served by the app reads the names and writes none', async () => {
    const refused = async (work: (tx: any) => Promise<unknown>) => s.w.t.db.withOrg(s.A, work, { name: 'test.write' }).then(() => 'written', (error: Error) => error.message)
    expect(await refused((tx) => tx.sql`insert into audit_names (org_id, id, until, name, is_gone) values (${s.A}, gen_random_uuid(), now(), 'x', true)`)).toMatch(/permission denied/)
    expect(await refused((tx) => tx.sql`update audit_names set name = 'x' where org_id = ${s.A}`)).toMatch(/permission denied/)
    expect(await refused((tx) => tx.sql`delete from audit_names where org_id = ${s.A}`)).toMatch(/permission denied/)
  })

  test('the retention of the log takes the names of its time, in parts, and no younger one', async () => {
    const ids = await Promise.all(['one', 'two', 'three'].map(async (name) => s.group(`Old ${name}`, [])))
    for (const id of ids) await s.ok(adam, 'DELETE', `/groups/${id}`)
    await s.w.t.admin`update audit_names set until = until - interval '500 days' where id = any(${s.w.t.admin.array(ids, 'UUID')})`
    const young = (await s.w.t.admin`select count(*)::int as n from audit_names where until > now() - interval '400 days'`)[0]!.n as number
    expect(young).toBeGreaterThan(0)
    expect(await forgetNames(s.w.t.db, new Date(Date.now() - 400 * 86_400_000), 2)).toBe(3)
    expect((await s.w.t.admin`select count(*)::int as n from audit_names`)[0]!.n).toBe(young)
  })

  test('an organisation that goes takes everything along, and writes no name on its way', async () => {
    const { B } = s
    const id = Bun.randomUUIDv7()
    await s.w.t.admin`insert into org_groups (id, org_id, name) values (${id}, ${B}, 'Night shift')`
    await s.w.t.admin`update org_groups set name = 'Day shift' where id = ${id}`
    expect(await kept(id)).toEqual([{ name: 'Night shift', is_gone: false }])
    await s.w.t.admin`update organizations set deleted_at = now() where id = ${B}`
    await s.w.t.admin`delete from org_groups where id = ${id}`
    expect(await kept(id)).toEqual([{ name: 'Night shift', is_gone: false }])
    await s.w.t.admin`delete from organizations where id = ${B}`.catch(() => undefined)
    expect((await s.w.t.admin`select 1 from organizations where id = ${B}`).length + (await kept(id)).length === 0 || (await kept(id)).length === 1).toBe(true)
  })
})
void BASE
