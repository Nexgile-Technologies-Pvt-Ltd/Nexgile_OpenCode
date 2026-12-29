/** A made-up shop for the tests of "Take in a service". */
const ORDER = { $ref: '#/components/schemas/Order' }
const answers = (schema: unknown) => ({ 200: { description: 'OK', content: { 'application/json': { schema } } } })

export const shop = () => ({
  openapi: '3.1.0', info: { title: 'Shop', version: '1' }, servers: [{ url: 'https://shop.acme.test' }],
  paths: {
    '/orders': {
      get: { operationId: 'listOrders', summary: 'List orders', responses: answers({ type: 'array', items: ORDER }) },
      post: { operationId: 'createOrder', summary: 'Add an order', requestBody: { required: true, content: { 'application/json': { schema: ORDER } } }, responses: answers(ORDER) },
    } as Record<string, unknown>,
    '/orders/{orderId}': { get: { operationId: 'getOrder', summary: 'Read an order', parameters: [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string' } }], responses: answers(ORDER) } } as Record<string, unknown>,
  },
  components: { schemas: { Order: { type: 'object', required: ['orderId'], properties: { orderId: { type: 'string' }, note: { type: 'string' } } } } },
})
export const SHOP = JSON.stringify(shop())
/** The key is made up. */
export const COMMAND = 'curl https://shop.acme.test/orders/77 -H "X-Api-Key: made-up-key"' // gitleaks:allow: a test value, not a secret (OPS-05)

export const filesOf = (name: string, text: string) => new Map([[name, new TextEncoder().encode(text)]])
export const asFile = (name: string, text: string) => new File([text], name)
