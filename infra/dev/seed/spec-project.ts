/**
 * Seed `spec-project` (SPC-01 step 9): in Acme Dev (`acme-dev`, seed `orgs-and-members`), the project "Specs demo"
 * (key `NEX`, visible to the whole organisation) owned by owner@acme.test, with editor@acme.test as Editor,
 * member@acme.test as Commenter and viewer@acme.test as Viewer, and the feature spec `demo` (flow
 * `requirements-first`) whose `requirements.md` and `design.md` are the starter documents and whose `tasks.md` is
 * `spec-project/demo-tasks.md` (the `PLAN` sample of packages/spec-model's tasks-md test). When the seed
 * `github-installation` has run, the project also gets the repository `acme-dev/specs-demo`; otherwise that row is
 * skipped and the log says so.
 *
 * It calls the specs service functions the routes call, inside `withOrg` as the owner (no HTTP: a seed has no
 * session), so the rows, versions, activity and audit rows are what the API writes. Running it again adds nothing:
 * the project is looked up by key, each member, the spec and the repository first. It is skipped until the
 * `spec_projects` table exists. The live co-editing state is made by SPC-02 the first time a document is opened.
 */
import { SQL } from 'bun'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createDb, type Db } from '@nexgile/db'
import { createAuditSink } from '../../../apps/platform-api/src/audit/sink.ts'
import type { SpecsRole } from '../../../apps/platform-api/src/specs/authz.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsChangeActor, type SpecsContext } from '../../../apps/platform-api/src/specs/store.ts'
import { ACME_DEV, DEV_PROVIDER, devSubject } from './orgs-and-members.ts'
import type { DevSeed, SeedContext } from './types.ts'

export const SPEC_PROJECT = { name: 'Specs demo', key: 'NEX', visibility: 'organisation' } as const
export const SPEC_PROJECT_OWNER = 'owner@acme.test'
/** The project roles besides the owner's. */
export const SPEC_PROJECT_MEMBERS: Readonly<Record<string, Exclude<SpecsRole, 'owner'>>> = {
  'editor@acme.test': 'editor',
  'member@acme.test': 'commenter',
  'viewer@acme.test': 'viewer',
}
export const DEMO_SPEC = { name: 'demo', type: 'feature', flow: 'requirements-first' } as const
export const DEMO_REPOSITORY = 'acme-dev/specs-demo'
export const DEMO_TASKS_FILE = 'infra/dev/seed/spec-project/demo-tasks.md'

export interface SpecProjectSeedResult {
  state: 'no_org' | 'no_owner' | 'seeded'
  projectId?: string
  specId?: string
  added: { project: number; members: number; spec: number; repository: number }
}

const tableExists = async (sql: SQL, table: string) => ((await sql`select to_regclass(${`public.${table}`}) is not null as ok`) as Array<{ ok: boolean }>)[0]?.ok === true

/** Seed the project (see the file comment). `lookup` reads the organisation and people (the database owner's connection). */
export async function seedSpecProject(db: Db, lookup: SQL, opts: { tasksMarkdown: string; log?: (msg: string) => void; now?: () => number }): Promise<SpecProjectSeedResult> {
  const log = opts.log ?? (() => {})
  const added = { project: 0, members: 0, spec: 0, repository: 0 }
  const [org] = (await lookup`
    select o.id from org_slugs s join organizations o on o.id = s.org_id
    where s.slug = ${ACME_DEV.slug} and s.released_at is null and o.deleted_at is null`) as Array<{ id: string }>
  if (!org) return { state: 'no_org', added }
  const emails = [SPEC_PROJECT_OWNER, ...Object.keys(SPEC_PROJECT_MEMBERS)]
  // the person each development sign-in gives (seed orgs-and-members), and a member of Acme Dev
  const subjects = emails.map(devSubject)
  const people = (await lookup`
    select i.subject, i.user_id as id from user_identities i join memberships m on m.user_id = i.user_id and m.org_id = ${org.id}
    where i.provider = ${DEV_PROVIDER} and i.subject = any(${`{${subjects.join(',')}}`}::text[])`) as Array<{ subject: string; id: string }>
  const idOf = new Map(emails.map((e) => [e, people.find((p) => p.subject === devSubject(e))?.id]))
  const ownerId = idOf.get(SPEC_PROJECT_OWNER)
  if (!ownerId) return { state: 'no_owner', added }

  const ctx: SpecsContext = { audit: createAuditSink({ db, env: 'development' }), limits: DEFAULT_SPECS_LIMITS, now: opts.now ?? Date.now }
  const owner: SpecsChangeActor = { userId: ownerId, source: 'person', sourceRef: 'seed:spec-project' }
  return db.withOrg(
    org.id,
    async (tx) => {
      // one seed at a time (two `cloud:dev` runs on one database)
      await tx.named('seed.spec_project.lock')`select pg_advisory_xact_lock(hashtext('seed.spec-project'))`
      const [found] = await tx.named('seed.spec_project.find')<{ id: string }>`select id from spec_projects where org_id = ${tx.orgId} and key = ${SPEC_PROJECT.key}`
      let projectId = found?.id
      if (!projectId) {
        projectId = (await createProject(tx, ctx, owner, { ...SPEC_PROJECT })).id
        added.project++
      }
      for (const [email, role] of Object.entries(SPEC_PROJECT_MEMBERS)) {
        const userId = idOf.get(email)
        if (!userId) {
          log(`${email} is not a member of ${ACME_DEV.name}; skipped`)
          continue
        }
        const [member] = await tx.named('seed.spec_project.member')`select 1 from spec_project_members where project_id = ${projectId} and user_id = ${userId}`
        if (member) continue
        await putMember(tx, ctx, owner, projectId, userId, role)
        added.members++
      }
      const [spec] = await tx.named('seed.spec_project.spec')<{ id: string }>`select id from specs where project_id = ${projectId} and slug = ${DEMO_SPEC.name} and deleted_at is null`
      let specId = spec?.id
      if (!specId) {
        specId = (await createSpec(tx, ctx, owner, projectId, { ...DEMO_SPEC, markdown: { tasks: opts.tasksMarkdown } })).spec.id
        added.spec++
      }
      const [repo] = await tx.named('seed.spec_project.repository')<{ id: string; connected: boolean }>`
        select r.id, exists (select 1 from spec_project_repositories c where c.project_id = ${projectId} and c.git_repository_id = r.id) as connected
        from repositories r where r.org_id = ${tx.orgId} and r.full_name = ${DEMO_REPOSITORY} and r.removed_at is null`
      if (!repo) log(`${DEMO_REPOSITORY} is not in ${ACME_DEV.name} (the github-installation seed has not run); the repository row is skipped`)
      else if (!repo.connected) {
        await connectRepository(tx, ctx, owner, projectId, { gitRepositoryId: repo.id })
        added.repository++
      }
      return { state: 'seeded' as const, projectId, specId, added }
    },
    { userId: ownerId, name: 'seed.spec_project' },
  )
}

export const specProject: DevSeed = {
  name: 'spec-project',
  version: 1,
  dependsOn: ['orgs-and-members'],
  async ready(ctx: SeedContext) {
    if (!ctx.databaseUrl) return { skip: 'DATABASE_URL is not set' }
    const sql = new SQL(ctx.databaseUrl, { max: 1 })
    try {
      return (await tableExists(sql, 'spec_projects')) ? true : { skip: 'spec_projects table missing (run bun run db:migrate)' }
    } finally {
      await sql.close()
    }
  },
  async run(ctx: SeedContext) {
    const tasksMarkdown = readFileSync(resolve(ctx.repoRoot, DEMO_TASKS_FILE), 'utf8')
    const lookup = new SQL(ctx.databaseUrl, { max: 1 })
    const db = await createDb({ url: ctx.databaseUrl, env: 'development', poolMax: 2 })
    try {
      const out = await seedSpecProject(db, lookup, { tasksMarkdown, log: ctx.log })
      if (out.state === 'no_org') throw new Error(`${ACME_DEV.slug} does not exist (seed orgs-and-members)`)
      if (out.state === 'no_owner') throw new Error(`${SPEC_PROJECT_OWNER} is not a member of ${ACME_DEV.slug} (seed orgs-and-members)`)
      ctx.log(
        `${SPEC_PROJECT.name} (${SPEC_PROJECT.key}) in ${ACME_DEV.slug}: owner ${SPEC_PROJECT_OWNER}, ${Object.entries(SPEC_PROJECT_MEMBERS)
          .map(([e, r]) => `${e} ${r}`)
          .join(', ')}, spec ${DEMO_SPEC.name}; added ${out.added.project} project, ${out.added.members} members, ${out.added.spec} spec, ${out.added.repository} repository`,
      )
    } finally {
      await db.close()
      await lookup.close()
    }
  },
}
