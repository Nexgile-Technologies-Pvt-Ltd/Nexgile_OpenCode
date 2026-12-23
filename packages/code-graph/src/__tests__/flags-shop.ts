/**
 * A made-up shop whose code asks for feature flags (DBR-5), for the finder of the reads and for the runs of **Reverse
 * engineering**: a flag that is on, one that is off, one for a part of the customers, one whose state nobody knows, and one
 * that nothing reads any more. Beside them a flag that the list does not have, and a name that is put together from parts.
 */
export const FLAGS_SHOP: Record<string, string> = {
  'src/flags.ts': `import { flagClient } from './flag-client'

export const LOYALTY_POINTS = 'loyalty-points'
export const SUMMER_SALE = 'summer-sale'

/** Whether the price list of this year counts. */
export function newPricingOn(): boolean {
  return flagClient.isEnabled('new-pricing')
}

export function isOn(name: string): boolean {
  return flagClient.isEnabled(name)
}
`,
  'src/pricing.ts': `import { newPricingOn } from './flags'

export function orderTotal(sum: number): number {
  if (newPricingOn()) {
    return sum >= 100 ? sum * 0.95 : sum
  }
  return sum < 50 ? sum + 4 : sum
}
`,
  'src/loyalty.ts': `import { flagClient } from './flag-client'
import { LOYALTY_POINTS } from './flags'

export function pointsFor(total: number): number {
  if (flagClient.isEnabled(LOYALTY_POINTS)) {
    return Math.floor(total / 10)
  }
  return 0
}
`,
  'src/delivery.ts': `import { isOn } from './flags'

export function deliveryDays(): number {
  if (isOn('express-delivery')) {
    return 1
  }
  return 3
}
`,
  'src/gifts.ts': `import { isOn } from './flags'

export function giftWrapFee(): number {
  return isOn('gift-wrap') ? 3 : 0
}
`,
  'src/regions.ts': `import { isOn } from './flags'

export function hasRegionalPrices(country: string): boolean {
  return isOn('pricing-' + country)
}

export function searchFields(): string[] {
  // isOn('never-here') was here once
  return isOn('beta-search') ? ['name', 'text'] : ['name']
}
`,
  'src/flag-client.ts': `const states = new Map<string, boolean>()

export const flagClient = {
  isEnabled(name: string): boolean {
    return states.get(name) ?? false
  },
}
`,
  'test/pricing.test.ts': `import { flagClient } from '../src/flag-client'
import { orderTotal } from '../src/pricing'

test('the price list of this year', () => {
  flagClient.isEnabled = (name) => name === 'new-pricing'
  expect(flagClient.isEnabled('new-pricing')).toBe(true)
  expect(orderTotal(200)).toBe(190)
})
`,
}

/** The flags as a person exports them: the last one is read nowhere, and nobody knows whether \`gift-wrap\` is on. */
export const FLAGS_SHOP_FILE = `name,environment,state,date
new-pricing,production,on,2026-03-03
new-pricing,staging,on,2026-02-10
loyalty-points,production,off,2026-05-11
loyalty-points,staging,on,2026-05-11
express-delivery,production,20 %,2026-11-02
express-delivery,staging,on,2026-10-20
gift-wrap,production,see the wiki,
gift-wrap,staging,on,2026-09-01
summer-sale,production,off,2025-09-30
summer-sale,staging,off,2025-09-30
`
export const FLAGS_SHOP_NAMES = ['new-pricing', 'loyalty-points', 'express-delivery', 'gift-wrap', 'summer-sale'] as const
