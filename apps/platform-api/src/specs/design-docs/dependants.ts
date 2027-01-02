/**
 * SYNC-3: the documents that depend on a document, for the agent's `list_backlinks` (Check design references comments
 * on the passages of these documents that a change affects). Three ties, all from what SPC-09 and DOC-3 store after
 * each revision (no document is parsed here):
 *
 * - **links**: the document's backlinks (`backlinksOf`: a link by id or to its file's path, "Linked from");
 * - **mentions**: a `#Name` mention (DOC-4, `spec_document_mentions` of kind `component`) of a component or data model
 *   the document defines (DOC-3's registry, `spec_design_components`);
 * - **depends on**: a component of another document whose `depends_on` names one of the document's components (names
 *   compared as the registry compares them: NFC, lower case).
 *
 * Every tie is read in the document's own project; the document itself is never its own dependant. Documents come in
 * the order of the backlinks (project documents first, then by spec), at most `limit`, each with at most `refs` of each
 * tie. Who may read each one is the caller's check.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import type { DesignBlockDetails } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { designBlockNameKey, type DesignBlockKind } from '@nexgile/spec-model/design-blocks'
import { backlinksOf } from './store.ts'
import { compareNames } from '../../text-search/name-order.ts'

export interface Dependant {
  documentId: string
  kind: SpecDocumentKind
  title: string
  specSlug: string | null
  specTitle: string | null
  links: Array<{ href: string; lineFrom: number | null; lineTo: number | null }>
  mentions: string[]
  dependsOn: Array<{ component: string; on: string }>
}

export interface Dependants {
  projectId: string
  /** The components and models the document defines, in its order. */
  components: Array<{ name: string; kind: DesignBlockKind }>
  documents: Dependant[]
  truncated: boolean
}

interface DocRow {
  documentId: string
  kind: SpecDocumentKind
  title: string
  name: string | null
  specSlug: string | null
  specTitle: string | null
}

/** Sorts as `backlinksOf` does: project documents first, then by spec, kind and name. */
const order = (a: DocRow, b: DocRow): number =>
  Number(a.specSlug !== null) - Number(b.specSlug !== null) ||
  (a.specSlug ?? '').localeCompare(b.specSlug ?? '') ||
  a.kind.localeCompare(b.kind) ||
  compareNames(a.name, b.name) ||
  a.documentId.localeCompare(b.documentId)

/**
 * The dependants of a live document (see the file comment), or null when it is gone. `limit` documents at most
 * (`truncated` beyond), `refs` of each tie per document.
 */
export async function dependantsOf(
  tx: OrgTx,
  documentId: string,
  limits: { documents: number; refs: number } = { documents: SPECS_MCP_LIMITS.backlinkDocuments, refs: SPECS_MCP_LIMITS.backlinkRefsPerDocument },
): Promise<Dependants | null> {
  const backlinks = await backlinksOf(tx, documentId)
  if (backlinks === null) return null
  const [doc] = await tx.named('specs.dependants.document')<{ projectId: string }>`
    select d.project_id as "projectId" from spec_documents d where d.org_id = ${tx.orgId} and d.id = ${documentId}`
  if (!doc) return null
  const projectId = doc.projectId
  const components = await tx.named('specs.dependants.components')<{ name: string; kind: DesignBlockKind; nameKey: string }>`
    select c.name, c.kind, c.name_key as "nameKey" from spec_design_components c
    where c.org_id = ${tx.orgId} and c.document_id = ${documentId}
    order by c.position`
  const keys = [...new Set(components.map((c) => c.nameKey))]
  const nameOf = new Map(components.map((c) => [c.nameKey, c.name]))

  const rows = new Map<string, { doc: DocRow; dep: Dependant }>()
  const entry = (d: DocRow) => {
    let e = rows.get(d.documentId)
    if (!e) {
      e = { doc: d, dep: { documentId: d.documentId, kind: d.kind, title: d.title, specSlug: d.specSlug, specTitle: d.specTitle, links: [], mentions: [], dependsOn: [] } }
      rows.set(d.documentId, e)
    }
    return e.dep
  }
  for (const b of backlinks) {
    const dep = entry({ documentId: b.documentId, kind: b.kind, title: b.title, name: b.name, specSlug: b.specSlug, specTitle: b.specTitle })
    for (const l of b.links) if (dep.links.length < limits.refs) dep.links.push(l)
  }

  if (keys.length > 0) {
    // `#Name` mentions of the document's components and models
    const mentions = await tx.named('specs.dependants.mentions')<DocRow & { ref: string }>`
      select m.document_id as "documentId", d.kind, d.title, d.name, s.slug as "specSlug", s.title as "specTitle", m.target_ref as ref
      from spec_document_mentions m
      join spec_documents d on d.org_id = m.org_id and d.id = m.document_id and d.deleted_at is null
      left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where m.org_id = ${tx.orgId} and m.project_id = ${projectId} and m.document_id <> ${documentId}
        and m.target_kind = 'component' and m.target_ref = any(${keys}::text[])
        and (d.spec_id is null or s.deleted_at is null)
      order by m.document_id, m.target_ref`
    for (const m of mentions) {
      const dep = entry(m)
      const name = nameOf.get(m.ref) ?? m.ref
      if (!dep.mentions.includes(name) && dep.mentions.length < limits.refs) dep.mentions.push(name)
    }
    // components of other documents whose depends_on names one of the document's components
    const others = await tx.named('specs.dependants.depends_on')<DocRow & { component: string; details: DesignBlockDetails }>`
      select c.document_id as "documentId", d.kind, d.title, d.name, s.slug as "specSlug", s.title as "specTitle", c.name as component, c.details
      from spec_design_components c
      join spec_documents d on d.org_id = c.org_id and d.id = c.document_id and d.deleted_at is null
      left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.document_id <> ${documentId}
        and c.kind = 'component' and jsonb_array_length(coalesce(c.details -> 'dependsOn', '[]'::jsonb)) > 0
        and (d.spec_id is null or s.deleted_at is null)
      order by c.document_id, c.position`
    const wanted = new Set(keys)
    for (const o of others) {
      if (o.details.kind !== 'component') continue
      for (const on of o.details.dependsOn) {
        const key = designBlockNameKey(on.trim())
        if (!wanted.has(key)) continue
        const dep = entry(o)
        const tie = { component: o.component, on: nameOf.get(key) ?? on }
        if (!dep.dependsOn.some((t) => t.component === tie.component && t.on === tie.on) && dep.dependsOn.length < limits.refs) dep.dependsOn.push(tie)
      }
    }
  }

  const all = [...rows.values()].sort((a, b) => order(a.doc, b.doc)).map((e) => e.dep)
  return {
    projectId,
    components: components.map((c) => ({ name: c.name, kind: c.kind })),
    documents: all.slice(0, limits.documents),
    truncated: all.length > limits.documents,
  }
}
