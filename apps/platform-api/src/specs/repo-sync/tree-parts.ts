/**
 * RPO-6: a large tree read folder by folder (`GitHostClient.readTreePart`), for a host that gives a whole tree in one call
 * and stops early at a large one (GitHub, Azure DevOps).
 *
 * A page is one folder with everything below it, in one recursive call; a folder that the host cuts too is one page with
 * its own entries, and its folders come next. The cursor is the way to the next folder: which of the root's folders, which
 * of that one's and so on (`3.0.12`), so it stays short, and holds because a commit's tree never changes. What `known`, an
 * earlier commit's tree, has with the same tree is added to the page before it, so a page is one new folder at least.
 */
import type { GitTreeEntry, KnownTree, RepoRef, TreePage } from './git-host.ts'

/** The folder lists a reader keeps while it goes through a tree: the ones above the folder it is at. */
const KEPT_FOLDERS = 40

interface FolderList {
  entries: GitTreeEntry[]
  folders: GitTreeEntry[]
  truncated: boolean
}

export interface TreePartsHost {
  /** The entries of a tree, with everything below its folders when `recursive`. */
  list(repo: RepoRef, treeSha: string, recursive: boolean): Promise<{ entries: GitTreeEntry[]; truncated: boolean }>
  /** The root tree of a commit; null when it is not there. */
  rootOf(repo: RepoRef, commitSha: string): Promise<string | null>
  /** Whether the host cut a recursive answer of these entries: such a folder is not asked for whole again. */
  wasCut(entries: readonly GitTreeEntry[]): boolean
  /** For a cursor that leads nowhere. */
  badCursor(): Error
}

export class TreeParts {
  /** Of the folders on the way to the one that is read, by their tree. */
  private readonly folderLists = new Map<string, FolderList>()
  /** The tree of a commit. */
  private readonly rootTrees = new Map<string, string>()

  constructor(private readonly host: TreePartsHost) {}

  /** One folder's own entries; the last ones are kept, because every page goes down to its folder from the root. */
  private async folderList(repo: RepoRef, treeSha: string): Promise<FolderList> {
    let list = this.folderLists.get(treeSha)
    if (!list) {
      const { entries, truncated } = await this.host.list(repo, treeSha, false)
      list = { entries, folders: entries.filter((e) => e.type === 'tree'), truncated }
    }
    this.folderLists.delete(treeSha)
    this.folderLists.set(treeSha, list)
    while (this.folderLists.size > KEPT_FOLDERS) this.folderLists.delete(this.folderLists.keys().next().value!)
    return list
  }

  async read(repo: RepoRef, commitSha: string, cursor: string | null, known: () => Promise<KnownTree | null>): Promise<TreePage | null> {
    let root = this.rootTrees.get(commitSha)
    if (!root) {
      root = (await this.host.rootOf(repo, commitSha)) ?? undefined
      if (!root) return null
      this.rootTrees.set(commitSha, root)
    }
    const entries: GitTreeEntry[] = []
    let truncated = false
    const below = (folder: string, list: readonly GitTreeEntry[]) => {
      for (const e of list) entries.push(folder ? { ...e, path: `${folder}/${e.path}` } : e)
    }
    // the folders above the next one, from the root, each with the number of the folder in it that is next
    const way: Array<{ path: string; list: FolderList; next: number }> = []
    if (cursor === null) {
      const list = await this.folderList(repo, root)
      below('', list.entries)
      truncated = list.truncated
      way.push({ path: '', list, next: 0 })
    } else {
      let folder = { path: '', sha: root }
      for (const step of cursor.split('.')) {
        const list = await this.folderList(repo, folder.sha)
        const next = Number(step)
        const down = list.folders[next]
        if (!down) throw this.host.badCursor()
        way.push({ path: folder.path, list, next })
        folder = { path: folder.path ? `${folder.path}/${down.path}` : down.path, sha: down.sha }
      }
    }
    let asked = cursor === null
    for (;;) {
      while (way.length > 0 && way.at(-1)!.next >= way.at(-1)!.list.folders.length) {
        way.pop()
        if (way.length > 0) way.at(-1)!.next++
      }
      const at = way.at(-1)
      if (!at) return { entries, next: null, ...(truncated ? { truncated } : {}) }
      const folder = at.list.folders[at.next]!
      const path = at.path ? `${at.path}/${folder.path}` : folder.path
      const before = await known()
      if (before?.folder(path) === folder.sha) {
        for (const e of before.below(path)) entries.push(e)
        at.next++
        continue
      }
      if (asked) return { entries, next: way.map((w) => w.next).join('.'), ...(truncated ? { truncated } : {}) }
      asked = true
      // one that was too large before is not asked for whole again
      const whole = before && this.host.wasCut(before.below(path)) ? null : await this.host.list(repo, folder.sha, true)
      if (whole && !whole.truncated) {
        below(path, whole.entries)
        at.next++
        continue
      }
      const list = await this.folderList(repo, folder.sha)
      below(path, list.entries)
      truncated ||= list.truncated
      way.push({ path, list, next: 0 })
    }
  }
}
