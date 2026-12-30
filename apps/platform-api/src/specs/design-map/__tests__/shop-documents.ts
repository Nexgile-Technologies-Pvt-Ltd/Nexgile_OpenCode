/**
 * The made-up shop of the plan's picture (the map of the system in #1848), as a project writes it down: an overview with who uses it,
 * its store and the card provider, a document for each part, and the pieces of the checkout. Only the texts: the browser tests of the
 * web app store them too.
 */
import type { DesignScopeName } from '@nexgile/platform-client'

export interface ShopDocument {
  title: string
  name: string
  scope: DesignScopeName
  text: string
}

const block = (...lines: string[]) => ['```component', ...lines, '```'].join('\n')

export const SHOP: readonly ShopDocument[] = [
  {
    title: 'Whole system',
    name: 'whole-system',
    scope: 'overview',
    text: [
      'A shop that remembers the basket of its customers.',
      '## Who uses it',
      block('name: Customer', 'kind: person', 'responsibility: Phone or laptop', 'depends_on: [WebShop]'),
      '## Data stores',
      block('name: BasketsAndOrders', 'title: Baskets and orders', 'kind: store', 'responsibility: PostgreSQL'),
      '## Outside systems',
      ['```integration', 'name: CardProvider', 'purpose: Outside our company', '```'].join('\n'),
    ].join('\n\n'),
  },
  { title: 'Web shop', name: 'web-shop', scope: 'service', text: ['Pages of the shop.', block('name: WebShop', 'kind: application', 'depends_on: [Checkout service]'), '## Where it is', '[Pages](apps/web/src/pages/)'].join('\n\n') },
  {
    title: 'Checkout service',
    name: 'checkout-service',
    scope: 'service',
    text: [
      'Basket, prices and orders.',
      '## Where it is',
      '[Its code](services/checkout/)',
      block('name: BasketMerge', 'title: Basket merge', 'responsibility: Joins two baskets at sign-in'),
      block('name: PriceCheck', 'title: Price check', "responsibility: Compares with today's price"),
      block('name: Orders', 'responsibility: Makes the order once', 'depends_on:', '  - BasketsAndOrders', '  - CardProvider'),
      '## Depends on',
      '- [Payment gateway](design-payment-gateway.md): takes the money',
    ].join('\n\n'),
  },
  { title: 'Clearing job', name: 'clearing-job', scope: 'module', text: ['Removes old baskets every night.', block('name: ClearingJob', 'kind: job', 'part_of: Checkout service', 'depends_on: [BasketsAndOrders]'), '[Its code](services/checkout/src/clearing.ts)'].join('\n\n') },
  { title: 'Payment gateway', name: 'payment-gateway', scope: 'service', text: ['Takes the money.', '[Its code](services/payments/)', '## Depends on', '- [#CardProvider](https://app.example.test/o/acme-dev/specs/SHOP/design/components/CardProvider)'].join('\n\n') },
  { title: 'One basket per customer', name: 'one-basket', scope: 'decision', text: '## Status\n\nAccepted\n\n## Date\n\n2026-11-02\n\n## Decision\n\nThe [checkout](design-checkout-service.md) keeps one basket.' },
]
