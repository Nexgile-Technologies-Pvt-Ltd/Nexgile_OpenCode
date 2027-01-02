/**
 * SPC-01 M1 on PostgreSQL: migration 0012_specs_core (isolation, foreign keys, the last-owner triggers, the
 * insert-only activity table, cascades) and the roles of the specs fixture through PLT-04's `decide()`.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sqlState, type OrgTx } from '@nexgile/db'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { ApiError } from '../src/http/errors.ts'
import { AuthzRefusal, decide, ResourceGrantRegistry } from '../src/authz/authorize.ts'
import type { AuditSink } from '../src/audit/sink.ts'
import type { Principal } from '../src/http/context.ts'
import {
  authorizeSpecs,
  effectiveRole,
  registerSpecsResolvers,
  SPECS_ACTIONS,
  specsAction,
  specsActionsOf,
  SpecsForbidden,
  SpecsNotFound,
  type SpecsActor,
} from '../src/specs/authz.ts'
import { createProject, createSpec, putMember, removeMember } from '../src/specs/store.ts'
import { createSpecsFixture, FIXTURE_EFFECTIVE_ROLES, FIXTURE_PEOPLE, FIXTURE_ROLES, type SpecsFixture } from '../src/specs/__tests__/fixtures.ts'
import { platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'

const SPECS_TABLES = ['spec_projects', 'spec_project_members', 'spec_project_repositories', 'specs', 'spec_documents', 'spec_document_versions', 'spec_activity']

let t: PlatformTestDb
let f: SpecsFixture
const grants = new ResourceGrantRegistry()
registerSpecsResolvers(grants)

beforeAll(async () => {
  t = await platformTestDb()
  f = await createSpecsFixture(t.db)
}, 60_000)
afterAll(async () => {
  await t?.drop()
})

const person = (a: SpecsActor): Principal => ({ kind: 'user', userId: a.userId, sessionId: 's' })

/** A fresh person who is a member of organisation A with `orgRole` and of no project. */
async function memberOfA(orgRole: 'owner' | 'admin' | 'editor' | 'viewer'): Promise<SpecsActor> {
  const id = Bun.randomUUIDv7()
  await t.admin`insert into users (id, primary_email, email_verified, display_name) values (${id}, ${`m-${id}@a.test`}, true, 'Member')`
  await t.admin`insert into memberships (org_id, user_id, role) values (${f.orgA.id}, ${id}, ${orgRole})`
  return { userId: id, source: 'person' }
}

/** A project of A owned by `owner`, with a key no other test uses. */
let keys = 0
async function newProject(owner: SpecsActor, visibility: 'private' | 'organisation' = 'private') {
  const key = `P${(++keys).toString(36).toUpperCase().padStart(2, '0')}`
  return f.inA((tx) => createProject(tx, f.ctx, owner, { name: `Project ${key}`, key, visibility }), owner.userId)
}

/** A PLT-05 repository of `org` (with its installation), written as the superuser. */
async function repo(org: { id: string }, n: string): Promise<string> {
  const inst = Bun.randomUUIDv7()
  const id = Bun.randomUUIDv7()
  await t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type) values (${inst}, ${org.id}, 'github', ${`i-${inst}`}, 'acme', 'Organization')`
  await t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, private, html_url, clone_url, synced_at)
    values (${id}, ${org.id}, ${inst}, 'github', ${`r-${id}`}, ${`acme/${n}`}, true, 'https://github.com/acme/x', 'https://github.com/acme/x.git', now())`
  return id
}

async function refusal(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => {
      throw new Error('expected a refusal')
    },
    (e: unknown) => e,
  )
}

describe('migration 0012_specs_core', () => {
  test('every specs table has row-level security enabled and forced, the org_isolation policy and an index on org_id first', async () => {
    const rows = (await t.admin`
      select c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced,
             exists (select 1 from pg_policies p where p.tablename = c.relname and p.policyname = 'org_isolation') as policy,
             exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
                     where i.indrelid = c.oid and a.attname = 'org_id') as org_index
      from pg_class c where c.relname in ${t.admin(SPECS_TABLES)} and c.relkind = 'r' order by c.relname`) as Array<Record<string, unknown>>
    expect(rows.map((r) => r.name).sort()).toEqual([...SPECS_TABLES].sort())
    for (const r of rows) expect(r).toEqual({ name: r.name, enabled: true, forced: true, policy: true, org_index: true })
  })

  test('the application role may not update or delete activity rows', async () => {
    const [priv] = (await t.admin`
      select has_table_privilege('nexgile_app', 'spec_activity', 'INSERT') as ins, has_table_privilege('nexgile_app', 'spec_activity', 'UPDATE') as upd,
             has_table_privilege('nexgile_app', 'spec_activity', 'DELETE') as del`) as [Record<string, boolean>]
    expect(priv).toEqual({ ins: true, upd: false, del: false })
    expect(sqlState(await refusal(f.inA((tx) => tx.sql`update spec_activity set verb = 'specs.project.updated' where project_id = ${f.project.id}`)))).toBe('42501')
    expect(sqlState(await refusal(f.inA((tx) => tx.sql`delete from spec_activity where project_id = ${f.project.id}`)))).toBe('42501')
  })

  test("organisation B sees none of A's rows, and cannot write rows of A or point at A's project", async () => {
    const isoRepo = await repo(f.orgA, 'iso')
    await f.inA((tx) => tx.sql`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${Bun.randomUUIDv7()}, ${f.orgA.id}, ${f.project.id}, ${isoRepo})`)
    const counts = (tx: OrgTx) => tx.sql<{ n: Record<string, number> }>`
      select jsonb_build_object(
        'spec_projects', (select count(*) from spec_projects), 'spec_project_members', (select count(*) from spec_project_members),
        'spec_project_repositories', (select count(*) from spec_project_repositories), 'specs', (select count(*) from specs),
        'spec_documents', (select count(*) from spec_documents), 'spec_document_versions', (select count(*) from spec_document_versions),
        'spec_activity', (select count(*) from spec_activity)) as n`
    const [inA] = await f.inA(counts)
    const [inB] = await f.inB(counts)
    for (const table of SPECS_TABLES) expect({ table, a: (inA?.n[table] ?? 0) > 0, b: inB?.n[table] }).toEqual({ table, a: true, b: 0 })
    // a row of A written in B's transaction: refused by the policy
    expect(sqlState(await refusal(f.inB((tx) => tx.sql`
      insert into spec_project_members (org_id, project_id, user_id, role) values (${f.orgA.id}, ${f.project.id}, ${f.people.outsider.userId}, 'viewer')`)))).toBe('42501')
    // a row of B naming A's project: the (org_id, project_id) foreign key has no such parent
    expect(sqlState(await refusal(f.inB((tx) => tx.sql`
      insert into spec_project_members (org_id, project_id, user_id, role) values (${f.orgB.id}, ${f.project.id}, ${f.people.outsider.userId}, 'viewer')`)))).toBe('23503')
  })

  test("a project connects repositories of its own organisation only; disconnecting one keeps the spec, without its repository", async () => {
    const ofB = await repo(f.orgB, 'b-repo')
    const ofA = await repo(f.orgA, 'a-repo')
    const connect = (gitRepositoryId: string, id = Bun.randomUUIDv7()) =>
      f.inA((tx) => tx.sql`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${id}, ${f.orgA.id}, ${f.project.id}, ${gitRepositoryId})`.then(() => id))
    expect(sqlState(await refusal(connect(ofB)))).toBe('23503')
    const connected = await connect(ofA)
    // a path outside the repository's spec folder is refused
    expect(sqlState(await refusal(f.inA((tx) => tx.sql`update spec_project_repositories set specs_root = '../etc' where id = ${connected}`)))).toBe('23514')
    const { spec } = await f.inA((tx) => createSpec(tx, f.ctx, f.people.owner, f.project.id, { name: 'With repository', type: 'feature', repositoryId: connected }), f.people.owner.userId)
    expect(spec.repositoryId).toBe(connected)
    await f.inA((tx) => tx.sql`delete from spec_project_repositories where id = ${connected}`)
    const [after] = await f.inA((tx) => tx.sql`select repository_id, project_id from specs where id = ${spec.id}`)
    expect(after).toEqual({ repository_id: null, project_id: f.project.id })
    // a repository the project has not connected: 404
    const err = await refusal(f.inA((tx) => createSpec(tx, f.ctx, f.people.owner, f.project.id, { name: 'No such repository', type: 'feature', repositoryId: Bun.randomUUIDv7() })))
    expect((err as ApiError).code).toBe('not_found')
  })

  test('deleting a project removes its members, specs, documents, versions and activity (the cascade passes the revoke)', async () => {
    const owner = await memberOfA('editor')
    const project = await newProject(owner)
    await f.inA((tx) => createSpec(tx, f.ctx, owner, project.id, { name: 'Doomed', type: 'bugfix' }), owner.userId)
    const counts = async () =>
      Object.fromEntries(
        await Promise.all(SPECS_TABLES.filter((x) => x !== 'spec_project_repositories').map(async (table) => [table, ((await t.admin.unsafe(`select count(*)::int as n from ${table} where ${table === 'spec_projects' ? 'id' : 'project_id'} = $1`, [project.id])) as Array<{ n: number }>)[0]?.n])),
      )
    // the spec's three documents and the project's built-in skills (SSK-2's three writing rules, SSK-3's catalogue), a version each
    const docs = 3 + BUILTIN_SKILLS.length
    expect(await counts()).toEqual({ spec_projects: 1, spec_project_members: 1, specs: 1, spec_documents: docs, spec_document_versions: docs, spec_activity: 2 })
    await f.inA((tx) => tx.sql`delete from spec_projects where id = ${project.id}`)
    expect(await counts()).toEqual({ spec_projects: 0, spec_project_members: 0, specs: 0, spec_documents: 0, spec_document_versions: 0, spec_activity: 0 })
  })

  test('documents: one per kind of a spec, a project-level document needs a name, and Markdown is limited to 512 KiB', async () => {
    const insertDoc = (fields: { specId: string | null; kind: string; name: string | null; markdown?: string }) =>
      f.inA((tx) => tx.sql`
        insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes)
        values (${Bun.randomUUIDv7()}, ${f.orgA.id}, ${f.project.id}, ${fields.specId}::uuid, ${fields.kind}, ${fields.name}, 'T', ${fields.markdown ?? ''}, ${'0'.repeat(64)}, 0)`)
    expect(sqlState(await refusal(insertDoc({ specId: f.spec.id, kind: 'requirements', name: null })))).toBe('23505')
    expect(sqlState(await refusal(insertDoc({ specId: null, kind: 'steering', name: null })))).toBe('23514')
    expect(sqlState(await refusal(insertDoc({ specId: f.spec.id, kind: 'bugfix', name: 'x' })))).toBe('23514')
    expect(sqlState(await refusal(insertDoc({ specId: null, kind: 'steering', name: 'big', markdown: 'x'.repeat(524_289) })))).toBe('23514')
    await insertDoc({ specId: null, kind: 'steering', name: 'product' })
    expect(sqlState(await refusal(insertDoc({ specId: null, kind: 'steering', name: 'product' })))).toBe('23505')
  })
})

describe('the fixture people through decide()', () => {
  test('each person has the effective role the fixture documents', async () => {
    for (const who of FIXTURE_PEOPLE) {
      const role = await f.inA((tx) => effectiveRole(tx, f.people[who], f.project))
      expect({ who, role }).toEqual({ who, role: FIXTURE_EFFECTIVE_ROLES[who] })
    }
  })

  test('every action on the project, the spec and a document follows the matrix row of the effective role; the outsider gets 404', async () => {
    const [document] = f.documents
    for (const who of FIXTURE_PEOPLE) {
      const role = FIXTURE_EFFECTIVE_ROLES[who]
      for (const action of SPECS_ACTIONS) {
        for (const resource of [
          { type: 'spec_project', id: f.project.id },
          { type: 'spec', id: f.spec.id },
          { type: 'spec_document', id: document?.id as string },
        ]) {
          const d = await f.inA((tx) => decide(tx, person(f.people[who]), specsAction(action), { orgId: f.orgA.id, resource: { ...resource, orgId: f.orgA.id } }, grants))
          // SPJ-2: an organisation owner or admin also archives (`project.delete`) any project
          const want = role === null ? { allow: false, status: 404 } : specsActionsOf(role, FIXTURE_ROLES[who].orgRole).includes(action) ? { allow: true } : { allow: false, status: 403 }
          expect({ who, action, type: resource.type, ...(d.allow ? { allow: true } : { allow: false, status: d.status }) }).toEqual({ who, action, type: resource.type, ...want })
        }
      }
    }
  })

  test("the outsider asking in its own organisation for A's project: 404 (no such project in B)", async () => {
    const d = await f.inB((tx) => decide(tx, person(f.people.outsider), 'specs.project.view', { orgId: f.orgB.id, resource: { type: 'spec_project', id: f.project.id, orgId: f.orgB.id } }, grants))
    expect(d).toEqual({ allow: false, reason: 'resource', status: 404 })
  })

  test('organisation visibility: a member without a project role reads and the view-only cap still holds', async () => {
    const owner = await memberOfA('editor')
    const plain = await memberOfA('editor')
    const project = await newProject(owner, 'private')
    await expect(f.inA((tx) => authorizeSpecs(tx, plain, 'project.view', { projectId: project.id }, grants))).rejects.toBeInstanceOf(SpecsNotFound)
    await f.inA((tx) => tx.sql`update spec_projects set visibility = 'organisation' where id = ${project.id}`)
    await f.inA((tx) => authorizeSpecs(tx, plain, 'document.read', { projectId: project.id }, grants))
    await expect(f.inA((tx) => authorizeSpecs(tx, plain, 'document.comment', { projectId: project.id }, grants))).rejects.toBeInstanceOf(SpecsForbidden)
  })

  test('an archived project is 404 to its owner; a document of a deleted spec is 404 while the spec resolves for its restore', async () => {
    const owner = await memberOfA('editor')
    const project = await newProject(owner)
    const { spec, documents } = await f.inA((tx) => createSpec(tx, f.ctx, owner, project.id, { name: 'Gone soon', type: 'feature' }), owner.userId)
    await f.inA((tx) => tx.sql`update specs set deleted_at = now() where id = ${spec.id}`)
    await expect(f.inA((tx) => authorizeSpecs(tx, owner, 'document.read', { projectId: project.id, documentId: documents[0]?.id }, grants))).rejects.toBeInstanceOf(SpecsNotFound)
    await f.inA((tx) => authorizeSpecs(tx, owner, 'spec.delete', { projectId: project.id, specId: spec.id }, grants))
    await f.inA((tx) => tx.sql`update spec_projects set archived_at = now() where id = ${project.id}`)
    await expect(f.inA((tx) => authorizeSpecs(tx, owner, 'project.view', { projectId: project.id }, grants))).rejects.toBeInstanceOf(SpecsNotFound)
  })

  test('an approved document refuses document.edit to its owner and still lets everyone read it', async () => {
    const owner = await memberOfA('editor')
    const project = await newProject(owner)
    const { documents } = await f.inA((tx) => createSpec(tx, f.ctx, owner, project.id, { name: 'Approved', type: 'feature' }), owner.userId)
    const doc = documents[0]?.id as string
    await f.inA((tx) => authorizeSpecs(tx, owner, 'document.edit', { projectId: project.id, documentId: doc }, grants))
    await f.inA((tx) => tx.sql`update spec_documents set lock = 'approved' where id = ${doc}`)
    await expect(f.inA((tx) => authorizeSpecs(tx, owner, 'document.edit', { projectId: project.id, documentId: doc }, grants))).rejects.toBeInstanceOf(SpecsForbidden)
    await f.inA((tx) => authorizeSpecs(tx, owner, 'document.read', { projectId: project.id, documentId: doc }, grants))
  })
})

describe('the last owner', () => {
  test('the only owner can neither leave nor demote themselves: 409 last_owner', async () => {
    const owner = await memberOfA('editor')
    const project = await newProject(owner)
    expect((await refusal(f.inA((tx) => removeMember(tx, f.ctx, owner, project.id, owner.userId)))) as ApiError).toMatchObject({ code: 'last_owner', status: 409 })
    expect((await refusal(f.inA((tx) => putMember(tx, f.ctx, owner, project.id, owner.userId, 'admin')))) as ApiError).toMatchObject({ code: 'last_owner', status: 409 })
  })

  test('SQL that removes the last owner fails at commit (NX001), and so does a project created without one', async () => {
    const owner = await memberOfA('editor')
    const project = await newProject(owner)
    expect(sqlState(await refusal(f.inA((tx) => tx.sql`delete from spec_project_members where project_id = ${project.id}`)))).toBe('NX001')
    expect(sqlState(await refusal(f.inA((tx) => tx.sql`update spec_project_members set role = 'admin' where project_id = ${project.id}`)))).toBe('NX001')
    expect(sqlState(await refusal(f.inA((tx) => tx.sql`
      insert into spec_projects (id, org_id, key, name, visibility) values (${Bun.randomUUIDv7()}, ${f.orgA.id}, 'NOOWN', 'No owner', 'private')`)))).toBe('NX001')
    const [{ n }] = (await t.admin`select count(*)::int as n from spec_project_members where project_id = ${project.id} and role = 'owner'`) as [{ n: number }]
    expect(n).toBe(1)
  })

  test('of two owners demoting each other at once, one change commits and the other is 409', async () => {
    const a = await memberOfA('editor')
    const b = await memberOfA('editor')
    const project = await newProject(a)
    await f.inA((tx) => putMember(tx, f.ctx, a, project.id, b.userId, 'owner'))
    const results = await Promise.allSettled([
      f.inA((tx) => putMember(tx, f.ctx, a, project.id, b.userId, 'admin')),
      f.inA((tx) => putMember(tx, f.ctx, b, project.id, a.userId, 'admin')),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toMatchObject({ code: 'last_owner', status: 409 })
    const [{ n }] = (await t.admin`select count(*)::int as n from spec_project_members where project_id = ${project.id} and role = 'owner'`) as [{ n: number }]
    expect(n).toBe(1)
  })

  test('only an owner gives or takes the owner role (403); an admin manages the other roles', async () => {
    const owner = await memberOfA('editor')
    const admin = await memberOfA('editor')
    const other = await memberOfA('editor')
    const project = await newProject(owner)
    await f.inA((tx) => putMember(tx, f.ctx, owner, project.id, admin.userId, 'admin'))
    await f.inA((tx) => putMember(tx, f.ctx, admin, project.id, other.userId, 'commenter'))
    const err = await refusal(f.inA((tx) => putMember(tx, f.ctx, admin, project.id, other.userId, 'owner')))
    expect(err).toBeInstanceOf(AuthzRefusal)
    expect(err).toMatchObject({ status: 403, reason: 'owner_role_needs_owner' })
    // removing the only owner is 409 whoever asks; with a second owner, an admin's removal of an owner is 403
    expect(await refusal(f.inA((tx) => removeMember(tx, f.ctx, admin, project.id, owner.userId)))).toMatchObject({ code: 'last_owner', status: 409 })
    const second = await memberOfA('editor')
    await f.inA((tx) => putMember(tx, f.ctx, owner, project.id, second.userId, 'owner'))
    expect(await refusal(f.inA((tx) => removeMember(tx, f.ctx, admin, project.id, owner.userId)))).toBeInstanceOf(AuthzRefusal)
    await f.inA((tx) => removeMember(tx, f.ctx, second, project.id, owner.userId))
    const changed = await f.inA((tx) => putMember(tx, f.ctx, admin, project.id, other.userId, 'editor'))
    expect(changed.change).toBe('role_changed')
    expect((await f.inA((tx) => putMember(tx, f.ctx, admin, project.id, other.userId, 'editor'))).change).toBe('unchanged')
  })
})

describe('the service writes', () => {
  const auditRows = (targetId: string) => t.admin`select action, details from audit_events where target_id = ${targetId} order by id`

  test('a new project: its owner, one activity row and one audit row with the same data', async () => {
    const owner = await memberOfA('editor')
    const project = await newProject(owner, 'organisation')
    expect(project).toMatchObject({ orgId: f.orgA.id, visibility: 'organisation', createdBy: owner.userId })
    const members = await t.admin`select user_id, role from spec_project_members where project_id = ${project.id}`
    expect(members).toEqual([{ user_id: owner.userId, role: 'owner' }])
    const activity = await t.admin`select verb, object_type, object_id, source, actor_user_id, data from spec_activity where project_id = ${project.id}`
    expect(activity).toEqual([{ verb: 'specs.project.created', object_type: 'spec_project', object_id: project.id, source: 'person', actor_user_id: owner.userId, data: { visibility: 'organisation' } }])
    expect(await auditRows(project.id)).toEqual([{ action: 'specs.project.created', details: { visibility: 'organisation' } }])
  })

  test('the change, its activity row and its audit row roll back together', async () => {
    const owner = await memberOfA('editor')
    const fails = async () => Promise.reject(new Error('audit down'))
    const failing: AuditSink = { record: fails, recordAll: fails }
    const key = 'ROLLB'
    await expect(f.inA((tx) => createProject(tx, { ...f.ctx, audit: failing }, owner, { name: 'Rolled back', key, visibility: 'private' }))).rejects.toThrow('audit down')
    expect(((await t.admin`select id from spec_projects where key = ${key}`) as unknown[]).length).toBe(0)
    expect(((await t.admin`select user_id from spec_project_members where user_id = ${owner.userId}`) as unknown[]).length).toBe(0)
  })

  test('refusals: invalid_key, key_taken, not_org_member, limit_reached, the spec slug taken (with a free one suggested)', async () => {
    const owner = f.people.owner
    expect(await refusal(f.inA((tx) => createProject(tx, f.ctx, owner, { name: 'x', key: 'nex', visibility: 'private' })))).toMatchObject({ code: 'invalid_key', status: 422 })
    expect(await refusal(f.inA((tx) => createProject(tx, f.ctx, owner, { name: 'x', key: f.project.key, visibility: 'private' })))).toMatchObject({ code: 'key_taken', status: 409 })
    expect(await refusal(f.inA((tx) => putMember(tx, f.ctx, owner, f.project.id, f.people.outsider.userId, 'viewer')))).toMatchObject({ code: 'not_org_member', status: 422 })
    const [{ n }] = (await t.admin`select count(*)::int as n from spec_projects where org_id = ${f.orgA.id} and archived_at is null`) as [{ n: number }]
    expect(await refusal(f.inA((tx) => createProject(tx, { ...f.ctx, limits: { ...f.ctx.limits, maxProjectsPerOrg: n } }, owner, { name: 'x', key: 'LIMIT', visibility: 'private' })))).toMatchObject({
      code: 'limit_reached',
      status: 422,
      details: { limit: 'projects_per_org', max: n },
    })
    expect(await refusal(f.inA((tx) => createSpec(tx, { ...f.ctx, limits: { ...f.ctx.limits, maxSpecsPerProject: 1 } }, owner, f.project.id, { name: 'Another', type: 'feature' })))).toMatchObject({
      code: 'limit_reached',
      details: { limit: 'specs_per_project', max: 1 },
    })
    expect(await refusal(f.inA((tx) => createSpec(tx, f.ctx, owner, f.project.id, { name: '  Login   Flow ', type: 'bugfix' })))).toMatchObject({
      code: 'conflict',
      status: 409,
      details: { reason: 'slug_taken', slug: 'login-flow', suggestedSlug: 'login-flow-2' },
    })
    expect(await refusal(f.inA((tx) => createSpec(tx, f.ctx, owner, f.project.id, { name: '!!!', type: 'feature' })))).toMatchObject({ code: 'invalid_name', status: 422 })
  })

  test('a name without Latin letters keeps its title and gets the address spec, spec-2…; the same title again is 409', async () => {
    const owner = await memberOfA('editor')
    const project = await newProject(owner)
    const zh = await f.inA((tx) => createSpec(tx, f.ctx, owner, project.id, { name: ' 登录 ', type: 'feature' }))
    expect(zh.spec).toMatchObject({ slug: 'spec', title: '登录' })
    const he = await f.inA((tx) => createSpec(tx, f.ctx, owner, project.id, { name: 'כניסה', type: 'feature' }))
    expect(he.spec).toMatchObject({ slug: 'spec-2', title: 'כניסה' })
    expect(await refusal(f.inA((tx) => createSpec(tx, f.ctx, owner, project.id, { name: '登录', type: 'bugfix' })))).toMatchObject({
      code: 'conflict',
      status: 409,
      details: { reason: 'slug_taken', slug: 'spec', suggestedSlug: 'spec-3' },
    })
    // a Latin name keeps its own rule (Spec is spec, taken), and a name of symbols only is still refused
    expect(await refusal(f.inA((tx) => createSpec(tx, f.ctx, owner, project.id, { name: 'Spec', type: 'feature' })))).toMatchObject({ code: 'conflict', details: { reason: 'slug_taken', slug: 'spec' } })
    expect(await refusal(f.inA((tx) => createSpec(tx, f.ctx, owner, project.id, { name: '🚀 ‼ —', type: 'feature' })))).toMatchObject({ code: 'invalid_name', status: 422 })
  })

  test("a spec's documents: one auto version each, with the Markdown's size and SHA-256; activity and audit name no title", async () => {
    expect(f.spec).toMatchObject({ slug: 'login-flow', title: 'Login flow', type: 'feature', projectId: f.project.id })
    expect(f.documents.map((d) => d.kind)).toEqual(['requirements', 'design', 'tasks'])
    for (const d of f.documents) {
      expect(d.sizeBytes).toBe(Buffer.byteLength(d.markdown, 'utf8'))
      expect(d.markdownSha256).toBe(new Bun.CryptoHasher('sha256').update(d.markdown).digest('hex'))
      expect(d.revision).toBe(1)
      const versions = await t.admin`select kind, markdown_sha256 from spec_document_versions where document_id = ${d.id}`
      expect(versions).toEqual([{ kind: 'auto', markdown_sha256: d.markdownSha256 }])
    }
    const [created] = (await t.admin`select data from spec_activity where object_id = ${f.spec.id} and verb = 'specs.spec.created'`) as [{ data: unknown }]
    expect(created.data).toEqual({ project_id: f.project.id, type: 'feature', flow: 'requirements-first', documents: 3 })
    const text = JSON.stringify(await t.admin`select details from audit_events where action like 'specs.%'`)
    expect(text).not.toContain('Login flow')
    expect(text).not.toContain('Specs demo')
  })

  test('parallel creations of one spec name: one spec, the other 409', async () => {
    const owner = await memberOfA('editor')
    const project = await newProject(owner)
    const make = () => f.inA((tx) => createSpec(tx, f.ctx, owner, project.id, { name: 'Race', type: 'feature' }))
    const results = await Promise.allSettled([make(), make(), make()])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'conflict', details: { reason: 'slug_taken' } })
  })

  test('a person removed from the organisation loses the project with it', async () => {
    const owner = await memberOfA('editor')
    const leaver = await memberOfA('editor')
    const project = await newProject(owner)
    await f.inA((tx) => putMember(tx, f.ctx, owner, project.id, leaver.userId, 'editor'))
    await f.inA((tx) => authorizeSpecs(tx, leaver, 'document.edit', { projectId: project.id }, grants))
    await t.admin`delete from memberships where org_id = ${f.orgA.id} and user_id = ${leaver.userId}`
    await expect(f.inA((tx: OrgTx) => authorizeSpecs(tx, leaver, 'project.view', { projectId: project.id }, grants))).rejects.toBeInstanceOf(SpecsNotFound)
  })
})
