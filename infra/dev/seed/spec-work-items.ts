/**
 * Seed `spec-work-items` (SPC-10 step 11): the work items of the `demo` spec of project "Specs demo" (seed
 * `spec-project`), made by SPC-10's generation as owner@acme.test, so the local stack has `NEX-1` to `NEX-5` for the
 * task lines 1, 2, 2.1, 2.2 and 3 of `spec-project/demo-tasks.md`, each with its `_Item:` line in the live `tasks.md`.
 * HND-01, HND-03 and SAG-08 use it as "the SPC-10 seed".
 *
 * It calls `generateWorkItems` the way the "Create work items" button does (inside `withOrg` as the owner; no HTTP: a
 * seed has no session), through `generateStandalone`, which starts a co-editing service in this process for the run
 * (platform-api's instances get the change through SPC-02's fan-out) and stops it after. Running it again adds
 * nothing: generation only makes items for lines without one. It is skipped until the `work_items` table exists.
 */
import { SQL } from 'bun'
import { createDb, type Db } from '@nexgile/db'
import { createAuditSink } from '../../../apps/platform-api/src/audit/sink.ts'
import { createLogger } from '../../../apps/platform-api/src/observability/logger.ts'
import { generateStandalone } from '../../../apps/platform-api/src/specs/work-items/standalone.ts'
import { ACME_DEV, DEV_PROVIDER, devSubject } from './orgs-and-members.ts'
import { DEMO_SPEC, SPEC_PROJECT, SPEC_PROJECT_OWNER } from './spec-project.ts'
import type { DevSeed, SeedContext } from './types.ts'

/** The items a first run makes on a fresh stack, in the order of the task lines 1, 2, 2.1, 2.2 and 3. */
export const DEMO_WORK_ITEM_KEYS = ['NEX-1', 'NEX-2', 'NEX-3', 'NEX-4', 'NEX-5'] as const

export interface SpecWorkItemsSeedResult {
  state: 'no_org' | 'no_owner' | 'no_spec' | 'seeded'
  /** The keys of the items made by this run. */
  created: string[]
}

const tableExists = async (sql: SQL, table: string) => ((await sql`select to_regclass(${`public.${table}`}) is not null as ok`) as Array<{ ok: boolean }>)[0]?.ok === true

/** Seed the items (see the file comment). `lookup` reads the organisation, owner and spec (the database owner's connection). */
export async function seedSpecWorkItems(db: Db, lookup: SQL, opts: { log?: (msg: string) => void; now?: () => number } = {}): Promise<SpecWorkItemsSeedResult> {
  const log = opts.log ?? (() => {})
  const [org] = (await lookup`
    select o.id from org_slugs s join organizations o on o.id = s.org_id
    where s.slug = ${ACME_DEV.slug} and s.released_at is null and o.deleted_at is null`) as Array<{ id: string }>
  if (!org) return { state: 'no_org', created: [] }
  const [owner] = (await lookup`
    select i.user_id as id from user_identities i join memberships m on m.user_id = i.user_id and m.org_id = ${org.id}
    where i.provider = ${DEV_PROVIDER} and i.subject = ${devSubject(SPEC_PROJECT_OWNER)}`) as Array<{ id: string }>
  if (!owner) return { state: 'no_owner', created: [] }
  const [spec] = (await lookup`
    select s.id from specs s join spec_projects p on p.id = s.project_id
    where p.org_id = ${org.id} and p.key = ${SPEC_PROJECT.key} and s.slug = ${DEMO_SPEC.name} and s.deleted_at is null`) as Array<{ id: string }>
  if (!spec) return { state: 'no_spec', created: [] }
  const logger = createLogger({ env: 'development', version: 'seed', level: 'warn', format: 'pretty', write: (line) => log(line.trimEnd()) })
  const out = await generateStandalone({
    db,
    audit: createAuditSink({ db, env: 'development' }),
    logger,
    orgId: org.id,
    specId: spec.id,
    actor: { userId: owner.id, source: 'person', sourceRef: 'seed:spec-work-items' },
    ...(opts.now ? { now: opts.now } : {}),
  })
  return { state: 'seeded', created: out.created }
}

export const specWorkItems: DevSeed = {
  name: 'spec-work-items',
  version: 1,
  dependsOn: ['spec-project'],
  async ready(ctx: SeedContext) {
    if (!ctx.databaseUrl) return { skip: 'DATABASE_URL is not set' }
    const sql = new SQL(ctx.databaseUrl, { max: 1 })
    try {
      return (await tableExists(sql, 'work_items')) ? true : { skip: 'work_items table missing (run bun run db:migrate)' }
    } finally {
      await sql.close()
    }
  },
  async run(ctx: SeedContext) {
    const lookup = new SQL(ctx.databaseUrl, { max: 1 })
    const db = await createDb({ url: ctx.databaseUrl, env: 'development', poolMax: 8 })
    try {
      const out = await seedSpecWorkItems(db, lookup, { log: ctx.log })
      if (out.state === 'no_org') throw new Error(`${ACME_DEV.slug} does not exist (seed orgs-and-members)`)
      if (out.state === 'no_owner') throw new Error(`${SPEC_PROJECT_OWNER} is not a member of ${ACME_DEV.slug} (seed orgs-and-members)`)
      if (out.state === 'no_spec') throw new Error(`${SPEC_PROJECT.key} has no spec ${DEMO_SPEC.name} (seed spec-project)`)
      ctx.log(`${SPEC_PROJECT.key} spec ${DEMO_SPEC.name}: ${out.created.length === 0 ? 'no new work items' : `made ${out.created.join(', ')}`}`)
    } finally {
      await db.close()
      await lookup.close()
    }
  },
}
