/**
 * KNW-2 (#1941): a page below a page, text in a folder, and moving with everything below, in the caller's transaction, which holds the
 * organisation's knowledge lock (`lockKnowledge`): two people who move at the same time do it one after the other, and each time all of it
 * or nothing.
 *
 * - No id changes: a page that gets its first page below goes into a new folder in its place and becomes that folder's page; a folder
 *   somebody writes in keeps its id and gets a page.
 * - A connected source keeps its folders and files where they are at the source: nothing of it is moved here, and nothing is made in its
 *   folders (409 `connected`).
 * - An order is kept as keys between neighbours. Where nobody has put anything in an order there are none; the first time something is put
 *   behind another, those before it get one too.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_FOLDERS_PER_PLACE, type KnowledgeTreeRef } from '@nexgile/platform-client'
import { keyBetween, keysBetween, SPREAD_AFTER_CHARS, spreadKeys } from '@nexgile/spec-model/order-key'
import { KNOWLEDGE_TREE_LEVELS, type KnowledgeTree, type TreeRefusal } from '@nexgile/spec-model/knowledge-tree'
import { ApiError } from '../../http/errors.ts'
import { nameTaken, nameTakenError, recordFolder } from '../folders.ts'
import { recordFiled, requireFile, updateFile, type FileRow, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { hiddenFolders } from '../readers/folders.ts'
import { API_SOURCE } from '../source-kind.ts'
import { folderOfPage, freeFolderName, renameFolderOf } from './page-folder.ts'
import { allowed, treeRefusal } from './refusals.ts'
import { placeTree, setPositions, standing, type PlaceFolder, type Standing } from './store.ts'

type Tree = KnowledgeTree<PlaceFolder>

/** More than this in one folder is not put in an order by hand. */
const ORDERED_MAX = 5_000

const refuse = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
const isConnected = () => refuse('connected', 'A connected source keeps this folder as it is there, so it cannot hold pages of your own, and nothing in it is moved here.')

/** What a reference names in this place, as the transaction's reader may know it; 404 for anything else. */
type Node = { kind: 'folder'; folder: PlaceFolder } | { kind: 'file'; file: FileRow }

async function find(tx: OrgTx, projectId: string | null, tree: Tree, ref: KnowledgeTreeRef): Promise<Node> {
  const folderOf = async (id: string): Promise<Node> => {
    const folder = tree.get(id)
    if (!folder || (await hiddenFolders(tx, projectId)).has(id)) throw new ApiError('not_found')
    return { kind: 'folder', folder }
  }
  if ('folderId' in ref) return folderOf(ref.folderId)
  const file = await requireFile(tx, ref.fileId, { lock: true })
  if (file.projectId !== projectId) throw new ApiError('not_found')
  const own = await folderOfPage(tx, file.id)
  return own ? folderOf(own.id) : { kind: 'file', file }
}

const isFromSource = (file: FileRow): boolean => file.sourceId !== null && file.sourceKind !== API_SOURCE

/** Takes room for one more folder in the place, or 422. */
function checkFolders(ctx: KnowledgeContext, tree: Tree): void {
  if (tree.size < KNOWLEDGE_FOLDERS_PER_PLACE) return
  ctx.onLimit?.('knowledge_folders')
  throw new ApiError('limit_reached', `The limit knowledge_folders (${KNOWLEDGE_FOLDERS_PER_PLACE}) is reached.`, { details: { limit: 'knowledge_folders', max: KNOWLEDGE_FOLDERS_PER_PLACE } })
}

/** A page that holds nothing becomes the page of a new folder that stands where the page stood. */
async function giveFolder(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, tree: Tree, page: FileRow): Promise<string> {
  checkFolders(ctx, tree)
  const id = Bun.randomUUIDv7()
  const name = await freeFolderName(tx, page.projectId, page.folderId, page.name, null)
  await tx.named('knowledge.tree.give_folder')`
    insert into knowledge_folders (id, org_id, project_id, parent_id, name, created_by, page_id, position)
    select ${id}, ${tx.orgId}, ${page.projectId}::uuid, ${page.folderId}::uuid, ${name}, ${actor.userId}, f.id, f.position from knowledge_files f where f.org_id = ${tx.orgId} and f.id = ${page.id}`
  await tx.named('knowledge.tree.into_own')`update knowledge_files set folder_id = ${id}, position = null, updated_at = now() where org_id = ${tx.orgId} and id = ${page.id}`
  await recordFolder(tx, ctx, actor, 'specs.knowledge.folder_created', id, page.projectId, { project_id: page.projectId, parent_id: page.folderId })
  return id
}

/** Which folder something goes into when it goes below `under`, after `fits` said that it may go into that folder, or into a first one of the page in it. */
async function folderUnder(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, projectId: string | null, tree: Tree, under: KnowledgeTreeRef | null, fits: { into(folderId: string | null): TreeRefusal | null; below(page: FileRow): TreeRefusal | null }): Promise<string | null> {
  if (under === null) {
    allowed(fits.into(null))
    return null
  }
  const node = await find(tx, projectId, tree, under)
  if (node.kind === 'folder') {
    if (node.folder.connected) throw isConnected()
    allowed(fits.into(node.folder.id))
    return node.folder.id
  }
  const { file } = node
  if (isFromSource(file)) throw isConnected()
  if (file.kind !== 'note') throw refuse('not_a_page', 'Only a page or a folder can hold pages: this is a file.')
  if (file.folderId !== null && tree.get(file.folderId)?.connected) throw isConnected()
  allowed(fits.below(file))
  return giveFolder(tx, ctx, actor, tree, file)
}

/**
 * The key of something new in the folder. `after` null: the first; absent: the last where people have put things in an order, and
 * without a key, by its name, where nobody has. What stands before it and has no key gets one.
 */
async function keyIn(tx: OrgTx, projectId: string | null, folderId: string | null, moving: string | null, after: { id: string } | null | undefined): Promise<string | null> {
  const there = (await standing(tx, projectId, folderId, ORDERED_MAX + 1)).filter((s) => s.id !== moving)
  const ordered = there.filter((s) => s.position !== null)
  if (after === undefined && ordered.length === 0) return null
  if (there.length > ORDERED_MAX) throw refuse('too_many', `More than ${ORDERED_MAX} things are in this folder, so they stand by name.`)
  const at = after === null ? -1 : after === undefined ? ordered.length - 1 : there.findIndex((s) => s.id === after.id)
  if (after && at < 0) throw refuse('neighbour_moved', 'What it should go behind is not there any more. Look again and put it where you want it.')
  const last = ordered[ordered.length - 1]?.position ?? null
  const fresh = there.slice(ordered.length, at + 1)
  const keys = keysBetween(last, null, fresh.length)
  if (keys) {
    const placed: Standing[] = [...ordered, ...fresh.map((s, i) => ({ ...s, position: keys[i]! }))]
    const key = keyBetween(placed[at]?.position ?? null, placed[at + 1]?.position ?? null)
    if (key.length <= SPREAD_AFTER_CHARS) {
      await setPositions(tx, placed.slice(ordered.length))
      return key
    }
  }
  // the keys grew long at one place: all of them anew, with room for this one
  const upTo = Math.max(ordered.length, at + 1)
  const spread = spreadKeys(upTo + 1)
  await setPositions(tx, there.slice(0, upTo).map((s, i) => ({ ...s, position: spread[i <= at ? i : i + 1]! })))
  return spread[at + 1]!
}

const idOf = (node: Node): string => (node.kind === 'folder' ? node.folder.id : node.file.id)

/** Moves something with everything below it, and answers the folder it is in now. */
export async function moveInTree(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, projectId: string | null, move: { item: KnowledgeTreeRef; under: KnowledgeTreeRef | null; after?: KnowledgeTreeRef | null | undefined }): Promise<{ folderId: string | null }> {
  const tree = await placeTree(tx, projectId)
  const node = await find(tx, projectId, tree, move.item)
  if (node.kind === 'folder' ? node.folder.connected : isFromSource(node.file)) throw isConnected()
  const from = node.kind === 'folder' ? node.folder.parentId : node.file.folderId
  const into = await folderUnder(tx, ctx, actor, projectId, tree, move.under, {
    into: (folderId) => (folderId === from ? null : node.kind === 'folder' ? tree.refusesFolder(node.folder.id, folderId) : tree.refusesLeaf(folderId)),
    below: (page) =>
      node.kind === 'file' ? (page.id === node.file.id ? 'cycle' : tree.refusesFirstBelow(page.folderId))
      : page.folderId !== null && tree.path(page.folderId).some((f) => f.id === node.folder.id) ? 'cycle'
      : tree.level(page.folderId) + 1 + tree.height(node.folder.id) > KNOWLEDGE_TREE_LEVELS ? 'too_deep'
      : null,
  })
  const after = move.after == null ? move.after : { id: idOf(await find(tx, projectId, await placeTree(tx, projectId), move.after)) }
  if (after?.id === idOf(node)) return { folderId: into }
  const position = await keyIn(tx, projectId, into, idOf(node), after)
  if (node.kind === 'file') {
    if (into !== from) await updateFile(tx, ctx, actor, node.file.id, { folderId: into })
    else await recordFiled(tx, ctx, actor, node.file.id, projectId, { from, to: into })
    await setPositions(tx, [{ kind: 'file', id: node.file.id, position }])
    return { folderId: into }
  }
  const { folder } = node
  let { name } = folder
  if (into !== from) {
    // a folder without text has the name that people see, so another one there keeps it
    if (folder.hasPage) name = await freeFolderName(tx, projectId, into, folder.title, folder.id)
    else if (await nameTaken(tx, projectId, into, name, folder.id)) throw nameTakenError()
  }
  await tx.named('knowledge.tree.move')`
    update knowledge_folders set parent_id = ${into}::uuid, name = ${name}, position = ${position}::text, updated_at = now() where org_id = ${tx.orgId} and id = ${folder.id}`
  await recordFolder(tx, ctx, actor, 'specs.knowledge.folder_moved', folder.id, projectId, { project_id: projectId, from_parent_id: from, to_parent_id: into })
  return { folderId: into }
}

/** Where a new page goes: the folder, made when the page above it holds nothing yet, and its key there. */
export async function roomForPage(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, projectId: string | null, at: { under: KnowledgeTreeRef | null; after?: KnowledgeTreeRef | null | undefined }): Promise<{ folderId: string | null; position: string | null }> {
  const tree = await placeTree(tx, projectId)
  const folderId = await folderUnder(tx, ctx, actor, projectId, tree, at.under, { into: (id) => tree.refusesLeaf(id), below: (page) => tree.refusesFirstBelow(page.folderId) })
  const after = at.after == null ? at.after : { id: idOf(await find(tx, projectId, await placeTree(tx, projectId), at.after)) }
  return { folderId, position: await keyIn(tx, projectId, folderId, null, after) }
}

/** The folder somebody wants to write in: its page, when it has one, or the name of the one it gets. */
export async function folderToWriteIn(tx: OrgTx, projectId: string | null, folderId: string): Promise<{ pageId: string } | { pageId: null; name: string }> {
  const tree = await placeTree(tx, projectId)
  const node = await find(tx, projectId, tree, { folderId })
  if (node.kind !== 'folder') throw new ApiError('not_found')
  const { folder } = node
  if (folder.pageId !== null) return { pageId: folder.pageId }
  if (folder.connected) throw isConnected()
  // on the fifth level a page holds nothing, and this one would
  if (folder.leaves > 0 && tree.level(folderId) >= KNOWLEDGE_TREE_LEVELS) throw treeRefusal('too_deep')
  return { pageId: null, name: folder.name }
}

/** The note becomes the page of the folder it is in, which takes its name. */
export async function becomePage(tx: OrgTx, folderId: string, fileId: string): Promise<void> {
  await tx.named('knowledge.tree.become_page')`update knowledge_folders set page_id = ${fileId}, updated_at = now() where org_id = ${tx.orgId} and id = ${folderId}`
  await renameFolderOf(tx, fileId, (await requireFile(tx, fileId)).name)
}
