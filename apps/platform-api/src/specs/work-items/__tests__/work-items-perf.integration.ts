/**
 * SPC-10's non-functional targets on PostgreSQL through HTTP: the list of a project of 5,000 items filtered by status
 * answers in under 200 ms at the 95th percentile (60 calls after a warm-up), and generation of a tasks.md of 300 task
 * lines (100 top-level tasks with two sub-tasks each) completes in under 3 s through the route, with every `_Item:`
 * line written. Each measurement is printed for the closing evidence. Run by `bun run test:platform` with
 * TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { parseSpecMarkdown, readSpecTasks } from '@nexgile/spec-editor'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let owner: Person
let editor: Person
let sctx: SpecsContext
let collab: CollabService

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'wkp')
  A = c.orgA.id
  owner = c.members.A.owner
  editor = await w.signIn(`wkp-editor-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, editor, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  collab = await startCollab({ db: w.t.db, config: { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 50, materializeMaxMs: 300 }, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
}, 120_000)

afterAll(async () => {
  await collab?.close()
  await w?.close()
})

const p95 = (values: number[]) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1] as number

async function aProject(key: string, tasks?: string): Promise<{ id: string; specId: string; documentId: string }> {
  const actor = { userId: owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: `Perf ${key}`, key, description: 'SPC-10 timings', visibility: 'private' })
      await putMember(tx, sctx, actor, project.id, editor.userId, 'editor')
      const made = await createSpec(tx, sctx, actor, project.id, { name: 'Timings', type: 'feature', ...(tasks ? { markdown: { tasks } } : {}) })
      return { id: project.id, specId: made.spec.id, documentId: made.documents.find((d) => d.kind === 'tasks')!.id }
    },
    { userId: owner.userId },
  )
}

describe('SPC-10 timings', () => {
  test('the list of 5,000 items filtered by status: p95 under 200 ms', async () => {
    const p = await aProject('WPL')
    const statuses = ['backlog', 'ready', 'in_progress', 'in_review', 'done'] as const
    // 5,000 rows as the create route writes them, numbered 1 to 5,000
    await w.t.admin`
      insert into work_items (id, org_id, project_id, number, title, status, created_by, order_key)
      select gen_random_uuid(), ${A}::uuid, ${p.id}::uuid, n, 'Item ' || n, (${`{${statuses.join(',')}}`}::text[])[1 + (n % 5)], ${owner.userId}::uuid, lpad(n::text, 8, '0')
      from generate_series(1, 5000) as n`
    await w.t.admin`update spec_projects set next_item_number = 5001 where id = ${p.id}`
    await w.t.admin`analyze work_items`
    const path = `/api/v1/orgs/${A}/spec-projects/${p.id}/work-items?status=in_progress&limit=50`
    for (let i = 0; i < 5; i++) expect((await w.call(editor, 'GET', path)).status).toBe(200)
    const times: number[] = []
    for (let i = 0; i < 60; i++) {
      w.clock.now += 1_000
      const started = performance.now()
      const res = await w.call(editor, 'GET', path)
      times.push(performance.now() - started)
      expect(res.status).toBe(200)
      expect(res.body.items).toHaveLength(50)
    }
    const slowest = p95(times)
    console.log(`[spc10-timings] list of 5,000 items, status=in_progress, 50 a page: p95 ${slowest.toFixed(1)} ms, median ${[...times].sort((a, b) => a - b)[30]!.toFixed(1)} ms (60 calls)`)
    expect(slowest).toBeLessThan(200)
  })

  test('generation of 300 task lines: under 3 s, every line named', async () => {
    const lines = ['# Implementation Plan', '']
    for (let i = 1; i <= 100; i++) {
      lines.push(`- [ ] ${i}. Top-level task ${i}`, `  - [ ] ${i}.1 First part of task ${i}`, `  - [ ] ${i}.2 Second part of task ${i}`)
    }
    const p = await aProject('WPG', `${lines.join('\n')}\n`)
    const started = performance.now()
    const res = await w.call(editor, 'POST', `/api/v1/orgs/${A}/specs/${p.specId}/work-items/generate`)
    const ms = performance.now() - started
    expect(res.status).toBe(200)
    expect(res.body.created).toHaveLength(300)
    console.log(`[spc10-timings] generation of 300 task lines: ${ms.toFixed(0)} ms`)
    expect(ms).toBeLessThan(3_000)
    const [doc] = (await w.t.admin`select markdown from spec_documents where id = ${p.documentId}`) as Array<{ markdown: string }>
    const tasks = readSpecTasks(parseSpecMarkdown(doc?.markdown ?? '', 'tasks').doc)
    expect(tasks.filter((t) => t.itemKey?.startsWith('WPG-'))).toHaveLength(300)
  })
})
