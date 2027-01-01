/**
 * Made-up rules that approve small pull requests, and what they did, for an organisation of the local stack (PRQ-9): to see the cards without waiting for 14 days.
 * Run it from apps/platform-api; against the local stack put `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/seed-approvals.ts --org <orgId or slug> --lock open --rules '[{ "repository": "acme/shop", "paths": ["docs/**"], "watched": 5, "agreed": 11 }]'
 *
 * Each entry is a new rule of one repository of the organisation, watching for `watched` whole days so far, with so many pull requests that fitted: merged by people as
 * the rule would have done (`agreed`), closed (`differed`), open still (`open`); `leftOut` did not fit. With `state` `approve` the rule approved them. A repository that is
 * not there is made, as by seed-reviews.ts, and its reviews are switched on. Nothing is asked at a code host: what stands there as approved is not approved anywhere.
 * It refuses to run unless NEXGILE_ENV is `development` or `test`. Prints one JSON line on stdout. Exit code 0 when done, 1 when refused or failed, 2 for usage.
 */
import type { OrgTx } from '@nexgile/db'
import { z } from 'zod'
import { repositoriesOf } from './seed-reviews.ts'
import { flagsOf, runSeedScript, SeedUsageError, type SeedRunOptions } from './seed-script.ts'

export const SEED_APPROVALS_USAGE = `Usage (from apps/platform-api):
  bun scripts/seed-approvals.ts --org <orgId or slug> [--lock <open|closed>] --rules '[{ "repository": "acme/shop", "paths": ["docs/**"], "maxLines": 50, "state": "watch", "watched": 5,
    "agreed": 11, "differed": 0, "open": 0, "leftOut": 3 }]'`

const some = z.number().int().min(0).max(5_000).default(0)
const Entry = z
  .strictObject({
    repository: z.string().regex(/^[^/\s]+\/\S+$/).max(300),
    paths: z.array(z.string().min(1).max(200)).min(1).max(50).default(['docs/**']),
    maxLines: z.number().int().min(1).max(500).default(50),
    authors: z.array(z.string().min(1).max(200)).max(100).default([]),
    checks: z.array(z.string().min(1).max(300)).max(50).default([]),
    maxPerDay: z.number().int().min(1).max(100).default(10),
    state: z.enum(['watch', 'approve', 'off']).default('watch'),
    watched: z.number().int().min(0).max(300).default(0),
    agreed: some,
    differed: some,
    open: some,
    leftOut: some,
    /** Written by our own account, or by an agent with it. */
    own: some,
  })
  .refine((e) => e.state !== 'approve' || e.watched >= 14, 'a rule approves after 14 days of watching')
export type SeedApprovalRule = z.output<typeof Entry>

export interface SeedApprovalsArgs {
  org: string
  lock: 'open' | 'closed' | null
  rules: SeedApprovalRule[]
}

export function parseSeedApprovalsArgs(argv: readonly string[]): SeedApprovalsArgs {
  const opts = flagsOf(argv, ['--org', '--lock', '--rules'])
  const org = opts.get('--org')
  if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(org)) throw new SeedUsageError('--org needs the organisation id or slug')
  const lock = opts.get('--lock') ?? null
  if (lock !== null && lock !== 'open' && lock !== 'closed') throw new SeedUsageError('--lock needs open or closed')
  let given: unknown
  try {
    given = JSON.parse(opts.get('--rules') ?? '[]')
  } catch {
    throw new SeedUsageError('--rules needs a JSON list')
  }
  const rules = z.array(Entry).max(100).safeParse(given)
  if (!rules.success) throw new SeedUsageError(`--rules: ${rules.error.issues[0]!.path.join('.')} ${rules.error.issues[0]!.message}`.slice(0, 300))
  if (rules.data.length === 0 && lock === null) throw new SeedUsageError('nothing to make: give --rules or --lock')
  return { org, lock, rules: rules.data }
}

const DAY_MS = 86_400_000
/** Why a rule left a pull request to a person, one after the other. */
const LEFT_OUT = [['path', 'src/prices.ts'], ['owner', 'docs/legal.md'], ['check_failed', 'build'], ['finding', 'docs/guide.md'], ['lines', '312']] as const

async function seed(tx: OrgTx, entries: ReadonlyArray<{ repositoryId: string; entry: SeedApprovalRule }>, now: number): Promise<number> {
  const rules: unknown[] = []
  const records: unknown[] = []
  const pulls: unknown[] = []
  let made = now
  for (const { repositoryId, entry: e } of entries) {
    const id = Bun.randomUUIDv7()
    // an hour into the day: it is the same day until the test is over
    const since = now - e.watched * DAY_MS - 3_600_000
    const [paths, maxLines, authors, checks, maxPerDay] = [e.paths, e.maxLines, e.authors, e.checks, e.maxPerDay]
    rules.push({ id, repository: repositoryId, paths, max_lines: maxLines, authors, checks, max_per_day: maxPerDay, state: e.state, watch_since: new Date(since).toISOString(), approve_since: e.state === 'approve' ? new Date(since + 14 * DAY_MS).toISOString() : null })
    const fitted = e.state === 'approve' ? 'approved' : 'would'
    const all = [
      ...Array.from({ length: e.agreed }, () => ({ state: fitted, decided: 'agreed', how: 'merged' })),
      ...Array.from({ length: e.differed }, () => ({ state: fitted, decided: 'differed', how: 'closed' })),
      ...Array.from({ length: e.open }, () => ({ state: fitted, decided: null, how: null })),
      ...Array.from({ length: e.leftOut }, (_, i) => ({ state: 'no', decided: null, how: null, why: LEFT_OUT[i % LEFT_OUT.length]![0], about: LEFT_OUT[i % LEFT_OUT.length]![1] })),
      ...Array.from({ length: e.own }, () => ({ state: 'no', decided: null, how: null, why: 'own', about: null })),
    ]
    all.forEach((r, i) => {
      // spread over the time in which it watched
      const at = new Date(since + ((i + 1) * (now - since)) / (all.length + 1)).toISOString()
      const number = 7_000 + (made++ % 900_000)
      const isLeft = r.state === 'no'
      records.push({
        id: Bun.randomUUIDv7(), repository: repositoryId, rule_id: id, rule: { paths, maxLines, authors, checks, maxPerDay }, pr: number, sha: made.toString(16).padStart(40, '0'), why: null, about: null, ...r, files: 1, lines: isLeft ? 40 : 1 + (i % maxLines),
        findings: { must: 0, should: 0, note: i % 3, solved: 0, closed: 0 }, checks: [{ name: 'build', state: 'passed' }], ref: r.state === 'approved' ? String(i + 1) : null, given: isLeft ? null : at, at, decided_at: r.decided ? at : null,
      })
      pulls.push({ id: Bun.randomUUIDv7(), repository: repositoryId, number, title: `Guide: made-up change ${i + 1}`, merged: r.how === 'merged', closed: r.how !== null, at })
    })
  }
  await tx.named('seed.approval_reviews_on')`
    insert into review_repositories (org_id, repository_id, is_on) select distinct ${tx.orgId}::uuid, s.repository, true from jsonb_to_recordset(${JSON.stringify(rules)}::text::jsonb) as s(repository uuid) on conflict (org_id, repository_id) do nothing`
  await tx.named('seed.approval_rules')`
    insert into review_approval_rules (id, org_id, repository_id, paths, max_lines, authors, checks, max_per_day, state, watch_since, approve_since, created_at, changed_at)
    select r.id, ${tx.orgId}, r.repository, r.paths, r.max_lines, r.authors, r.checks, r.max_per_day, r.state, r.watch_since, r.approve_since, r.watch_since, r.watch_since
    from jsonb_to_recordset(${JSON.stringify(rules)}::text::jsonb) as r(id uuid, repository uuid, paths text[], max_lines int, authors text[], checks text[], max_per_day int, state text, watch_since timestamptz, approve_since timestamptz)`
  await tx.named('seed.approval_pull_requests')`
    insert into pull_requests (id, org_id, repository_id, number, title, url, state, head_ref, base_ref, read_at, closed_at)
    select p.id, ${tx.orgId}, p.repository, p.number, p.title, coalesce(r.html_url, 'https://github.com/' || r.full_name) || '/pull/' || p.number, case when p.merged then 'merged' when p.closed then 'closed' else 'open' end, 'made-up', 'main', p.at, case when p.closed then p.at end
    from jsonb_to_recordset(${JSON.stringify(pulls)}::text::jsonb) as p(id uuid, repository uuid, number int, title text, merged boolean, closed boolean, at timestamptz) join repositories r on r.org_id = ${tx.orgId} and r.id = p.repository
    on conflict do nothing`
  await tx.named('seed.approvals')`
    insert into review_approvals (id, org_id, repository_id, rule_id, rule, pr_number, head_sha, state, why, about, files, lines, findings, checks, host_ref, given_at, decided, decided_how, decided_at, looked_at, created_at, changed_at)
    select a.id, ${tx.orgId}, a.repository, a.rule_id, a.rule, a.pr, a.sha, a.state, a.why, a.about, a.files, a.lines, a.findings, a.checks, a.ref, a.given, a.decided, a.how, a.decided_at, a.at, a.at, a.at
    from jsonb_to_recordset(${JSON.stringify(records)}::text::jsonb) as a(id uuid, repository uuid, rule_id uuid, rule jsonb, pr int, sha text, state text, why text, about text, files int, lines int, findings jsonb, checks jsonb, ref text, given timestamptz, decided text, how text,
      decided_at timestamptz, at timestamptz)`
  return records.length
}

export const runSeedApprovalsScript = (argv: readonly string[], options: SeedRunOptions = {}): Promise<number> =>
  runSeedScript(
    {
      name: 'seed-approvals.ts',
      usage: SEED_APPROVALS_USAGE,
      parse: parseSeedApprovalsArgs,
      stays: 'nothing was made',
      async run(db, _tools, orgId, { lock, rules }) {
        const records = await db.withOrg(orgId, async (tx) => {
          if (lock !== null) {
            await tx.named('seed.approvals_lock')`
              insert into org_git_settings (org_id, approvals_open, approvals_open_at) values (${tx.orgId}, ${lock === 'open'}, now()) on conflict (org_id) do update set approvals_open = excluded.approvals_open, approvals_open_at = excluded.approvals_open_at`
          }
          if (rules.length === 0) return 0
          const ids = await repositoriesOf(tx, [...new Set(rules.map((e) => e.repository))])
          return seed(tx, rules.map((entry) => ({ entry, repositoryId: ids.get(entry.repository)! })), Date.now())
        })
        return { rules: rules.length, records }
      },
    },
    argv,
    options,
  )

if (import.meta.main) process.exit(await runSeedApprovalsScript(process.argv.slice(2)))
