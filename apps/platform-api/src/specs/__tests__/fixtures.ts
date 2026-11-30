/**
 * The specs test fixture (SPC-01 step 8), on PLT-02's `createTestDatabase()` and `twoOrgFixture(db)`. Every later
 * SPC issue's tests use it:
 *
 *   const t = await createTestDatabase()
 *   const f = await createSpecsFixture(t.db)
 *   await f.inA((tx) => authorizeSpecs(tx, f.people.commenter, 'document.edit', { projectId: f.project.id }))  // 403
 *
 * People (each a `SpecsActor` with `source: 'person'`):
 * - `owner`, `admin`, `editor`, `commenter`, `viewer`: organisation `editor`s of A with that project role;
 * - `orgViewer`: organisation `viewer` of A whose project role is `editor` (the view-only cap makes it `viewer`);
 * - `orgAdmin`: organisation `admin` of A without a project role (acts as the project's `admin`);
 * - `outsider`: organisation `owner` of B, not a member of A.
 * Project `NEX` of A (private, owned by `owner`) holds the feature spec `login-flow` with its three documents, all
 * made through the specs service functions the routes call, so rows, versions, activity and audit are what the API
 * writes. Each fixture call makes its own people (unique addresses); the organisations are PLT-02's fixed A and B.
 */
import { twoOrgFixture } from '@nexgile/db/src/testing.ts'
import type { Db, OrgTx, SpecDocumentRow, SpecProjectRow, SpecRow } from '@nexgile/db'
import type { OrgRole } from '@nexgile/platform-client'
import { createAuditSink, type AuditSink } from '../../audit/sink.ts'
import type { SpecsActor, SpecsRole } from '../authz.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext, type SpecsLimits } from '../store.ts'

export type FixturePerson = 'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'orgViewer' | 'orgAdmin' | 'outsider'

export const FIXTURE_PEOPLE: readonly FixturePerson[] = ['owner', 'admin', 'editor', 'commenter', 'viewer', 'orgViewer', 'orgAdmin', 'outsider']

/** Each person's organisation, organisation role and project role (null: none). */
export const FIXTURE_ROLES: Readonly<Record<FixturePerson, { org: 'A' | 'B'; orgRole: OrgRole; projectRole: SpecsRole | null }>> = {
  owner: { org: 'A', orgRole: 'editor', projectRole: 'owner' },
  admin: { org: 'A', orgRole: 'editor', projectRole: 'admin' },
  editor: { org: 'A', orgRole: 'editor', projectRole: 'editor' },
  commenter: { org: 'A', orgRole: 'editor', projectRole: 'commenter' },
  viewer: { org: 'A', orgRole: 'editor', projectRole: 'viewer' },
  orgViewer: { org: 'A', orgRole: 'viewer', projectRole: 'editor' },
  orgAdmin: { org: 'A', orgRole: 'admin', projectRole: null },
  outsider: { org: 'B', orgRole: 'owner', projectRole: null },
}

/** The effective project role each person has on project NEX (the matrix tests' expectation; null: 404). */
export const FIXTURE_EFFECTIVE_ROLES: Readonly<Record<FixturePerson, SpecsRole | null>> = {
  owner: 'owner',
  admin: 'admin',
  editor: 'editor',
  commenter: 'commenter',
  viewer: 'viewer',
  orgViewer: 'viewer',
  orgAdmin: 'admin',
  outsider: null,
}

export interface SpecsFixture {
  orgA: { id: string; slug: string; name: string }
  orgB: { id: string; slug: string; name: string }
  people: Record<FixturePerson, SpecsActor>
  project: SpecProjectRow
  spec: SpecRow
  documents: SpecDocumentRow[]
  /** The service context the fixture wrote with (the strict test audit sink, the default limits, a real clock). */
  ctx: SpecsContext
  /** Run `fn` in a transaction of organisation A (as `userId` when given). */
  inA<T>(fn: (tx: OrgTx) => Promise<T>, userId?: string): Promise<T>
  inB<T>(fn: (tx: OrgTx) => Promise<T>, userId?: string): Promise<T>
}

let run = 0

export async function createSpecsFixture(db: Db, options: { audit?: AuditSink; limits?: Partial<SpecsLimits>; now?: () => number } = {}): Promise<SpecsFixture> {
  const { orgA, orgB } = await twoOrgFixture(db)
  const tag = `${++run}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const ctx: SpecsContext = {
    audit: options.audit ?? createAuditSink({ db, env: 'test' }),
    limits: { ...DEFAULT_SPECS_LIMITS, ...options.limits },
    now: options.now ?? Date.now,
  }
  const people = {} as Record<FixturePerson, SpecsActor>
  for (const who of FIXTURE_PEOPLE) {
    const id = Bun.randomUUIDv7()
    const { org, orgRole } = FIXTURE_ROLES[who]
    const orgId = org === 'A' ? orgA.id : orgB.id
    await db.system('identity.lookup', (tx) => tx.sql`
      insert into users (id, primary_email, email_verified, display_name) values (${id}, ${`${who.toLowerCase()}-${tag}@${org.toLowerCase()}.test`}, true, ${`Spec ${who}`})`)
    await db.withOrg(orgId, (tx) => tx.sql`insert into memberships (org_id, user_id, role) values (${orgId}, ${id}, ${orgRole})`)
    people[who] = { userId: id, source: 'person' }
  }
  const inA = <T>(fn: (tx: OrgTx) => Promise<T>, userId?: string) => db.withOrg(orgA.id, fn, userId ? { userId } : {})
  const inB = <T>(fn: (tx: OrgTx) => Promise<T>, userId?: string) => db.withOrg(orgB.id, fn, userId ? { userId } : {})
  // Keys are unique per fixture call: two letters of the run counter after `N`, so several fixtures share A.
  const key = run === 1 ? 'NEX' : `N${(run % 1296).toString(36).toUpperCase().padStart(2, '0')}X`
  const owner = people.owner
  const project = await inA((tx) => createProject(tx, ctx, owner, { name: 'Specs demo', key, description: 'The fixture project', visibility: 'private' }), owner.userId)
  for (const who of FIXTURE_PEOPLE) {
    const role = FIXTURE_ROLES[who].projectRole
    if (!role || role === 'owner') continue
    await inA((tx) => putMember(tx, ctx, owner, project.id, people[who].userId, role), owner.userId)
  }
  const { spec, documents } = await inA((tx) => createSpec(tx, ctx, owner, project.id, { name: 'Login flow', type: 'feature', description: 'Sign in with email' }), owner.userId)
  return { orgA, orgB, people, project, spec, documents, ctx, inA, inB }
}
