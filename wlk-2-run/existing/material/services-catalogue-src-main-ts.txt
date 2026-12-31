/** Products, prices and stock. */
import { realClock } from '../../../packages/common/src/clock.ts'
import { connected, serve } from '../../../packages/common/src/service.ts'
import type { Product } from './product.ts'
import { catalogueRoutes } from './routes.ts'
import { answerStockQuestions } from './stock-question.ts'
import type { Stock } from './stock.ts'

const { queue, table } = connected()
const products = table<Product>('products')
const stock = table<Stock>('stock')

answerStockQuestions(queue, stock, products)
serve('catalogue', catalogueRoutes(products, stock, realClock))
