/** IMP-9: the client's lists and the migration's are those of `@nexgile/shared/platform-inventory`, which the client cannot import. */
import { expect, test } from 'bun:test'
import { PLATFORM_CLASSES, PLATFORM_LIMITS, PLATFORM_RISKS, PLATFORM_WAYS, PLATFORMS, SALESFORCE_WAY_NAMES, SAP_WAY_NAMES, UPGRADE_VERDICTS } from '@nexgile/platform-client'
import { SALESFORCE_WAYS, SAP_WAYS, waysOf, type InventoryPlatform } from '@nexgile/shared/platform-inventory'

const MIGRATION = await Bun.file(new URL('../../../../../../packages/db/migrations/0324_vendor_upgrades.sql', import.meta.url)).text()

test('the ways, classes and risks of the client are those of shared', () => {
  expect(PLATFORMS satisfies readonly InventoryPlatform[]).toEqual(['salesforce', 'sap'])
  expect([...SALESFORCE_WAY_NAMES]).toEqual(waysOf('salesforce') as never)
  expect([...SAP_WAY_NAMES]).toEqual(waysOf('sap') as never)
  const all = [...Object.values(SALESFORCE_WAYS), ...Object.values(SAP_WAYS)]
  expect([...new Set(all.map((w) => w.class))].sort()).toEqual([...PLATFORM_CLASSES].sort())
  expect([...new Set(all.map((w) => w.risk))].sort()).toEqual([...PLATFORM_RISKS].sort())
})

test('the migration takes each of them', () => {
  for (const list of [PLATFORMS, PLATFORM_WAYS, PLATFORM_CLASSES, PLATFORM_RISKS, UPGRADE_VERDICTS]) for (const name of list) expect([name, MIGRATION.includes(`'${name}'`)]).toEqual([name, true])
  expect(MIGRATION).toContain(`char_length(reason) between 1 and ${PLATFORM_LIMITS.reasonChars}`)
})
