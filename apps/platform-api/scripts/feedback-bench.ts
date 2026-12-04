#!/usr/bin/env bun
/**
 * SAG-05's non-functional targets: the inbox of a project with 10,000 feedback items answers its filtered list calls in
 * under 300 ms at p95, and the public form's post in under 500 ms at p95. It fills a database made by PLT-02's
 * `createTestDatabase()` with one organisation and one project of `--items` items (set-based SQL in the shape the
 * service writes: numbered 1 to N, a third of them with one of 20 themes, every status and source), turns the
 * project's form on, then calls the routes through the real route stack (in process: session, authorization, rate
 * limits, validation, CSRF and Origin checks) and prints the p50, p95 and largest time of each, with the machine it ran
 * on. The form's posts come from distinct client addresses (as distinct `X-Forwarded-For` would behind a trusted
 * proxy), so the limit of 5 an hour per address never answers. Exits 1 when a p95 is above its budget. The database
 * is dropped at the end.
 *
 *   TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun apps/platform-api/scripts/feedback-bench.ts --items 10000 --requests 200
 */
import { cpus, totalmem } from 'node:os'
import { orgsWorld, twoOrgs, type Answer, type Person } from '../test/helpers/two-orgs.ts'
import { createProject, putMember, DEFAULT_SPECS_LIMITS } from '../src/specs/store.ts'

const arg = (name: string, fallback: number): number => {
  const at = process.argv.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  const raw = at < 0 ? undefined : process.argv[at]!.includes('=') ? process.argv[at]!.split('=')[1] : process.argv[at + 1]
  const n = raw === undefined ? fallback : Number(raw)
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a whole number of at least 1`)
  return n
}

const ITEMS = arg('items', 10_000)
const REQUESTS = arg('requests', 200)
const LIST_BUDGET_MS = arg('list-budget-ms', 300)
const FORM_BUDGET_MS = arg('form-budget-ms', 500)
const WARMUP = 20
const THEMES = 20

const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] as number
const ms = (n: number) => `${n.toFixed(1)} ms`

if (!process.env.TEST_DATABASE_URL) {
  console.error('feedback-bench: set TEST_DATABASE_URL to the local PostgreSQL (docs/cloud/local-stack.md)')
  process.exit(2)
}

const w = await orgsWorld()
let failed = false
try {
  const ctx = await twoOrgs(w, 'fbb')
  const orgId = ctx.orgA.id
  const owner = ctx.members.A.owner
  const editor = ctx.members.A.editor
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const projectId = await w.t.db.withOrg(
    orgId,
    async (tx) => {
      const actor = { userId: owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: 'Feedback bench', key: 'FBB', description: 'SAG-05 timings', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, editor.userId, 'editor')
      return p.id
    },
    { userId: owner.userId },
  )

  // ---- fill ----
  const filled = performance.now()
  const sql = w.t.admin
  const at = new Date(w.clock.now - 30 * 86_400_000)
  await sql.begin(async (tx) => {
    await tx`
      insert into feedback_themes (id, org_id, project_id, number, title, description, status, created_by, created_at, updated_at)
      select gen_random_uuid(), ${orgId}, ${projectId}, n, 'Theme ' || n, 'What people asked for, group ' || n, 'open', ${owner.userId}, ${at}, ${at}
      from generate_series(1, ${THEMES}) as n`
    await tx`
      insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, status, theme_id, created_at, updated_at)
      select gen_random_uuid(), ${orgId}, ${projectId}, n,
             'Item ' || n || case when n % 7 = 0 then ' export to CSV' else ' about the board' end,
             repeat('Feedback text of item ' || n || '. ', 20),
             (array['web_form', 'api', 'mcp', 'member'])[1 + n % 4],
             case when n % 4 = 3 then jsonb_build_object('kind', 'member', 'userId', ${editor.userId}::text, 'displayName', null, 'deleted', false)
                  else jsonb_build_object('kind', 'external', 'name', null, 'email', null) end,
             case when n % 3 = 0 then 'triaged' else (array['new', 'planned', 'done', 'declined'])[1 + n % 4] end,
             case when n % 3 = 0 then (select t.id from feedback_themes t where t.project_id = ${projectId} and t.number = 1 + n % ${THEMES}) else null end,
             ${at}::timestamptz + n * interval '1 second', ${at}::timestamptz + n * interval '1 second'
      from generate_series(1, ${ITEMS}) as n`
    await tx`
      insert into feedback_counters (org_id, project_id, kind, next_number) values
        (${orgId}, ${projectId}, 'item', ${ITEMS + 1}), (${orgId}, ${projectId}, 'theme', ${THEMES + 1})
      on conflict (org_id, project_id, kind) do update set next_number = excluded.next_number`
  })
  await sql`analyze feedback_items`
  await sql`analyze feedback_themes`
  const fillSeconds = (performance.now() - filled) / 1000
  const [{ items }] = (await sql`select count(*)::int as items from feedback_items where project_id = ${projectId}`) as [{ items: number }]
  const [theme] = (await sql`select id from feedback_themes where project_id = ${projectId} and number = 3`) as Array<{ id: string }>

  // the form, on, anonymous posts allowed
  const form = await w.call(editor, 'PATCH', `/api/v1/orgs/${orgId}/spec-projects/${projectId}/feedback-form`, { enabled: true, allowAnonymous: true })
  if (form.status !== 200) throw new Error(`the form answered ${form.status}: ${form.text.slice(0, 200)}`)
  const token = form.body.token as string

  // ---- measure ----
  const base = `/api/v1/orgs/${orgId}/spec-projects/${projectId}/feedback`
  const lists: Array<{ label: string; path: string }> = [
    { label: 'newest 50, no filter', path: `${base}?limit=50` },
    { label: 'status=new', path: `${base}?status=new&limit=50` },
    { label: 'status=triaged&theme=<id>', path: `${base}?status=triaged&theme=${theme!.id}&limit=50` },
    { label: 'theme=none&source=api', path: `${base}?theme=none&source=api&limit=50` },
    { label: 'search "export"', path: `${base}?query=export&limit=50` },
    { label: 'search "FB-5000" (a key)', path: `${base}?query=FB-5000&limit=50` },
  ]
  const rows: Array<{ route: string; label: string; p50: number; p95: number; max: number; ok: boolean }> = []
  const time = async (route: string, label: string, budget: number, run: (i: number) => Promise<Answer>, expected: number) => {
    const times: number[] = []
    for (let i = 0; i < WARMUP + REQUESTS; i++) {
      // a minute later every 100 calls, so the per-person read limit (600 a minute) never answers 429
      if (i % 100 === 0) w.clock.now += 61_000
      const t0 = performance.now()
      const res = await run(i)
      const took = performance.now() - t0
      if (res.status !== expected) throw new Error(`${route} (${label}) answered ${res.status}: ${res.text.slice(0, 200)}`)
      if (i >= WARMUP) times.push(took)
    }
    times.sort((a, b) => a - b)
    const p95 = percentile(times, 95)
    rows.push({ route, label, p50: percentile(times, 50), p95, max: times[times.length - 1] as number, ok: p95 <= budget })
  }
  for (const c of lists) await time('specs.feedback.list', `${items} items, ${c.label}`, LIST_BUDGET_MS, () => w.call(editor, 'GET', c.path), 200)
  // the public form: signed out, each post from its own address (198.18.0.0/15, the benchmark range)
  const ip = (i: number) => `198.18.${Math.floor(i / 250)}.${1 + (i % 250)}`
  const anonymous: Person | null = null
  await time(
    'specs.feedback.publicSubmit',
    `anonymous post, ${REQUESTS} addresses`,
    FORM_BUDGET_MS,
    (i) => w.call(anonymous, 'POST', `/api/v1/orgs/${orgId}/feedback-forms/${token}`, { title: `Bench post ${i}`, body: 'The board is slow on big projects.', name: 'Bench', email: 'bench@example.com', website: '' }, { 'x-test-ip': ip(i) }),
    201,
  )
  // every post was stored (a post the honeypot caught would also answer 201)
  const [{ posted }] = (await sql`select count(*)::int as posted from feedback_items where project_id = ${projectId} and source = 'web_form' and title like 'Bench post %'`) as [{ posted: number }]
  if (posted !== WARMUP + REQUESTS) throw new Error(`${posted} of ${WARMUP + REQUESTS} form posts were stored`)
  await time('specs.feedback.publicForm', 'read the form', FORM_BUDGET_MS, (i) => w.call(anonymous, 'GET', `/api/v1/orgs/${orgId}/feedback-forms/${token}`, undefined, { 'x-test-ip': ip(i) }), 200)

  // ---- report ----
  const [{ version }] = (await sql`select version()`) as [{ version: string }]
  const cpu = cpus()
  console.log('')
  console.log(`Machine: ${cpu[0]?.model ?? 'unknown CPU'} × ${cpu.length}, ${(totalmem() / 1024 ** 3).toFixed(1)} GiB, ${process.platform} ${process.arch}, Bun ${Bun.version}`)
  console.log(`Database: ${version.split(' on ')[0]}`)
  console.log(`Data: ${items} feedback items and ${THEMES} themes in one project (filled in ${fillSeconds.toFixed(1)} s); ${REQUESTS} requests per row after ${WARMUP} warm-up requests; ${posted} form posts stored`)
  console.log('')
  console.log(`| Route | Case | p50 | p95 | Max | Within budget (list ${LIST_BUDGET_MS} ms, form ${FORM_BUDGET_MS} ms) |`)
  console.log('|---|---|---|---|---|---|')
  for (const r of rows) console.log(`| \`${r.route}\` | ${r.label} | ${ms(r.p50)} | ${ms(r.p95)} | ${ms(r.max)} | ${r.ok ? 'yes' : '**no**'} |`)
  failed = rows.some((r) => !r.ok)
} finally {
  await w.close()
}
process.exit(failed ? 1 : 0)
