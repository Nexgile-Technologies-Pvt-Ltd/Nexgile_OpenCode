import type { Queue } from '../../../packages/common/src/queue.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import type { Product } from './product.ts'
import { giveBack, setPieces, piecesOf, takeForOrder, type Stock } from './stock.ts'

/** Answers the orders service: are all pieces of this order there? */
export function answerStockQuestions(queue: Queue, stock: Table<Stock>, products: Table<Product>): void {
  queue.listen('order.to-check', 'stock', async ({ orderId, lines }) => {
    const { missing } = await takeForOrder(stock, orderId, lines)
    await queue.send('stock.answered', { orderId, missing })
  })
  queue.listen('stock.to-release', 'stock', ({ orderId, lines }) => giveBack(stock, orderId, lines))
  // A plant that was on its way twice is not sold again, and nothing that is damaged; everything else goes back on the shelf
  queue.listen('return.arrived', 'stock', async ({ lines, isDamaged }) => {
    if (isDamaged) return
    for (const line of lines) {
      const product = await products.get(line.productId)
      if (product && product.category !== 'plants') await setPieces(stock, line.productId, await piecesOf(stock, line.productId) + line.quantity)
    }
  })
}
