import { euros, type Cents } from '../../../packages/common/src/money.ts'

export const FREE_FROM = euros(50)
export const PARCEL = euros(4.9)
/** Raised beds come on a truck. This is paid also when the parcel is free. */
export const BULKY = euros(19)

/** `goods` is what the customer pays for the goods, after a voucher. */
export function deliveryPrice(goods: Cents, hasBulky: boolean, freeFrom: Cents = FREE_FROM): Cents {
  return (goods >= freeFrom ? 0 : PARCEL) + (hasBulky ? BULKY : 0)
}
