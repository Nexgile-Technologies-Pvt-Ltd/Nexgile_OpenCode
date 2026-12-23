/**
 * DBR-2: a made-up shop whose limits stand in tables (`packages/code-graph/src/__tests__/shop-system.ts`: 30 tables, two of
 * them settings), for the runs of **Reverse engineering**. Somebody imported `T_LIMITS`, whose limit for new customers is
 * another one than the script of the repository fills in; nobody imported `T_SHIPPING_RATES`. No folder holds the files.
 */
import { SHOP_SYSTEM } from '../../../../packages/code-graph/src/__tests__/shop-system.ts'
import { FIXTURE_REPOSITORY_OWNER, fixtureId, loadSkillFixture, type SkillFixture } from './fixtures.ts'
import type { SkillConfigTable } from './harness.ts'

/** The project `RUL` with the shop's repository in place of its own. */
export function limitsFixture(): SkillFixture {
  return {
    ...loadSkillFixture('brownfield-rules'),
    repository: `${FIXTURE_REPOSITORY_OWNER}/limits-demo`,
    repositoryId: fixtureId('config-tables', 'limits-demo'),
    repositoryFiles: Object.keys(SHOP_SYSTEM).sort(),
    repositoryOverlay: { ...SHOP_SYSTEM },
  }
}

export const LIMITS_TABLE: SkillConfigTable = {
  name: 'T_LIMITS',
  system: 'ERP production',
  takenOn: '2026-12-03',
  key: ['CUSTOMER_TYPE', 'COUNTRY'],
  columns: ['CUSTOMER_TYPE', 'COUNTRY', 'MAX_AMOUNT', 'VALID_FROM'],
  rows: [
    ['NEW', 'DE', '7500', '2026-01-01'],
    ['NEW', 'FR', '2500', '2026-01-01'],
    ['REGULAR', 'DE', '20000', '2024-07-01'],
  ],
}
