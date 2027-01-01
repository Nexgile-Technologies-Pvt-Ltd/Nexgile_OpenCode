/**
 * Made-up members for an organisation of the local stack, to see its pages with 1,000 people. Run it from apps/platform-api; against the local stack put
 * `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/seed-people.ts --org <orgId or slug> --people 1000 [--role viewer] [--day-budget 25] [--group-budget 100] [--directory-group Payroll]
 *
 * They are called "Person 0001" and on, with addresses `person-0001@many.test`, and nobody can sign in as them. The people are the same in every
 * organisation and are made once; what an organisation has of them goes with it. `--role` is editor, viewer (left out) or admin. `--day-budget`: each has a
 * budget of their own (CTL-1), of so many US dollars a day and up to 49 more. `--group-budget` (CTL-2): each has a group of their own, "Group 0001" and on,
 * whose people share so many US dollars a month, and asks for one more. `--directory-group` (CTL-15): all of them are in a group of this name, as the
 * directory of a company sends one. It refuses to run unless NEXGILE_ENV is `development` or `test`. Prints one
 * JSON line on stdout. Exit code 0 when done, 1 when refused or failed, 2 for usage.
 */
import { InvitableRoleSchema, type InvitableRole } from '@nexgile/platform-client'
import { spanOf } from '../src/modules/usage/local-days.ts'
import { flagsOf, runSeedScript, SeedUsageError, type SeedRunOptions } from './seed-script.ts'

export const SEED_PEOPLE_USAGE = `Usage (from apps/platform-api):
  bun scripts/seed-people.ts --org <orgId or slug> --people <1 to 5000> [--role editor|viewer|admin] [--day-budget <US dollars>] [--group-budget <US dollars>] [--directory-group <name>]`

export interface SeedPeopleArgs {
  org: string
  people: number
  role: InvitableRole
  dayBudget: number | null
  groupBudget: number | null
  directoryGroup: string | null
}

const numberOf = (flag: string, value: string | undefined, max: number): number => {
  const n = Number(value)
  if (value === undefined || !/^\d+$/.test(value) || n < 1 || n > max) throw new SeedUsageError(`${flag} needs a whole number from 1 to ${max}`)
  return n
}

export function parseSeedPeopleArgs(argv: readonly string[]): SeedPeopleArgs {
  const opts = flagsOf(argv, ['--org', '--people', '--role', '--day-budget', '--group-budget', '--directory-group'])
  const org = opts.get('--org')
  if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(org)) throw new SeedUsageError('--org needs the organisation id or slug')
  const role = InvitableRoleSchema.safeParse(opts.get('--role') ?? 'viewer')
  if (!role.success) throw new SeedUsageError('--role is editor, viewer or admin')
  const directoryGroup = opts.get('--directory-group') ?? null
  if (directoryGroup !== null && (directoryGroup.trim() === '' || directoryGroup.length > 256)) throw new SeedUsageError('--directory-group needs a name of at most 256 characters')
  const budget = (flag: '--day-budget' | '--group-budget') => (opts.has(flag) ? numberOf(flag, opts.get(flag), 10_000) : null)
  return { org, people: numberOf('--people', opts.get('--people'), 5_000), role: role.data, dayBudget: budget('--day-budget'), groupBudget: budget('--group-budget'), directoryGroup }
}

/** The id of made-up person `n`, the same in every run. */
const idOf = (n: number): string => `0190c000-0000-7000-8000-${String(n).padStart(12, '0')}`

export const runSeedPeopleScript = (argv: readonly string[], options: SeedRunOptions = {}): Promise<number> =>
  runSeedScript(
    {
      name: 'seed-people.ts',
      usage: SEED_PEOPLE_USAGE,
      parse: parseSeedPeopleArgs,
      stays: 'nothing was made',
      async run(db, _tools, orgId, { people, role, dayBudget, groupBudget, directoryGroup }) {
        const all = Array.from({ length: people }, (_, i) => ({ id: idOf(i + 1), n: String(i + 1).padStart(4, '0'), budget: Bun.randomUUIDv7(), group: Bun.randomUUIDv7(), sent: Bun.randomUUIDv7(), ask: Bun.randomUUIDv7(), amount: ((dayBudget ?? 0) + (i % 50)) * 1e6 }))
        const list = JSON.stringify(all)
        // a person is made as the first sign-in makes one, the membership in the organisation
        await db.system('identity.lookup', async (tx) => {
          await tx.sql`
            insert into users (id, primary_email, email_verified, display_name)
            select p.id, 'person-' || p.n || '@many.test', true, 'Person ' || p.n from jsonb_to_recordset(${list}::text::jsonb) as p(id uuid, n text)
            on conflict do nothing`
        }, { name: 'seed.people' })
        await db.withOrg(orgId, async (tx) => {
          await tx.named('seed.members')`
            insert into memberships (org_id, user_id, role)
            select ${orgId}, p.id, ${role} from jsonb_to_recordset(${list}::text::jsonb) as p(id uuid) on conflict do nothing`
          if (dayBudget !== null)
            await tx.named('seed.budgets')`
              insert into spend_budgets (org_id, id, scope, user_id, work, period, amount_microusd)
              select ${orgId}, p.budget, 'person', p.id, 'all', 'day', p.amount from jsonb_to_recordset(${list}::text::jsonb) as p(id uuid, budget uuid, amount bigint)
              on conflict do nothing`
          if (groupBudget !== null) {
            await tx.named('seed.groups')`
              insert into org_groups (org_id, id, name) select ${orgId}, p."group", 'Group ' || p.n from jsonb_to_recordset(${list}::text::jsonb) as p("group" uuid, n text)`
            await tx.named('seed.group-members')`
              insert into org_group_members (org_id, group_id, user_id) select ${orgId}, p."group", p.id from jsonb_to_recordset(${list}::text::jsonb) as p("group" uuid, id uuid)`
            await tx.named('seed.group-budgets')`
              insert into spend_group_budgets (org_id, id, group_id, share, period, amount_microusd)
              select ${orgId}, p.budget, p."group", 'shared', 'month', ${groupBudget * 1e6} from jsonb_to_recordset(${list}::text::jsonb) as p(budget uuid, "group" uuid)`
            const { start, end } = spanOf('month', new Date(), 'UTC')
            await tx.named('seed.requests')`
              insert into spend_requests (org_id, id, user_id, scope, group_id, budget_id, work, period, period_start, period_end, amount_microusd, until_at, reason)
              select ${orgId}, p.ask, p.id, 'group', p."group", p.budget, 'all', 'month', ${start}, ${end}, 1000000, ${end}, 'For the release of ' || p.n
              from jsonb_to_recordset(${list}::text::jsonb) as p(ask uuid, id uuid, "group" uuid, budget uuid, n text)`
          }
          if (directoryGroup !== null) {
            const group = Bun.randomUUIDv7()
            await tx.named('seed.directory-group')`insert into org_directory_groups (org_id, id, display_name) values (${orgId}, ${group}, ${directoryGroup})`
            await tx.named('seed.directory-people')`
              insert into org_directory_people (org_id, id, user_name, email, display_name, user_id)
              select ${orgId}, p.sent, 'person-' || p.n || '@many.test', 'person-' || p.n || '@many.test', 'Person ' || p.n, p.id
              from jsonb_to_recordset(${list}::text::jsonb) as p(sent uuid, id uuid, n text)`
            await tx.named('seed.directory-members')`
              insert into org_directory_members (org_id, group_id, person_id) select ${orgId}, ${group}, p.sent from jsonb_to_recordset(${list}::text::jsonb) as p(sent uuid)`
          }
        })
        return { people, role }
      },
    },
    argv,
    options,
  )

if (import.meta.main) process.exit(await runSeedPeopleScript(process.argv.slice(2)))
