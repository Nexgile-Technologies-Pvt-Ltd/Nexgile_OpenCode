/**
 * Where the texts that **Copy project** copies lead to. A link that somebody pasted, and a mention of a component (DOC-3), holds the whole
 * address of a page, with the old project's key in it. In the copy such a link leads to the copy's own page when that page was copied too: a
 * team that starts its next project from this one must not read, and then change, the one before. What stays behind (a spec, a work item, a
 * comment, a file) keeps its address: it is still there, and nowhere else. Links by a file's path are right as they are.
 */
import type { OrgTx } from '@nexgile/db'
import type { ProjectCopyPart } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { rewriteLinks } from './design-docs/moved-links.ts'
import { namesArray } from './former-names.ts'

/** The pages of the app that list documents of a project, each with a page below it for each of them (`apps/web/src/specs/paths.ts`). */
type Area = 'product' | 'design' | 'features' | 'skills'

const AREA_OF_KIND: Readonly<Record<string, Area>> = { product: 'product', steering: 'product', system_design: 'design', feature: 'features', skill: 'skills' }
const AREA_OF_PART: Partial<Record<ProjectCopyPart, Area>> = { product: 'product', steering: 'product', design: 'design', features: 'features', skills: 'skills' }

/** What of the old project the new one has too. */
export interface PagesInCopy {
  /** The slugs the organisation has or had. */
  slugs: ReadonlySet<string>
  /** The old project's key, and those it had before. */
  from: ReadonlySet<string>
  to: string
  /** The areas that are copied, each with its documents: by their name, and by those they had before, the name they have. */
  names: ReadonlyMap<Area, ReadonlyMap<string, string>>
}

export async function pagesInCopy(
  tx: OrgTx,
  source: { key: string; formerKeys: readonly string[] },
  to: string,
  parts: readonly ProjectCopyPart[],
  documents: ReadonlyArray<{ kind: string; name: string; formerNames: readonly string[] }>,
): Promise<PagesInCopy> {
  const slugs = await tx.named('specs.project_copy.slugs')<{ slug: string }>`
    select slug from org_slugs where org_id = ${tx.orgId} union select slug from organizations where id = ${tx.orgId}`
  // a key of before that another project has now leads to that one
  const taken = await tx.named('specs.project_copy.keys_taken')<{ key: string }>`
    select key from spec_projects where org_id = ${tx.orgId} and archived_at is null and key = any(${namesArray(source.formerKeys)}::text[])`
  const names = new Map<Area, Map<string, string>>()
  for (const part of parts) {
    const area = AREA_OF_PART[part]
    if (area) names.set(area, new Map())
  }
  for (const doc of documents) for (const name of doc.formerNames) names.get(AREA_OF_KIND[doc.kind]!)?.set(name, doc.name)
  // what is called so now comes first, as an address does (`former-names.ts`)
  for (const doc of documents) names.get(AREA_OF_KIND[doc.kind]!)?.set(doc.name, doc.name)
  return { slugs: new Set(slugs.map((s) => s.slug)), from: new Set([source.key, ...source.formerKeys.filter((key) => !taken.some((t) => t.key === key))]), to, names }
}

/** A page of a project, by its whole address or from the root of the app (`/o/acme/specs/NEX/design/billing`), which opens the same. */
const PAGE = /^((?:https?:\/\/[^/?#\s]+)?\/o\/)([^/?#]+)(\/specs\/)([^/?#]+)\/(product|design|features|skills)((?:\/[^/?#]+)*)\/?(\?[^#]*)?(#.*)?$/i

const decoded = (part: string): string => {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/** The address of the copy's own page, for an address of the old project; null when that page is not in the copy, or it is no such address. Pure. */
export function addressInCopy(href: string, pages: PagesInCopy): string | null {
  const m = PAGE.exec(href)
  if (!m) return null
  const [, start, slug, specs, key, area, below = '', query = '', hash = ''] = m as unknown as [string, string, string, string, string, string, string?, string?, string?]
  const names = pages.names.get(area.toLowerCase() as Area)
  if (!names || !pages.slugs.has(decoded(slug)) || !pages.from.has(decoded(key))) return null
  // a comment, a version, a proposal: a question about the old page
  if (query && !/^\?view=[a-z]+$/.test(query)) return null
  const at = `${start}${slug}${specs}${encodeURIComponent(pages.to)}/${area}`
  const parts = below.split('/').slice(1)
  if (parts.length === 0) return `${at}${query}${hash}`
  if (area.toLowerCase() === 'design' && parts.length === 2 && parts[0] === 'components') return `${at}${below}${query}${hash}`
  const name = parts.length === 1 ? names.get(decoded(parts[0]!)) : undefined
  return name === undefined ? null : `${at}/${encodeURIComponent(name)}${query}${hash}`
}

/** A copied text whose links lead to the copy's own pages (see the file comment). Never in code. Pure. */
export function linksInCopy(markdown: string, kind: SpecDocumentKind, pages: PagesInCopy): string {
  if (!markdown.includes('/specs/') || ![...pages.from].some((key) => markdown.includes(`/specs/${key}/`))) return markdown
  return rewriteLinks(markdown, kind, {
    link({ label, href, angle, space, title }) {
      const next = addressInCopy(href.trim(), pages)
      if (next === null) return null
      // an address that was pasted is its own text
      return { text: `[${label === href.trim() ? next : label}](${space}${angle ? `<${next}>` : next}${title})`, path: next }
    },
    reference: () => null,
  }).markdown
}
