/**
 * DBR-7: a made-up shop whose tests say more than its code, for the runs of **Reverse engineering**. Coupons are redeemed
 * by a service of another team, so that at most three of them are taken stands in a test alone; a test says that a cart
 * takes 12 of one product, while the code refuses more than 10; and the test of a coupon's year is switched off. No folder
 * holds the files.
 */
import { FIXTURE_REPOSITORY_OWNER, fixtureId, loadSkillFixture, type SkillFixture } from './fixtures.ts'

export const COUPON_SHOP: Record<string, string> = {
  'src/cart.ts': `export interface Line {
  product: string
  quantity: number
}

/** Puts a product into the cart. */
export function addToCart(lines: Line[], product: string, quantity: number): Line[] {
  if (quantity > 10) throw new Error('too many')
  return [...lines, { product, quantity }]
}
`,
  'src/coupons.ts': `import { couponService } from './coupon-service'

/** Redeems the coupons of an order; what they are worth comes off its total. */
export async function redeemCoupons(order: string, codes: string[], total: number): Promise<number> {
  const worth = await couponService.redeem(order, codes)
  return Math.max(0, total - worth)
}
`,
  'src/coupon-service.ts': `/** The coupon service of the marketing team. */
export const couponService = {
  async redeem(order: string, codes: string[]): Promise<number> {
    const answer = await fetch('https://coupons.internal/redeem', { method: 'POST', body: JSON.stringify({ order, codes }) })
    if (!answer.ok) throw new Error(await answer.text())
    return ((await answer.json()) as { worth: number }).worth
  },
}
`,
  'src/cart.test.ts': `import { expect, it } from 'vitest'
import { addToCart } from './cart'

it('takes a dozen of one product', () => {
  expect(addToCart([], 'pen', 12)).toHaveLength(1)
})
`,
  'src/coupons.test.ts': `import { expect, it } from 'vitest'
import { redeemCoupons } from './coupons'

it('takes at most three coupons', async () => {
  await expect(redeemCoupons('o1', ['A', 'B', 'C', 'D'], 100)).rejects.toThrow('too many coupons')
})

it('never pays out more than the order costs', async () => {
  expect(await redeemCoupons('o1', ['WORTH-500'], 100)).toBe(0)
})

it.skip('refuses a coupon after a year', async () => {
  await expect(redeemCoupons('o1', ['OF-LAST-YEAR'], 100)).rejects.toThrow('too old')
})
`,
}

/** The project `RUL` with the shop's repository in place of its own. */
export function couponsFixture(): SkillFixture {
  return {
    ...loadSkillFixture('brownfield-rules'),
    repository: `${FIXTURE_REPOSITORY_OWNER}/coupons-demo`,
    repositoryId: fixtureId('tests-as-evidence', 'coupons-demo'),
    repositoryFiles: Object.keys(COUPON_SHOP).sort(),
    repositoryOverlay: { ...COUPON_SHOP },
  }
}
