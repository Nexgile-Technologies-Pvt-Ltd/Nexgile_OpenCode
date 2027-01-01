/**
 * The sweeps over the projects and the pull requests of all organisations: one that has Studio off keeps nobody else from their turn (END-5).
 * Run by `bun run test:platform studio/git/__tests__/whose-turn` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SQL } from 'bun'
import type { EnqueueInput } from '@nexgile/db'
import { createTestDatabase, ORG_A, ORG_B, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { sweepRequests } from '../../promotions/request.ts'
import { sweepProjects } from '../jobs.ts'

const NOW = new Date('2027-01-04T09:00:00Z')
/** More than three rounds have room for. */
const MANY = 1600

let t: TestDatabase
let admin: SQL
beforeAll(async () => {
  t = await createTestDatabase({ report: false })
  admin = new SQL(t.url, { max: 1 })
  for (const [{ id: org }, many] of [[ORG_A, MANY], [ORG_B, 1]] as const) {
    await admin.begin(async (tx) => {
      // only what the questions read is there
      await tx`set local session_replication_role = replica`
      const repository = crypto.randomUUID()
      await tx`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, private, html_url, clone_url, synced_at)
        values (${repository}, ${org}, gen_random_uuid(), 'gitlab', ${repository}, 'acme/agents', true, 'https://git.example.test', 'https://git.example.test', ${NOW})`
      await tx`
        insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes) select gen_random_uuid(), ${org}, 'Project ' || n, 1, 0, 0, 0 from generate_series(1, ${many}) n`
      // nobody has ever looked at those of the first one: they wait longest
      await tx`
        insert into studio_git_links (org_id, project_id, repository_id, folder, branch, mode, connected_at, place, asked, looked_at)
        select org_id, id, ${repository}, id::text, 'main', 'branch', ${NOW}, '{}', 1, ${org === ORG_A.id ? null : new Date(NOW.getTime() - 86_400_000 * 3)} from studio_projects where org_id = ${org}`
      await tx`
        insert into studio_promotions (org_id, id, project_id, source_id, source_name, source_version, target_id, target_name, way, state, asked_at, request, looked_at)
        select org_id, gen_random_uuid(), id, gen_random_uuid(), 'work', 1, id, 'main', 'pull_request', 'open', ${NOW}, '{"older": []}', ${org === ORG_A.id ? null : new Date(NOW.getTime() - 86_400_000 * 3)} from studio_projects where org_id = ${org}`
    })
  }
  // as PostgreSQL does by itself a moment after so many rows have come
  await admin`analyze studio_projects, studio_git_links, studio_promotions, repositories`
})
afterAll(async () => {
  await admin?.close()
  await t?.drop()
})

test('however much is due where Studio is off, the others have their turn', async () => {
  const asked: EnqueueInput[] = []
  const queue = { enqueue: async (job: EnqueueInput) => { asked.push(job) } }
  const sweeps = { projects: sweepProjects, requests: sweepRequests } as const
  for (const [name, sweep] of Object.entries(sweeps)) {
    for (const [on, most] of [[[ORG_B.id], 1], [[], 0]] as const) {
      asked.length = 0
      const env = { enabled: (org: string) => (on as readonly string[]).includes(org), hasBranches: () => true, queue } as unknown as Parameters<typeof sweepRequests>[0]
      expect([name, await sweep(env, t.db, NOW), asked.length]).toEqual([name, most, most])
    }
  }
})
