/**
 * The `spec-work-items` development seed (SPC-10 step 11, infra/dev/seed/spec-work-items.ts) against a test database:
 * after `orgs-and-members` and `spec-project`, the demo spec of project NEX has NEX-1 to NEX-5 for its task lines 1, 2,
 * 2.1, 2.2 and 3, made by generation as owner@acme.test (titles, parents, requirement ids and statuses from the lines),
 * and its `tasks.md` names each with an `_Item:` line; signed in as member@acme.test the list shows the five. Running
 * it again (twice at once too) adds nothing. It is skipped without the table, and fails naming the seed it needs.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { resolve } from 'node:path'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { parseSpecMarkdown, readSpecTasks } from '@nexgile/spec-editor'
import { ACME_DEV, orgsAndMembers } from '../../../infra/dev/seed/orgs-and-members.ts'
import { specProject } from '../../../infra/dev/seed/spec-project.ts'
import { DEMO_WORK_ITEM_KEYS, specWorkItems } from '../../../infra/dev/seed/spec-work-items.ts'
import type { SeedContext } from '../../../infra/dev/seed/types.ts'
import { orgsWorld, type OrgsWorld } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const REPO_ROOT = resolve(import.meta.dir, '../../..')

let w: OrgsWorld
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

const counts = async () =>
  ((await w.t.admin`
    select (select count(*)::int from work_items) as items, (select count(*)::int from work_item_events) as events,
           (select count(*)::int from spec_activity where verb like 'specs.work_item.%') as activity`) as Array<Record<string, number>>)[0]

describe('spec-work-items seed', () => {
  // its registration in infra/dev/seed/index.ts is checked by scripts/cloud-dev/__tests__/seeds.test.ts
  test('has its reserved name and waits for spec-project', () => {
    expect(specWorkItems).toMatchObject({ name: 'spec-work-items', dependsOn: ['spec-project'] })
  })

  test('is skipped on a database without the work_items table', async () => {
    const empty = await createTestDatabase({ report: false, migrate: false })
    try {
      expect(await specWorkItems.ready(seedContext(empty.url, []))).toEqual({ skip: 'work_items table missing (run bun run db:migrate)' })
    } finally {
      await empty.drop()
    }
    expect(await specWorkItems.ready(seedContext('', []))).toEqual({ skip: 'DATABASE_URL is not set' })
  })

  test('fails naming the seed it needs', async () => {
    await expect(specWorkItems.run(seedContext(w.t.url, []))).rejects.toThrow('acme-dev does not exist (seed orgs-and-members)')
    await orgsAndMembers.run(seedContext(w.t.url, []))
    await expect(specWorkItems.run(seedContext(w.t.url, []))).rejects.toThrow('NEX has no spec demo (seed spec-project)')
  })

  test('makes NEX-1 to NEX-5 from the demo tasks.md as owner@acme.test, each named by an _Item: line', async () => {
    await specProject.run(seedContext(w.t.url, []))
    const [org] = (await w.t.admin`select org_id from org_slugs where slug = ${ACME_DEV.slug}`) as Array<{ org_id: string }>
    const orgId = org?.org_id as string
    const lines: string[] = []
    expect(await specWorkItems.ready(seedContext(w.t.url, lines))).toBe(true)
    await specWorkItems.run(seedContext(w.t.url, lines))
    expect(lines).toContain(`NEX spec demo: made ${DEMO_WORK_ITEM_KEYS.join(', ')}`)

    const items = (await w.t.admin`
      select w.number, w.title, w.status, wp.number as parent, w.requirement_ids::text[] as reqs, i.subject as creator, w.pending_link as pending
      from work_items w join spec_projects p on p.id = w.project_id left join work_items wp on wp.id = w.parent_id
      join user_identities i on i.user_id = w.created_by
      where p.org_id = ${orgId} and p.key = 'NEX' order by w.number`) as Array<Record<string, unknown>>
    expect(items).toEqual([
      { number: 1, title: 'Set up the project structure', status: 'ready', parent: null, reqs: ['1.1', '2.3'], creator: 'dev|owner@acme.test', pending: false },
      { number: 2, title: 'Implement the data models', status: 'ready', parent: null, reqs: [], creator: 'dev|owner@acme.test', pending: false },
      { number: 3, title: 'Create the User model', status: 'done', parent: 2, reqs: ['1.2'], creator: 'dev|owner@acme.test', pending: false },
      { number: 4, title: 'Write unit tests for the User model', status: 'ready', parent: 2, reqs: [], creator: 'dev|owner@acme.test', pending: false },
      { number: 5, title: 'Wire the API', status: 'in_progress', parent: null, reqs: [], creator: 'dev|owner@acme.test', pending: false },
    ])

    // the Markdown copy names each item on its line
    const [doc] = (await w.t.admin`
      select d.markdown from spec_documents d join specs s on s.id = d.spec_id join spec_projects p on p.id = s.project_id
      where p.org_id = ${orgId} and p.key = 'NEX' and s.slug = 'demo' and d.kind = 'tasks'`) as Array<{ markdown: string }>
    const tasks = readSpecTasks(parseSpecMarkdown(doc?.markdown ?? '', 'tasks').doc)
    expect(tasks.map((t) => [t.id, t.itemKey])).toEqual([
      ['1', 'NEX-1'],
      ['2', 'NEX-2'],
      ['2.1', 'NEX-3'],
      ['2.2', 'NEX-4'],
      ['3', 'NEX-5'],
    ])

    // through the API, as the seeded commenter
    const member = await w.signIn('member@acme.test')
    const project = await w.call(member, 'GET', `/api/v1/orgs/${orgId}/spec-projects/by-key/NEX`)
    const list = await w.call(member, 'GET', `/api/v1/orgs/${orgId}/spec-projects/${project.body.id}/work-items`)
    expect(list.status).toBe(200)
    expect((list.body.items as Array<{ key: string }>).map((i) => i.key).sort()).toEqual([...DEMO_WORK_ITEM_KEYS])
  })

  test('a second run, and two at once, add nothing', async () => {
    const before = await counts()
    const lines: string[] = []
    await specWorkItems.run(seedContext(w.t.url, lines))
    await Promise.all([specWorkItems.run(seedContext(w.t.url, lines)), specWorkItems.run(seedContext(w.t.url, lines))])
    expect(await counts()).toEqual(before)
    expect(lines.filter((l) => l === 'NEX spec demo: no new work items')).toHaveLength(3)
  })
})
