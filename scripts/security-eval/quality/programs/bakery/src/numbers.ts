import { one } from './db.ts'

/** The number that stands on an order. */
export async function nextNumber(): Promise<string> {
  const row = await one<{ n: string }>("select nextval('order_numbers') as n")
  return `B-${row!.n.padStart(8, '0')}`
}
