/**
 * DOC-3: the project's component registry. Every ```component and ```model block of a live document of the project
 * (`@nexgile/spec-model/design-blocks`) that parses without an error is one row of `spec_design_components`: its name,
 * kind, place in the document and what it says. It is rebuilt with the document's links (`rebuildDocumentLinks`, under
 * the same lock), so it follows each new revision; a malformed block is left out (its card shows why) and nothing is
 * refused: a name defined twice in the project (in any case) is listed twice, each marked `duplicate`, and the editor
 * warns on both blocks.
 *
 * `#Name` in a document is a DOC-4 item mention of kind `component` whose ref is the name's key (NFC, lower case), so
 * "Mentioned in" and the chips find it whatever case the link was written in.
 */
import type { OrgTx } from '@nexgile/db'
import { DESIGN_REGISTRY_LIMITS, type DesignBlockDetails, type DesignComponentDefinition, type DesignComponentEntry } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { DESIGN_BLOCK_LIMITS, designBlockNameKey, designBlocksOfMarkdown, parseDesignBlock, type DesignBlock, type DesignBlockKind } from '@nexgile/spec-model/design-blocks'

/** A block as the registry stores it. */
export interface RegistryBlock {
  kind: DesignBlockKind
  name: string
  nameKey: string
  position: number
  line: number
  details: DesignBlockDetails
}

function detailsOf(block: DesignBlock): DesignBlockDetails {
  return block.kind === 'component'
    ? { kind: 'component', responsibility: block.responsibility, interfaces: block.interfaces, dependsOn: block.dependsOn, owner: block.owner }
    : { kind: 'model', fields: block.fields }
}

/** The blocks of a document's Markdown that the registry holds: the first 200 design fences, those without an error. Pure. */
export function registryBlocksOfMarkdown(markdown: string): RegistryBlock[] {
  const out: RegistryBlock[] = []
  for (const fence of designBlocksOfMarkdown(markdown)) {
    if (fence.index >= DESIGN_BLOCK_LIMITS.blocksPerDocument) break
    const parsed = parseDesignBlock(fence.kind, fence.source)
    if (!parsed.ok) continue
    const nameKey = designBlockNameKey(parsed.block.name)
    // a few letters grow in lower case (`İ`): a key past the column's 64 characters is left out, as the mention is
    if ([...nameKey].length > DESIGN_BLOCK_LIMITS.nameChars) continue
    out.push({ kind: parsed.block.kind, name: parsed.block.name, nameKey, position: fence.index, line: fence.line, details: detailsOf(parsed.block) })
  }
  return out
}

/**
 * Stores the registry's blocks of a document (its Markdown now; `rebuildDocumentLinks` calls this under its lock).
 * Writes nothing when they are the ones stored. Returns whether they changed.
 */
export async function rebuildDocumentBlocks(tx: OrgTx, documentId: string, projectId: string, markdown: string): Promise<boolean> {
  const next = registryBlocksOfMarkdown(markdown)
  const stored = await tx.named('specs.registry.stored')<{ kind: DesignBlockKind; name: string; position: number; line: number; details: DesignBlockDetails }>`
    select kind, name, position, line, details from spec_design_components where org_id = ${tx.orgId} and document_id = ${documentId} order by position`
  const same =
    next.length === stored.length &&
    next.every((b, i) => {
      const s = stored[i]!
      // jsonb keeps its own key order: compare the values
      return b.kind === s.kind && b.name === s.name && b.position === s.position && b.line === s.line && Bun.deepEquals(b.details, s.details)
    })
  if (same) return false
  await tx.named('specs.registry.clear')`delete from spec_design_components where org_id = ${tx.orgId} and document_id = ${documentId}`
  if (next.length > 0) {
    const rows = next.map((b) => ({ id: Bun.randomUUIDv7(), kind: b.kind, name: b.name, name_key: b.nameKey, position: b.position, line: b.line, details: b.details }))
    await tx.named('specs.registry.insert')`
      insert into spec_design_components (id, org_id, project_id, document_id, kind, name, name_key, position, line, details)
      select r.id, ${tx.orgId}, ${projectId}, ${documentId}, r.kind, r.name, r.name_key, r.position, r.line, r.details
      from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as r(id uuid, kind text, name text, name_key text, position int, line int, details jsonb)`
  }
  return true
}

interface EntryRow {
  name: string
  kind: DesignBlockKind
  documentId: string
  documentKind: SpecDocumentKind
  documentName: string | null
  documentTitle: string
  specSlug: string | null
  specTitle: string | null
  position: number
  line: number
  duplicate: boolean
  details?: DesignBlockDetails
}

/** The blocks of the project's live documents, by name (then by document), each marked when its name is defined twice. */
export async function listComponents(tx: OrgTx, projectId: string): Promise<DesignComponentEntry[]> {
  const rows = await tx.named('specs.registry.list')<EntryRow>`
    select c.name, c.kind, c.document_id as "documentId", d.kind as "documentKind", d.name as "documentName", d.title as "documentTitle",
           s.slug as "specSlug", s.title as "specTitle", c.position, c.line, count(*) over (partition by c.name_key) > 1 as duplicate
    from spec_design_components c
    join spec_documents d on d.org_id = c.org_id and d.id = c.document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and (d.spec_id is null or s.deleted_at is null)
    order by c.name_key, (d.spec_id is not null), s.slug, d.name, d.id, c.position
    limit ${DESIGN_REGISTRY_LIMITS.entries}`
  return rows.map((r) => ({ ...r, documentTitle: r.documentTitle.slice(0, 200) }))
}

/** The blocks that define a name of the registry (in any case), with what they say; an empty list when none does. */
export async function componentDefinitions(tx: OrgTx, projectId: string, name: string): Promise<DesignComponentDefinition[]> {
  const key = designBlockNameKey(name)
  const rows = await tx.named('specs.registry.definitions')<EntryRow & { details: DesignBlockDetails }>`
    select c.name, c.kind, c.document_id as "documentId", d.kind as "documentKind", d.name as "documentName", d.title as "documentTitle",
           s.slug as "specSlug", s.title as "specTitle", c.position, c.line, c.details, count(*) over () > 1 as duplicate
    from spec_design_components c
    join spec_documents d on d.org_id = c.org_id and d.id = c.document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.name_key = ${key} and (d.spec_id is null or s.deleted_at is null)
    order by (d.spec_id is not null), s.slug, d.name, d.id, c.position
    limit ${DESIGN_REGISTRY_LIMITS.definitions}`
  return rows.map((r) => ({ ...r, documentTitle: r.documentTitle.slice(0, 200) }))
}
