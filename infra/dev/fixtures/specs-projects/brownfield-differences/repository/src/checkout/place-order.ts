import { takePayment } from './pay.ts'

export interface Shop {
  reserveStock(items: readonly string[]): Promise<void>
  releaseStock(items: readonly string[]): Promise<void>
  askProvider(): Promise<boolean>
  sendConfirmation(email: string): Promise<void>
}

export async function placeOrder(shop: Shop, order: { items: string[]; email: string }): Promise<boolean> {
  await shop.reserveStock(order.items)
  if (!(await takePayment(() => shop.askProvider()))) {
    await shop.releaseStock(order.items)
    return false
  }
  await shop.sendConfirmation(order.email)
  return true
}
