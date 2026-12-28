/** KNW-2 (#1941): how much something in the tree holds, for the question before it is deleted with everything below it. */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeTreeCounts, KnowledgeTreeInside, KnowledgeTreeItem, KnowledgeTreeRef } from '@nexgile/platform-client'
import { everyFile } from '../files.ts'
import { provenBy } from '../proofs.ts'
import { hiddenFolders } from '../readers/folders.ts'
import { API_SOURCE } from '../source-kind.ts'
import { find } from './place.ts'
import { placeTree, type PlaceFolder } from './store.ts'

interface InsideFile {
  id: string
  name: string
  kind: 'file' | 'note'
  documentId: string | null
  connected: boolean
}

export interface Inside extends KnowledgeTreeInside {
  kind: KnowledgeTreeItem['kind']
  name: string
  parentId: string | null
  position: string | null
  /** The pages above it, from the top down. */
  above: string[]
  /** Its folder and those below, each before what is in it. */
  folders: PlaceFolder[]
  files: InsideFile[]
  /** How many entries of documents' earlier history its files prove. */
  proves: number
}

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

/** What `ref` names in the place, with everything below it. 404 for what the transaction's reader is not told of. `lock`: as `find` says. */
export async function inside(tx: OrgTx, projectId: string | null, ref: KnowledgeTreeRef, opts: { lock: boolean }): Promise<Inside> {
  const tree = await placeTree(tx, projectId)
  const node = await find(tx, projectId, tree, ref, opts)
  const folders = node.kind === 'folder' ? tree.below(node.folder.id) : []
  const which = node.kind === 'folder' ? tx.fragment`f.folder_id = any(${uuids(folders.map((f) => f.id))}::uuid[])` : tx.fragment`f.id = ${node.file.id}`
  const read = () => tx.named('knowledge.tree.inside')<InsideFile & { position: string | null }>`
    select f.id, f.name, f.kind, f.document_id as "documentId", f.position, exists (select 1 from knowledge_sources s where s.org_id = f.org_id and s.id = f.source_id and s.kind <> ${API_SOURCE}) as connected
    from knowledge_files f where f.org_id = ${tx.orgId} and ${which} and f.status <> 'deleted' order by f.id`
  const files = await everyFile(tx, read)
  const seen = new Set((await read()).map((f) => f.id))
  const closed = await hiddenFolders(tx, projectId)
  const proves = await provenBy(tx, files.map((f) => f.id))
  // a folder is a connected source's only while it holds something of it
  const isConnected = files.some((f) => f.connected)
  // what a connected source keeps from somebody is not counted, and is not told of
  const hidden = files.filter((f) => !seen.has(f.id) && !f.connected).length
  const counts: KnowledgeTreeCounts = {
    pages: files.filter((f) => f.kind === 'note' && seen.has(f.id)).length,
    files: files.filter((f) => f.kind === 'file' && seen.has(f.id)).length,
    folders: folders.filter((f) => f.pageId === null && !closed.has(f.id)).length,
  }
  const at = node.kind === 'folder' ? node.folder.parentId : node.file.folderId
  return {
    ...(node.kind === 'folder'
      ? { kind: node.folder.pageId === null ? 'folder' : 'page', name: node.folder.title, position: node.folder.position }
      : { kind: node.file.kind === 'note' ? 'page' : 'file', name: node.file.name, position: files[0]?.position ?? null }),
    parentId: at,
    above: at === null ? [] : tree.path(at).flatMap((f) => f.pageId ?? []),
    folders,
    files,
    proves,
    counts,
    hidden,
    refused: isConnected ? 'connected' : hidden > 0 ? 'hidden' : proves > 0 ? 'proof' : null,
  }
}

export async function lookInside(tx: OrgTx, projectId: string | null, ref: KnowledgeTreeRef): Promise<KnowledgeTreeInside> {
  const { counts, hidden, refused } = await inside(tx, projectId, ref, { lock: false })
  return { counts, hidden, refused }
}
