/**
 * The made-up shop of the plan's picture (docs/ui/t-map.webp of #1848), as a project writes it down: an overview with who uses it,
 * its store and the card provider, a document for each part, and the pieces of the checkout. The unit tests build the map from
 * these texts; the integration test stores them.
 */
import type { DesignScopeName } from '@nexgile/platform-client'
import { decisionFieldsOf } from '@nexgile/spec-model/project-docs'
import { registryBlocksOfMarkdown } from '../../design-docs/registry.ts'
import { linksOfMarkdown } from '../../design-docs/links.ts'
import type { MapBlock, MapDocument, MapInput, MapLink, MapPoint } from '../build.ts'
import { designFactsOf } from '../facts.ts'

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

const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`
export const documentId = (name: string) => id(1 + SHOP.findIndex((d) => d.name === name))

/** What the database would answer for these documents: their blocks as the registry stores them, and their links. */
export function inputOf(docs: readonly ShopDocument[], more: { code?: Record<string, 'ok' | 'missing' | 'unchecked'>; points?: MapPoint[]; repository?: string | null } = {}): MapInput {
  const ids = new Map(docs.map((d, i) => [d.name, id(i + 1)]))
  const documents: MapDocument[] = []
  const blocks: MapBlock[] = []
  const links: MapLink[] = []
  for (const [i, d] of docs.entries()) {
    const markdown = `---\ninclusion: manual\nkind: system-design\nscope: ${d.scope}\n---\n\n# ${d.title}\n\n${d.text}\n`
    const documentId = ids.get(d.name)!
    documents.push({ id: documentId, title: d.title, scope: d.scope, name: d.name, spec: null, feature: null, createdAt: new Date(Date.UTC(2026, 10, 1, 0, i)), facts: designFactsOf(markdown), ...decisionFieldsOf(markdown), repository: more.repository ?? null })
    for (const b of registryBlocksOfMarkdown(markdown)) if (b.details.kind !== 'model') blocks.push({ documentId, name: b.name, position: b.position, details: b.details })
    for (const l of linksOfMarkdown(markdown, 'system_design')) {
      const target = /^design-(.+)\.md$/.exec(l.href)?.[1]
      const component = /\/design\/components\/(.+)$/.exec(l.href)?.[1] ?? null
      const isCode = !target && component === null
      links.push({
        documentId,
        href: l.href,
        targetDocumentId: target ? (ids.get(target) ?? null) : null,
        component,
        code: isCode ? { repository: more.repository ?? null, path: l.href.replace(/\/$/, ''), status: more.code?.[l.href] ?? 'ok', checkedAt: new Date(Date.UTC(2026, 11, 1)) } : null,
      })
    }
  }
  return { documents, blocks, links, points: more.points ?? [] }
}
