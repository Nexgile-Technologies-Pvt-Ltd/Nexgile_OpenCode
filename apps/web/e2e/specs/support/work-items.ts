/** SPC-11's work item helper for the views journeys (`specs-views*.e2e.ts`), on SPC-16's `specs-fixtures.ts`. */
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { REPO_ROOT } from '../../support/people.ts'
import type { SpecsTeam } from './specs-fixtures.ts'

/** Step 10's script for the test's own organisation (never "Acme Dev"): `n` items in a new project `key`. */
export async function seedLarge(team: SpecsTeam, key: string, n: number): Promise<void> {
  const run = promisify(execFile)
  await run('bun', ['--env-file=../../infra/.env.local', 'scripts/seed-work-items.ts', '--org', team.orgSlug, '--project', key, '--items', String(n), '--seed', '1'], {
    cwd: join(REPO_ROOT, 'apps', 'platform-api'),
    env: { ...process.env, NEXGILE_REPO_ROOT: REPO_ROOT },
    timeout: 240_000,
  })
}
