/**
 * DBR-5: a made-up shop whose code asks for feature flags (`packages/code-graph/src/__tests__/flags-shop.ts`), for the runs
 * of **Reverse engineering**. Somebody imported the list of its flags. No folder holds the files.
 */
import { FLAGS_SHOP, FLAGS_SHOP_FILE } from '../../../../packages/code-graph/src/__tests__/flags-shop.ts'
import { readFlagFile } from '../../src/specs/config-tables/flags-file.ts'
import { FIXTURE_REPOSITORY_OWNER, fixtureId, loadSkillFixture, type SkillFixture } from './fixtures.ts'
import { SKILL_CHAT_NOW, type SkillConfigTable } from './harness.ts'

/** The project `RUL` with the shop's repository in place of its own. */
export function flagsFixture(): SkillFixture {
  return {
    ...loadSkillFixture('brownfield-rules'),
    repository: `${FIXTURE_REPOSITORY_OWNER}/flags-demo`,
    repositoryId: fixtureId('feature-flags', 'flags-demo'),
    repositoryFiles: Object.keys(FLAGS_SHOP).sort(),
    repositoryOverlay: { ...FLAGS_SHOP },
  }
}

const { table } = readFlagFile(new TextEncoder().encode(FLAGS_SHOP_FILE), { now: new Date(SKILL_CHAT_NOW) })
export const FLAGS_TABLE: SkillConfigTable = {
  name: 'Flags of the shop',
  live: ['production'],
  takenOn: '2026-12-03',
  key: ['flag', 'environment'],
  columns: table.columns,
  rows: table.rows.map((row) => row.cells),
}
