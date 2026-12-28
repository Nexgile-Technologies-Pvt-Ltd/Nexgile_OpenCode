/**
 * The links to a feature's page. A feature has no file in the repository, so a document links to it by the address of its page in the
 * web app (`https://…/o/<org>/specs/<KEY>/features/<name>`, any of the organisation's slugs), stored as an external link.
 */
import type { OrgTx } from '@nexgile/db'
import { externalFeatureLinks } from './connections/links.ts'

/** True when `href` is the address of the feature's page in the web app, under one of the organisation's slugs. */
export function namesFeaturePage(href: string, slugs: ReadonlySet<string>, projectKey: string, name: string): boolean {
  if (!/^https?:\/\//i.test(href)) return false
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return false
  }
  const parts = url.pathname.split('/').slice(1)
  if (parts.at(-1) === '') parts.pop()
  let s: string[]
  try {
    s = parts.map((p) => decodeURIComponent(p))
  } catch {
    return false
  }
  return s.length === 6 && s[0] === 'o' && slugs.has(s[1]!) && s[2] === 'specs' && s[3] === projectKey && s[4] === 'features' && s[5] === name
}

/** The project's live system design documents with a link to the feature's page. */
export async function linkedFrom(tx: OrgTx, projectId: string, projectKey: string, name: string | null): Promise<Array<{ id: string; name: string | null; title: string }>> {
  if (!name) return []
  const rows = await tx.named('specs.features.connected.linked_from')<{ id: string; name: string | null; title: string; href: string }>`
    select d.id, d.name, d.title, l.href
    from spec_document_links l
    join spec_documents d on d.org_id = l.org_id and d.id = l.document_id and d.deleted_at is null and d.kind = 'system_design' and d.spec_id is null
    where ${externalFeatureLinks(tx, { projectId, projectKey })}
    order by d.id, l.position
    limit 5000`
  if (rows.length === 0) return []
  const [where] = await tx.named('specs.features.connected.slugs')<{ slugs: string[] }>`
    select array(select s.slug from org_slugs s where s.org_id = ${tx.orgId} union select o.slug from organizations o where o.id = ${tx.orgId}) as slugs`
  const slugs = new Set(where?.slugs ?? [])
  const out = new Map<string, { id: string; name: string | null; title: string }>()
  for (const r of rows) if (!out.has(r.id) && namesFeaturePage(r.href, slugs, projectKey, name)) out.set(r.id, { id: r.id, name: r.name, title: r.title })
  return [...out.values()]
}
