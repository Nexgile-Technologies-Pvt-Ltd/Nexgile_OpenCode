/**
 * A made-up product with up to 1,000 features and 1,000 designs (BIG-1), to look at the pages of a large project. Run it from
 * apps/platform-api; against the local stack put `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/seed-large-product.ts --org <orgId or slug> --project <KEY> --features <n> [--designs <n>] [--specs <n>] [--shape shop|flat|chains|same_words] [--name <text>]
 *
 * Makes the project, owned by the organisation's first owner and seen by the whole organisation, and fills it as
 * src/specs/seed-large-product.ts says; as many designs as features, and a spec for every ten, when nothing else is said. The key
 * must be free. 1,000 features take under a minute. It refuses to run unless NEXGILE_ENV is `development` or `test`. Prints one
 * JSON line on stdout. Exit code 0 when done, 1 when refused or failed, 2 for usage.
 */
import { SPEC_PROJECT_KEY_PATTERN } from '@nexgile/platform-client'
import { LARGE_SHAPES, SEED_FEATURES_MAX, seedLargeProduct, type LargeShape } from '../src/specs/seed-large-product.ts'
import { createProject, putMember } from '../src/specs/store.ts'
import { flagsOf, runSeedScript, SeedUsageError, type SeedRunOptions } from './seed-script.ts'

export const SEED_LARGE_PRODUCT_USAGE = `Usage (from apps/platform-api):
  bun scripts/seed-large-product.ts --org <orgId or slug> --project <KEY> --features <n> [--designs <n>] [--specs <n>] [--shape ${LARGE_SHAPES.join('|')}] [--name <text>]`

const MAX_SPECS = 500

export interface SeedLargeProductArgs {
  org: string
  projectKey: string
  features: number
  designs: number
  specs: number
  shape: LargeShape
  name: string
}

export function parseSeedLargeProductArgs(argv: readonly string[]): SeedLargeProductArgs {
  const opts = flagsOf(argv, ['--org', '--project', '--features', '--designs', '--specs', '--shape', '--name'])
  const number = (flag: string, min: number, max: number, fallback?: number): number => {
    const n = Number(opts.get(flag) ?? fallback)
    if (!Number.isInteger(n) || n < min || n > max) throw new SeedUsageError(`${flag} needs a whole number from ${min} to ${max}`)
    return n
  }
  const org = opts.get('--org')
  if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(org)) throw new SeedUsageError('--org needs the organisation id or slug')
  const projectKey = opts.get('--project')
  if (!projectKey || !SPEC_PROJECT_KEY_PATTERN.test(projectKey)) throw new SeedUsageError('--project needs a key of 2 to 6 capital letters or digits, starting with a letter')
  const features = number('--features', 1, SEED_FEATURES_MAX)
  const shape = LARGE_SHAPES.find((s) => s === (opts.get('--shape') ?? 'shop'))
  if (!shape) throw new SeedUsageError(`--shape needs one of ${LARGE_SHAPES.join(', ')}`)
  const name = (opts.get('--name') ?? `Large product, ${features} features`).trim()
  if (name === '' || name.length > 120) throw new SeedUsageError('--name needs 1 to 120 characters')
  return { org, projectKey, features, designs: number('--designs', 0, SEED_FEATURES_MAX, features), specs: number('--specs', 0, MAX_SPECS, Math.floor(features / 10)), shape, name }
}

export const runSeedLargeProductScript = (argv: readonly string[], options: SeedRunOptions = {}): Promise<number> =>
  runSeedScript(
    {
      name: 'seed-large-product.ts',
      usage: SEED_LARGE_PRODUCT_USAGE,
      parse: parseSeedLargeProductArgs,
      stays: 'what was made before this stays',
      async run(db, { audit, config }, orgId, { projectKey, features, designs, specs, shape, name }) {
        const { project, ownerId, otherId } = await db.withOrg(orgId, async (tx) => {
          const people = await tx.named('specs.seed_product.people')<{ userId: string; role: string }>`
            select user_id as "userId", role from memberships where org_id = ${tx.orgId} order by role = 'owner' desc, role = 'editor' desc, created_at, user_id limit 2`
          const [owner, other] = people
          if (!owner) throw new SeedUsageError('the organisation has nobody in it')
          const ctx = { audit, limits: config.specs, now: Date.now }
          const actor = { userId: owner.userId, source: 'person' as const }
          const made = await createProject(tx, ctx, actor, { name, key: projectKey, description: 'Made-up data', visibility: 'organisation' })
          if (other) await putMember(tx, ctx, actor, made.id, other.userId, 'editor')
          return { project: made, ownerId: owner.userId, otherId: other?.userId }
        })
        const { requirements, criteria, seconds } = await seedLargeProduct(db, { orgId, projectId: project.id, ownerId, ...(otherId ? { otherId } : {}), features, designs, specs, shape, numbered: true })
        return { projectId: project.id, projectKey, features, designs, specs, requirements, criteria, seconds: Math.round(seconds * 10) / 10 }
      },
    },
    argv,
    options,
  )

if (import.meta.main) process.exit(await runSeedLargeProductScript(process.argv.slice(2)))
