/**
 * SRC-10 (#913): the tree of a listing in the relay's memory (`NodeStore` of
 * apps/platform-api/src/knowledge/connectors/source-tree.ts, which keeps it in the database there). After a restart the tree is
 * gone, and a listing that was under way begins again (confluence.ts).
 */
import { treeOf, type ChosenNode, type NodeStore, type SourceNode } from '../../platform-api/src/knowledge/connectors/source-tree.ts'

type Kept = SourceNode & { listing: string; folders?: string[] }

export class MemoryNodes implements NodeStore {
  private nodes = new Map<string, Kept>()
  /** The ids of what the source has, in their order. */
  private out: string[] = []
  private chosenIn: string | null = null

  async store(listing: string, nodes: readonly SourceNode[]): Promise<void> {
    for (const node of nodes) this.nodes.set(node.id, { ...node, listing })
  }

  async label(listing: string, ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      const node = this.nodes.get(id)
      if (node?.listing === listing) node.labelled = true
    }
  }

  async mark(listing: string, marks: ReadonlyArray<{ id: string; label: string }>, begins: boolean): Promise<void> {
    if (begins) for (const node of this.nodes.values()) if (node.listing === listing && node.kind === 'page') node.labels = []
    for (const { id, label } of marks) {
      const node = this.nodes.get(id)
      if (node?.listing === listing) node.labels = [...new Set([...(node.labels ?? []), label])]
    }
  }

  async known(listing: string, ids: readonly string[]): Promise<ReadonlySet<string>> {
    return new Set(ids.filter((id) => this.nodes.get(id)?.listing === listing))
  }

  async choose(listing: string, choice: Parameters<NodeStore['choose']>[1]): Promise<number> {
    for (const [id, node] of this.nodes) if (node.listing !== listing) this.nodes.delete(id)
    const pages = [...this.nodes.values()].flatMap((n) => (n.kind === 'attachment' ? [] : [{ id: n.id, kind: n.kind, parentId: n.parentId, name: n.name, labelled: n.labelled === true }]))
    const tree = treeOf(pages, choice)
    for (const [id, folders] of tree) this.nodes.get(id)!.folders = folders
    this.chosenIn = null
    return tree.size
  }

  private pageOf(node: Kept): Kept | undefined {
    const page = node.parentId === null ? undefined : this.nodes.get(node.parentId)
    return page?.kind === 'page' && page.folders ? page : undefined
  }

  /** The chosen pages and the files attached to them; the picture that draw.io keeps beside a drawing is no file of its own. */
  private prepare(listing: string): void {
    if (this.chosenIn === listing) return
    const drawings = new Set([...this.nodes.values()].filter((n) => n.mediaType === 'application/vnd.jgraph.mxfile').map((n) => `${n.parentId}/${n.name}.png`))
    this.out = [...this.nodes.values()].filter((n) => (n.kind === 'page' ? n.folders !== undefined : n.kind === 'attachment' && this.pageOf(n) !== undefined && !drawings.has(`${n.parentId}/${n.name}`))).map((n) => n.id)
    this.out.sort()
    this.chosenIn = listing
  }

  async chosenPages(after: string, limit: number): Promise<string[]> {
    return [...this.nodes.values()].filter((n) => n.kind === 'page' && n.folders && n.id > after).map((n) => n.id).sort().slice(0, limit)
  }

  async chosenAmong(ids: readonly string[]): Promise<ReadonlySet<string>> {
    return new Set(ids.filter((id) => this.nodes.get(id)?.folders !== undefined))
  }

  async chosen(listing: string, after: string, limit: number): Promise<ChosenNode[]> {
    this.prepare(listing)
    const found: ChosenNode[] = []
    for (let i = this.firstAfter(after); i < this.out.length && found.length < limit; i++) {
      const n = this.nodes.get(this.out[i]!)!
      const page = n.kind === 'attachment' ? this.pageOf(n)! : null
      const owner = n.owner ?? page?.owner
      found.push({
        id: n.id,
        kind: n.kind === 'attachment' ? 'attachment' : 'page',
        name: n.name,
        url: n.url ?? null,
        version: n.version ?? null,
        modifiedAt: n.modifiedAt ?? null,
        mediaType: n.mediaType ?? null,
        sizeBytes: n.sizeBytes ?? null,
        folders: (page ?? n).folders ?? [],
        stateWords: n.stateWords ? [...n.stateWords] : null,
        labels: (page ?? n).labels ? [...(page ?? n).labels!] : null,
        ownerRef: owner?.ref ?? null,
        ownerName: owner?.name ?? null,
        page: page ? { id: page.id, name: page.name } : null,
      })
    }
    return found
  }

  /** Where the ids after this one begin. */
  private firstAfter(after: string): number {
    let [low, high] = [0, this.out.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (this.out[middle]! > after) high = middle
      else low = middle + 1
    }
    return low
  }

  async one(id: string): Promise<{ kind: SourceNode['kind']; parentId: string | null } | null> {
    const node = this.nodes.get(id)
    return node ? { kind: node.kind, parentId: node.parentId } : null
  }

  /** Whether the last complete list has it. */
  isChosen(id: string): boolean {
    const node = this.nodes.get(id)
    return node !== undefined && (node.kind === 'page' ? node.folders !== undefined : this.pageOf(node) !== undefined)
  }
}
