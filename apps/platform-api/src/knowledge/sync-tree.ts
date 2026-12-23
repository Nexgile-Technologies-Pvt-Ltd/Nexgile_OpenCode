/**
 * Where the originals of a source are (SRC-3, sync.ts), for a connector that lists folders by their ids (`SourceFolder`).
 *
 * A list of changes names a folder that was renamed, moved or removed, but not the files in it, and a file by the id of
 * its folder. So the sync keeps the tree (`knowledge_source_folders`) and decides about places once everything is listed:
 * each original waits as `placing` until then, and `placeOriginals` gives it its folders, drops what is outside the chosen
 * folder, and leaves out what is in a folder a person left out.
 *
 * - **A folder that changed** (`treeOf`): when one inside the chosen place was renamed, moved or removed, or came into it, the
 *   run cannot name the files this changed. It stops, and a full one starts, which copies no unchanged file.
 * - **The chosen folder is gone**: the run fails with `place_gone`. Nothing is withdrawn: someone chooses another place, or
 *   brings the folder back.
 * - A file that is here and is outside now, or falls under a filter, counts as gone at its source.
 *
 * Folders have the names that people see there; the top of the listing and the chosen folder are not part of a path.
 */
import type { OrgTx } from '@nexgile/db'
import { LABEL_REASON } from './labels/read.ts'
import { isFiltered, listedDigest, type CleanFolder, type ListedItem, type SourceFilters } from './sync-rules.ts'

/** Deeper than any real library; a ring of folders ends here too. */
const DEPTH_MAX = 1_000
/** Originals that get their places in one transaction. */
export const PLACE_BATCH = 2_000

export interface TreeFolder {
  id: string
  parent: string | null
  name: string
}

/** Where something in a folder is: its folders from the chosen place, or that it does not belong to the source. */
export type TreePlace = { zone: 'in' | 'left_out'; path: string[] } | { zone: 'outside' | 'unknown' }

/** The folders of a source, to ask where something is. Pure. */
export class FolderTree {
  private readonly places = new Map<string, TreePlace>()

  constructor(
    private readonly folders: ReadonlyMap<string, TreeFolder>,
    private readonly top: string | null,
    private readonly leftOut: ReadonlySet<string>,
  ) {}

  /** `unknown`: the tree does not know the folder, or one above it, and it is not below the chosen one. */
  in(folderId: string): TreePlace {
    const above: TreeFolder[] = []
    let at: string | null = folderId
    let place: TreePlace | undefined
    while (place === undefined) {
      const known = this.places.get(at)
      const folder = this.folders.get(at)
      if (known) place = known
      else if (at === this.top) place = this.keep(at, { zone: 'in', path: [] })
      else if (!folder || above.length >= DEPTH_MAX) place = { zone: 'unknown' }
      else if (folder.parent === null) place = this.keep(at, this.top === null ? { zone: 'in', path: [] } : { zone: 'outside' })
      else {
        above.push(folder)
        at = folder.parent
      }
    }
    for (const folder of above.reverse()) {
      if ('path' in place) place = { zone: this.leftOut.has(folder.id) ? 'left_out' : place.zone, path: [...place.path, folder.name] }
      this.keep(folder.id, place)
    }
    return place
  }

  /** Of something whose folder is not in a full listing: at the top, or outside when a folder was chosen. */
  get unlisted(): TreePlace {
    return this.top === null ? { zone: 'in', path: [] } : { zone: 'outside' }
  }

  private keep(id: string, place: TreePlace): TreePlace {
    this.places.set(id, place)
    return place
  }
}

interface FolderRow extends TreeFolder {
  runId: string
  moved: boolean
  wasParent: string | null
  gone: boolean
}

/** Stores the folders a page names, and marks the known ones that changed. `gone`: ids the page says are gone, of folders or not. */
export async function storeFolders(tx: OrgTx, run: { runId: string; sourceId: string }, folders: readonly CleanFolder[], gone: readonly string[]): Promise<void> {
  if (folders.length > 0) {
    await tx.named('knowledge.sync.folders')`
      insert into knowledge_source_folders as f (org_id, source_id, external_id, parent_id, name, run_id)
      select ${tx.orgId}, ${run.sourceId}, g.external_id, g.parent_id, g.name, ${run.runId}
      from jsonb_to_recordset((${{ rows: folders.map((f) => ({ external_id: f.externalId, parent_id: f.parent, name: f.name })) }}::jsonb) -> 'rows') as g (external_id text, parent_id text, name text)
      on conflict (org_id, source_id, external_id) do update set parent_id = excluded.parent_id, name = excluded.name, run_id = excluded.run_id, gone = false,
        moved = f.moved or f.gone or f.parent_id is distinct from excluded.parent_id or f.name <> excluded.name,
        was_parent_id = case when f.moved then f.was_parent_id else f.parent_id end`
  }
  if (gone.length > 0) {
    await tx.named('knowledge.sync.folders_gone')`
      update knowledge_source_folders set gone = true, run_id = ${run.runId}
      where org_id = ${tx.orgId} and source_id = ${run.sourceId} and external_id in (select jsonb_array_elements_text((${{ ids: gone }}::jsonb) -> 'ids'))`
  }
}

/** Whether the source has folders by id, so that the run's listing ends with the places. */
export async function hasTree(tx: OrgTx, run: { runId: string; sourceId: string }): Promise<boolean> {
  const [row] = await tx.named('knowledge.sync.has_tree')<{ tree: boolean }>`
    select exists (select 1 from knowledge_source_folders where org_id = ${tx.orgId} and source_id = ${run.sourceId})
      or exists (select 1 from knowledge_sync_items where org_id = ${tx.orgId} and run_id = ${run.runId} and state = 'placing') as tree`
  return row?.tree === true
}

export interface TreeRun {
  runId: string
  sourceId: string
  full: boolean
  topFolder: string | null
  filters: SourceFilters
}

/**
 * The tree once everything is listed: `gone` when the chosen folder is not there, `changed` when only a full listing can
 * say what a folder's change did. A run that asks again after it had its tree gets it again.
 */
export async function treeOf(tx: OrgTx, run: TreeRun): Promise<FolderTree | 'gone' | 'changed'> {
  const rows = await tx.named('knowledge.sync.tree')<FolderRow>`
    select external_id as id, parent_id as parent, name, run_id as "runId", moved, was_parent_id as "wasParent", gone
    from knowledge_source_folders where org_id = ${tx.orgId} and source_id = ${run.sourceId}`
  const isThere = (row: FolderRow) => !row.gone && (!run.full || row.runId === run.runId)
  const now = new Map<string, FolderRow>()
  for (const row of rows) if (isThere(row)) now.set(row.id, row)
  if (run.topFolder !== null && !now.has(run.topFolder)) return 'gone'
  const leftOut = new Set(run.filters.leaveOut ?? [])
  const tree = new FolderTree(now, run.topFolder, leftOut)
  if (!run.full && changedInside(rows, tree, run.topFolder, leftOut)) return 'changed'
  if (run.full || rows.some((row) => row.moved || row.gone)) {
    await tx.named('knowledge.sync.tree_gone')`
      delete from knowledge_source_folders where org_id = ${tx.orgId} and source_id = ${run.sourceId} and (gone or (${run.full} and run_id <> ${run.runId}))`
    await tx.named('knowledge.sync.tree_seen')`
      update knowledge_source_folders set moved = false, was_parent_id = null where org_id = ${tx.orgId} and source_id = ${run.sourceId} and moved`
  }
  return tree
}

/** Whether a folder changed that has, or had, files of the source in it. The names of what is above them are in no path. */
function changedInside(rows: readonly FolderRow[], now: FolderTree, top: string | null, leftOut: ReadonlySet<string>): boolean {
  const changed = rows.filter((row) => (row.moved || row.gone) && row.id !== top && row.parent !== null)
  if (changed.length === 0) return false
  const before = new FolderTree(new Map(rows.map((row) => [row.id, row.moved ? { ...row, parent: row.wasParent } : row])), top, leftOut)
  return changed.some((row) => before.in(row.id).zone === 'in' || (!row.gone && now.in(row.id).zone === 'in'))
}

interface PlacingRow {
  externalId: string
  item: ListedItem
  problem: string | null
  /** The file that is here, if one is. */
  heldListed: string | null
  heldState: string | null
  /** Its bytes are read even when it is the one that was listed before (`bytesWanted`). */
  wanted: boolean
}

export interface Placed {
  /** Originals that got their places; fewer than `PLACE_BATCH`: there are no more. */
  taken: number
  /** What it changes in the run's counts. */
  counts: { listed: number; unchanged: number; left_out: number }
  /** An original of a list of changes is in a folder nobody named: only a full listing can place it. */
  lost: boolean
}

type Outcome = { external_id: string; action: 'copy' | 'withdraw' | 'drop'; state: 'pending' | 'unchanged' | 'left_out'; item: ListedItem; code: string | null }

/**
 * Whether the bytes of a file `f`, whose version now is `v`, are wanted though its original did not change: the policy refused
 * them, SRC-15 a label took them, or SRC-11 they stayed at the source and are copied from now on.
 */
export const bytesWanted = (tx: OrgTx) =>
  tx.fragment`(v.personal_data is not distinct from 'refused' or f.refused_reason is not distinct from ${LABEL_REASON} or (v.original_ref is not null and exists (select 1 from knowledge_sources s where s.org_id = f.org_id and s.id = f.source_id and s.originals = 'copied')))`

/** What becomes of one original once its folder is known. Pure. */
export function outcomeOf(row: PlacingRow, tree: FolderTree, full: boolean): Outcome | 'lost' {
  const { parent, ...item } = row.item
  const found = tree.in(parent!)
  if (found.zone === 'unknown' && !full) return 'lost'
  const place = found.zone === 'unknown' ? tree.unlisted : found
  const base = { external_id: row.externalId, item: 'path' in place ? { ...item, folders: place.path } : item }
  const code = place.zone === 'left_out' ? 'filter_folder' : row.problem
  if (place.zone === 'outside' || (code !== null && isFiltered(code) && row.heldState === 'current')) {
    // a filter's reason stays with it, for the numbers of a count (sync-preview.ts)
    return { ...base, action: row.heldState === 'current' ? 'withdraw' : 'drop', state: 'pending', code: place.zone === 'outside' ? null : code }
  }
  if (code !== null) return { ...base, action: 'copy', state: 'left_out', code }
  const unchanged = row.heldState === 'current' && !row.wanted && row.heldListed !== null && row.heldListed === listedDigest(base.item)
  return { ...base, action: 'copy', state: unchanged ? 'unchanged' : 'pending', code: null }
}

/** Gives the next originals of the run their places. The caller holds the run. */
export async function placeOriginals(tx: OrgTx, run: TreeRun, tree: FolderTree): Promise<Placed> {
  const rows = await tx.named('knowledge.sync.placing')<PlacingRow>`
    select i.external_id as "externalId", i.item, i.error_code as problem, f.source_listed as "heldListed", f.source_state as "heldState",
      ${bytesWanted(tx)} as wanted
    from (
      select external_id, item, error_code from knowledge_sync_items
      where org_id = ${tx.orgId} and run_id = ${run.runId} and state = 'placing' order by external_id limit ${PLACE_BATCH}
    ) i
      left join knowledge_files f on f.org_id = ${tx.orgId} and f.source_id = ${run.sourceId} and f.external_id = i.external_id and f.status <> 'deleted'
      left join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version`
  const counts = { listed: 0, unchanged: 0, left_out: 0 }
  if (rows.length === 0) return { taken: 0, counts, lost: false }
  const outcomes: Outcome[] = []
  for (const row of rows) {
    const outcome = outcomeOf(row, tree, run.full)
    if (outcome === 'lost') return { taken: 0, counts, lost: true }
    outcomes.push(outcome)
    if (outcome.action !== 'copy') counts.listed--
    else if (outcome.state !== 'pending') counts[outcome.state]++
  }
  await tx.named('knowledge.sync.place')`
    with given as materialized (
      select * from jsonb_to_recordset((${{ rows: outcomes }}::jsonb) -> 'rows') as g (external_id text, action text, state text, item jsonb, code text)
    ),
    dropped as (
      delete from knowledge_sync_items i using given g
      where i.org_id = ${tx.orgId} and i.source_id = ${run.sourceId} and i.external_id = g.external_id and i.run_id = ${run.runId} and g.action = 'drop'
    )
    update knowledge_sync_items i set action = g.action, state = g.state, item = g.item, error_code = g.code
    from given g
    where i.org_id = ${tx.orgId} and i.source_id = ${run.sourceId} and i.external_id = g.external_id and i.run_id = ${run.runId} and g.action <> 'drop'`
  return { taken: rows.length, counts, lost: false }
}
