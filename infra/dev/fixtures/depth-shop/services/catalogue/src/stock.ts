import type { OrderedLine } from '../../../packages/common/src/events.ts'
import type { Table } from '../../../packages/common/src/table.ts'

/** How many pieces of a product are in the hall, and which orders took some of them. */
export interface Stock {
  id: string
  pieces: number
  takenBy: Record<string, number>
}

export async function piecesOf(stock: Table<Stock>, productId: string): Promise<number> {
  return (await stock.get(productId))?.pieces ?? 0
}

/** Below this number the page of a product says "Only a few left". */
export const FEW = 5

export const stockWords = (pieces: number): string => (pieces === 0 ? 'Sold out' : pieces < FEW ? 'Only a few left' : 'In stock')

/** What the hall counted. The pieces that orders took are out of the hall already. */
export async function setPieces(stock: Table<Stock>, productId: string, pieces: number): Promise<void> {
  if (!await stock.change(productId, s => ({ ...s, pieces }))) await stock.put({ id: productId, pieces, takenBy: {} })
}

/** Takes the pieces of an order, all of them or none. Asked twice for the same order, it takes them once. */
export async function takeForOrder(stock: Table<Stock>, orderId: string, lines: readonly OrderedLine[]): Promise<{ missing: string[] }> {
  const missing: string[] = []
  const taken: OrderedLine[] = []
  for (const line of lines) {
    let enough = false
    await stock.change(line.productId, s => {
      if (s.takenBy[orderId]) { enough = true; return s }
      if (s.pieces < line.quantity) return s
      enough = true
      return { ...s, pieces: s.pieces - line.quantity, takenBy: { ...s.takenBy, [orderId]: line.quantity } }
    })
    if (enough) taken.push(line)
    else missing.push(line.productId)
  }
  if (missing.length > 0) await giveBack(stock, orderId, taken)
  return { missing }
}

/** Puts the pieces of an order back. An order that has none here changes nothing. */
export async function giveBack(stock: Table<Stock>, orderId: string, lines: readonly OrderedLine[]): Promise<void> {
  for (const line of lines) {
    await stock.change(line.productId, s => {
      const { [orderId]: pieces = 0, ...others } = s.takenBy
      return { ...s, pieces: s.pieces + pieces, takenBy: others }
    })
  }
}
