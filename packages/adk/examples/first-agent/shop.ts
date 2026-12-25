/** A small made-up shop. It says where an order is, and makes a shop of its own for each test. Start it with: bun shop.ts */
interface Order {
  orderId: string
  status: 'packed' | 'sent' | 'delivered'
  city: string
}

const ADDRESS = 'http://127.0.0.1:4180'
/** The orders of each shop: "mine" is there from the start, the others belong to a test. */
const shops = new Map<string, Order[]>([['mine', [{ orderId: 'A-17', status: 'sent', city: 'Hamburg' }]]])

Bun.serve({
  hostname: '127.0.0.1',
  port: 4180,
  routes: {
    // the read "get-order" asks this
    '/shops/:shop/orders/:id': ({ params }) => {
      const order = shops.get(params.shop)?.find(({ orderId }) => orderId === params.id)
      return order ? Response.json(order) : Response.json({ error: 'There is no such order.' }, { status: 404 })
    },
    // "nexgile-agents test" asks for a shop with the orders of a test, looks into it before and after, and takes it away
    '/tests': {
      POST: async (request) => {
        const { start } = (await request.json()) as { start: { shop?: { orders: Order[] } } }
        const id = crypto.randomUUID()
        shops.set(id, start.shop?.orders ?? [])
        return Response.json({ id, url: `${ADDRESS}/shops/${id}`, urls: { shop: `${ADDRESS}/shops/${id}` } })
      },
    },
    '/shops/:shop/_dev/state': ({ params }) => Response.json({ shop: { orders: shops.get(params.shop) ?? [] } }),
    '/shops/:shop/_dev/settle': { POST: () => Response.json({}) },
    '/tests/:id': { DELETE: ({ params }) => Response.json({ gone: shops.delete(params.id) }) },
  },
})
console.log(`The shop is open: ${ADDRESS}/shops/mine/orders/A-17`)
