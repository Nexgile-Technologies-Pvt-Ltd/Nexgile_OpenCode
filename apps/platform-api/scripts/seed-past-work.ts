/**
 * Made-up past work for a project of the local stack (PAS-2): phases and finished items as the reading of its history would leave them,
 * without an agent. Run it from apps/platform-api; against the local stack put `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/seed-past-work.ts --org <orgId or slug> --project <KEY> --items <n> [--phases <n>]
 *   bun scripts/seed-past-work.ts --org <orgId or slug> --project <KEY> --file <items.json>
 *
 * The project is there already and has a connected repository. `--items` makes the same items each time, spread over the features of the project.
 * `--file` holds `{ "items": [...], "leftOut": [...] }` in the form of `SeedPastWork` (`src/specs/past-work/seed.ts`). The name of a feature that the
 * project has leads to it. A second run adds to what is there, as a second reading does. It refuses to run unless NEXGILE_ENV is `development`
 * or `test`. Prints one JSON line on stdout. Exit code 0 when done, 1 when refused or failed, 2 for usage.
 */
import { readFileSync } from 'node:fs'
import { SPEC_PROJECT_KEY_PATTERN } from '@nexgile/platform-client'
import { ApiError } from '../src/http/errors.ts'
import { manyItems, seedPastWork, type SeedItem, type SeedPastWork } from '../src/specs/past-work/seed.ts'
import { flagsOf, runSeedScript, SeedUsageError, type SeedRunOptions } from './seed-script.ts'

export const SEED_PAST_WORK_USAGE = `Usage (from apps/platform-api):
  bun scripts/seed-past-work.ts --org <orgId or slug> --project <KEY> --items <n> [--phases <n>]
  bun scripts/seed-past-work.ts --org <orgId or slug> --project <KEY> --file <items.json>`

const ITEMS_MAX = 20_000
const PHASES_MAX = 10
/** Items in one transaction. */
const AT_ONCE = 2_000

export interface SeedPastWorkArgs {
  org: string
  projectKey: string
  items: number | null
  phases: number
  file: string | null
}

export function parseSeedPastWorkArgs(argv: readonly string[]): SeedPastWorkArgs {
  const opts = flagsOf(argv, ['--org', '--project', '--items', '--phases', '--file'])
  const org = opts.get('--org')
  if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(org)) throw new SeedUsageError('--org needs the organisation id or slug')
  const projectKey = opts.get('--project')
  if (!projectKey || !SPEC_PROJECT_KEY_PATTERN.test(projectKey)) throw new SeedUsageError('--project needs a key of 2 to 6 capital letters or digits, starting with a letter')
  const file = opts.get('--file') ?? null
  if ((file === null) === !opts.has('--items')) throw new SeedUsageError('give either --items or --file')
  const number = (flag: string, max: number, without: number): number => {
    const n = opts.has(flag) ? Number(opts.get(flag)) : without
    if (!Number.isInteger(n) || n < 1 || n > max) throw new SeedUsageError(`${flag} needs a whole number from 1 to ${max}`)
    return n
  }
  if (file !== null && opts.has('--phases')) throw new SeedUsageError('--phases goes with --items')
  return { org, projectKey, file, items: file === null ? number('--items', ITEMS_MAX, 0) : null, phases: number('--phases', PHASES_MAX, 7) }
}

export const runSeedPastWorkScript = (argv: readonly string[], options: SeedRunOptions = {}): Promise<number> =>
  runSeedScript(
    {
      name: 'seed-past-work.ts',
      usage: SEED_PAST_WORK_USAGE,
      parse: parseSeedPastWorkArgs,
      stays: 'items made before this stay',
      async run(db, _tools, orgId, { projectKey, items: count, phases, file }) {
        const given = file === null ? null : (JSON.parse(readFileSync(file, 'utf8')) as Pick<SeedPastWork, 'items' | 'leftOut'>)
        const { project, features } = await db.withOrg(orgId, async (tx) => {
          const [found] = await tx.named('specs.past_work.seed_project')<{ id: string; ownerId: string }>`
            select p.id, (select m.user_id from memberships m where m.org_id = p.org_id and m.role = 'owner' order by m.created_at, m.user_id limit 1) as "ownerId"
            from spec_projects p where p.org_id = ${tx.orgId} and p.key = ${projectKey} and p.archived_at is null`
          if (!found) throw new ApiError('not_found', `The organisation has no project ${projectKey}.`)
          const known = await tx.named('specs.past_work.seed_features')<{ id: string; name: string }>`
            select id, title as name from spec_documents where org_id = ${tx.orgId} and project_id = ${found.id} and kind = 'feature' and deleted_at is null and retired_at is null order by title, id limit 1000`
          return { project: found, features: known }
        })
        const byName = new Map(features.map((f) => [f.name.toLowerCase(), f]))
        const known = (i: SeedItem): SeedItem => (i.feature ? { ...i, feature: byName.get(i.feature.name.toLowerCase()) ?? i.feature } : i)
        const all = (given?.items ?? manyItems(count!, { phases, features })).map(known)
        for (let from = 0; from === 0 || from < all.length; from += AT_ONCE)
          await db.withOrg(orgId, (tx) => seedPastWork(tx, { projectId: project.id, startedBy: project.ownerId, at: new Date(), items: all.slice(from, from + AT_ONCE), leftOut: from === 0 ? (given?.leftOut ?? []) : [] }), { userId: project.ownerId })
        return { projectId: project.id, items: all.length }
      },
    },
    argv,
    options,
  )

if (import.meta.main) process.exit(await runSeedPastWorkScript(process.argv.slice(2)))
