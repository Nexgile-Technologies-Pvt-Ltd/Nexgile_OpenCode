/**
 * Rewrites the generated blocks of the artifacts guide
 * (`packages/agent-resources/resources/docs/artifacts.md`) from the code they come from:
 * the design look (`@nexgile/shared/artifacts/design-guide`) and the kit list
 * (`@nexgile/shared/artifacts/kit-catalog`). Run it after changing either; the
 * unit test `packages/shared/src/artifacts/__tests__/guides.test.ts` fails until
 * the file matches.
 *
 *   bun run scripts/sync-artifacts-guide.ts          rewrite the file
 *   bun run scripts/sync-artifacts-guide.ts --check  exit 1 when it is behind
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'
import { withGeneratedGuideBlocks } from '../packages/shared/src/artifacts/guides.ts'

const file = join(AGENT_RESOURCES_ROOT, 'resources', 'docs', 'artifacts.md')
const current = readFileSync(file, 'utf-8')
const next = withGeneratedGuideBlocks(current)

if (process.argv.includes('--check')) {
  if (next !== current) {
    console.error('artifacts.md is behind its sources: run bun run scripts/sync-artifacts-guide.ts')
    process.exit(1)
  }
  console.log('artifacts.md is up to date')
} else if (next === current) {
  console.log('artifacts.md is up to date')
} else {
  writeFileSync(file, next)
  console.log('artifacts.md rewritten')
}
