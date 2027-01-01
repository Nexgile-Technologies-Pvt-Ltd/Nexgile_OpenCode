/**
 * A made-up past of an organisation of the local stack (CTL-11): people, groups, repositories, their pull requests and what agents used, as the look at the Git
 * hosts and the runners write it, and the numbers of it worked out at once, so that Settings, Benefit shows them. No Git host is asked for it. Run it from
 * apps/platform-api; against the local stack put `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/seed-benefit.ts --org <orgId or slug> --file past.json
 *
 * The file is `{ people, groups, repositories, requests, use, finished }`: `people` are `{ name, groups }` with places in `groups`, which are names, as `repositories` are.
 * A request is `{ repository, madeBy, openedAt }` with `hours` until it ended (left out: it is open), `isMerged`, `isChanged`, `takesBack` (the place of another
 * one), `work`, `person` and `usd`; a use is `{ person, at, usd }`, a
 * thread whose agent finished `{ person, repository, at, work }`. The switch `cloud.adoption_numbers` need not be on. It refuses to run unless NEXGILE_ENV is
 * `development` or `test`. Prints one JSON line with the ids on stdout. Exit code 0 when done, 1 when refused or failed, 2 for usage.
 */
import { readFileSync } from 'node:fs'
import type { z } from 'zod'
import { countAll } from '../src/benefit/count.ts'
import { Past } from './seed-benefit-past.ts'
import { flagsOf, runSeedScript, SeedUsageError, type SeedRunOptions } from './seed-script.ts'

export const SEED_BENEFIT_USAGE = `Usage (from apps/platform-api):
  bun scripts/seed-benefit.ts --org <orgId or slug> --file past.json`

export interface SeedBenefitArgs {
  org: string
  past: z.output<typeof Past>
}

export function parseSeedBenefitArgs(argv: readonly string[], read: (path: string) => string = (path) => readFileSync(path, 'utf8')): SeedBenefitArgs {
  const opts = flagsOf(argv, ['--org', '--file'])
  const org = opts.get('--org')
  if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(org)) throw new SeedUsageError('--org needs the organisation id or slug')
  const file = opts.get('--file')
  if (!file) throw new SeedUsageError('--file needs the path of a JSON file')
  let given: unknown
  try {
    given = JSON.parse(read(file))
  } catch {
    throw new SeedUsageError(`--file: ${file.slice(0, 200)} cannot be read as JSON`)
  }
  const past = Past.safeParse(given)
  if (!past.success) throw new SeedUsageError(`--file: ${past.error.issues[0]!.path.join('.')} ${past.error.issues[0]!.message}`.slice(0, 300))
  const { people, groups, repositories, requests, use, finished } = past.data
  const isHere = (place: number | null, list: readonly unknown[]) => place === null || place < list.length
  if (!people.every((p) => p.groups.every((g) => isHere(g, groups)))) throw new SeedUsageError('--file: people.groups names a group that is not there')
  if (!requests.every((r) => isHere(r.repository, repositories) && isHere(r.person, people) && isHere(r.takesBack, requests))) throw new SeedUsageError('--file: requests names something that is not there')
  if (!use.every((u) => isHere(u.person, people))) throw new SeedUsageError('--file: use names a person who is not there')
  if (!finished.every((f) => isHere(f.person, people) && isHere(f.repository, repositories))) throw new SeedUsageError('--file: finished names something that is not there')
  return { org, past: past.data }
}

const HOUR = 3_600_000
const BATCH = 5_000
const inBatches = <T>(rows: readonly T[]): T[][] => Array.from({ length: Math.ceil(rows.length / BATCH) }, (_, i) => rows.slice(i * BATCH, (i + 1) * BATCH))

export const runSeedBenefitScript = (argv: readonly string[], options: SeedRunOptions = {}): Promise<number> =>
  runSeedScript(
    {
      name: 'seed-benefit.ts',
      usage: SEED_BENEFIT_USAGE,
      parse: parseSeedBenefitArgs,
      stays: 'some of it may have been made',
      async run(db, _tools, orgId, { past }) {
        const ids = (list: readonly unknown[]) => list.map(() => Bun.randomUUIDv7())
        const [personIds, groupIds, repositoryIds] = [ids(past.people), ids(past.groups), ids(past.repositories)]
        const tag = Bun.randomUUIDv7().slice(-12)
        // a pull request keeps the first eight letters of the id of its thread
        const firstThread = 0x1000_0000 + Math.floor(Math.random() * 0xd000_0000)
        const began = new Date([...past.requests.map((r) => r.openedAt), ...past.use.map((u) => u.at), ...past.finished.map((f) => f.at)].reduce((first, at) => Math.min(first, Date.parse(at)), Date.now()) - 24 * HOUR)
        const numbers = past.repositories.map(() => 0)
        const requests = past.requests.map((r, i) => ({
          repository: repositoryIds[r.repository]!, number: ++numbers[r.repository]!, state: r.hours === null ? 'open' : r.isMerged ? 'merged' : 'closed', by: r.madeBy, work: r.madeBy === 'agent' ? r.work : '',
          person: r.person === null ? null : personIds[r.person]!, thread: r.madeBy === 'agent' ? (firstThread + i).toString(16) : null, opened: r.openedAt, ended: r.hours === null ? null : new Date(Date.parse(r.openedAt) + r.hours * HOUR).toISOString(),
          changed: r.hours !== null && r.isMerged ? r.isChanged : null, usd: r.usd,
        }))
        const back = past.requests.map((r) => (r.takesBack === null ? null : requests[r.takesBack]!.number))
        const uses = [
          ...past.use.map((u) => ({ person: personIds[u.person]!, thread: null as string | null, at: u.at, usd: u.usd })),
          ...requests.filter((r) => r.thread !== null).map((r) => ({ person: r.person, thread: r.thread, at: r.opened, usd: r.usd })),
        ].map((u, i) => ({ id: Bun.randomUUIDv7(), key: `seed:${tag}:${i}`, person: u.person, at: u.at, microusd: Math.round(u.usd * 1e6), dimensions: { model: 'made-up-model', connectionKind: 'byok', ...(u.thread ? { threadId: u.thread } : {}) } }))

        await db.system('identity.lookup', async (tx) => {
          await tx.named('seed.people')`
            insert into users (id, primary_email, email_verified, display_name)
            select p.id, 'benefit-' || p.id || '@many.test', true, p.name from jsonb_to_recordset(${JSON.stringify(past.people.map((p, i) => ({ id: personIds[i], name: p.name })))}::text::jsonb) as p(id uuid, name text)`
        }, { name: 'seed.people' })
        await db.withOrg(orgId, async (tx) => {
          await tx.named('seed.members')`insert into memberships (org_id, user_id, role, created_at) select ${orgId}::uuid, p::uuid, 'editor', ${began} from jsonb_array_elements_text(${JSON.stringify(personIds)}::text::jsonb) p`
          // whoever was here before, and the organisation itself, has been here all the time
          await tx.named('seed.members_before')`update memberships set created_at = least(created_at, ${began}) where org_id = ${orgId}`
          await tx.named('seed.organisation')`update organizations set created_at = least(created_at, ${began}) where id = ${orgId}`
          await tx.named('seed.groups')`
            insert into org_groups (org_id, id, name, created_at) select ${orgId}::uuid, g.id, g.name, ${began}::timestamptz + g.n * interval '1 second'
            from jsonb_to_recordset(${JSON.stringify(past.groups.map((name, n) => ({ id: groupIds[n], name, n })))}::text::jsonb) as g(id uuid, name text, n int)`
          await tx.named('seed.group_members')`
            insert into org_group_members (org_id, group_id, user_id) select ${orgId}::uuid, m.g, m.p from jsonb_to_recordset(${JSON.stringify(past.people.flatMap((p, i) => p.groups.map((g) => ({ g: groupIds[g], p: personIds[i] }))))}::text::jsonb) as m(g uuid, p uuid)`
          // a connection that is over: nobody asks a Git host for these
          const installationId = Bun.randomUUIDv7()
          await tx.named('seed.connection')`
            insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at, removed_at)
            values (${installationId}, ${orgId}, 'github', ${installationId}, 'made-up', 'organization', 'all', '{}'::jsonb, null, ${began}, ${began}, now())`
          await tx.named('seed.repositories')`
            insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
            select r.id, ${orgId}::uuid, ${installationId}::uuid, 'github', r.id::text, r.name, 'main', true, 'https://github.com/made-up/repository', 'https://github.com/made-up/repository.git', now(), now()
            from jsonb_to_recordset(${JSON.stringify(past.repositories.map((name, i) => ({ id: repositoryIds[i], name })))}::text::jsonb) as r(id uuid, name text)`
          for (const batch of inBatches(requests.map((r, i) => ({ ...r, back: back[i] }))))
            await tx.named('seed.requests')`
              insert into benefit_requests (org_id, repository_id, number, state, made_by, work, user_id, threads, opened_at, ended_at, is_changed, takes_back, read_at)
              select ${orgId}::uuid, r.repository, r.number, r.state, r.by, r.work, r.person, array_remove(array[r.thread], null), r.opened, r.ended, r.changed, array_remove(array[r.back], null), now()
              from jsonb_to_recordset(${JSON.stringify(batch)}::text::jsonb) as r(repository uuid, number int, state text, by text, work text, person uuid, thread text, opened timestamptz, ended timestamptz, changed boolean, back int)`
          for (const batch of inBatches(uses))
            await tx.named('seed.use')`
              insert into usage_events (id, org_id, meter, quantity, occurred_at, user_id, dimensions, source, idempotency_key)
              select u.id, ${orgId}::uuid, 'ai.cost_estimate_microusd', u.microusd, u.at, u.person, u.dimensions, 'test', u.key
              from jsonb_to_recordset(${JSON.stringify(batch)}::text::jsonb) as u(id uuid, key text, person uuid, at timestamptz, microusd bigint, dimensions jsonb)`
          const finished = past.finished.map((f, i) => ({
            workspace: Bun.randomUUIDv7(), thread: `seed-${tag}-${i}`, at: f.at, person: f.person === null ? null : personIds[f.person]!, repository: f.repository === null ? null : repositoryIds[f.repository]!, work: f.work,
            place: f.person === null || past.people[f.person]!.groups.length === 0 ? 'none' : groupIds[past.people[f.person]!.groups[0]!]!,
          }))
          for (const batch of inBatches(finished))
            await tx.named('seed.finished')`
              insert into benefit_threads (org_id, workspace_id, thread, ended_at, user_id, place, repository_id, work)
              select ${orgId}::uuid, f.workspace, f.thread, f.at, f.person, f.place, f.repository, f.work
              from jsonb_to_recordset(${JSON.stringify(batch)}::text::jsonb) as f(workspace uuid, thread text, at timestamptz, person uuid, place text, repository uuid, work text)`
          await tx.named('seed.ask')`
            insert into benefit_orgs (org_id, asked_from, asked_at) values (${orgId}, ${began}::date, ${began})
            on conflict (org_id) do update set asked_from = least(benefit_orgs.asked_from, excluded.asked_from), asked_at = excluded.asked_at`
        }, { name: 'seed.past' })
        await db.withOrg(orgId, (tx) => countAll(tx, new Date(), []), { name: 'seed.count' })
        return { people: personIds, groups: groupIds, repositories: repositoryIds, requests: requests.length, uses: uses.length, finished: past.finished.length }
      },
    },
    argv,
    options,
  )

if (import.meta.main) process.exit(await runSeedBenefitScript(process.argv.slice(2)))
