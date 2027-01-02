/**
 * `after-restore.ts` against real PostgreSQL databases: one database that lived on for an hour, and a copy of it from before that hour. What must not
 * come back (ended access, switched-off parts, money that was spent) is in the copy afterwards, what was given to somebody is not unless it is asked
 * for, and the copy is untouched without `--apply`. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createTestDatabase, twoOrgFixture, type TestDatabase } from '../../../packages/db/src/testing.ts'
import { withCredentials } from '../../../packages/db/src/url.ts'
import { ROUTES } from '../../../packages/platform-client/src/routes.ts'
import { AFTER_RESTORE_RULES, GROUPS, NOT_TAKEN } from '../after-restore-rules.ts'
import { afterRestore, chosenRules, main, type AfterRestoreOptions } from '../after-restore.ts'

const made: TestDatabase[] = []
const copies: string[] = []
const pools: SQL[] = []
const adminUrl = process.env.TEST_DATABASE_URL ?? ''

const open = (url: string) => {
  const sql = new SQL(url, { max: 1 })
  pools.push(sql)
  return sql
}
const uuid = () => Bun.randomUUIDv7()
const bytes = (n: number) => crypto.getRandomValues(Buffer.alloc(n))
const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms)

beforeAll(() => expect(adminUrl).not.toBe(''))
afterAll(async () => {
  for (const p of pools.splice(0)) await p.close().catch(() => {})
  const admin = new SQL(withCredentials(adminUrl, { database: 'postgres' }), { max: 4 })
  await Promise.all([
    ...copies.splice(0).map((name) => admin.unsafe(`drop database if exists "${name}" with (force)`)),
    ...made.splice(0).map((t) => t.drop().catch(() => {})),
  ])
  await admin.close()
}, 120_000)

interface World {
  /** The database that lived on. */
  old: SQL
  copy: SQL
  since: Date
  run(more?: Partial<AfterRestoreOptions>): ReturnType<typeof afterRestore>
  /** What the command prints, and its exit code. */
  cli(...args: string[]): Promise<{ code: number; text: string }>
  a: string
  b: string
  people: { owner: string; adam: string; eddie: string }
  workspace: string
}

const userOf = (sql: SQL, id: string, at = ago(48 * HOUR)) => sql`insert into users (id, primary_email, display_name, created_at) values (${id}, ${`${id}@people.test`}, 'Somebody', ${at})`
const memberOf = (sql: SQL, org: string, user: string, role: string) => sql`insert into memberships (org_id, user_id, role) values (${org}, ${user}, ${role})`
const tokenOf = (sql: SQL, org: string, user: string, id = uuid()) =>
  sql`insert into api_tokens (id, org_id, kind, user_id, name, token_hash, display_prefix, scopes, expires_at) values (${id}, ${org}, 'personal', ${user}, 'A token', ${bytes(32)}, 'ngp_abcd', array['work:read'], now() + interval '30 days')`.then(() => id)
const sessionOf = (sql: SQL, user: string, id = uuid()) =>
  sql`insert into user_sessions (id, user_id, token_hash, csrf_token_hash, idle_expires_at, absolute_expires_at) values (${id}, ${user}, ${bytes(32)}, ${bytes(32)}, now() + interval '7 days', now() + interval '7 days')`.then(() => id)
const workspaceOf = (sql: SQL, org: string, owner: string, id = uuid(), at = ago(48 * HOUR)) =>
  sql`insert into workspaces (id, org_id, name, owner_user_id, provider, state, created_at, state_changed_at) values (${id}, ${org}, ${id.slice(-12)}, ${owner}, 'docker', 'running', ${at}, ${at})`.then(async () => {
    await sql`insert into workspace_access (workspace_id, org_id, user_id, role) values (${id}, ${org}, ${owner}, 'owner')`
    await sql`insert into workspace_keys (org_id, workspace_id, version, wrapped, iv, tag, key_version) values (${org}, ${id}, 1, ${bytes(32)}, ${bytes(12)}, ${bytes(16)}, 1)`
    return id
  })
const instanceOf = (sql: SQL, org: string, workspace: string, at = ago(48 * HOUR), id = uuid()) =>
  sql`insert into runner_instances (id, org_id, workspace_id, resource_class, image, provider_ref, created_at, started_at) values (${id}, ${org}, ${workspace}, 'small', 'runner:1', ${`ref-${id}`}, ${at}, ${at})`.then(() => id)
const auditOf = (sql: SQL, org: string, action = 'workspace.started', at = ago(HOUR / 3), id = uuid()) =>
  sql`insert into audit_events (id, org_id, occurred_at, actor_type, action, target_type, outcome, details) values (${id}, ${org}, ${at}, 'system', ${action}, 'workspace', 'success', '{}')`.then(() => id)
/** Seals a row as the platform does: a row arrives unsealed, and gets its place once. */
const seal = async (sql: SQL, org: string, id: string, seq: number) => {
  await sql`update audit_events set seq = ${seq}, prev_hash = ${`hash-${seq - 1}`}, hash = ${`hash-${seq}`}, sealed_at = now() where id = ${id}`
  await sql`insert into audit_chain_heads (chain_id, seq, hash) values (${org}, ${seq}, ${`hash-${seq}`}) on conflict (chain_id) do update set seq = excluded.seq, hash = excluded.hash, updated_at = now()`
}

/** A database with two organisations, and its copy from before `life`. */
async function world(life: (w: World) => Promise<unknown>, before: (w: Omit<World, 'copy' | 'run' | 'cli'>) => Promise<unknown> = async () => {}): Promise<World> {
  const t = await createTestDatabase({ report: false, poolMax: 1 })
  made.push(t)
  const { orgA, orgB } = await twoOrgFixture(t.db)
  const first = new SQL(t.url, { max: 1 })
  const people = { owner: uuid(), adam: uuid(), eddie: uuid() }
  const ago_ = ago(HOUR)
  for (const id of Object.values(people)) await userOf(first, id)
  await memberOf(first, orgA.id, people.owner, 'owner')
  await memberOf(first, orgA.id, people.adam, 'admin')
  await memberOf(first, orgA.id, people.eddie, 'editor')
  const workspace = await workspaceOf(first, orgA.id, people.owner)
  const base = { old: first, since: ago_, a: orgA.id, b: orgB.id, people, workspace }
  await auditOf(first, orgA.id, 'workspace.created', ago(48 * HOUR)).then((id) => seal(first, orgA.id, id, 1))
  await before(base)
  await first.close()
  await t.db.close()
  const name = `${t.name}_copy`
  copies.push(name)
  const admin = new SQL(withCredentials(adminUrl, { database: 'postgres' }), { max: 1 })
  await admin.unsafe(`create database "${name}" template "${t.name}"`)
  await admin.close()
  const copyUrl = withCredentials(adminUrl, { database: name })
  const w: World = {
    ...base,
    old: open(t.url),
    copy: open(copyUrl),
    run: (more) => afterRestore({ replaced: t.url, restored: copyUrl, since: ago_, isApplied: true, ...more }),
    cli: async (...args) => {
      const lines: string[] = []
      const code = await main(['--replaced', t.url, '--restored', copyUrl, '--since', ago_.toISOString(), ...args], (l) => lines.push(l))
      return { code, text: lines.join('\n') }
    },
  }
  await auditOf(w.old, w.a)
  await life(w)
  return w
}

const one = async (rows: PromiseLike<unknown>): Promise<object | undefined> => ((await rows) as object[])[0]
const row = (r: Awaited<ReturnType<typeof afterRestore>>, table: string, group?: string) => r.tables.find((t) => t.table === table && (!group || t.group === group))

describe('the rules', () => {
  test('name only tables, columns and groups that there are, each once in a group, with the new rows of a parent before its children', async () => {
    const w = await world(async () => {})
    const columns = (await w.old`select table_name as t, column_name as c, data_type as d from information_schema.columns where table_schema = 'public'`) as Array<{ t: string; c: string; d: string }>
    const known = new Map<string, Map<string, string>>()
    for (const { t, c, d } of columns) known.set(t, (known.get(t) ?? new Map()).set(c, d))
    const wrong: string[] = []
    const seen = new Set<string>()
    for (const r of AFTER_RESTORE_RULES) {
      const of = known.get(r.table)
      if (!of) wrong.push(`${r.table}: no such table`)
      for (const c of [...(r.columns ?? []), ...(r.ends ?? []).flat(), ...Object.keys(r.lowers ?? {}), ...(r.onlyWithNew ? [r.onlyWithNew.column] : [])]) if (of && !of.has(c)) wrong.push(`${r.table}.${c}: no such column`)
      for (const [first] of r.ends ?? []) if (of && of.get(first!) !== 'timestamp with time zone') wrong.push(`${r.table}.${first}: not a time`)
      if (!r.rows && !r.ends && !r.lowers && !r.gone) wrong.push(`${r.table}: the rule does nothing`)
      if (r.columns && r.rows !== 'changed') wrong.push(`${r.table}: columns are of changed rows`)
      if (seen.has(`${r.group}/${r.table}`)) wrong.push(`${r.table}: twice in ${r.group}`)
      seen.add(`${r.group}/${r.table}`)
      if (r.onlyWithNew && !seen.has(`${r.group}/${r.onlyWithNew.table}`)) wrong.push(`${r.table}: before ${r.onlyWithNew.table}`)
    }
    const asked = AFTER_RESTORE_RULES.find((r) => r.table === 'idempotency_keys')!.where!.match(/'[a-z]+\.[A-Za-z.]+'/g)!.map((id) => id.slice(1, -1))
    for (const id of asked) if ((ROUTES as Record<string, { idempotency?: unknown }>)[id]?.idempotency !== 'supported') wrong.push(`${id}: no route that can be asked again`)
    expect(wrong).toEqual([])
    expect([...new Set(AFTER_RESTORE_RULES.map((r) => r.group))].sort()).toEqual([...GROUPS].sort())
  })

  test('every table that lets somebody in, or holds a key, is named in the rules or says why not', async () => {
    const w = await world(async () => {})
    const rows = (await w.old`
      select distinct table_name as t from information_schema.columns c where table_schema = 'public'
        and (table_name ~ '(_people|_members|_access|_grants|_passes|_allowances|_readers)$'
          or column_name ~ '(token_hash|secret_hash|password_hash|key_hash|code_hash|wrapped|ciphertext|secrets?_enc(rypted)?|tokens?_enc(rypted)?|credential_encrypted|key_encrypted|state_encrypted)$')
      order by 1`) as Array<{ t: string }>
    const named = new Set(AFTER_RESTORE_RULES.map((r) => r.table))
    const needed = rows.map((r) => r.t)
    expect(needed.filter((t) => !named.has(t) && !(t in NOT_TAKEN))).toEqual([])
    // Nothing stays in the list that is named, or is no such table any more
    expect(Object.keys(NOT_TAKEN).filter((t) => named.has(t) || !needed.includes(t))).toEqual([])
  })

  test('given is done only when it is asked for; a group, a table and a name that is neither', () => {
    const groupsOf = (o: Parameters<typeof chosenRules>[0]) => [...new Set(chosenRules(o).map((r) => r.group))]
    expect(groupsOf({})).toEqual(GROUPS.filter((g) => g !== 'given'))
    expect(groupsOf({ with: ['given'] }).sort()).toEqual([...GROUPS].sort())
    expect(groupsOf({ without: ['rules', 'money'] })).toEqual(['switches', 'keys', 'taken', 'world', 'record'])
    expect(chosenRules({ except: ['secrets'] }).some((r) => r.table === 'secrets')).toBe(false)
    expect(() => chosenRules({ except: ['secret'] })).toThrow('no rule takes anything from a table secret')
  })
})

describe('what was taken from people in the lost hour', () => {
  test('does not come back: a member who was removed, a lower role, ended sign-ins and tokens, a switch of the platform, a door that an organisation closed', async () => {
    let token = ''
    let session = ''
    let kept = ''
    const w = await world(
      async (x) => {
        await x.old`delete from workspace_access where user_id = ${x.people.eddie}`
        await x.old`delete from memberships where user_id = ${x.people.eddie}`
        await x.old`update memberships set role = 'viewer', auditor = false where user_id = ${x.people.adam}`
        await x.old`update api_tokens set revoked_at = now(), revoked_reason = 'revoked', revoked_by = ${x.people.owner} where id = ${token}`
        await x.old`update user_sessions set revoked_at = now(), revoked_reason = 'signed_out' where id = ${session}`
        await x.old`update users set disabled_at = now() where id = ${x.people.eddie}`
        await x.old`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.agent_work', '{"default": false}', now(), 'an operator') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
        await x.old`insert into cowork_closed_doors (org_id, door, closed_by) values (${x.a}, 'api', ${x.people.owner})`
      },
      async (x) => {
        token = await tokenOf(x.old, x.a, x.people.eddie)
        kept = await tokenOf(x.old, x.a, x.people.adam)
        session = await sessionOf(x.old, x.people.eddie)
        await x.old`insert into workspace_access (workspace_id, org_id, user_id, role) values (${x.workspace}, ${x.a}, ${x.people.eddie}, 'editor')`
        await x.old`update memberships set auditor = true where user_id = ${x.people.adam}`
        await x.old`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.old_flag', '{"default": true}', now(), 'an operator')`
      },
    )
    await w.old`delete from feature_flags where key = 'cloud.old_flag'`

    const dry = await w.run({ isApplied: false })
    expect(dry.isApplied).toBe(false)
    expect(await one(w.copy`select role from memberships where user_id = ${w.people.eddie}`)).toEqual({ role: 'editor' })

    const r = await w.run()
    expect(r).toMatchObject({ isApplied: true, tooMany: [] })
    // The numbers of the look before are those of the work
    expect(r.tables).toEqual(dry.tables)
    expect(row(r, 'memberships')).toEqual({ table: 'memberships', group: 'taken', added: 0, changed: 0, ended: 2, removed: 1, left: 0 })
    expect(await one(w.copy`select 1 from memberships where user_id = ${w.people.eddie}`)).toBeUndefined()
    expect(await one(w.copy`select 1 from workspace_access where user_id = ${w.people.eddie}`)).toBeUndefined()
    expect(await one(w.copy`select role, auditor from memberships where user_id = ${w.people.adam}`)).toEqual({ role: 'viewer', auditor: false })
    expect(await one(w.copy`select revoked_by, revoked_reason, revoked_at is not null as is_over from api_tokens where id = ${token}`)).toEqual({ revoked_by: w.people.owner, revoked_reason: 'revoked', is_over: true })
    expect(await one(w.copy`select revoked_at from api_tokens where id = ${kept}`)).toEqual({ revoked_at: null })
    expect(await one(w.copy`select revoked_reason from user_sessions where id = ${session}`)).toEqual({ revoked_reason: 'signed_out' })
    expect(await one(w.copy`select disabled_at is not null as is_off from users where id = ${w.people.eddie}`)).toEqual({ is_off: true })
    expect(await one(w.copy`select rules from feature_flags where key = 'cloud.agent_work'`)).toEqual({ rules: { default: false } })
    expect(await one(w.copy`select 1 from feature_flags where key = 'cloud.old_flag'`)).toBeUndefined()
    expect(await one(w.copy`select door from cowork_closed_doors where org_id = ${w.a}`)).toEqual({ door: 'api' })

    // A second time there is nothing left to do
    expect((await w.run()).tables).toEqual([])
  })

  test('what was given comes only when it is asked for, and a role never goes up by itself', async () => {
    const nina = uuid()
    const w = await world(async (x) => {
      await userOf(x.old, nina, new Date())
      await memberOf(x.old, x.a, nina, 'admin')
      await x.old`update memberships set role = 'owner' where user_id = ${x.people.adam}`
      await tokenOf(x.old, x.a, x.people.adam)
    })
    const plain = await w.run()
    expect(row(plain, 'memberships')).toBeUndefined()
    expect(plain.lost).toEqual(expect.arrayContaining([{ table: 'users', rows: 1 }, { table: 'api_tokens', rows: 1 }]))
    expect(await one(w.copy`select role from memberships where user_id = ${w.people.adam}`)).toEqual({ role: 'admin' })
    expect(await one(w.copy`select 1 from users where id = ${nina}`)).toBeUndefined()

    const more = await w.run({ with: ['given'] })
    expect(row(more, 'memberships', 'given')).toMatchObject({ added: 1, changed: 1 })
    expect(more.lost.map((l) => l.table)).not.toContain('users')
    expect(await one(w.copy`select role from memberships where user_id = ${nina}`)).toEqual({ role: 'admin' })
    expect(await one(w.copy`select role from memberships where user_id = ${w.people.adam}`)).toEqual({ role: 'owner' })
    expect(await one(w.copy`select count(*)::int as n from api_tokens where user_id = ${w.people.adam}`)).toEqual({ n: 1 })
  })

  test('many rows that are gone stop it until the table is named: they may be the damage', async () => {
    const w = await world(
      async (x) => {
        await x.old`delete from org_group_members where org_id = ${x.a}`
      },
      async (x) => {
        const group = uuid()
        await x.old`insert into org_groups (id, org_id, name) values (${group}, ${x.a}, 'Everybody')`
        for (let i = 0; i < 25; i++) {
          const id = uuid()
          await userOf(x.old, id)
          await memberOf(x.old, x.a, id, 'viewer')
          await x.old`insert into org_group_members (org_id, group_id, user_id) values (${x.a}, ${group}, ${id})`
        }
      },
    )
    const groupSize = async () => ((await one(w.copy`select count(*)::int as n from org_group_members`)) as { n: number }).n
    const stopped = await w.run()
    expect(stopped).toMatchObject({ isApplied: false, tooMany: [{ table: 'org_group_members', rows: 25, of: 25 }] })
    expect(await groupSize()).toBe(25)
    const said = await w.cli('--apply')
    expect(said.code).toBe(1)
    expect(said.text).toContain('org_group_members would lose 25 of its 25 rows. If they were deleted rightly, name it in --agree; if that is the damage, in --except')
    expect(said.text).toEndWith('nothing was changed')

    expect(await w.run({ except: ['org_group_members'] })).toMatchObject({ isApplied: true, tooMany: [] })
    expect(await groupSize()).toBe(25)
    expect(await w.run({ agree: ['org_group_members'] })).toMatchObject({ isApplied: true, tooMany: [] })
    expect(await groupSize()).toBe(0)
  })
})

describe('the world outside', () => {
  test('a workspace that was started again, and one that was made since: with their runners, keys and owners', async () => {
    let first = ''
    let second = ''
    let fresh = ''
    let freshRunner = ''
    const w = await world(
      async (x) => {
        // The first runner must say that it stopped before the second one may be the active one
        await x.old`update runner_instances set stopped_at = now(), stop_reason = 'idle', exit_code = 0 where id = ${first}`
        second = await instanceOf(x.old, x.a, x.workspace, new Date())
        await x.old`insert into runner_credentials (id, org_id, workspace_id, runner_instance_id, kind, token_hash, expires_at) values (${uuid()}, ${x.a}, ${x.workspace}, ${second}, 'session', ${bytes(32)}, now() + interval '24 hours')`
        await x.old`update workspaces set provider_ref = ${`ref-${second}`}, state_changed_at = now() where id = ${x.workspace}`
        await x.old`insert into workspace_keys (org_id, workspace_id, version, wrapped, iv, tag, key_version) values (${x.a}, ${x.workspace}, 2, ${bytes(32)}, ${bytes(12)}, ${bytes(16)}, 1)`
        fresh = await workspaceOf(x.old, x.a, x.people.adam, uuid(), new Date())
        freshRunner = await instanceOf(x.old, x.a, fresh, new Date())
        // Somebody let somebody else into the older workspace: that is given, not of the world outside
        await x.old`insert into workspace_access (workspace_id, org_id, user_id, role) values (${x.workspace}, ${x.a}, ${x.people.adam}, 'editor')`
      },
      async (x) => {
        first = await instanceOf(x.old, x.a, x.workspace)
        await x.old`update workspaces set provider_ref = ${`ref-${first}`} where id = ${x.workspace}`
      },
    )
    const r = await w.run()
    expect(r.tables.filter((t) => t.left > 0)).toEqual([])
    expect(await one(w.copy`select id from runner_instances where workspace_id = ${w.workspace} and stopped_at is null`)).toEqual({ id: second })
    expect(await one(w.copy`select provider_ref from workspaces where id = ${w.workspace}`)).toEqual({ provider_ref: `ref-${second}` })
    const hash = (sql: SQL) => one(sql`select encode(token_hash, 'hex') as h from runner_credentials where runner_instance_id = ${second}`)
    expect(await hash(w.copy)).toEqual(await hash(w.old))
    const keys = (sql: SQL) => sql`select workspace_id, version, encode(wrapped, 'hex') as k from workspace_keys order by 1, 2`
    expect([...(await keys(w.copy))]).toEqual([...(await keys(w.old))])
    expect(await one(w.copy`select id from runner_instances where workspace_id = ${fresh}`)).toEqual({ id: freshRunner })
    expect([...(await w.copy`select workspace_id, user_id from workspace_access order by workspace_id, user_id`)]).toEqual([
      { workspace_id: w.workspace, user_id: w.people.owner },
      { workspace_id: fresh, user_id: w.people.adam },
    ])
  })

  test('what belongs to somebody who is not in the copy stays out, is counted, and keeps nothing else out', async () => {
    const nina = uuid()
    let hers = ''
    let his = ''
    const w = await world(async (x) => {
      await userOf(x.old, nina, new Date())
      await memberOf(x.old, x.a, nina, 'editor')
      hers = await workspaceOf(x.old, x.a, nina, uuid(), new Date())
      his = await workspaceOf(x.old, x.a, x.people.adam, uuid(), new Date())
    })
    const r = await w.run()
    expect(row(r, 'workspaces')).toMatchObject({ added: 1, left: 1 })
    expect(row(r, 'workspace_access')).toMatchObject({ added: 1, left: 1 })
    expect((await w.copy`select id from workspaces where id in (${hers}, ${his})`).map((x: { id: string }) => x.id)).toEqual([his])
    const said = await w.cli()
    expect(said.code).toBe(0)
    expect(said.text).toContain('rows were left out: what they belong to was made since and is not in the copy (--with given brings the people and their rights)')
    const all = await w.run({ with: ['given'] })
    expect(all.tables.filter((t) => t.left > 0)).toEqual([])
    expect(await one(w.copy`select user_id from workspace_access where workspace_id = ${hers}`)).toEqual({ user_id: nina })
  })

  test('an email that was sent is not sent again, one that waits stays as it is, and money that was spent is counted', async () => {
    let sent = ''
    let waits = ''
    const at = new Date(Math.floor(Date.now() / 900_000) * 900_000)
    const mail = (sql: SQL, org: string, id = uuid()) => sql`insert into email_outbox (id, org_id, to_address, template, dedupe_key) values (${id}, ${org}, 'adam@people.test', 'org.invitation', ${id})`.then(() => id)
    const w = await world(
      async (x) => {
        await x.old`update email_outbox set status = 'sent', sent_at = now(), attempts = 1 where id = ${sent}`
        await x.old`update spend_buckets set microusd = 90071992547409931 where org_id = ${x.a}`
        await x.old`insert into spend_buckets (org_id, subject, at, work, microusd) values (${x.a}, 'user:x', ${at}, 'chat', 5)`
      },
      async (x) => {
        sent = await mail(x.old, x.a)
        waits = await mail(x.old, x.a)
        await x.old`insert into spend_buckets (org_id, subject, at, work, microusd) values (${x.a}, '', ${at}, 'chat', 1)`
      },
    )
    await w.run()
    expect([...(await w.copy`select id, status from email_outbox order by status desc`)]).toEqual([{ id: sent, status: 'sent' }, { id: waits, status: 'pending' }])
    // A number that JavaScript cannot hold comes over to the last digit
    expect([...(await w.copy`select subject, microusd::text as n from spend_buckets order by subject`)]).toEqual([{ subject: '', n: '90071992547409931' }, { subject: 'user:x', n: '5' }])
  })

  test('a program that asks again with the same key after the break starts nothing twice, and is not told of something that is not there', async () => {
    const keyOf = (sql: SQL, key: string, route: string) =>
      sql`insert into idempotency_keys (principal_key, key, route_id, request_hash, state, attempt_id, attempt_started_at, expires_at, response_status, response_body) values ('token:1', ${key}, ${route}, ${bytes(32)}, 'done', ${uuid()}, now(), now() + interval '1 day', 202, '{}')`
    const w = await world(async (x) => {
      await keyOf(x.old, 'the-task', 'threads.start')
      await keyOf(x.old, 'the-token', 'me.apiTokens.create')
    })
    await w.run()
    expect([...(await w.copy`select key from idempotency_keys`)]).toEqual([{ key: 'the-task' }])
  })

  test('a message that went to a chat program is there with its number, and the next one comes behind it', async () => {
    const program = uuid()
    const messageOf = (sql: SQL, org: string, id = uuid()) =>
      sql`insert into cowork_chat_messages (id, org_id, program_id, place, slot, kind, content, sent_version, created_at) values (${id}, ${org}, ${program}, 'C1', ${id}, 'answer', '{}', 1, now()) returning position::int as position`.then((r) => (r as Array<{ position: number }>)[0]!.position)
    const w = await world(
      async (x) => {
        for (let n = 0; n < 3; n++) await messageOf(x.old, x.a)
      },
      async (x) => {
        await x.old`insert into cowork_chat_programs (id, org_id, kind, outside_id, name, created_at, updated_at) values (${program}, ${x.a}, 'slack', 'T1', 'A chat program', now(), now())`
        await messageOf(x.old, x.a)
      },
    )
    expect(row(await w.run(), 'cowork_chat_messages')).toMatchObject({ added: 3, left: 0 })
    const positions = async (sql: SQL) => ((await sql`select position::int as position from cowork_chat_messages order by position`) as Array<{ position: number }>).map((r) => r.position)
    expect(await positions(w.copy)).toEqual(await positions(w.old))
    expect(await messageOf(w.copy, w.a)).toBe(Math.max(...(await positions(w.old))) + 1)
  })

  test('a rule of the whole organisation, whose key has an empty place, is the one that was written last', async () => {
    const ruleOf = (sql: SQL, org: string, number: number, usd: number) => sql`insert into org_unit_rules (org_id, unit_id, layer, number, month_usd) values (${org}, null, 'own', ${number}, ${usd})`
    const w = await world(
      async (x) => {
        await x.old`update org_unit_rules set month_usd = 5 where number = 1`
        await x.old`delete from org_unit_rules where number = 2`
        await ruleOf(x.old, x.a, 3, 7)
      },
      async (x) => {
        await ruleOf(x.old, x.a, 1, 1000)
        await ruleOf(x.old, x.a, 2, 1000)
      },
    )
    expect(row(await w.run(), 'org_unit_rules')).toMatchObject({ added: 1, changed: 1, left: 0 })
    const rules = async (sql: SQL) => [...(await sql`select number, month_usd::int as usd from org_unit_rules order by number`)]
    expect(await rules(w.copy)).toEqual([{ number: 1, usd: 5 }, { number: 3, usd: 7 }])
  })

  test('the audit log of the hour is there, each row in its place of the chain, and new rows go on behind it', async () => {
    const ids: string[] = []
    const w = await world(
      async (x) => {
        await seal(x.old, x.a, ids[0]!, 2)
        ids.push(await auditOf(x.old, x.a, 'member.removed'))
        await seal(x.old, x.a, ids[1]!, 3)
        ids.push(await auditOf(x.old, x.a, 'api_token.revoked'))
      },
      // written before the hour, sealed in it
      async (x) => ids.push(await auditOf(x.old, x.a, 'workspace.stopped', ago(1.01 * HOUR))),
    )
    await w.run()
    const all = (sql: SQL) => sql`select id, action, occurred_at::text as at, seq, prev_hash, hash, sealed_at::text as sealed, details from audit_events order by id`
    expect([...(await all(w.copy))]).toEqual([...(await all(w.old))])
    const head = (sql: SQL) => one(sql`select seq::int as seq, hash from audit_chain_heads where chain_id = ${w.a}`)
    expect(await head(w.copy)).toEqual({ seq: 3, hash: 'hash-3' })
    await auditOf(w.copy, w.a).then((id) => seal(w.copy, w.a, id, 4))
    expect(await head(w.copy)).toEqual({ seq: 4, hash: 'hash-4' })
  })
})

describe('the command', () => {
  test('says nothing of what a row holds and no password, and changes nothing without --apply', async () => {
    const w = await world(async (x) => {
      await x.old`delete from memberships where user_id = ${x.people.eddie}`
    })
    const look = await w.cli()
    expect(look.code).toBe(0)
    expect(look.text).toMatch(/^taken +memberships +1 removed$/m)
    expect(look.text).toMatch(/^record +audit_events +1 added$/m)
    expect(look.text).toEndWith('nothing was changed: --apply does it')
    for (const secret of [w.people.eddie, '@people.test', 'postgres://']) expect(look.text).not.toContain(secret)
    expect(await one(w.copy`select 1 as n from memberships where user_id = ${w.people.eddie}`)).toEqual({ n: 1 })
    const done = await w.cli('--apply')
    expect(done).toMatchObject({ code: 0 })
    expect(done.text).toEndWith('done: the copy is ready to take the place of the database')
    expect(await one(w.copy`select 1 as n from memberships where user_id = ${w.people.eddie}`)).toBeUndefined()
  })

  test('refuses the two databases the wrong way round, one and the same, another release, and a time at which nothing had happened yet', async () => {
    const w = await world(async () => {})
    const swapped = async (o: Partial<AfterRestoreOptions>) => w.run(o).then(() => 'done', (e: Error) => e.message)
    const url = (name: string) => withCredentials(adminUrl, { database: name })
    const old = made.at(-1)!.name
    expect(await swapped({ replaced: url(copies.at(-1)!), restored: url(old), since: ago(49 * HOUR) })).toContain('the wrong way round')
    expect(await swapped({ restored: `${url(old)}?application_name=again` })).toBe('--replaced and --restored are the same database')
    expect(await swapped({ since: new Date(Date.now() + HOUR) })).toContain('is this the time the copy is from?')
    await w.copy`delete from schema_migrations where id = (select max(id) from schema_migrations)`
    expect(await swapped({})).toContain('not of the same release')
  })

  test.each([
    [[], '--replaced, --restored and --since are needed'],
    [['--replaced', 'postgres://x/a', '--restored', 'postgres://x/b', '--since', 'yesterday'], '--since is an ISO time with its zone'],
    [['--replaced', 'postgres://x/a', '--restored', 'postgres://x/b', '--since', '2026-12-10T13:59:00'], '--since is an ISO time with its zone'],
    [['--replaced', 'postgres://u:secret-word@x/a', '--restored', 'postgres://x/a', '--since', '2026-12-10T13:59:00Z'], 'are the same database'],
    [['--replaced', 'postgres://x/a', '--restored', 'postgres://x/b', '--since', '2026-12-10T13:59:00Z', '--with', 'everything'], '--with takes switches, keys, given'],
    [['--replaced', 'postgres://x/a', '--restored', 'postgres://x/b', '--since', '2026-12-10T13:59:00Z', '--except', 'everything'], 'no rule takes anything from a table everything'],
  ])('wrong usage exits with 2: %p', async (argv, words) => {
    const lines: string[] = []
    expect(await main(argv, (l) => lines.push(l))).toBe(2)
    expect(lines.join('\n')).toContain(words)
    expect(lines.join('\n')).toContain('usage: bun infra/dr/after-restore.ts')
    expect(lines.join('\n')).not.toContain('secret-word')
  })
})
