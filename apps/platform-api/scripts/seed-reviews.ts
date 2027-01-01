/**
 * Made-up automatic reviews for an organisation of the local stack (PRQ-2), to see the page with their numbers without a model. Run it from
 * apps/platform-api; against the local stack put `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/seed-reviews.ts --org <orgId or slug> --reviews '[{ "repository": "acme/shop", "reviewed": 12, "must": 5, "mustSolved": 4, "usd": 4.2 }]' [--repositories 1000]
 *
 * Each entry is one month of one repository of the organisation: pull requests that were reviewed, what was found by severity, how much of it was repaired
 * or closed as no problem, and what it cost; `leftOut` are pull requests that a limit left out, `kind` a kind of finding that people closed again and
 * again. A repository that the organisation does not have is made, at a made-up installation. `--repositories` makes so many more, each with one review.
 * It refuses to run unless NEXGILE_ENV is `development` or `test`. Prints one JSON line on stdout. Exit code 0 when done, 1 when refused or failed, 2 for usage.
 */
import type { OrgTx } from '@nexgile/db'
import { z } from 'zod'
import { flagsOf, runSeedScript, SeedUsageError, type SeedRunOptions } from './seed-script.ts'

export const SEED_REVIEWS_USAGE = `Usage (from apps/platform-api):
  bun scripts/seed-reviews.ts --org <orgId or slug> --reviews '[{ "repository": "acme/shop", "monthsAgo": 0, "reviewed": 12, "must": 5, "mustSolved": 4, "should": 3, "notes": 2, "closed": 1, "usd": 4.2,
    "leftOut": { "reason": "repository_month_limit", "count": 3 }, "kind": { "name": "long function", "closed": 3 } }]' [--repositories <1 to 5000>]`

const some = z.number().int().min(0).max(2_000).default(0)
const Entry = z
  .strictObject({
    repository: z.string().regex(/^[^/\s]+\/\S+$/).max(300),
    monthsAgo: z.number().int().min(0).max(13).default(0),
    isOn: z.boolean().default(true),
    reviewed: some,
    must: some,
    mustSolved: some,
    should: some,
    notes: some,
    closed: some,
    usd: z.number().min(0).max(100_000).default(0),
    leftOut: z.strictObject({ reason: z.string().regex(/^[a-z][a-z_]{0,59}$/), count: z.number().int().min(1).max(1_000) }).nullable().default(null),
    kind: z.strictObject({ name: z.string().min(1).max(80), closed: z.number().int().min(1).max(100) }).nullable().default(null),
  })
  .refine((e) => e.must + e.should + e.notes + e.closed === 0 || e.reviewed > 0, 'something was found, so something was reviewed')
  .refine((e) => e.mustSolved <= e.must && e.closed <= e.notes + e.should, 'more was repaired or closed than was found')
export type SeedReview = z.output<typeof Entry>

export interface SeedReviewsArgs {
  org: string
  reviews: SeedReview[]
  repositories: number
}

export function parseSeedReviewsArgs(argv: readonly string[]): SeedReviewsArgs {
  const opts = flagsOf(argv, ['--org', '--reviews', '--repositories'])
  const org = opts.get('--org')
  if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(org)) throw new SeedUsageError('--org needs the organisation id or slug')
  const more = opts.get('--repositories')
  if (more !== undefined && (!/^\d{1,4}$/.test(more) || Number(more) < 1 || Number(more) > 5_000)) throw new SeedUsageError('--repositories needs a whole number from 1 to 5000')
  let given: unknown
  try {
    given = JSON.parse(opts.get('--reviews') ?? '[]')
  } catch {
    throw new SeedUsageError('--reviews needs a JSON list')
  }
  const reviews = z.array(Entry).max(200).safeParse(given)
  if (!reviews.success) throw new SeedUsageError(`--reviews: ${reviews.error.issues[0]!.path.join('.')} ${reviews.error.issues[0]!.message}`.slice(0, 300))
  if (reviews.data.length === 0 && more === undefined) throw new SeedUsageError('nothing to make: give --reviews or --repositories')
  return { org, reviews: reviews.data, repositories: more === undefined ? 0 : Number(more) }
}

/** The middle of a month (UTC), or an hour ago in this one: what counts for the limits of today is there too. */
function timeIn(monthsAgo: number, now: Date): Date {
  if (monthsAgo > 0) return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 15, 12))
  return new Date(Math.max(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1), now.getTime() - 3_600_000))
}

/** The repositories by these names; those that are not there are made at one installation that nobody has. */
export async function repositoriesOf(tx: OrgTx, names: readonly string[]): Promise<Map<string, string>> {
  const list = JSON.stringify(names.map((name) => ({ name, id: Bun.randomUUIDv7(), external: `made-up-${Bun.randomUUIDv7()}` })))
  await tx.named('seed.repositories')`
    with wanted as (select * from jsonb_to_recordset(${list}::text::jsonb) as w(name text, id uuid, external text)),
    missing as (select * from wanted where not exists (select 1 from repositories r where r.org_id = ${tx.orgId} and r.full_name = wanted.name)),
    installed as (
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions)
      select ${Bun.randomUUIDv7()}, ${tx.orgId}, 'github', ${`made-up-${Bun.randomUUIDv7()}`}, ${`made-up-${Bun.randomUUIDv7().slice(-6)}`}, 'organization', 'selected', '{}'::jsonb where exists (select 1 from missing) returning id
    )
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    select m.id, ${tx.orgId}, i.id, 'github', m.external, m.name, 'main', true, 'https://github.com/' || m.name, 'https://github.com/' || m.name || '.git', now() from missing m cross join installed i`
  const rows = await tx.named('seed.repository_ids')<{ id: string; name: string }>`select id, full_name as name from repositories where org_id = ${tx.orgId} and removed_at is null and full_name in (select value from jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb))`
  return new Map(rows.map((r) => [r.name, r.id]))
}

/** One month of each repository, in one statement for each table. */
async function seed(tx: OrgTx, entries: ReadonlyArray<{ repositoryId: string; entry: SeedReview }>, now: Date): Promise<void> {
  const reviews: unknown[] = []
  const findings: unknown[] = []
  const costs: unknown[] = []
  const kinds: unknown[] = []
  let sha = Date.now()
  for (const { repositoryId, entry: e } of entries) {
    const at = timeIn(e.monthsAgo, now).toISOString()
    const workspace = Bun.randomUUIDv7()
    const first = 1_000 * (e.monthsAgo + 1)
    const ids = Array.from({ length: e.reviewed }, () => Bun.randomUUIDv7())
    ids.forEach((id, i) => reviews.push({ id, repository: repositoryId, pr: first + i, sha: (sha++).toString(16).padStart(40, '0'), status: 'completed', reason: null, usd: e.usd / e.reviewed, at }))
    for (let i = 0; i < (e.leftOut?.count ?? 0); i++) reviews.push({ id: Bun.randomUUIDv7(), repository: repositoryId, pr: first + 500 + i, sha: (sha++).toString(16).padStart(40, '0'), status: 'skipped', reason: e.leftOut!.reason, usd: 0, at })
    const found = (severity: string, status: string, count: number, kind: string | null = null) => {
      for (let i = 0; i < count; i++) {
        const review = findings.length % Math.max(1, ids.length)
        findings.push({ id: Bun.randomUUIDv7(), repository: repositoryId, review: ids[review], pr: first + review, line: 1 + (findings.length % 500), severity, status, sha: status === 'solved' ? '1'.repeat(40) : null, kind, at })
      }
    }
    found('must', 'solved', e.mustSolved)
    found('must', 'open', e.must - e.mustSolved)
    const ofKind = Math.min(e.closed, e.kind?.closed ?? 0)
    const closedShould = Math.min(e.should, e.closed)
    found('should', 'closed', Math.min(closedShould, ofKind), e.kind?.name)
    found('should', 'closed', closedShould - Math.min(closedShould, ofKind))
    found('should', 'open', e.should - closedShould)
    const closedNotes = e.closed - closedShould
    const kindNotes = Math.min(closedNotes, ofKind - Math.min(closedShould, ofKind))
    found('note', 'closed', kindNotes, e.kind?.name)
    found('note', 'closed', closedNotes - kindNotes)
    found('note', 'open', e.notes - closedNotes)
    if (e.usd > 0) costs.push({ repository: repositoryId, workspace, micro: Math.round(e.usd * 1e6), at })
    if (e.kind) kinds.push({ repository: repositoryId, kind: e.kind.name })
  }
  await tx.named('seed.review_settings')`
    insert into review_repositories (org_id, repository_id, is_on)
    select ${tx.orgId}, s.repository, true from jsonb_to_recordset(${JSON.stringify(entries.filter((e) => e.entry.isOn).map((e) => ({ repository: e.repositoryId })))}::text::jsonb) as s(repository uuid)
    on conflict (org_id, repository_id) do nothing`
  await tx.named('seed.reviews')`
    insert into pull_request_reviews (id, org_id, repository_id, pr_number, head_sha, base_ref, is_private, trigger, status, step, reason, cost_usd, max_cost_usd, created_at, started_at, updated_at, finished_at)
    select r.id, ${tx.orgId}, r.repository, r.pr, r.sha, 'main', true, 'host', r.status, 'write', r.reason, r.usd, 2, r.at, r.at, r.at, r.at
    from jsonb_to_recordset(${JSON.stringify(reviews)}::text::jsonb) as r(id uuid, repository uuid, pr int, sha text, status text, reason text, usd numeric, at timestamptz)`
  await tx.named('seed.review_findings')`
    insert into pull_request_review_findings (id, org_id, repository_id, pr_number, review_id, path, side, line, said_line, code, anchor, severity, category, certainty, title, reason, failure, status, status_at, written, solved_sha, kind, created_at)
    select f.id, ${tx.orgId}, f.repository, f.pr, f.review, 'src/made-up.ts', 'new', f.line, f.line, 'made up', 'madeupmadeupmade', f.severity, 'clarity', 'sure', 'A made-up finding', 'Made up.', 'Made up.', f.status, f.at, 'line', f.sha, f.kind, f.at
    from jsonb_to_recordset(${JSON.stringify(findings)}::text::jsonb) as f(id uuid, repository uuid, review uuid, pr int, line int, severity text, status text, sha text, kind text, at timestamptz)`
  await tx.named('seed.review_workspaces')`
    insert into review_workspaces (org_id, workspace_id, repository_id) select ${tx.orgId}, c.workspace, c.repository from jsonb_to_recordset(${JSON.stringify(costs)}::text::jsonb) as c(repository uuid, workspace uuid)`
  await tx.named('seed.review_costs')`
    insert into usage_daily (org_id, meter, day, dimension_key, quantity)
    select ${tx.orgId}, 'ai.cost_estimate_microusd', (c.at at time zone 'UTC')::date, 'workspaceId=' || c.workspace, c.micro from jsonb_to_recordset(${JSON.stringify(costs)}::text::jsonb) as c(workspace uuid, micro bigint, at timestamptz)`
  await tx.named('seed.review_kinds')`
    insert into review_kinds (org_id, repository_id, kind, state) select distinct ${tx.orgId}::uuid, k.repository, k.kind, 'proposed' from jsonb_to_recordset(${JSON.stringify(kinds)}::text::jsonb) as k(repository uuid, kind text) on conflict do nothing`
}

export const runSeedReviewsScript = (argv: readonly string[], options: SeedRunOptions = {}): Promise<number> =>
  runSeedScript(
    {
      name: 'seed-reviews.ts',
      usage: SEED_REVIEWS_USAGE,
      parse: parseSeedReviewsArgs,
      stays: 'nothing was made',
      async run(db, _tools, orgId, { reviews, repositories }) {
        const more = Array.from({ length: repositories }, (_, i) => Entry.parse({ repository: `made-up/service-${String(i + 1).padStart(4, '0')}`, reviewed: 1, must: 1, mustSolved: i % 2, notes: 1, usd: 0.01 * (1 + (i % 40)) }))
        const entries = [...reviews, ...more]
        await db.withOrg(orgId, async (tx) => {
          const ids = await repositoriesOf(tx, [...new Set(entries.map((e) => e.repository))])
          await seed(tx, entries.map((entry) => ({ entry, repositoryId: ids.get(entry.repository)! })), new Date())
        })
        return { repositories: new Set(entries.map((e) => e.repository)).size, reviews: entries.reduce((sum, e) => sum + e.reviewed, 0) }
      },
    },
    argv,
    options,
  )

if (import.meta.main) process.exit(await runSeedReviewsScript(process.argv.slice(2)))
