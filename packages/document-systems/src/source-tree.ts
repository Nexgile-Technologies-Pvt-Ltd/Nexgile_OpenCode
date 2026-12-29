/**
 * The tree that a listing builds of a source, without the place where it is kept: what a node is, which pages a choice
 * takes and in which folders their files are, and what a reader asks of the place where the nodes are kept. That place is
 * the database of Specs or of the agent Runtime, and the memory of the relay in a company's network (apps/relay, SRC-10).
 */
import type { SourceOwner } from './connector.ts'
import { FOLDER_PATH_MAX_PARTS } from './file-names.ts'

export type SourceNodeKind = 'page' | 'folder' | 'attachment'

export interface SourceNode {
  id: string
  kind: SourceNodeKind
  /** The page or folder it is in; null at the top. */
  parentId: string | null
  name: string
  url?: string | null
  /** Absent, for a page that is asked for: what was known of it stays, with `modifiedAt`. */
  version?: string | null
  modifiedAt?: Date | null
  /** Since when it is there; the order of the rows of a table. */
  madeAt?: Date | null
  /** What is below it was asked for in this listing. */
  asked?: boolean
  mediaType?: string | null
  sizeBytes?: number | null
  /** It carries the label the source chose. */
  labelled?: boolean
  /** REG-3: the document system's words for its state, when its list says them. */
  stateWords?: readonly string[]
  /** TRC-5: who keeps the page: an account there, or a name. */
  owner?: SourceOwner | null
  /** SRC-15: its confidentiality labels, when its list says them (`mark` when another one does). */
  labels?: readonly string[]
}

/** What of the tree a source has: everything, one page with all below it, or the pages with the label it chose. */
export type NodeChoice = { of: 'all' } | { of: 'page'; id: string } | { of: 'label' }

export interface TreeNode {
  id: string
  kind: 'page' | 'folder'
  parentId: string | null
  name: string
  labelled: boolean
}

export interface ChosenNode {
  id: string
  kind: 'page' | 'attachment'
  name: string
  url: string | null
  version: string | null
  modifiedAt: Date | null
  mediaType: string | null
  sizeBytes: number | null
  folders: string[]
  stateWords: string[] | null
  /** SRC-15: the page's confidentiality labels, also of a file attached to it; null: nobody could say. */
  labels: string[] | null
  /** The page's; a file attached to it has the same. */
  ownerRef: string | null
  ownerName: string | null
  /** The page a file is attached to. */
  page: { id: string; name: string } | null
}

/** Where the nodes of one source are kept. `listing`: the id of the run that lists; source-nodes.ts of Specs says what each call does. */
export interface NodeStore {
  store(listing: string, nodes: readonly SourceNode[]): Promise<void>
  label(listing: string, ids: readonly string[]): Promise<void>
  /** SRC-15: which pages carry these labels; `begins`: they are being told from now on, so a page that nothing is said of has none. */
  mark(listing: string, marks: ReadonlyArray<{ id: string; label: string }>, begins: boolean): Promise<void>
  known(listing: string, ids: readonly string[]): Promise<ReadonlySet<string>>
  choose(listing: string, choice: NodeChoice): Promise<number>
  chosenPages(after: string, limit: number): Promise<string[]>
  chosenAmong(ids: readonly string[]): Promise<ReadonlySet<string>>
  /** What the source has after `after`, by id. The first call of a listing also drops the attached files of older ones. */
  chosen(listing: string, after: string, limit: number): Promise<ChosenNode[]>
  one(id: string): Promise<{ kind: SourceNodeKind; parentId: string | null } | null>
}

/** A node of a listing for which nobody asked yet what is below it. */
export interface NodeToAsk {
  id: string
  kind: SourceNodeKind
  parentId: string | null
  name: string
  url: string | null
  /** As it was last known. */
  version: string | null
  modifiedAt: Date | null
}

/** The same for a document system without any list of its pages: what is below a page is only known by asking for the page itself. */
export interface AskedNodeStore extends NodeStore {
  one(id: string): Promise<{ kind: SourceNodeKind; parentId: string | null; name: string; url: string | null; version: string | null } | null>
  /** The next nodes of this listing that were not asked for yet. */
  toAsk(listing: string, limit: number): Promise<NodeToAsk[]>
  /** What is known of these nodes, from this listing or an earlier one. */
  lastKnown(ids: readonly string[]): Promise<Map<string, { parentId: string | null; name: string; listing: string }>>
  /** What is directly below a node in this listing, the oldest first. */
  below(listing: string, parentId: string): Promise<Array<{ id: string; version: string | null; modifiedAt: Date | null }>>
  /** One that turned out not to be there, or not to belong to the source; `withBelow`: and what is directly below it. */
  drop(id: string, withBelow?: boolean): Promise<void>
  /**
   * A table with all its rows was read: stores the files made of them, and takes over into this listing what is below rows that did not
   * change (`except`: ids that begin so are found another way). `rows` false: it is not taken, so what is below it goes.
   */
  table(listing: string, table: string, files: readonly SourceNode[], how: { rows: boolean; except: string }): Promise<void>
}

const FOLDER_NAME_MAX = 255

/** The chosen pages, each with the names of the folders its file is in, from the top. */
export function treeOf(nodes: readonly TreeNode[], choice: NodeChoice): Map<string, string[]> {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const top = choice.of === 'page' ? choice.id : null
  const cut = new Set<string>()
  /** The node this one is in. What is above a chosen page is not in the source. */
  const above = (n: TreeNode) => (n.parentId === null || n.id === top || cut.has(n.id) ? undefined : byId.get(n.parentId))

  const paths = new Map<string, string[]>()
  /** The chosen page and what is below it. */
  const inside = new Set<string>()
  for (const start of nodes) {
    const line = new Set<TreeNode>()
    let last = start
    for (let at: TreeNode | undefined = start; at && !paths.has(at.id); at = above(at)) {
      if (line.has(at)) {
        cut.add(last.id)
        break
      }
      line.add(at)
      last = at
    }
    for (const n of [...line].reverse()) {
      const parent = above(n)
      paths.set(n.id, parent ? below(paths.get(parent.id)!, parent) : [])
      if (n.id === top || (parent && inside.has(parent.id))) inside.add(n.id)
    }
  }

  const chosen = nodes.filter((n) => n.kind === 'page' && (choice.of === 'all' || (choice.of === 'label' ? n.labelled : inside.has(n.id))))
  const holds = new Set<string>()
  for (const n of chosen) for (let at = above(n); at && !holds.has(at.id); at = above(at)) holds.add(at.id)
  return new Map(chosen.map((n) => [n.id, holds.has(n.id) ? below(paths.get(n.id)!, n) : paths.get(n.id)!]))
}

/** The folders of what is in the node, whose own folders are `path`. */
const below = (path: readonly string[], node: TreeNode) => [...path, node.name.slice(0, FOLDER_NAME_MAX).toWellFormed()].slice(0, FOLDER_PATH_MAX_PARTS)
