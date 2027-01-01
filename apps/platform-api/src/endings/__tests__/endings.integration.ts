/**
 * END-5 (#2215): people hear in time of what ends by itself, against PostgreSQL, with a clock that the tests turn.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, createOrg, orgsWorld, uniqueEmail, type OrgsWorld, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { ENDING_KINDS, type EndingKind } from '../store.ts'
import { tellOfEndings } from '../tell.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
const SEALED = Buffer.from('sealed')
let w: OrgsWorld
let app: WorldApp
let org: string
let other: string
let p: Record<'owner' | 'second' | 'admin' | 'editor' | 'viewer' | 'stranger', Person>
const log = createCapturingLogger()
let projects = 0

beforeAll(async () => {
  w = await orgsWorld()
  app = w.app()
  const names = ['owner', 'second', 'admin', 'editor', 'viewer', 'stranger'] as const
  const people = await Promise.all(names.map((name) => app.signIn(uniqueEmail(name))))
  p = Object.fromEntries(names.map((name, i) => [name, people[i]!])) as typeof p
  org = (await createOrg(app, p.owner, 'Endings', `endings-${Date.now().toString(36)}`)).id
  other = (await createOrg(app, p.stranger, 'Elsewhere', `elsewhere-${Date.now().toString(36)}`)).id
  await addMember(w, org, p.second, 'owner')
  await addMember(w, org, p.admin, 'admin')
  await addMember(w, org, p.editor, 'editor')
  await addMember(w, org, p.viewer, 'viewer')
}, 120_000)
afterAll(async () => w?.close())
beforeEach(async () => {
  for (const table of ['secrets', 'personal_secrets', 'publish_targets', 'tracker_projects', 'knowledge_connections', 'studio_registry_outside', 'org_identity_providers', 'email_outbox', 'notifications'])
    await w.t.admin.unsafe(`delete from ${table} where org_id in ('${org}', '${other}')`)
})

const day = (days: number) => new Date(w.clock.now + days * DAY).toISOString().slice(0, 10)
/** The night after the day that is so many days away, in a time zone so many hours before or after UTC. */
const nightAfter = (days: number, hours = 0) => new Date(Date.parse(`${day(days)}T00:00:00Z`) + DAY - hours * 3_600_000)
const LONG_AGO = new Date('2026-01-01T00:00:00Z')

const add = {
  async secret(o: { name?: string; ends: Date; by?: Person | null; at?: Date; workspace?: string; orgId?: string }) {
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into secrets (id, org_id, scope, workspace_id, name, kind, ciphertext, iv, tag, key_version, created_by, updated_at, expires_at)
      values (${id}, ${o.orgId ?? org}, ${o.workspace ? 'workspace' : 'org'}, ${o.workspace ?? null}, ${o.name ?? 'DEPLOY_KEY'}, 'env', ${SEALED}, ${Buffer.alloc(12)}, ${Buffer.alloc(16)}, 1, ${o.by === null ? null : (o.by ?? p.admin).userId}, ${o.at ?? LONG_AGO}, ${o.ends})`
    return id
  },
  async workspace(owner: Person) {
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, provider) values (${id}, ${org}, 'shop', ${owner.userId}, 'fake')`
    return id
  },
  async ownSecret(ends: Date, who = p.viewer) {
    await w.t.admin`insert into personal_secrets (org_id, id, user_id, name, value_encrypted, value_bytes, everywhere, ends_at, created_at, updated_at)
      values (${org}, ${Bun.randomUUIDv7()}, ${who.userId}, 'MY_TOKEN', ${SEALED}, 6, true, ${ends}, ${LONG_AGO}, ${LONG_AGO})`
  },
  async publishing(ends: Date, by: Person = p.admin) {
    await w.t.admin`insert into publish_targets (id, org_id, kind, name, config, credential_encrypted, credential_expires_at, last_checked_at, created_by)
      values (${Bun.randomUUIDv7()}, ${org}, 'confluence_cloud', 'Handbook', '{}'::jsonb, ${SEALED}, ${ends}, now(), ${by.userId})`
  },
  async tracker(ends: Date, sending: 'on' | 'off' = 'on') {
    const [connection, tracker] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const key = `PAY${++projects}`
    const made = await app.call(p.owner, 'POST', `/api/v1/orgs/${org}/spec-projects`, { key, name: `Payments ${projects}`, visibility: 'organisation' })
    if (made.status !== 201) throw new Error(`the project answered ${made.status} ${made.text}`)
    const project = made.body.id ?? made.body.project.id
    await w.t.admin`insert into knowledge_connections (id, org_id, kind, name, config, credential_encrypted, created_by) values (${connection}, ${org}, 'jira_cloud', 'Our Jira', '{}'::jsonb, ${SEALED}, ${p.owner.userId})`
    await w.t.admin`insert into tracker_projects (id, org_id, project_id, connection_id, kind, address, external_id, key, name) values (${tracker}, ${org}, ${project}, ${connection}, 'jira_cloud', 'https://jira.test', '1', 'PAY', 'Pay')`
    await w.t.admin`insert into tracker_sync (org_id, tracker_id, sending, updated_at) values (${org}, ${tracker}, ${sending}, now())`
    await w.t.admin`insert into tracker_writers (org_id, connection_id, credential, expires_at, set_by, set_at) values (${org}, ${connection}, ${SEALED}, ${ends}, ${p.admin.userId}, ${LONG_AGO})`
    return { key, tracker }
  },
  async agent(contractUntil: string, owner: Person | null = p.viewer) {
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into studio_registry_outside (id, org_id, name, platform, purpose, does, sees, contract_until, owner_id, created_at, changed_at)
      values (${id}, ${org}, 'Returns helper', 'Another platform', 'Answers', 'answers', 'Orders', ${contractUntil}::date, ${owner?.userId ?? null}, ${LONG_AGO}, ${LONG_AGO})`
    return id
  },
  async provider(endsOn: string, over: { state?: string; waits?: boolean; refused?: boolean } = {}) {
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into org_identity_providers (id, org_id, kind, display_name, state, oidc_issuer, oidc_client_id, oidc_client_secret_enc, attribute_map, created_by, oidc_client_secret_ends_on, oidc_next_secret_enc, oidc_next_secret_at, oidc_next_secret_refused_at)
      values (${id}, ${org}, 'oidc', 'Microsoft', ${over.state ?? 'active'}, 'https://idp.test', 'client', ${SEALED}, '{"email":"email","name":"name"}'::jsonb, ${p.owner.userId}, ${endsOn}::date, ${over.waits ? SEALED : null}, ${over.waits ? LONG_AGO : null}, ${over.refused ? LONG_AGO : null})`
    return id
  },
}

/** A round of the job so many days from now. */
async function round(days = 0, enabled: (kind: EndingKind, orgId: string) => boolean = () => true): Promise<number> {
  const now = w.clock.now + days * DAY
  return tellOfEndings(w.t.db, { notifier: app.deps.notifier, enabled, now: () => now, logger: log.logger })
}
const told = async (orgId = org) => {
  const rows = (await w.t.admin`select user_id, payload from notifications where org_id = ${orgId} and type = 'ending.near' order by created_at, id`) as Array<{ user_id: string; payload: { kind: string; over: boolean } }>
  const who = (id: string) => Object.entries(p).find(([, { userId }]) => userId === id)?.[0]
  return rows.map(({ user_id, payload }) => `${payload.kind} ${payload.over ? 'over' : 'ends'} ${who(user_id)}`).sort()
}

describe('who hears of what ends, and when', () => {
  test('a secret: first whoever entered it, a day before and afterwards everybody who may change it, each once', async () => {
    await add.secret({ ends: nightAfter(40) })
    expect([await round(9), await told()]).toEqual([0, []])
    expect([await round(10), await told()]).toEqual([1, ['secret ends admin']])
    // the same round again, and every later one of the same step
    expect([await round(10), await round(20), (await told()).length]).toEqual([0, 0, 1])
    expect([await round(33), (await told()).length]).toEqual([1, 2])
    expect([await round(39), (await told()).slice(2)]).toEqual([3, ['secret ends admin', 'secret ends owner', 'secret ends second']])
    expect([await round(40), await round(41)]).toEqual([0, 3])
    expect((await told()).filter((one) => one.includes('over'))).toEqual(['secret over admin', 'secret over owner', 'secret over second'])
    expect([await round(42), await round(60)]).toEqual([0, 0])
    const emails = (await w.t.admin`select user_id from email_outbox where org_id = ${org} and template = 'ending.near'`) as unknown[]
    expect(emails.length).toBe(8)
  })

  test('nobody who entered it is there any more, or may no longer change it: everybody who may hears of it from the start', async () => {
    await add.secret({ name: 'LEFT', ends: nightAfter(20), by: null })
    await add.secret({ name: 'NOT_ALLOWED', ends: nightAfter(20), by: p.viewer })
    await add.secret({ name: 'STRANGER', ends: nightAfter(20), by: p.stranger })
    expect(await round()).toBe(9)
    expect(new Set(await told())).toEqual(new Set(['secret ends admin', 'secret ends owner', 'secret ends second']))
  })

  test('another day starts anew; one without a day, and one that ended long ago, are never told of', async () => {
    const id = await add.secret({ ends: nightAfter(5) })
    await add.secret({ name: 'LONG_OVER', ends: nightAfter(-10) })
    await add.secret({ name: 'NEVER', ends: nightAfter(5) })
    await w.t.admin`update secrets set expires_at = null where org_id = ${org} and name = 'NEVER'`
    expect(await round()).toBe(1)
    await w.t.admin`update secrets set expires_at = ${nightAfter(60)} where id = ${id}`
    expect([await round(2), await round(40), await told()]).toEqual([0, 1, ['secret ends admin', 'secret ends admin']])
  })

  test('the last day is the one that the person meant, in every time zone', async () => {
    for (const [name, hours] of [['TOKYO', 9], ['BERLIN', 1], ['LONDON', 0], ['NEW_YORK', -5], ['LOS_ANGELES', -8]] as const) await add.secret({ name, ends: nightAfter(3, hours) })
    await round()
    const days = (await w.t.admin`select payload->>'name' as name, payload->>'lastDay' as day from notifications where org_id = ${org}`) as Array<{ name: string; day: string }>
    expect(days.length).toBe(5)
    expect(new Set(days.map((one) => one.day))).toEqual(new Set([day(3)]))
  })

  test("a workspace's own secret is its owner's alone, also near the end; gone with the workspace", async () => {
    const workspace = await add.workspace(p.editor)
    await add.secret({ ends: nightAfter(1), by: p.editor, workspace })
    expect([await round(), await told()]).toEqual([1, ['secret ends editor']])
    await w.t.admin`update workspaces set deleted_at = now() where id = ${workspace}`
    expect(await round(2)).toBe(0)
  })

  test('of each kind whoever looks after it, and with the day before its last one those who may change it', async () => {
    await add.ownSecret(nightAfter(6))
    await add.publishing(nightAfter(6))
    const { key, tracker } = await add.tracker(nightAfter(6))
    await add.agent(day(6))
    await add.provider(day(6))
    expect([await round(), log.entries().filter((one) => one.event === 'ending_tell_failed')]).toEqual([6, []])
    expect(await told()).toEqual(['outside_agent ends viewer', 'own_secret ends viewer', 'publishing ends admin', 'sign_in ends owner', 'sign_in ends second', 'tracker ends admin'])
    const [sends] = (await w.t.admin`select payload->'sends' as sends from notifications where org_id = ${org} and payload->>'kind' = 'tracker'`) as Array<{ sends: unknown }>
    expect(sends!.sends).toEqual({ projectKey: key, trackerId: tracker })
    await w.t.admin`delete from notifications where org_id = ${org}`
    await round(5)
    expect(await told()).toEqual([
      'outside_agent ends admin', 'outside_agent ends owner', 'outside_agent ends second', 'outside_agent ends viewer', 'own_secret ends viewer',
      'publishing ends admin', 'publishing ends owner', 'publishing ends second', 'sign_in ends owner', 'sign_in ends second', 'tracker ends admin', 'tracker ends owner', 'tracker ends second',
    ])
  })

  test('nothing of a client secret whose next one waits for its first use, of a provider that is off, or of an access that no project sends with', async () => {
    await add.provider(day(6), { waits: true })
    await add.provider(day(6), { state: 'disabled' })
    await add.tracker(nightAfter(6), 'off')
    expect(await round()).toBe(0)
    // the identity provider did not know the next one: then the day counts
    await w.t.admin`update org_identity_providers set oidc_next_secret_refused_at = now() where org_id = ${org} and state = 'active'`
    expect(await round()).toBe(2)
  })

  test('only in the organisation whose it is, and nothing of a part that the organisation does not have', async () => {
    await add.secret({ ends: nightAfter(6), orgId: other, by: p.stranger })
    await add.agent(day(6))
    expect(await round(0, (kind) => kind !== 'outside_agent')).toBe(1)
    expect([await told(), await told(other)]).toEqual([[], ['secret ends stranger']])
  })

  test('one that cannot be told of keeps nobody else from their notice', async () => {
    await add.secret({ name: 'FIRST', ends: nightAfter(6) })
    await add.secret({ name: 'SECOND', ends: nightAfter(6) })
    log.lines.length = 0
    let calls = 0
    const notifier = { notify: (...args: Parameters<typeof app.deps.notifier.notify>) => (++calls === 1 ? Promise.reject(new Error('made up')) : app.deps.notifier.notify(...args)) } as typeof app.deps.notifier
    expect(await tellOfEndings(w.t.db, { notifier, enabled: () => true, now: () => w.clock.now, logger: log.logger })).toBe(1)
    expect(log.entries().filter((one) => one.event === 'ending_tell_failed').length).toBe(1)
    expect(await round()).toBe(1)
  })

  test('every kind has been told of in these tests', () => {
    expect([...ENDING_KINDS].sort()).toEqual(['outside_agent', 'own_secret', 'publishing', 'secret', 'sign_in', 'tracker'])
  })
})
