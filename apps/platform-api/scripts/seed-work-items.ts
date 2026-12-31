/**
 * Large test data for the work item views (SPC-11 step 10). Run it from apps/platform-api; against the local stack put
 * `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/seed-work-items.ts --org <orgId or slug> --project <KEY> --items <n> --seed <number>
 *
 * Makes the project when the organisation has none with that key (owned by the organisation's first owner), one phase
 * per 500 items (2 to 12), then `--items` work items with statuses, priorities, types, labels, dates and dependencies,
 * the same for the same `--seed`. Everything goes through the service functions inside the organisation's `withOrg`
 * (no HTTP), so activity, history and audit rows are written as the product writes them. The views' integration test
 * calls the same `seedLargeProject` in process. It refuses to run unless NEXGILE_ENV is `development` or `test`, which
 * is checked before the database is opened. Prints one JSON line on stdout. Exit code 0 when done, 1 when refused or
 * failed, 2 for usage.
 */
import { SPEC_PROJECT_KEY_PATTERN } from '@nexgile/platform-client'
import { seedLargeProject } from '../src/specs/work-items/seed-large.ts'
import { flagsOf, runSeedScript, SeedUsageError, type SeedRunOptions } from './seed-script.ts'

export { SEED_POOL_MAX, seedDatabaseConfig } from './seed-script.ts'

export const SEED_WORK_ITEMS_USAGE = `Usage (from apps/platform-api):
  bun scripts/seed-work-items.ts --org <orgId or slug> --project <KEY> --items <n> --seed <number>`

/** The most items one run makes: SPC-10's limit of work items in a project. */
export const SEED_MAX_ITEMS = 20_000

export interface SeedWorkItemsArgs {
  org: string
  projectKey: string
  items: number
  seed: number
}

export class SeedWorkItemsUsageError extends SeedUsageError {
  override readonly name = 'SeedWorkItemsUsageError'
}

const FLAGS = ['--org', '--project', '--items', '--seed']

export function parseSeedWorkItemsArgs(argv: readonly string[]): SeedWorkItemsArgs {
  const opts = flagsOf(argv, FLAGS, (message) => new SeedWorkItemsUsageError(message))
  const org = opts.get('--org')
  if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(org)) throw new SeedWorkItemsUsageError('--org needs the organisation id or slug')
  const projectKey = opts.get('--project')
  if (!projectKey || !SPEC_PROJECT_KEY_PATTERN.test(projectKey)) throw new SeedWorkItemsUsageError('--project needs a key of 2 to 6 capital letters or digits, starting with a letter')
  const items = Number(opts.get('--items'))
  if (!Number.isInteger(items) || items < 1 || items > SEED_MAX_ITEMS) throw new SeedWorkItemsUsageError(`--items needs a whole number from 1 to ${SEED_MAX_ITEMS}`)
  const seedRaw = opts.get('--seed') ?? '1'
  const seed = Number(seedRaw)
  if (!/^\d{1,10}$/.test(seedRaw) || seed > 0xffffffff) throw new SeedWorkItemsUsageError('--seed needs a whole number from 0 to 4294967295')
  return { org, projectKey, items, seed }
}

export const runSeedWorkItemsScript = (argv: readonly string[], options: SeedRunOptions = {}): Promise<number> =>
  runSeedScript(
    {
      name: 'seed-work-items.ts',
      usage: SEED_WORK_ITEMS_USAGE,
      parse: parseSeedWorkItemsArgs,
      stays: 'items made before this stay',
      async run(db, { audit }, orgId, { projectKey, items, seed }) {
        const result = await seedLargeProject(db, { audit, now: Date.now }, { orgId, projectKey, items, seed })
        return { ...result, seconds: Math.round(result.seconds * 10) / 10 }
      },
    },
    argv,
    options,
  )

if (import.meta.main) process.exit(await runSeedWorkItemsScript(process.argv.slice(2)))
