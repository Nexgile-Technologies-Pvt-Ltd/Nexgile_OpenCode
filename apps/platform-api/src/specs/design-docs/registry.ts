/**
 * DOC-3: the project's component registry. Every ```component, ```model and (DSI-3) ```integration block of a live document of the project
 * (`@nexgile/spec-model/design-blocks`) that parses without an error is one row of `spec_design_components`: its name,
 * kind, place in the document and what it says. It is rebuilt with the document's links (`rebuildDocumentLinks`, under
 * the same lock), so it follows each new revision; a malformed block is left out (its card shows why) and nothing is
 * refused: a name defined twice in the project (in any case) is listed twice, each marked `duplicate`, and the editor
 * warns on both blocks.
 *
 * `#Name` in a document is a DOC-4 item mention of kind `component` whose ref is the name's key (NFC, lower case), so
 * "Mentioned in" and the chips find it whatever case the link was written in.
 *
 * DSI-3: an integration is the sheet of an outside system. One that holds what looks like a credential is left out, as
 * a block with an error is (the check of the document names the line, `SPEC_SECRET`); each entry says what its sheet
 * does not answer yet (`missing`) and which components depend on it (`usedBy`, for every kind). While
 * `specs.integration_sheets` is off, the sheets stay stored and none is answered.
 */
import type { OrgTx } from '@nexgile/db'
import { DESIGN_REGISTRY_LIMITS, type DesignBlockDetails, type DesignComponentDefinition, type DesignComponentEntry } from '@nexgile/platform-client'
import { credentialsInSheet } from '@nexgile/shared/artifacts/secret-patterns'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { DESIGN_BLOCK_LIMITS, designBlockNameKey, designBlocksOfMarkdown, integrationMissing, parseDesignBlock, type DesignBlock, type DesignBlockKind } from '@nexgile/spec-model/design-blocks'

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
  const { name: _name, ...details } = block
  return details
}

/** The blocks of a document's Markdown that the registry holds: the first 200 design fences, those without an error. Pure. */
export function registryBlocksOfMarkdown(markdown: string): RegistryBlock[] {
  const out: RegistryBlock[] = []
  for (const fence of designBlocksOfMarkdown(markdown)) {
    if (fence.index >= DESIGN_BLOCK_LIMITS.blocksPerDocument) break
    const parsed = parseDesignBlock(fence.kind, fence.source, { secrets: credentialsInSheet })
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
  await insertBlocks(tx, projectId, new Map([[documentId, next]]))
  return true
}

/** BIG-1: the blocks of documents that this transaction made. */
export async function storeBlocksOfNew(tx: OrgTx, projectId: string, documents: ReadonlyArray<{ id: string; markdown: string }>): Promise<void> {
  await insertBlocks(tx, projectId, new Map(documents.map((d) => [d.id, registryBlocksOfMarkdown(d.markdown)])))
}

async function insertBlocks(tx: OrgTx, projectId: string, blocks: ReadonlyMap<string, ReturnType<typeof registryBlocksOfMarkdown>>): Promise<void> {
  const rows = [...blocks].flatMap(([document, all]) => all.map((b) => ({ id: Bun.randomUUIDv7(), document, kind: b.kind, name: b.name, name_key: b.nameKey, position: b.position, line: b.line, details: b.details })))
  if (rows.length === 0) return
  await tx.named('specs.registry.insert')`
    insert into spec_design_components (id, org_id, project_id, document_id, kind, name, name_key, position, line, details)
    select r.id, ${tx.orgId}, ${projectId}, r.document, r.kind, r.name, r.name_key, r.position, r.line, r.details
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as r(id uuid, document uuid, kind text, name text, name_key text, position int, line int, details jsonb)`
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
}

/** What is asked of the registry: whether the sheets of outside systems are answered (`specs.integration_sheets`). */
export interface RegistryOptions {
  integrations: boolean
}

const kindsOf = (options: RegistryOptions): DesignBlockKind[] => (options.integrations ? ['component', 'model', 'integration'] : ['component', 'model'])

/** The components that depend on each name of the project (by the name's key): their names in order, each once. */
async function usersOfNames(tx: OrgTx, projectId: string): Promise<(name: string) => string[]> {
  const rows = await tx.named('specs.registry.depends_on')<{ name: string; dependsOn: string[] }>`
    select c.name, c.details -> 'dependsOn' as "dependsOn"
    from spec_design_components c
    join spec_documents d on d.org_id = c.org_id and d.id = c.document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.kind = 'component' and (d.spec_id is null or s.deleted_at is null)
      and jsonb_array_length(coalesce(c.details -> 'dependsOn', '[]'::jsonb)) > 0
    order by c.name_key, c.document_id, c.position
    limit ${DESIGN_REGISTRY_LIMITS.entries}`
  const users = new Map<string, Map<string, string>>()
  for (const row of rows) {
    for (const on of row.dependsOn) {
      const key = designBlockNameKey(on.trim())
      const of = users.get(key) ?? new Map<string, string>()
      const user = designBlockNameKey(row.name)
      if (user !== key && !of.has(user) && of.size < DESIGN_REGISTRY_LIMITS.usedBy) of.set(user, row.name)
      users.set(key, of)
    }
  }
  return (name) => [...(users.get(designBlockNameKey(name))?.values() ?? [])]
}

const entryOf = (row: EntryRow, sheet: DesignBlockDetails | null, usersOf: (name: string) => string[]): DesignComponentEntry => ({
  ...row,
  documentTitle: row.documentTitle.slice(0, 200),
  usedBy: usersOf(row.name),
  missing: sheet?.kind === 'integration' ? integrationMissing(sheet) : [],
})

/** The blocks of the project's live documents, by name (then by document), each marked when its name is defined twice. */
export async function listComponents(tx: OrgTx, projectId: string, options: RegistryOptions): Promise<DesignComponentEntry[]> {
  const rows = await tx.named('specs.registry.list')<EntryRow & { sheet: DesignBlockDetails | null }>`
    select c.name, c.kind, c.document_id as "documentId", d.kind as "documentKind", d.name as "documentName", d.title as "documentTitle",
           s.slug as "specSlug", s.title as "specTitle", c.position, c.line, count(*) over (partition by c.name_key) > 1 as duplicate,
           case when c.kind = 'integration' then c.details end as sheet
    from spec_design_components c
    join spec_documents d on d.org_id = c.org_id and d.id = c.document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.kind = any(${kindsOf(options)}::text[]) and (d.spec_id is null or s.deleted_at is null)
    order by c.name_key, (d.spec_id is not null), s.slug, d.name, d.id, c.position
    limit ${DESIGN_REGISTRY_LIMITS.entries}`
  if (rows.length === 0) return []
  const usersOf = await usersOfNames(tx, projectId)
  return rows.map(({ sheet, ...row }) => entryOf(row, sheet, usersOf))
}

/** The blocks that define a name of the registry (in any case), with what they say; an empty list when none does. */
export async function componentDefinitions(tx: OrgTx, projectId: string, name: string, options: RegistryOptions): Promise<DesignComponentDefinition[]> {
  const key = designBlockNameKey(name)
  const rows = await tx.named('specs.registry.definitions')<EntryRow & { details: DesignBlockDetails }>`
    select c.name, c.kind, c.document_id as "documentId", d.kind as "documentKind", d.name as "documentName", d.title as "documentTitle",
           s.slug as "specSlug", s.title as "specTitle", c.position, c.line, c.details, count(*) over () > 1 as duplicate
    from spec_design_components c
    join spec_documents d on d.org_id = c.org_id and d.id = c.document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.name_key = ${key} and c.kind = any(${kindsOf(options)}::text[]) and (d.spec_id is null or s.deleted_at is null)
    order by (d.spec_id is not null), s.slug, d.name, d.id, c.position
    limit ${DESIGN_REGISTRY_LIMITS.definitions}`
  if (rows.length === 0) return []
  const usersOf = await usersOfNames(tx, projectId)
  return rows.map(({ details, ...row }) => ({ ...entryOf(row, details, usersOf), details }))
}
