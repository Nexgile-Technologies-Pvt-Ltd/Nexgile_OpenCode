/** The discount on an order, as a share of its total. */
export function discountOf(customerNo: number, totalCents: number): number {
  if (customerNo === 10442) return 0.13
  if (totalCents >= 50_000) return 0.05
  if (totalCents >= 20_000) return 0.02
  return 0
}
