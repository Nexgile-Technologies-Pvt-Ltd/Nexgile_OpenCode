/**
 * Three made-up services of one shop, each a repository of its own (IMP-4): `shop/orders` offers the API, `shop/web` calls
 * it by an address that is written in the code, and `shop/invoicing` by one that its settings complete.
 */
import type { ApiDescription } from '../index.ts'

export const SERVICES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'shop/orders': {
    'src/server.ts': `import express from 'express'
import { cancel, find, list } from './store'

const app = express()
app.get('/orders', (req, res) => res.json(list(req.query.state)))
app.get('/orders/:id', (req, res) => res.json(find(req.params.id)))
app.delete('/orders/:id', (req, res) => { cancel(req.params.id); res.status(204).end() })
app.listen(8080)
`,
    'src/store.ts': `export interface Order { id: string; state: string; total: number; note?: string }
const orders = new Map<string, Order>()
export const find = (id: string) => orders.get(id)
export const list = (state: string) => [...orders.values()].filter(o => o.state === state)
export const cancel = (id: string) => orders.delete(id)
`,
    'README.md': '# Orders\n\n`curl https://api.shop.test/v2/orders/42` answers an order.\n',
  },
  'shop/web': {
    'package.json': '{ "name": "web", "homepage": "https://shop.test/orders" }\n',
    'src/api/orders.ts': `export async function loadOrder(id: string) {
  const res = await fetch(\`https://api.shop.test/v2/orders/\${id}\`)
  if (!res.ok) throw new Error(\`/orders/\${id} answered \${res.status}\`)
  return res.json()
}
`,
    'src/pages/OrderPage.tsx': `import { loadOrder } from '../api/orders'

export function OrderPage({ id }: { id: string }) {
  const order = useLoaded(() => loadOrder(id))
  return <main><h1>{order.id}</h1><p>{order.state}</p><a href={\`/orders/\${id}/print\`}>Print</a></main>
}
`,
    'src/pages/OrderPage.test.tsx': `test('shows the order', async () => {
  server.use(http.get('https://api.shop.test/v2/orders/42', () => HttpResponse.json({ id: '42', state: 'open' })))
})
`,
  },
  'shop/invoicing': {
    'src/main/resources/application.yml': `server:
  port: 8081
services:
  orders:
    url: http://orders:8080
  billing:
    url: http://billing:8080
`,
    'src/main/java/shop/invoicing/OrdersGateway.java': `package shop.invoicing;

@Component
class OrdersGateway {
  private final RestTemplate rest;

  @Value("\${services.orders.url}")
  private String ordersUrl;

  OrdersGateway(RestTemplate rest) {
    this.rest = rest;
  }

  OrderDto load(String id) {
    return rest.getForObject(ordersUrl + "/orders/{id}", OrderDto.class, id);
  }
}
`,
    'src/main/java/shop/invoicing/OrderDto.java': `package shop.invoicing;

record OrderDto(String id, BigDecimal total) {}
`,
    'src/main/java/shop/invoicing/InvoiceService.java': `package shop.invoicing;

class InvoiceService {
  private final OrdersGateway orders;

  Invoice invoiceFor(String orderId) {
    OrderDto order = orders.load(orderId);
    return new Invoice(order.id(), order.total().setScale(2, RoundingMode.HALF_UP));
  }
}
`,
    'src/main/java/shop/invoicing/InvoiceController.java': `package shop.invoicing;

@RestController
class InvoiceController {
  @GetMapping("/orders/{id}/invoice")
  Invoice invoice(@PathVariable String id) {
    return service.invoiceFor(id);
  }
}
`,
  },
}

export const ORDERS_API: ApiDescription = {
  names: ['Orders', 'orders.openapi'],
  servers: ['https://api.shop.test/v2'],
  routes: [
    { method: 'get', path: '/orders', operationId: 'listOrders' },
    { method: 'get', path: '/orders/{orderId}', operationId: 'getOrder' },
    { method: 'delete', path: '/orders/{orderId}', operationId: 'cancelOrder' },
  ],
}
export const ORDER_FIELDS = ['id', 'state', 'total', 'note', 'orderId']
