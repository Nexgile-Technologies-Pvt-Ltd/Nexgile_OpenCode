/**
 * Made-up reasons for the rules of a project of the local stack (SOU-5): tickets, change requests and merged work as a comparison would leave
 * them, without an agent. Run it from apps/platform-api; against the local stack put `--env-file=../../infra/.env.local` before the script path.
 *
 *   bun scripts/seed-rule-reasons.ts --org <orgId or slug> --project <KEY> --file <reasons.json>
 *
 * The project is there already with its rules, and with the tickets, files of Knowledge and repositories that the wishes name. The file holds
 * `SeedRuleReasons` (`src/specs/rule-reasons/seed-form.ts`). A second run writes the numbers of the same pairs again. It refuses to run unless
 * NEXGILE_ENV is `development` or `test`. Prints one JSON line on stdout. Exit code 0 when done, 1 when refused or failed, 2 for usage.
 */
import { readFileSync } from 'node:fs'
import { SPEC_PROJECT_KEY_PATTERN } from '@nexgile/platform-client'
import { ApiError } from '../src/http/errors.ts'
import type { SeedRuleReasons } from '../src/specs/rule-reasons/seed-form.ts'
import { seedRuleReasons } from '../src/specs/rule-reasons/seed.ts'
import { flagsOf, runSeedScript, SeedUsageError, type SeedRunOptions } from './seed-script.ts'

export const SEED_RULE_REASONS_USAGE = `Usage (from apps/platform-api):
  bun scripts/seed-rule-reasons.ts --org <orgId or slug> --project <KEY> --file <reasons.json>`

export function parseSeedRuleReasonsArgs(argv: readonly string[]): { org: string; projectKey: string; file: string } {
  const opts = flagsOf(argv, ['--org', '--project', '--file'])
  const org = opts.get('--org')
  if (!org || !/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(org)) throw new SeedUsageError('--org needs the organisation id or slug')
  const projectKey = opts.get('--project')
  if (!projectKey || !SPEC_PROJECT_KEY_PATTERN.test(projectKey)) throw new SeedUsageError('--project needs a key of 2 to 6 capital letters or digits, starting with a letter')
  const file = opts.get('--file')
  if (!file) throw new SeedUsageError('--file needs a file with the reasons')
  return { org, projectKey, file }
}

export const runSeedRuleReasonsScript = (argv: readonly string[], options: SeedRunOptions = {}): Promise<number> =>
  runSeedScript(
    {
      name: 'seed-rule-reasons.ts',
      usage: SEED_RULE_REASONS_USAGE,
      parse: parseSeedRuleReasonsArgs,
      stays: 'nothing of it stays',
      async run(db, _tools, orgId, { projectKey, file }) {
        const given = JSON.parse(readFileSync(file, 'utf8')) as SeedRuleReasons
        return db.withOrg(orgId, async (tx) => {
          const [project] = await tx.named('specs.rule_reasons.seed_project')<{ id: string; ownerId: string }>`
            select p.id, (select m.user_id from memberships m where m.org_id = p.org_id and m.role = 'owner' order by m.created_at, m.user_id limit 1) as "ownerId"
            from spec_projects p where p.org_id = ${tx.orgId} and p.key = ${projectKey} and p.archived_at is null`
          if (!project) throw new ApiError('not_found', `The organisation has no project ${projectKey}.`)
          return { projectId: project.id, ...(await seedRuleReasons(tx, { ...given, projectId: project.id, startedBy: project.ownerId, at: new Date() })) }
        })
      },
    },
    argv,
    options,
  )

if (import.meta.main) process.exit(await runSeedRuleReasonsScript(process.argv.slice(2)))
