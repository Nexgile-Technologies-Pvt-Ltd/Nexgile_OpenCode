/**
 * DOC-7: the specification of a project in folders (docs/specs/spec-folders.md, docs/adr/0035-specification-in-folders.md).
 *
 * - `@nexgile/spec-model/spec-contents` holds the rules: the order, the numbers, and what a move, a new folder or a deleted one
 *   changes. This file reads the rows, asks it, writes what it says and records the change.
 * - Every change holds the project's row, so two people change one after the other and never make a circle between them.
 * - A folder holds nothing back: whoever reads the project's documents reads them in any folder. Deleting a folder deletes no spec
 *   and no document; what was in it takes its place.
 * - A spec or document in the bin keeps its place, also when its folder is deleted (then it moves with the others), so that
 *   restoring it puts it back. Nothing here answers it.
 * - The names of folders are what people wrote: they are in no audit entry, activity or log line. Those hold ids and counts.
 */
import type { OrgTx } from '@nexgile/db'
import {
  SPEC_CONTENTS_LIMITS,
  type AddSpecFolderBody,
  type ArrangeContentsBody,
  type ArrangeSpec,
  type ChangeSpecFolderBody,
  type ContentsChange,
  type ContentsEntry,
  type ContentsHeadings,
  type ContentsTree,
  type MoveContentsBody,
} from '@nexgile/platform-client'
import { specFinished, type FinishItemStatus } from '@nexgile/spec-model/spec-finish'
import {
  applyContentsChanges,
  arrangeContents,
  contentsKey,
  planContentsMove,
  planFolderDeletion,
  planNewFolder,
  sameFolderName,
  type ContentsChanges,
  type ContentsMove,
  type ContentsMovePlan,
} from '@nexgile/spec-model/spec-contents'
import { ApiError } from '../../http/errors.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { lockProject } from '../project-docs.ts'
import type { SpecView } from '../reads.ts'
import { documentHeadings } from '../search/chunking.ts'
import { limitReached, touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { uuidArray } from '../work-items/rules.ts'
import {
  copiedDocuments,
  deleteFolderRow,
  insertFolder,
  readFolders,
  readHeadingSources,
  readItems,
  readMarkdown,
  readProgress,
  readProjectDocuments,
  updateFolder,
  writeChanges,
  type FolderRow,
  type HeadingSourceRow,
  type ItemRow,
} from './store.ts'
import { compareNames } from '../../text-search/name-order.ts'

export const FOLDERS_FLAG = 'specs.folders'

// ---- reading ----

/** The folders and what is in them. `partial`: for somebody with a part of the project, who is not told what a folder is for. */
export async function contentsTree(tx: OrgTx, projectId: string, partial = false): Promise<ContentsTree> {
  return treeJson(await readFolders(tx, projectId), await readItems(tx, projectId), partial)
}

function treeJson(folders: readonly FolderRow[], items: readonly ItemRow[], partial = false): ContentsTree {
  return {
    folders: folders.map((f) => ({ id: f.id, parentId: f.parentId, position: f.position, name: f.name, description: partial ? null : f.description, updatedAt: f.updatedAt.toISOString() })),
    places: items.flatMap((i) => (i.live && i.folderId !== null && i.position !== null ? [{ kind: i.kind, id: i.id, folderId: i.folderId, position: i.position }] : [])),
  }
}

/** How far each spec of the project is, by its id. */
export async function progressOf(tx: OrgTx, projectId: string): Promise<Map<string, { workItems: { total: number; done: number }; finished: boolean }>> {
  const rows = await readProgress(tx, projectId)
  return new Map(rows.map((r) => [r.id, { workItems: { total: r.total, done: r.done }, finished: specFinished(r.workflow, r.statuses.map((status) => ({ status: status as FinishItemStatus }))) }]))
}

/** The product, steering and system design documents of the project, by title. */
export async function contentsDocuments(tx: OrgTx, projectId: string) {
  const rows = await readProjectDocuments(tx, projectId)
  return rows.map((d) => ({ ...d, updatedAt: d.updatedAt.toISOString() })).sort((a, b) => compareNames(a.title, b.title) || (a.id < b.id ? -1 : 1))
}

export type SpecWithProgress = SpecView & { workItems: { total: number; done: number }; finished: boolean }

/**
 * Headings by the digest of the text and its kind, so that the index of a large specification reads each text once and not on every
 * visit. A text with the same digest has the same headings, whoever wrote it, and only a document the person reads is looked up.
 */
const HEADINGS_KEPT = 2_000
const headingsKept = new Map<string, ReturnType<typeof documentHeadings>>()

function keepHeadings(key: string, markdown: string, kind: HeadingSourceRow['kind']): ReturnType<typeof documentHeadings> {
  // one more than are shown, never the whole of a text with thousands: `more` needs the count only
  const headings = documentHeadings(markdown, kind).map((h) => ({ ...h, text: Array.from(h.text).slice(0, 300).join('') }))
  headingsKept.set(key, headings)
  if (headingsKept.size > HEADINGS_KEPT) headingsKept.delete(headingsKept.keys().next().value!)
  return headings
}

export async function headingsOf(tx: OrgTx, projectId: string, documentIds: readonly string[]): Promise<ContentsHeadings> {
  const ids = [...new Set(documentIds.map((id) => id.toLowerCase()))]
  const rows = await readHeadingSources(tx, projectId, uuidArray(ids))
  const keyOf = (r: { sha: string; kind: string }) => `${r.kind}:${r.sha}`
  const missing = rows.filter((r) => !headingsKept.has(keyOf(r)))
  const found = new Map(rows.flatMap((r) => (headingsKept.has(keyOf(r)) ? [[r.id, headingsKept.get(keyOf(r))!] as const] : [])))
  if (missing.length > 0) {
    const kind = new Map(missing.map((r) => [r.id, r.kind]))
    for (const { id, markdown, sha } of await readMarkdown(tx, uuidArray(missing.map((r) => r.id)))) found.set(id, keepHeadings(keyOf({ sha, kind: kind.get(id)! }), markdown, kind.get(id)!))
  }
  const byId = new Map(rows.map((r) => [r.id, r]))
  return {
    documents: ids.flatMap((id) => {
      const r = byId.get(id)
      const headings = found.get(id)
      if (!r || !headings) return []
      return [{ documentId: r.id, specId: r.specId, kind: r.kind, revision: r.revision, headings: headings.slice(0, SPEC_CONTENTS_LIMITS.headings), more: Math.max(0, headings.length - SPEC_CONTENTS_LIMITS.headings) }]
    }),
  }
}

// ---- changes ----

/** The folders and items of a project whose row this transaction holds, as they are after the changes made so far. */
class Contents {
  private constructor(
    private readonly tx: OrgTx,
    readonly projectId: string,
    public folders: FolderRow[],
    public items: ItemRow[],
  ) {}

  static async lock(tx: OrgTx, projectId: string): Promise<Contents> {
    await lockProject(tx, projectId)
    return new Contents(tx, projectId, await readFolders(tx, projectId), await readItems(tx, projectId))
  }

  folder(id: string): FolderRow {
    const folder = this.folders.find((f) => f.id === id.toLowerCase())
    if (!folder) throw new ApiError('not_found', 'This folder is not in the project.')
    return folder
  }

  /** Writes what a plan of `spec-contents.ts` says. */
  async write(changes: ContentsChanges): Promise<void> {
    await writeChanges(this.tx, this.projectId, changes)
    ;({ folders: this.folders, items: this.items } = applyContentsChanges(this.folders, this.items, changes))
  }

  async move(body: ContentsMove): Promise<ContentsChanges> {
    const lower = <T extends ContentsEntry | undefined>(ref: T): T => (ref ? { ...ref, id: ref.id.toLowerCase() } : ref)
    const move: ContentsMove = { entries: body.entries.map((e) => lower(e)), to: body.to?.toLowerCase() ?? null, ...(body.before ? { before: lower(body.before) } : {}), ...(body.after ? { after: lower(body.after) } : {}) }
    const live = new Set(this.items.filter((i) => i.live).map(contentsKey))
    for (const ref of [...move.entries, move.before, move.after]) if (ref && ref.kind !== 'folder' && !live.has(contentsKey(ref))) throw notThere()
    const plan = accepted(planContentsMove(this.folders, this.items, move))
    await this.write(plan)
    return plan
  }

  async addFolder(folder: { name: string; description: string | null }, at: Omit<ContentsMove, 'entries'>, by: string, when: Date): Promise<string> {
    const id = Bun.randomUUIDv7()
    const { folders, items } = accepted(planNewFolder(this.folders, this.items, { id, name: folder.name }, at))
    const own = folders.get(id)!
    folders.delete(id)
    await this.write({ folders, items })
    await insertFolder(this.tx, this.projectId, { id, ...folder, ...own }, by, when)
    this.folders = [...this.folders, { id, ...folder, ...own, updatedAt: when }]
    return id
  }

  /** Gives a folder that has no line of its own yet `description`. */
  async describe(folder: FolderRow, description: string | null, at: Date): Promise<void> {
    if (!description || folder.description) return
    await updateFolder(this.tx, folder.id, { name: folder.name, description }, at)
    this.folders = this.folders.map((f) => (f.id === folder.id ? { ...f, description, updatedAt: at } : f))
  }

  /** Whether a spec or document is here and in no folder. */
  isLoose(entry: ContentsEntry): boolean {
    const item = this.items.find((i) => i.live && contentsKey(i) === contentsKey(entry))
    return item !== undefined && !this.folders.some((f) => f.id === item.folderId)
  }

  /** Taken in: a spec that was made after the items were read. */
  added(spec: { id: string; title: string }): void {
    this.items = [...this.items, { kind: 'spec', id: spec.id, folderId: null, position: null, title: spec.title, live: true }]
  }

  tree(): ContentsTree {
    return treeJson(this.folders, this.items)
  }
}

const notThere = () => new ApiError('not_found', 'A folder, spec or document of the request is not in the project.')

/** The plan, or why it is refused, as the API says it. */
function accepted(plan: ContentsMovePlan): ContentsChanges {
  if (plan.ok) return plan
  switch (plan.reason) {
    case 'not_found':
      throw notThere()
    case 'name_taken':
      throw new ApiError('name_taken', 'A folder with this name is already there.', { details: { ...(plan.ref ? { id: plan.ref.id } : {}) } })
    case 'too_deep':
      throw new ApiError('tree_invalid', `Folders go ${SPEC_CONTENTS_LIMITS.depth} levels deep at most.`, { details: { reason: plan.reason, max: SPEC_CONTENTS_LIMITS.depth } })
    case 'cycle':
      throw new ApiError('tree_invalid', 'A folder cannot go into itself.', { details: { reason: plan.reason } })
    case 'not_sibling':
      throw new ApiError('tree_invalid', 'What it should go beside is not in that folder.', { details: { reason: plan.reason } })
  }
}

interface Counted {
  folders?: number
  specs?: number
  documents?: number
}
const countsOf = (entries: readonly ContentsEntry[]): Counted => {
  const count = (kind: ContentsEntry['kind']) => new Set(entries.filter((e) => e.kind === kind).map((e) => e.id.toLowerCase())).size
  return { ...(count('folder') ? { folders: count('folder') } : {}), ...(count('spec') ? { specs: count('spec') } : {}), ...(count('document') ? { documents: count('document') } : {}) }
}

async function record(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, change: ContentsChange, counts: Counted, folderId?: string): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.contents.changed',
    objectType: 'spec_project',
    objectId: projectId,
    eventType: 'spec_contents.changed',
    ...eventActor(actor),
    data: { project_id: projectId, ...(folderId ? { folder_id: folderId } : {}), change, ...counts },
    meta: actor.meta,
  })
  await touchProject(tx, projectId, new Date(ctx.now()))
}

function requireRoom(ctx: SpecsContext, contents: Contents): void {
  if (contents.folders.length >= SPEC_CONTENTS_LIMITS.folders) throw limitReached(ctx, 'folders_per_project', SPEC_CONTENTS_LIMITS.folders)
}

const side = (body: { before?: ContentsEntry; after?: ContentsEntry }) => ({ ...(body.before ? { before: { ...body.before, id: body.before.id.toLowerCase() } } : {}), ...(body.after ? { after: { ...body.after, id: body.after.id.toLowerCase() } } : {}) })

export async function addFolder(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: AddSpecFolderBody): Promise<{ folderId: string; tree: ContentsTree }> {
  const contents = await Contents.lock(tx, projectId)
  requireRoom(ctx, contents)
  if (body.parentId !== null) contents.folder(body.parentId)
  const id = await contents.addFolder({ name: body.name, description: body.description || null }, { to: body.parentId?.toLowerCase() ?? null, ...side(body) }, actor.userId, new Date(ctx.now()))
  if (body.entries && body.entries.length > 0) await contents.move({ entries: body.entries, to: id })
  await record(tx, ctx, actor, projectId, 'folder_added', { folders: 1, ...countsOf((body.entries ?? []).filter((e) => e.kind !== 'folder')) }, id)
  return { folderId: id, tree: contents.tree() }
}

export async function changeFolder(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, folderId: string, body: ChangeSpecFolderBody): Promise<ContentsTree> {
  const contents = await Contents.lock(tx, projectId)
  const folder = contents.folder(folderId)
  const to = { name: body.name ?? folder.name, description: body.description === undefined ? folder.description : body.description || null }
  refuseOverwriting({ name: folder.name, description: folder.description }, to, body.was)
  if (to.name === folder.name && to.description === folder.description) return contents.tree()
  const beside = contents.folders.find((f) => f.id !== folder.id && f.parentId === folder.parentId && sameFolderName(f.name, to.name))
  if (beside) throw new ApiError('name_taken', 'A folder with this name is already there.', { details: { id: beside.id } })
  const at = new Date(ctx.now())
  await updateFolder(tx, folder.id, to, at)
  contents.folders = contents.folders.map((f) => (f.id === folder.id ? { ...f, ...to, updatedAt: at } : f))
  await record(tx, ctx, actor, projectId, to.name === folder.name ? 'folder_described' : 'folder_renamed', { folders: 1 }, folder.id)
  return contents.tree()
}

export async function deleteFolder(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, folderId: string): Promise<ContentsTree> {
  const contents = await Contents.lock(tx, projectId)
  const folder = contents.folder(folderId)
  const plan = planFolderDeletion(contents.folders, contents.items, folder.id)!
  const at = new Date(ctx.now())
  // the names first: two folders of one name are never beside each other, not even for a moment. The one that goes gives its own up.
  await updateFolder(tx, folder.id, { name: folder.id, description: null }, at)
  for (const [id, name] of plan.names) await updateFolder(tx, id, { name, description: contents.folder(id).description }, at)
  contents.folders = contents.folders.map((f) => ({ ...f, name: plan.names.get(f.id) ?? f.name }))
  await contents.write(plan)
  await deleteFolderRow(tx, folder.id)
  contents.folders = contents.folders.filter((f) => f.id !== folder.id)
  await record(tx, ctx, actor, projectId, 'folder_deleted', { folders: 1 }, folder.id)
  return contents.tree()
}

export async function moveContents(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: MoveContentsBody): Promise<ContentsTree> {
  const contents = await Contents.lock(tx, projectId)
  if (body.to !== null) contents.folder(body.to)
  const done = await contents.move(body)
  if (done.folders.size > 0 || done.items.size > 0) await record(tx, ctx, actor, projectId, 'moved', countsOf(body.entries))
  return contents.tree()
}

/** Puts a spec or a document that was just made last into a folder; making it was recorded, and this is part of it. */
export async function placeNew(tx: OrgTx, projectId: string, entry: ContentsEntry & { kind: 'spec' | 'document' }, folderId: string): Promise<void> {
  const contents = await Contents.lock(tx, projectId)
  contents.folder(folderId)
  await contents.move({ entries: [entry], to: folderId })
}

/**
 * The folders of a project in the one that **Copy project** made from it (project-copy.ts), with the copies of its documents in them;
 * how many folders, and how many were there: people may have worked in the copy before its folders came (#2408). A folder of the same name
 * in the same place is used, and what somebody put into a folder stays there. No event of its own: the copy has one.
 */
export async function copyContents(tx: OrgTx, from: string, to: string, by: string, at: Date): Promise<{ copied: number; skipped: number }> {
  await lockProject(tx, to)
  const there = await readFolders(tx, to)
  // from the top down: a folder names the one above it
  const folders = arrangeContents(await readFolders(tx, from), []).map((row) => ({ ...row.folder!, parentId: row.parentId }))
  const ids = new Map<string, string>()
  let copied = 0
  for (const f of folders) {
    const parentId = f.parentId === null ? null : ids.get(f.parentId)!
    const same = there.find((t) => t.parentId === parentId && sameFolderName(t.name, f.name))
    ids.set(f.id, same?.id ?? Bun.randomUUIDv7())
    if (same) continue
    await insertFolder(tx, to, { ...f, id: ids.get(f.id)!, parentId }, by, at)
    copied++
  }
  const copies = await copiedDocuments(tx, from, to)
  const placed = new Set((await readItems(tx, to)).flatMap((item) => (item.folderId === null ? [] : [item.id])))
  const items = new Map<string, { folderId: string; position: string }>()
  for (const item of await readItems(tx, from)) {
    const id = item.kind === 'document' && item.live ? copies.get(item.id) : undefined
    const folderId = item.folderId === null ? undefined : ids.get(item.folderId)
    if (id && !placed.has(id) && folderId && item.position !== null) items.set(contentsKey({ kind: 'document', id }), { folderId, position: item.position })
  }
  await writeChanges(tx, to, { folders: new Map(), items })
  return { copied, skipped: folders.length - copied }
}

/** A folder of an imported file, with what it holds in its order (repo-sync/contents-file.ts). */
export interface PlaceFolder {
  name: string
  description: string | null
  contains: Array<{ folder: PlaceFolder } | { entry: ContentsEntry }>
}

/**
 * The folders of a repository's `contents.json` (repo-sync/import.ts). It adds: a folder that is not here is made after those that
 * are, and what is in no folder here goes into its folder. What has a place keeps it. Past the most folders a project can have, what a
 * folder holds goes into the one above it.
 */
export async function placeImported(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, folders: readonly PlaceFolder[]): Promise<void> {
  const contents = await Contents.lock(tx, projectId)
  const at = new Date(ctx.now())
  const placed: ContentsEntry[] = []
  let made = 0
  const place = async (contains: PlaceFolder['contains'], parent: string | null): Promise<void> => {
    let together: ContentsEntry[] = []
    const move = async () => {
      if (together.length > 0) await contents.move({ entries: together, to: parent })
      placed.push(...together)
      together = []
    }
    for (const child of contains) {
      if ('entry' in child) {
        if (parent !== null && contents.isLoose(child.entry) && !together.some((e) => e.id === child.entry.id)) together.push(child.entry)
        continue
      }
      await move()
      const { name, description, contains: inside } = child.folder
      const there = contents.folders.find((f) => f.parentId === parent && sameFolderName(f.name, name))
      let id = there?.id ?? null
      if (there) await contents.describe(there, description, at)
      else if (contents.folders.length < SPEC_CONTENTS_LIMITS.folders) {
        id = await contents.addFolder({ name, description }, { to: parent }, actor.userId, at)
        made++
      }
      await place(inside, id ?? parent)
    }
    await move()
  }
  await place(folders.map((folder) => ({ folder })), null)
  if (made + placed.length > 0) await record(tx, ctx, actor, projectId, 'arranged', { ...(made ? { folders: made } : {}), ...countsOf(placed) })
}

/** Makes a spec of the structure; the routes pass the way New spec makes one. */
export type SpecMaker = (spec: ArrangeSpec) => Promise<{ id: string; title: string }>

export async function arrangeProject(
  tx: OrgTx,
  ctx: SpecsContext,
  actor: SpecsChangeActor,
  projectId: string,
  body: ArrangeContentsBody,
  makeSpec: SpecMaker,
): Promise<{ foldersMade: number; specsMade: string[]; folderIds: string[]; tree: ContentsTree }> {
  const contents = await Contents.lock(tx, projectId)
  const to = body.to === null ? null : contents.folder(body.to).id
  const at = new Date(ctx.now())
  const ids: string[] = []
  const specsMade: string[] = []
  let foldersMade = 0
  let documents = 0
  let placed = 0
  for (const wanted of body.folders) {
    const parent = wanted.parent === null ? to : ids[wanted.parent]!
    const description = wanted.description || null
    const there = contents.folders.find((f) => f.parentId === parent && sameFolderName(f.name, wanted.name))
    let id = there?.id
    if (there) await contents.describe(there, description, at)
    if (!id) {
      requireRoom(ctx, contents)
      id = await contents.addFolder({ name: wanted.name, description }, { to: parent }, actor.userId, at)
      foldersMade++
    }
    ids.push(id)
    const entries: ContentsEntry[] = [...wanted.entries]
    for (const spec of wanted.specs) {
      const made = await makeSpec(spec)
      contents.added(made)
      specsMade.push(made.id)
      entries.push({ kind: 'spec', id: made.id })
    }
    if (entries.length > 0) await contents.move({ entries, to: id })
    documents += wanted.entries.filter((e) => e.kind === 'document').length
    placed += entries.filter((e) => e.kind === 'spec').length
  }
  await record(tx, ctx, actor, projectId, 'arranged', { folders: ids.length, ...(placed ? { specs: placed } : {}), ...(documents ? { documents } : {}) })
  return { foldersMade, specsMade, folderIds: ids, tree: contents.tree() }
}
