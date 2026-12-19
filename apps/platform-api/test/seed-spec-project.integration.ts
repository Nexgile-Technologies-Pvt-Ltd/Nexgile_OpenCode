/**
 * The `spec-project` development seed (SPC-01 step 9, infra/dev/seed/spec-project.ts) against a test database: after
 * `orgs-and-members`, Acme Dev has project NEX with its four people in their roles and the spec `demo`; signed in as
 * member@acme.test, `GET …/spec-projects/by-key/NEX` shows `myRole: 'commenter'`, the spec is found by slug, and its
 * `tasks.md` Markdown equals infra/dev/seed/spec-project/demo-tasks.md byte for byte; an unknown key or slug is 404.
 * The rows, versions, activity and audit rows are what the API writes. Running it again (twice at once too) adds
 * nothing; once acme-dev/specs-demo is in Acme Dev the next run connects it, once. It is skipped without the table.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { ACME_DEV, orgsAndMembers } from '../../../infra/dev/seed/orgs-and-members.ts'
import { DEMO_REPOSITORY, DEMO_TASKS_FILE, SPEC_PROJECT, SPEC_PROJECT_MEMBERS, specProject } from '../../../infra/dev/seed/spec-project.ts'
import type { SeedContext } from '../../../infra/dev/seed/types.ts'
import { orgsWorld, type OrgsWorld } from './helpers/two-orgs.ts'

const REPO_ROOT = resolve(import.meta.dir, '../../..')

let w: OrgsWorld
let orgId: string
beforeAll(async () => {
  w = await orgsWorld()
})
afterAll(async () => {
  await w?.close()
})

function seedContext(databaseUrl: string, lines: string[]): SeedContext {
  return {
    databaseUrl,
    apiUrl: 'http://localhost:8080',
    runnerUrl: 'http://localhost:8090',
    runnerToken: 'unused',
    dataDir: resolve(REPO_ROOT, 'infra/.data'),
    repoRoot: REPO_ROOT,
    env: {},
    llm: 'fake',
    github: 'fake',
    log: (msg) => void lines.push(msg),
  }
}

async function counts(): Promise<Record<string, number>> {
  const [row] = (await w.t.admin`
    select (select count(*)::int from spec_projects) as projects, (select count(*)::int from spec_project_members) as members,
           (select count(*)::int from specs) as specs, (select count(*)::int from spec_documents) as documents,
           (select count(*)::int from spec_document_versions) as versions, (select count(*)::int from spec_project_repositories) as repositories,
           (select count(*)::int from spec_activity) as activity, (select count(*)::int from audit_events where action like 'specs.%') as audit`) as Array<Record<string, number>>
  return row as Record<string, number>
}

describe('spec-project seed', () => {
  // its registration in infra/dev/seed/index.ts is checked by scripts/cloud-dev/__tests__/seeds.test.ts
  test('has its reserved name and waits for orgs-and-members', () => {
    expect(specProject).toMatchObject({ name: 'spec-project', dependsOn: ['orgs-and-members'] })
  })

  test('is skipped on a database without the spec_projects table', async () => {
    const empty = await createTestDatabase({ report: false, migrate: false })
    try {
      expect(await specProject.ready(seedContext(empty.url, []))).toEqual({ skip: 'spec_projects table missing (run bun run db:migrate)' })
    } finally {
      await empty.drop()
    }
    expect(await specProject.ready(seedContext('', []))).toEqual({ skip: 'DATABASE_URL is not set' })
  })

  test('without Acme Dev it fails naming the seed it needs', async () => {
    await expect(specProject.run(seedContext(w.t.url, []))).rejects.toThrow('acme-dev does not exist (seed orgs-and-members)')
  })

  test('makes project NEX, its members and the spec demo; member@acme.test sees it as a commenter, tasks.md byte for byte', async () => {
    await orgsAndMembers.run(seedContext(w.t.url, []))
    const [org] = (await w.t.admin`select org_id from org_slugs where slug = ${ACME_DEV.slug}`) as Array<{ org_id: string }>
    orgId = org?.org_id as string
    const lines: string[] = []
    expect(await specProject.ready(seedContext(w.t.url, lines))).toBe(true)
    const before = await counts()
    await specProject.run(seedContext(w.t.url, lines))
    const after = await counts()
    // one project, its owner and three members, one feature spec with three documents and one version each, and the
    // project's built-in skills (SSK-2's three writing rules, SSK-3's catalogue) with a version each;
    // activity and audit: project created, three members added, spec created
    expect(Object.fromEntries(Object.entries(after).map(([k, v]) => [k, v - (before[k] as number)]))).toEqual({
      projects: 1,
      members: 4,
      specs: 1,
      documents: 3 + BUILTIN_SKILLS.length,
      versions: 3 + BUILTIN_SKILLS.length,
      repositories: 0,
      activity: 5,
      audit: 5,
    })
    expect(lines.join('\n')).toContain(`${DEMO_REPOSITORY} is not in Acme Dev (the github-installation seed has not run); the repository row is skipped`)
    expect(lines.join('\n')).toContain('added 1 project, 3 members, 1 spec, 0 repository')

    const roles = (await w.t.admin`
      select i.subject, m.role from spec_project_members m join spec_projects p on p.id = m.project_id
      join user_identities i on i.user_id = m.user_id where p.org_id = ${orgId} and p.key = 'NEX' order by i.subject`) as Array<{ subject: string; role: string }>
    expect(roles).toEqual([
      { subject: 'dev|editor@acme.test', role: 'editor' },
      { subject: 'dev|member@acme.test', role: 'commenter' },
      { subject: 'dev|owner@acme.test', role: 'owner' },
      { subject: 'dev|viewer@acme.test', role: 'viewer' },
    ])
    expect(Object.keys(SPEC_PROJECT_MEMBERS)).toHaveLength(3)
    const verbs = (await w.t.admin`select verb, source, source_ref from spec_activity where org_id = ${orgId} order by id`) as Array<{ verb: string; source: string; source_ref: string }>
    expect(verbs.map((v) => v.verb)).toEqual(['specs.project.created', 'specs.member.added', 'specs.member.added', 'specs.member.added', 'specs.spec.created'])
    expect(new Set(verbs.map((v) => `${v.source} ${v.source_ref}`))).toEqual(new Set(['person seed:spec-project']))

    // through the API, as the seeded member
    const member = await w.signIn('member@acme.test')
    const project = await w.call(member, 'GET', `/api/v1/orgs/${orgId}/spec-projects/by-key/NEX`)
    expect(project.status).toBe(200)
    expect(project.body).toMatchObject({ key: 'NEX', name: SPEC_PROJECT.name, visibility: 'organisation', myRole: 'commenter' })
    const spec = await w.call(member, 'GET', `/api/v1/orgs/${orgId}/spec-projects/${project.body.id}/specs/by-slug/demo`)
    expect(spec.status).toBe(200)
    expect(spec.body).toMatchObject({ slug: 'demo', type: 'feature', workflow: { flow: 'requirements-first' } })
    const docs = spec.body.documents as Array<{ id: string; kind: string }>
    expect(docs.map((d) => d.kind)).toEqual(['requirements', 'design', 'tasks'])
    const text = async (kind: string) => {
      const res = await w.call(member, 'GET', `/api/v1/orgs/${orgId}/documents/${docs.find((d) => d.kind === kind)?.id}/markdown`)
      expect(res.status).toBe(200)
      return res.text
    }
    expect(await text('tasks')).toBe(readFileSync(resolve(REPO_ROOT, DEMO_TASKS_FILE), 'utf8'))
    expect(await text('requirements')).toBe(buildStarterDocument('requirements', 'demo', undefined, 'feature', spec.body.workflow.designLevel))
    expect(await text('design')).toBe(buildStarterDocument('design', 'demo', undefined, 'feature', spec.body.workflow.designLevel))
    expect((await w.call(member, 'GET', `/api/v1/orgs/${orgId}/spec-projects/by-key/NOPE`)).status).toBe(404)
    expect((await w.call(member, 'GET', `/api/v1/orgs/${orgId}/spec-projects/${project.body.id}/specs/by-slug/nope`)).status).toBe(404)
  })

  test('a second run, and two at once, add nothing', async () => {
    const before = await counts()
    const lines: string[] = []
    await specProject.run(seedContext(w.t.url, lines))
    await Promise.all([specProject.run(seedContext(w.t.url, lines)), specProject.run(seedContext(w.t.url, lines))])
    expect(await counts()).toEqual(before)
    expect(lines.filter((l) => l.includes('added 0 project, 0 members, 0 spec, 0 repository'))).toHaveLength(3)
  })

  test('once acme-dev/specs-demo is in Acme Dev, the next run connects it, and only once', async () => {
    const [owner] = (await w.t.admin`select user_id from user_identities where subject = 'dev|owner@acme.test'`) as Array<{ user_id: string }>
    const inst = Bun.randomUUIDv7()
    const repoId = Bun.randomUUIDv7()
    const now = new Date()
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${inst}, ${orgId}, 'github', '1001', 'acme-dev', 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${owner?.user_id}, ${now}, ${now})`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
      values (${repoId}, ${orgId}, ${inst}, 'github', '2002', ${DEMO_REPOSITORY}, 'main', false, ${`https://github.com/${DEMO_REPOSITORY}`}, ${`https://github.com/${DEMO_REPOSITORY}.git`}, ${now}, ${now})`
    const lines: string[] = []
    await specProject.run(seedContext(w.t.url, lines))
    await specProject.run(seedContext(w.t.url, lines))
    expect(lines.filter((l) => l.includes('added 0 project, 0 members, 0 spec, 1 repository'))).toHaveLength(1)
    expect(lines.filter((l) => l.includes('added 0 project, 0 members, 0 spec, 0 repository'))).toHaveLength(1)
    const connected = (await w.t.admin`
      select c.git_repository_id, c.specs_root, c.steering_root from spec_project_repositories c join spec_projects p on p.id = c.project_id
      where p.org_id = ${orgId} and p.key = 'NEX'`) as Array<{ git_repository_id: string; specs_root: string; steering_root: string }>
    expect(connected).toEqual([{ git_repository_id: repoId, specs_root: '.nexgile/specs', steering_root: '.nexgile/steering' }])
  })
})
