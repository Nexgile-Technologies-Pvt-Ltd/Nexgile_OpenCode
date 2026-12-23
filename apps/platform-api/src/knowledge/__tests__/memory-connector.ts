/**
 * A document system in memory, for the sync's tests (SRC-5.1): originals that are added, changed, renamed and removed, a
 * change feed in pages, and a counter of every call. A test makes a call slow, fail or never answer with `onRead` and
 * `onPage`; `why` is what it answers of an original that is gone (TRC-3), `who` who may read one (SRC-6.3). With `putFolder`
 * it lists its folders by their ids too, as SharePoint does (SRC-3): a change of a folder then says nothing about the files
 * in it.
 */
import type { KnowledgeConnector, SourceChange, SourceFile, SourceItem, SourcePage, SourceReader, WentAway } from '../connectors/connector.ts'
import { Once, readGroups, readersOfEach, type FileReaders, type GroupProblem, type GroupRead, type ReadersAsked, type SourcePrincipal } from '../connectors/readers.ts'

export interface Original {
  id: string
  name: string
  text: string | Uint8Array
  folders?: string[]
  /** The id of its folder, instead of `folders`. */
  parent?: string
  modifiedBy?: string | null
  modifiedAt?: Date
  leftOut?: SourceItem['leftOut']
  url?: string | null
  /** Absent: goes up with each change; null: this source has no versions. */
  version?: string | null
  contentType?: string
  /** What the listing says of the size; absent: the truth. */
  size?: number | null
  /** The original it is attached to. */
  attachedTo?: string | null
}

interface Kept extends Original {
  rev: number
}

export class MemoryConnector implements KnowledgeConnector {
  pageSize = 100
  /** False: it cannot say what changed, so its last page has no marker and every run lists everything. */
  feed = true
  /** Every page and every read, in order. */
  readonly calls: string[] = []
  /** The run each page was listed for, in order. */
  readonly runs: string[] = []
  opened = 0
  onPage: ((marker: string | null, signal: AbortSignal) => Promise<void> | void) | null = null
  onRead: ((item: SourceItem, signal: AbortSignal) => Promise<Partial<SourceFile> | void> | Partial<SourceFile> | void) | null = null
  /** Null: it cannot say why an original is gone. */
  why: ((id: string, signal: AbortSignal) => Promise<WentAway | null> | WentAway | null) | null = null
  /** Who may read an original; null: it has no permissions of its own. An error is why it does not say. */
  who: ((file: ReadersAsked, signal: AbortSignal, wide: boolean) => Promise<FileReaders> | FileReaders) | null = null
  /** The people of its groups by the groups' ids; one that is not here has nobody in it. */
  readonly groups = new Map<string, SourcePrincipal[]>()
  /** What is wrong with a group, which then has nobody in it. */
  readonly problems = new Map<string, GroupProblem>()
  /** Its clock: when a group was read. */
  clock: () => number = Date.now
  /** Reads going on now, and the most there ever were. */
  reading = 0
  mostReading = 0
  private readonly originals = new Map<string, Kept>()
  private readonly folders = new Map<string, { name: string; parent: string | null }>()
  /** The rev at which each original last changed; a removed one stays with `gone`. */
  private readonly log = new Map<string, { rev: number; gone: boolean }>()
  private rev = 0

  constructor(readonly kind = 'memory') {}

  put(...originals: Original[]): this {
    for (const o of originals) {
      this.rev++
      this.originals.set(o.id, { ...o, rev: this.rev })
      this.log.set(o.id, { rev: this.rev, gone: false })
    }
    return this
  }

  change(id: string, to: Partial<Original>): this {
    return this.put({ ...this.originals.get(id)!, ...to })
  }

  remove(...ids: string[]): this {
    for (const id of ids) {
      this.originals.delete(id)
      this.log.set(id, { rev: ++this.rev, gone: true })
    }
    return this
  }

  /** Folders are listed after the originals: a page may name a file before its folder. */
  putFolder(id: string, name: string, parent: string | null): this {
    this.folders.set(id, { name, parent })
    this.log.set(id, { rev: ++this.rev, gone: false })
    return this
  }

  /** The folder with all that is in it is gone; the list of changes names the folder only. */
  removeFolder(id: string): this {
    for (const [child, f] of [...this.folders]) if (f.parent === id) this.removeFolder(child)
    for (const [child, o] of [...this.originals]) {
      if (o.parent !== id) continue
      this.originals.delete(child)
      this.log.delete(child)
    }
    this.folders.delete(id)
    this.log.set(id, { rev: ++this.rev, gone: true })
    return this
  }

  get reads(): string[] {
    return this.calls.filter((c) => c.startsWith('read ')).map((c) => c.slice(5))
  }

  get pages(): number {
    return this.calls.filter((c) => c.startsWith('page')).length
  }

  forget(): this {
    this.calls.length = 0
    this.mostReading = 0
    return this
  }

  async open(): Promise<SourceReader> {
    this.opened++
    return {
      changes: async (marker, { signal, runId }) => {
        this.calls.push(`page ${marker ?? ''}`)
        this.runs.push(runId)
        await this.onPage?.(marker, signal)
        return this.page(marker)
      },
      ...(this.why
        ? {
            whyGone: async ({ externalId }, { signal }) => {
              this.calls.push(`why ${externalId}`)
              return this.why!(externalId, signal)
            },
          }
        : {}),
      ...(this.who
        ? {
            readers: (files, { signal, known, wide }) => {
              const once = new Once<GroupRead>()
              return readersOfEach(files, signal, async (file, groups) => {
                this.calls.push(`who ${file.externalId}`)
                const said = await this.who!(file, signal, wide)
                if ('layers' in said) await readGroups(said.layers.flat().filter((p) => p.kind === 'group'), known, groups, (group) => once.get(group.externalId, async () => this.group(group.externalId)))
                return said
              })
            },
          }
        : {}),
      read: async (item, { signal }) => {
        this.calls.push(`read ${item.externalId}`)
        this.reading++
        this.mostReading = Math.max(this.mostReading, this.reading)
        try {
          const given = (await this.onRead?.(item, signal)) ?? {}
          const o = this.originals.get(item.externalId)
          const bytes = o ? (typeof o.text === 'string' ? new TextEncoder().encode(o.text) : o.text) : new Uint8Array()
          return { body: given.body ?? new Response(bytes).body!, ...given }
        } finally {
          this.reading--
        }
      },
    }
  }

  private group(id: string): GroupRead {
    this.calls.push(`group ${id}`)
    const problem = this.problems.get(id)
    return { name: id, readAt: new Date(this.clock()), members: problem ? [] : (this.groups.get(id) ?? []), ...(problem ? { problem } : {}), ...(problem === 'unknown_kind' ? { word: `member of ${id}` } : {}) }
  }

  private item(o: Kept): SourceItem {
    return {
      externalId: o.id,
      name: o.name,
      ...(o.parent === undefined ? { folderPath: o.folders ?? [] } : { parentId: o.parent }),
      ...(o.modifiedBy === undefined ? {} : { modifiedBy: o.modifiedBy }),
      ...(o.leftOut === undefined ? {} : { leftOut: o.leftOut }),
      url: o.url === undefined ? `https://docs.example.test/${encodeURIComponent(o.id)}` : o.url,
      version: o.version === undefined ? `v${o.rev}` : o.version,
      modifiedAt: o.modifiedAt ?? new Date(Date.UTC(2026, 0, 1) + o.rev * 1000),
      contentType: o.contentType ?? 'text/markdown',
      sizeBytes: o.size === undefined ? (typeof o.text === 'string' ? Buffer.byteLength(o.text) : o.text.byteLength) : o.size,
      ...(o.attachedTo === undefined ? {} : { attachedTo: o.attachedTo }),
    }
  }

  private line(id: string): SourceChange {
    const folder = this.folders.get(id)
    return folder ? { externalId: id, folder: true, name: folder.name, parentId: folder.parent } : this.item(this.originals.get(id)!)
  }

  /** `all:<from>:<rev>` lists everything from an offset, `since:<rev>:<from>:<to>` what changed after a rev. */
  private page(marker: string | null): SourcePage {
    const [mode, a, b, c] = (marker ?? `all:0:${this.rev}`).split(':')
    if (mode === 'all') {
      const all = [...this.originals.keys(), ...this.folders.keys()]
      const from = Number(a)
      const items = all.slice(from, from + this.pageSize).map((id) => this.line(id))
      const more = from + this.pageSize < all.length
      return { items, more, marker: more ? `all:${from + this.pageSize}:${b}` : this.feed ? `since:${b}:0:` : null }
    }
    const to = c ? Number(c) : this.rev
    const changed = [...this.log.entries()].filter(([, l]) => l.rev > Number(a) && l.rev <= to).sort((x, y) => x[1].rev - y[1].rev)
    const from = Number(b)
    const items: SourceChange[] = changed.slice(from, from + this.pageSize).map(([id, l]) => (l.gone ? { externalId: id, gone: true } : this.line(id)))
    const more = from + this.pageSize < changed.length
    return { items, more, marker: more ? `since:${a}:${from + this.pageSize}:${to}` : `since:${to}:0:` }
  }
}
