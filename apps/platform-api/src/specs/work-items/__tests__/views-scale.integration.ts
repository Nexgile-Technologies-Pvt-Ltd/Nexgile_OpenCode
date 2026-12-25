/**
 * SPC-11's non-functional targets on PostgreSQL: a project of 20,000 items made by the large-data script's
 * `seedLargeProject` (through SPC-10's service, as `scripts/seed-work-items.ts` makes them), then
 *  - sorts and filters through HTTP give the rows and order the same question asked of the table in SQL gives (the
 *    first pages of each, and one cursor walk of a filtered list to its end);
 *  - 50 mixed requests (lists with filters, sorts, columns and a cursor, and group counts) answer in under 200 ms at
 *    the 95th percentile;
 *  - EXPLAIN of the sorted list reads an index of work_items, not the whole table.
 * The machine, the seeding time and each measurement are printed for the closing evidence. Run by
 * `bun run test:platform` with TEST_DATABASE_URL (about two minutes, most of it the seeding).
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cpus, totalmem } from 'node:os'
import { WORK_ITEM_PRIORITIES, WorkItemGroups, WorkItemQuery, WorkItemQueryPage } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { pageStatement } from '../query.ts'
import { SEED_BASE_DATE, seedLargeProject, type SeedLargeResult } from '../seed-large.ts'

setDefaultTimeout(300_000)

const ITEMS = 20_000
let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let owner: Person
let viewer: Person
let seeded: SeedLargeResult

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'wks')
  A = c.orgA.id
  owner = c.members.A.owner
  viewer = c.members.A.viewer
  seeded = await seedLargeProject(w.t.db, { audit: w.deps.auditSink, now: () => w.clock.now }, { orgId: A, projectKey: 'LOAD', items: ITEMS, seed: 20_261_203 })
  await w.t.admin`analyze`
  const cpu = cpus()
  console.log(`[spc11-scale] machine: ${cpu[0]?.model ?? 'unknown CPU'} × ${cpu.length}, ${(totalmem() / 1024 ** 3).toFixed(1)} GiB, ${process.platform} ${process.arch}, Bun ${Bun.version}`)
  console.log(`[spc11-scale] seeded ${seeded.items} items, ${seeded.phases} phases, ${seeded.dependencies} dependencies in ${seeded.seconds.toFixed(0)} s`)
}, 900_000)

afterAll(async () => {
  await w?.close()
})

const base = () => `/api/v1/orgs/${A}/spec-projects/${seeded.projectId}/work-items`
const p95 = (values: number[]) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1] as number
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] as number

async function sqlNumbers(where: string, order: string, limit: number, params: unknown[] = []): Promise<number[]> {
  const rows = (await w.t.admin.unsafe(
    `select w.number from work_items w left join users ua on ua.id = w.assignee_user_id where w.project_id = $1 and (${where}) order by ${order} limit ${limit}`,
    [seeded.projectId, ...params] as never[],
  )) as Array<{ number: number }>
  return rows.map((r) => r.number)
}

describe('SPC-11 on 20,000 items', () => {
  test('the seed made what it says', async () => {
    expect(seeded).toMatchObject({ items: ITEMS, phases: 12, createdProject: true })
    const [row] = await w.t.admin`select count(*)::int as n, count(distinct number)::int as numbers, max(number)::int as top from work_items where project_id = ${seeded.projectId}`
    expect(row).toEqual({ n: ITEMS, numbers: ITEMS, top: ITEMS })
  })

  test('sorts and filters give what SQL gives: the first 3 pages of 200 of each, and a filtered list walked to its end', async () => {
    const prio = `array_position(array[${WORK_ITEM_PRIORITIES.map((v) => `'${v}'`).join(',')}], w.priority)`
    const label = (name: string) => `exists (select 1 from work_item_label_links ll join work_item_labels l on l.id = ll.label_id where ll.item_id = w.id and lower(l.name) = '${name}')`
    const cases: Array<[string, string, string, unknown[]]> = [
      ['', 'true', 'w.number', []],
      ['sort=due_date', 'true', 'w.due_date asc nulls last, w.number', []],
      ['sort=-due_date', 'true', 'w.due_date desc nulls last, w.number', []],
      ['sort=priority,-updated_at', 'true', `${prio}, w.updated_at desc, w.number`, []],
      ['sort=assignee,title', 'true', `lower(ua.display_name) collate "C" nulls last, lower(w.title) collate "C", w.number`, []],
      ['status=ready,in_progress&sort=start_date', `w.status in ('ready', 'in_progress')`, 'w.start_date asc nulls last, w.number', []],
      ['label=security&priority=high,urgent&sort=-key', `${label('security')} and w.priority in ('high', 'urgent')`, 'w.number desc', []],
      [`dates=${SEED_BASE_DATE}..2027-01-31&sort=due_date`, `coalesce(w.start_date, w.due_date) <= '2027-01-31' and coalesce(w.due_date, w.start_date) >= '${SEED_BASE_DATE}'`, 'w.due_date asc nulls last, w.number', []],
      [`assignee=none&phase=none`, 'w.assignee_user_id is null and w.phase_id is null', 'w.number', []],
    ]
    for (const [query, where, order] of cases) {
      const expected = await sqlNumbers(where, order, 600)
      const got: number[] = []
      let cursor: string | null = null
      for (let page = 0; page < 3; page++) {
        w.clock.now += 1_000
        const res = await w.call(viewer, 'GET', `${base()}?${query}${query ? '&' : ''}limit=200&fields=title${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
        expect(res.status).toBe(200)
        const body = WorkItemQueryPage.parse(res.body)
        got.push(...body.items.map((i) => i.number))
        cursor = body.nextCursor
        if (!cursor) break
      }
      expect({ query, numbers: got }).toEqual({ query, numbers: expected })
    }
    // a whole walk: blocked items (the status, or not finished and waiting for one that is not), 200 a page
    const blocked = `w.status = 'blocked' or (w.status not in ('done', 'canceled') and exists (select 1 from work_item_dependencies d join work_items o on o.id = d.waits_for_id where d.item_id = w.id and o.status not in ('done', 'canceled')))`
    const all = await sqlNumbers(blocked, 'w.due_date asc nulls last, w.number', ITEMS)
    const walked: number[] = []
    let cursor: string | null = null
    do {
      w.clock.now += 1_000
      const res = await w.call(viewer, 'GET', `${base()}?blocked=true&sort=due_date&limit=200&fields=status${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      const body = WorkItemQueryPage.parse(res.body)
      walked.push(...body.items.map((i) => i.number))
      cursor = body.nextCursor
    } while (cursor)
    expect(walked).toEqual(all)
    console.log(`[spc11-scale] blocked=true walked to its end: ${walked.length} items in ${Math.ceil(walked.length / 200)} pages`)
  })

  test('50 mixed requests: p95 under 200 ms', async () => {
    const firstPage = await w.call(viewer, 'GET', `${base()}?sort=due_date&limit=50`)
    const cursor = encodeURIComponent(firstPage.body.nextCursor as string)
    const paths = [
      `${base()}?limit=50`,
      `${base()}?status=ready,in_progress&sort=priority,-due_date&limit=50`,
      `${base()}?sort=due_date&limit=50&cursor=${cursor}`,
      `${base()}?assignee=${owner.userId}&sort=-updated_at&limit=100&fields=title,status,priority,assigneeName,dueDate,labels`,
      `${base()}?label=api&label=ui&due=after:2027-03-01&limit=50`,
      `${base()}?q=search&limit=50`,
      `${base()}?blocked=true&sort=assignee&limit=50&fields=title,status,waitsFor,pullRequests`,
      `${base()}/groups?groupBy=status`,
      `${base()}/groups?groupBy=phase&status=ready,in_progress,in_review`,
      `${base()}/groups?groupBy=label`,
    ]
    for (const path of paths) expect((await w.call(viewer, 'GET', path)).status).toBe(200)
    const times: number[] = []
    const byPath = new Map<string, number[]>()
    for (let i = 0; i < 50; i++) {
      w.clock.now += 1_000
      const path = paths[i % paths.length] as string
      const started = performance.now()
      const res = await w.call(viewer, 'GET', path)
      const took = performance.now() - started
      expect(res.status).toBe(200)
      if (path.includes('/groups')) WorkItemGroups.parse(res.body)
      times.push(took)
      byPath.set(path, [...(byPath.get(path) ?? []), took])
    }
    for (const [path, t] of byPath) console.log(`[spc11-scale]   ${path.slice(base().length) || '(none)'}: median ${median(t).toFixed(1)} ms`)
    console.log(`[spc11-scale] 50 mixed requests on ${ITEMS} items: p95 ${p95(times).toFixed(1)} ms, median ${median(times).toFixed(1)} ms`)
    expect(p95(times)).toBeLessThan(200)
  })

  test('EXPLAIN: the sorted list and a status filter read indexes of work_items, not the whole table', async () => {
    const plans: string[] = []
    for (const input of [{ sort: 'due_date', limit: '50' }, { status: 'in_review', limit: '50' }, {}]) {
      const q = WorkItemQuery.parse(input)
      const plan = await w.t.db.withOrg(
        A,
        async (tx) => {
          const rows = await tx.named('test.explain')<{ 'QUERY PLAN': string }>`explain ${pageStatement(tx, { projectId: seeded.projectId, viewer: { userId: owner.userId, orgRole: 'owner' }, today: '2027-01-04' }, q)}`
          return rows.map((r) => r['QUERY PLAN']).join('\n')
        },
        { userId: owner.userId },
      )
      plans.push(plan)
      console.log(`[spc11-scale] EXPLAIN ${JSON.stringify(input)}:\n${plan}`)
      expect(plan).toMatch(/Index (Only )?Scan using work_items_\w+ on work_items|Bitmap Index Scan on work_items_\w+/)
      expect(plan).not.toMatch(/Seq Scan on work_items/)
    }
  })
})
