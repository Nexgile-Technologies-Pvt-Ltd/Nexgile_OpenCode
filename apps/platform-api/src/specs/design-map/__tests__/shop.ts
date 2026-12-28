/** What the database would answer for the made-up shop (`shop-documents.ts`): the unit tests build the map from it. */
import { decisionFieldsOf } from '@nexgile/spec-model/project-docs'
import { registryBlocksOfMarkdown } from '../../design-docs/registry.ts'
import { linksOfMarkdown } from '../../design-docs/links.ts'
import type { MapBlock, MapDocument, MapInput, MapLink, MapPoint } from '../build.ts'
import { designFactsOf } from '../facts.ts'
import { SHOP, type ShopDocument } from './shop-documents.ts'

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
