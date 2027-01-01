/**
 * Made-up targets, runs, requests and holes of attack tests for an organisation of the local stack (SCN-6), to see the page with many of them. Nothing was asked of
 * any address. Run it from apps/platform-api; against the local stack put `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/seed-attack-tests.ts --org <orgId or slug> [--targets 1000] [--runs 1000] [--requests 400] [--holes 200]
 *
 * The first target has the runs, and its newest run has the requests and the holes. It refuses to run unless NEXGILE_ENV is `development` or `test`. Prints one
 * JSON line on stdout. Exit code 0 when done, 1 when refused or failed, 2 for usage.
 */
import type { OrgTx } from '@nexgile/db'
import { ATTACK_TEST_CHECKS } from '@nexgile/platform-client'
import { flagsOf, runSeedScript, SeedUsageError, type SeedRunOptions } from './seed-script.ts'

const MOST = { targets: 5_000, runs: 5_000, requests: 400, holes: 400 } as const
type Counted = keyof typeof MOST
export const SEED_ATTACK_TESTS_USAGE = `Usage (from apps/platform-api):
  bun scripts/seed-attack-tests.ts --org <orgId or slug> ${Object.entries(MOST).map(([name, most]) => `[--${name} <1 to ${most}>]`).join(' ')}`

export type SeedAttackTestsArgs = { org: string } & Record<Counted, number>

export function parseSeedAttackTestsArgs(argv: readonly string[]): SeedAttackTestsArgs {
  const opts = flagsOf(argv, ['--org', '--targets', '--runs', '--requests', '--holes'])
  const org = opts.get('--org')
  if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(org)) throw new SeedUsageError('--org needs the organisation id or slug')
  const count = (name: Counted, otherwise: number): number => {
    const given = opts.get(`--${name}`)
    if (given === undefined) return otherwise
    if (!/^\d{1,4}$/.test(given) || Number(given) < 1 || Number(given) > MOST[name]) throw new SeedUsageError(`--${name} needs a whole number from 1 to ${MOST[name]}`)
    return Number(given)
  }
  const args = { org, targets: count('targets', 1), runs: count('runs', 1), requests: count('requests', 0), holes: count('holes', 0) }
  if (args.holes > args.requests) throw new SeedUsageError('each hole is shown by a request: --requests has to be --holes at the least')
  return args
}

async function seed(tx: OrgTx, { targets, runs, requests, holes }: SeedAttackTestsArgs, now: Date): Promise<{ targetId: string; runId: string }> {
  const ids = (count: number) => Array.from({ length: count }, () => Bun.randomUUIDv7())
  const targetIds = ids(targets)
  const runIds = ids(runs)
  // the first of each is the newest one
  await tx.named('seed.attack_targets')`
    insert into attack_test_targets (org_id, id, address, proof, proof_at, token, ownership, checked_at, created_at, changed_at)
    select ${tx.orgId}, t.id, 'made-up-' || lpad(t.nr::text, 4, '0') || '-' || right(t.id::text, 6) || '.weak-shop.test', 'file', '/.well-known/nexgile-attack-test.txt', '\\x00'::bytea, 'proven', ${now},
      ${now}::timestamptz - t.nr * interval '1 minute', ${now}
    from jsonb_to_recordset(${JSON.stringify(targetIds.map((id, i) => ({ id, nr: i + 1 })))}::text::jsonb) as t(id uuid, nr int)`
  const [targetId, runId] = [targetIds[0]!, runIds[0]!]
  await tx.named('seed.attack_runs')`
    insert into attack_tests (org_id, id, target_id, status, checks, allowed_addresses, rate_per_second, window_days, window_from_hour, window_to_hour, window_time_zone, requests, findings, usd, report,
      limit_usd, started_at, ended_at, created_at, changed_at)
    select ${tx.orgId}, r.id, ${targetId}, 'completed', ${[...ATTACK_TEST_CHECKS]}::text[], array['made-up.weak-shop.test'], 5, '{0,1,2,3,4,5,6}', 0, 23, 'UTC',
      case when r.nr = 1 then ${requests} else r.nr % 90 end, case when r.nr = 1 then ${holes} else 0 end, 0.5, '# Made up' || chr(10) || chr(10) || 'The run finished.', 10,
      ${now}::timestamptz - r.nr * interval '1 hour', ${now}::timestamptz - r.nr * interval '1 hour' + interval '9 minutes', ${now}::timestamptz - r.nr * interval '1 hour', ${now}
    from jsonb_to_recordset(${JSON.stringify(runIds.map((id, i) => ({ id, nr: i + 1 })))}::text::jsonb) as r(id uuid, nr int)`
  await tx.named('seed.attack_requests')`
    insert into attack_test_requests (org_id, run_id, seq, at, method, host, path, purpose, allowed, status, is_judged)
    select ${tx.orgId}, ${runId}, s, ${now}::timestamptz - interval '1 hour' + s * interval '1 second', 'GET', 'made-up.weak-shop.test', '/orders/' || s, 'a made-up request', true, 200, true
    from generate_series(1, ${requests}::int) s`
  await tx.named('seed.attack_holes')`
    insert into attack_test_findings (org_id, run_id, id, check_kind, severity, title, detail, request_seq, created_at)
    select ${tx.orgId}, ${runId}, h.id, 'files', (array['critical', 'high', 'medium', 'low'])[1 + h.nr % 4], 'Made-up hole ' || h.nr, 'Nothing is open here.', h.nr, ${now}::timestamptz - interval '1 hour' + h.nr * interval '1 second'
    from jsonb_to_recordset(${JSON.stringify(ids(holes).map((id, i) => ({ id, nr: i + 1 })))}::text::jsonb) as h(id uuid, nr int)`
  return { targetId, runId }
}

export const runSeedAttackTestsScript = (argv: readonly string[], options: SeedRunOptions = {}): Promise<number> =>
  runSeedScript(
    {
      name: 'seed-attack-tests.ts',
      usage: SEED_ATTACK_TESTS_USAGE,
      parse: parseSeedAttackTestsArgs,
      stays: 'nothing was made',
      run: (db, _tools, orgId, args) => db.withOrg(orgId, (tx) => seed(tx, args, new Date())),
    },
    argv,
    options,
  )

if (import.meta.main) process.exit(await runSeedAttackTestsScript(process.argv.slice(2)))
